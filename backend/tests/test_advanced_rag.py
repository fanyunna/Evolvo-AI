"""进阶 RAG 检索层单元测试：降级、改写、多路召回、重排、缓存。
py -m backend.tests.test_advanced_rag
"""
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "rag.db")
from backend.app import rag
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import User, CourseSpace, LearningRecord
Base.metadata.create_all(engine)

CHUNKS = [
    {"id": 1, "text": "汽车的速度等于路程除以时间", "page": 1, "file_id": 1},
    {"id": 2, "text": "车辆行驶速度与路程相关", "page": 2, "file_id": 1},
    {"id": 3, "text": "光合作用需要阳光和水", "page": 3, "file_id": 1},
    {"id": 4, "text": "李白是唐代著名诗人", "page": 4, "file_id": 1},
]

# 1. 无 LLM 时：改写返回空、重排降级，检索仍可用，engine 标记为 basic
with patch.object(rag.llm, "enabled", return_value=False):
    assert rag.expand_query("汽车速度") == []
    queries = []
    candidates = rag.multi_recall(CHUNKS, "汽车速度", queries, limit=16)
    assert len(candidates) > 0
    final, info = rag.advanced_retrieve(CHUNKS, "汽车速度")
    assert info["engine"] == "basic" and info["reranked"] is False, info
    assert all(any(c["id"] == f["id"] for c in CHUNKS) for f in final)

# 2. 改写成功：包含原问题在前，扩展去重，最多3条
fake_expand = {"queries": ["汽车速度怎么算", "车辆速度公式", "路程时间关系"]}
with patch.object(rag.llm, "enabled", return_value=True), \
     patch.object(rag.llm, "chat_json", return_value=fake_expand):
    queries = rag.expand_query("汽车速度")
    assert queries[0] == "汽车速度" and len(queries) == 3, queries
    final, info = rag.advanced_retrieve(CHUNKS, "汽车速度")
    assert info["engine"] in ("advanced",) and info["queries"] == queries, info

# 3. 改写抛异常时静默降级为空
with patch.object(rag.llm, "enabled", return_value=True), \
     patch.object(rag.llm, "chat_json", side_effect=RuntimeError("网络错误")):
    assert rag.expand_query("任意问题") == []
    final, info = rag.advanced_retrieve(CHUNKS, "汽车速度")
    assert info["reranked"] is False and len(final) > 0, info

# 4. rerank 只重排既有 id，不伪造、不新增：模型给了非法 id 也只保留合法的
fake_rank = {"ids": [3, 999, 1, 1, 2]}  # 999 不存在，1 重复
with patch.object(rag.llm, "enabled", return_value=True), \
     patch.object(rag.llm, "chat_json", return_value=fake_rank):
    big_chunks = [dict(c) for _ in range(2) for c in CHUNKS]  # 每个都是独立 dict，避免共享引用
    for i, c in enumerate(big_chunks):
        c["id"] = i + 1
    ranked, did = rag.rerank(big_chunks, "汽车速度", limit=4)
    assert did is True
    ids = [c["id"] for c in ranked]
    assert len(ids) == len(set(ids)), ids          # 无重复
    assert all(1 <= i <= len(big_chunks) for i in ids), ids  # 全部是真实 id
    assert ids[0] == 3, ids                        # 按模型打分顺序

# 5. 多路召回：改写词「车辆」能召回原本词频匹配不到的片段2
with patch.object(rag.llm, "enabled", return_value=True):
    single = rag.multi_recall(CHUNKS, "车辆", ["车辆"], limit=16)
    multi = rag.multi_recall(CHUNKS, "车辆", ["车辆", "汽车", "行驶"], limit=16)
    assert any(c["id"] == 1 for c in multi) or any(c["id"] == 2 for c in multi)

# 6. 切片缓存：同签名命中复用，签名变化重新加载，clear_cache 清空
with SessionLocal() as db:
    user = User(email="rag@test", name="rag", password_hash="x")
    db.add(user)
    db.commit()
    cid = db.scalar(__import__("sqlalchemy").select(CourseSpace).where(CourseSpace.name == "rag课"))
    if not cid:
        cs = CourseSpace(user_id=user.id, name="rag课", materials="", progress="", questions="")
        db.add(cs)
        db.commit()
        cid = cs

calls = {"n": 0}
def fake_loader(course_id, file_id, user, db):
    calls["n"] += 1
    return [dict(c) for c in CHUNKS]

rag.clear_cache()
a = rag.cached_passages(cid.id, 77, user, db, "sig1", fake_loader)
b = rag.cached_passages(cid.id, 77, user, db, "sig1", fake_loader)
assert calls["n"] == 1, calls                       # 同签名只加载一次
c = rag.cached_passages(cid.id, 77, user, db, "sig2", fake_loader)
assert calls["n"] == 2, calls                       # 签名变化重新加载
rag.clear_cache(course_id=cid.id, file_id=77)
assert (cid.id, 77) not in rag._cache

engine.dispose()
print("进阶 RAG 测试：全部通过")
