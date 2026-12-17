"""进阶 RAG 检索层（Advanced Retrieval）。

在朴素关键词检索之上叠加三件事，全程复用现有 DeepSeek 客户端，零新增依赖：
  1. 切片缓存：同一文件在一次进程生命周期内只解析一次；
  2. Query 改写：把用户问题扩展为多个检索式，缓解「汽车/车辆」这类同义漏检；
  3. 多路召回 + LLM 重排：扩大候选面后按语义相关性重排，缓解固定取前 N 块的漏检。

设计约束：
  - 只重排/筛选既有 chunk，绝不新建或改写 chunk 的 id，保证下游 cited_sources 溯源可用；
  - 任何增强步骤失败都静默降级到原检索结果，不影响主流程；
  - 无大模型时自动退化为「缓存 + 多路词频召回」，行为可预测。
"""
from __future__ import annotations

import json
import threading

from . import llm


def _base():
    """延迟导入基础检索函数，避免与 course_study 循环依赖。"""
    from .course_study import query_terms, _chunk_score, retrieve
    return query_terms, _chunk_score, retrieve

# 进程内切片缓存：key=(course_id, file_id)，value=(signature, chunks)
# signature 由文件内容派生，文件更新后自动失效；单进程 uvicorn 足够。
_cache: dict[tuple, tuple[str, list[dict]]] = {}
_cache_lock = threading.Lock()


def cached_passages(course_id, file_id, user, db, signature: str, loader):
    """带缓存的切片读取。signature 变化时重新解析，否则直接复用。"""
    key = (course_id, file_id)
    with _cache_lock:
        hit = _cache.get(key)
        if hit and hit[0] == signature:
            return [dict(chunk) for chunk in hit[1]]
    chunks = loader(course_id, file_id, user, db)
    with _cache_lock:
        _cache[key] = (signature, [dict(chunk) for chunk in chunks])
    return chunks


def clear_cache(course_id: int | None = None, file_id: int | None = None) -> None:
    """文件更新/删除时清缓存。两者都不传则清全部。"""
    with _cache_lock:
        for key in list(_cache):
            if course_id is not None and key[0] != course_id:
                continue
            if file_id is not None and key[1] != file_id:
                continue
            _cache.pop(key, None)


def expand_query(question: str) -> list[str]:
    """把问题改写成多个检索式。失败返回空列表，由调用方降级为原问题。"""
    if not llm.enabled() or not question.strip():
        return []
    try:
        text = llm.chat_json(
            "你是检索查询改写器。把用户问题改写成2到3个不同的检索短语，"
            "用于从教材里找答案：包含原问题、同义改写、关键概念扩展。"
            '只输出JSON：{"queries":["改写1","改写2","改写3"]}。不要解释。',
            question[:500],
            max_tokens=300,
        )
        queries = text.get("queries")
        if not isinstance(queries, list):
            return []
        cleaned = [q.strip() for q in queries if isinstance(q, str) and 1 <= len(q.strip()) <= 120]
        # 去重且最多 3 条，永远把原问题放在首位保证不偏离用户意图
        result = [question.strip()]
        for q in cleaned:
            if q.lower() not in [item.lower() for item in result]:
                result.append(q)
        return result[:3]
    except Exception:
        return []


def multi_recall(chunks: list[dict], question: str, queries: list[str], limit: int = 16) -> list[dict]:
    """多路召回：每个检索式各召回一遍，按累计命中分合并去重。"""
    query_terms, _chunk_score, _ = _base()
    terms_list = [query_terms(q) for q in (queries or [question])]
    scores: dict[int, int] = {}
    for index, chunk in enumerate(chunks):
        score = 0
        for terms in terms_list:
            # 每个检索式命中就加分
            score += _chunk_score(chunk, terms)
        scores[index] = score
    ranked = sorted(range(len(chunks)), key=lambda i: (-scores[i], i))
    relevant = [chunks[i] for i in ranked if scores[i] > 0]
    if not relevant:
        relevant = list(chunks)
    return relevant[:limit]


def rerank(chunks: list[dict], question: str, limit: int = 6) -> tuple[list[dict], bool]:
    """LLM 按相关性重排候选块。返回 (结果, 是否真的重排过)。失败则退化为词频排序。"""
    _, _, retrieve = _base()
    fallback = retrieve(chunks, question)[:limit]
    if not llm.enabled() or len(chunks) <= limit:
        return fallback, False
    try:
        digest = [
            {"id": chunk["id"], "text": chunk["text"][:400]}
            for chunk in chunks
        ]
        text = llm.chat_json(
            "你是资料检索重排器。判断每个片段与用户问题的相关程度，"
            "只返回最相关的片段 id，按相关性从高到低排列。"
            '输出JSON：{"ids":[片段id,...]}。id 必须是给定片段里出现过的整数，不要编造。',
            json.dumps({"question": question, "chunks": digest}, ensure_ascii=False),
            max_tokens=300,
        )
        ids = text.get("ids")
        if not isinstance(ids, list):
            return fallback, False
        valid = {chunk["id"]: chunk for chunk in chunks}
        picked = []
        for value in ids:
            if type(value) is int and value in valid and valid[value] not in picked:
                picked.append(valid[value])
            if len(picked) >= limit:
                break
        if not picked:
            return fallback, False
        return picked, True
    except Exception:
        return fallback, False


def advanced_retrieve(chunks: list[dict], question: str) -> tuple[list[dict], dict]:
    """进阶检索主入口：改写 → 多路召回 → 重排。
    返回 (最终片段, 诊断信息)。诊断信息不进入提示词，仅用于可观测性。"""
    queries = expand_query(question)
    candidates = multi_recall(chunks, question, queries, limit=16)
    final, reranked = rerank(candidates, question, limit=6)
    # 兜底：极端情况下候选为空，退回基础检索
    if not final:
        final = _base()[2](chunks, question)
    return final, {
        "queries": queries or [question],
        "candidates": len(candidates),
        "selected": len(final),
        "reranked": reranked,
        "engine": "advanced" if (queries or reranked) else "basic",
    }
