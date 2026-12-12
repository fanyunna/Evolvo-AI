"""规则引擎 + 大模型双模式：目标分析 / 路线生成 / 成果评价 / 计划调整 / 画像事实提取。

设计要点：
1. 五个主函数的签名与返回结构保持不变，业务层（api.py / m1_profile.py）无需改动。
2. 每个函数先用规则算出「结构性结果」（日期、数量、合法性），再让大模型在这些
   骨架上生成更自然的文案与判断；模型输出经过严格校验，非法即回退规则结果。
3. 未配置 DEEPSEEK_API_KEY 或调用失败时，全部自动降级为纯规则引擎，行为与 v2 一致。
4. 所有输出都带 engine 标记，前端据此显示「演示模式 / 实时模式」。

配置见 backend/app/llm.py 与 backend/.env.example。
"""

from __future__ import annotations

import copy
import json
import re
from datetime import date, timedelta

from . import llm

ENGINE = "rule-based"
NOTE = "演示模式：以下结论由本地规则引擎生成，接入大模型 API 后可替换为真实推理。"


def engine_name() -> str:
    """当前实际生效的引擎名。"""
    return llm.ENGINE_NAME if llm.enabled() else ENGINE


def note() -> str:
    return llm.LLM_NOTE if llm.enabled() else NOTE


def _safe_int(value, lo: int, hi: int, default: int) -> int:
    try:
        return max(lo, min(hi, int(value)))
    except (TypeError, ValueError):
        return default


def _valid_str_list(value, minimum: int = 1, maximum: int = 8, limit: int = 300) -> list[str] | None:
    if not isinstance(value, list):
        return None
    items = [x.strip()[:limit] for x in value if isinstance(x, str) and x.strip()]
    if len(items) < minimum:
        return None
    return items[:maximum]


TRACKS: dict[str, list[dict]] = {
    "ai": [
        {
            "title": "基础盘点与工程基线",
            "desc": "确认起点能力，补齐可复用的工程基础",
            "tasks": [
                {"title": "梳理现有能力，形成能力清单", "hours": 3,
                 "criteria": ["列出 3 项以上已掌握技能", "说明每项熟练程度与最近使用场景", "标注 2 项明显短板"]},
                {"title": "打通 Python 工程与 Git 协作基线", "hours": 4,
                 "criteria": ["能创建并运行一个模块化项目", "完成一次规范的提交记录", "README 写清运行方式"]},
                {"title": "理解 HTTP 与接口调用", "hours": 3,
                 "criteria": ["说明 GET 与 POST 的差别", "成功调用一次公开 API", "记录一次错误码排查过程"]},
            ],
        },
        {
            "title": "大模型应用核心能力",
            "desc": "从会用到能控：提示词、结构化输出、接口封装",
            "tasks": [
                {"title": "Prompt 工程与结构化输出", "hours": 5,
                 "criteria": ["设计 1 套系统提示词", "要求模型输出 JSON 并成功解析", "设计 1 个失败重试策略"]},
                {"title": "调用大模型 API 完成一次对话", "hours": 4,
                 "criteria": ["成功调用接口并获得回复", "处理超时与异常", "记录一次成本估算"]},
                {"title": "用 FastAPI 暴露一个可用接口", "hours": 5,
                 "criteria": ["启动服务并通过文档页验证", "实现 1 个 POST 接口", "包含参数校验与错误返回"]},
            ],
        },
        {
            "title": "项目实战：跑通一条链路",
            "desc": "用一个真实小项目把零散能力串起来",
            "tasks": [
                {"title": "完成需求梳理与数据模型设计", "hours": 5,
                 "criteria": ["输出 5 条以上用户故事", "画出实体关系图并说明关系", "确定接口清单"]},
                {"title": "实现核心闭环链路", "hours": 8,
                 "criteria": ["打通从输入到输出的主链路", "数据可以持久化保存", "异常路径有明确提示"]},
                {"title": "完成前端页面并联调", "hours": 8,
                 "criteria": ["至少 3 个页面可交互", "前后端联调通过", "窄屏下可正常显示"]},
            ],
        },
        {
            "title": "成果打磨与交付",
            "desc": "把「能跑」变成「能展示、能讲清楚」",
            "tasks": [
                {"title": "补充测试与异常处理", "hours": 5,
                 "criteria": ["覆盖 8 条以上测试用例", "关键异常有兜底方案", "记录一次缺陷修复过程"]},
                {"title": "部署上线并可外部访问", "hours": 4,
                 "criteria": ["提供可访问链接", "敏感配置改为环境变量", "写出部署说明"]},
                {"title": "整理成果与演示材料", "hours": 4,
                 "criteria": ["3 分钟能讲清问题与方案", "准备可演示的脚本", "整理项目文档"]},
            ],
        },
    ],
    "general": [
        {
            "title": "现状与差距盘点",
            "desc": "先弄清起点，再谈计划",
            "tasks": [
                {"title": "盘点当前基础与已有积累", "hours": 3,
                 "criteria": ["列出 3 项已有基础", "说明熟练程度", "标注 2 项短板"]},
                {"title": "盘点可投入的时间与资源", "hours": 2,
                 "criteria": ["估算每周可投入小时数", "列出可用资料或课程", "标出不可用时间段"]},
                {"title": "确定可衡量的成功标准", "hours": 2,
                 "criteria": ["写出 1 条可验证的完成标准", "说明如何证明做到了", "给出截止时间"]},
            ],
        },
        {
            "title": "建立核心能力",
            "desc": "把大目标拆成可练习的能力块",
            "tasks": [
                {"title": "拆解目标所需的关键能力", "hours": 3,
                 "criteria": ["拆出 4 项以上能力块", "排出优先级", "对应到具体练习方式"]},
                {"title": "完成第一轮系统学习", "hours": 8,
                 "criteria": ["完成 1 份完整学习笔记", "能复述核心概念", "记录 3 个疑问并解决"]},
                {"title": "做一次小规模验证", "hours": 4,
                 "criteria": ["产出一个最小可用成果", "找 1 人给出反馈", "根据反馈改一版"]},
            ],
        },
        {
            "title": "实践产出",
            "desc": "把能力变成可以被看到的成果",
            "tasks": [
                {"title": "完成一个可展示的产出", "hours": 10,
                 "criteria": ["产出可被他人查看", "达到预设成功标准", "有清晰使用说明"]},
                {"title": "收集反馈并迭代", "hours": 4,
                 "criteria": ["收集 3 条以上反馈", "筛选出 1 条优先改进项", "完成一次改进"]},
                {"title": "补足最薄弱的一环", "hours": 5,
                 "criteria": ["定位最薄弱能力", "针对性练习 3 次", "对比前后差异"]},
            ],
        },
        {
            "title": "收尾与呈现",
            "desc": "沉淀成果，形成下一次的起点",
            "tasks": [
                {"title": "整理成果与材料", "hours": 4,
                 "criteria": ["成果集中归档", "写出 1 页总结", "准备 3 分钟讲述"]},
                {"title": "复盘目标完成情况", "hours": 2,
                 "criteria": ["对照成功标准逐条判定", "写出 2 条有效做法", "写出 2 条失败原因"]},
                {"title": "制定下一阶段计划", "hours": 2,
                 "criteria": ["确定下一个目标", "给出 4 周任务", "标注需要的外部支持"]},
            ],
        },
    ],
}

_NEED_PATTERNS = [
    (r"AI|人工智能|大模型|机器学习|算法", 90),
    (r"考研|考证|雅思|托福", 120),
    (r"项目|竞赛|作品", 70),
    (r"实习|求职|简历", 60),
]


def pick_track(title: str, detail: str = "") -> str:
    text = f"{title} {detail}"
    return "ai" if re.search(r"AI|人工智能|大模型|机器学习|算法|开发|编程|程序", text, re.I) else "general"


def _need_hours(title: str) -> int:
    for pattern, hours in _NEED_PATTERNS:
        if re.search(pattern, title, re.I):
            return hours
    return 60


# --------------------------------------------------------------------------- #
# 规则版：保留 v2 全部确定性算法
# --------------------------------------------------------------------------- #
def _analyze_goal_rule(
    *, title: str, detail: str, deadline: date, weekly_hours: int, skill_count: int, fact_count: int
) -> dict:
    today = date.today()
    days = max(1, (deadline - today).days)
    capacity = round(days / 7 * max(1, weekly_hours))
    need = _need_hours(title)
    feasibility = max(18, min(96, round(capacity / need * 78)))

    vague = len(re.sub(r"\s", "", title)) < 8
    gaps: list[str] = []
    if fact_count == 0:
        gaps.append("个人画像尚未建立，AI 无法判断你的起点，建议先完成 AI 认知中心。")
    if skill_count == 0:
        gaps.append("未记录任何已掌握技能，计划可能从过低或过高处起步。")
    if capacity < need:
        gaps.append(f"按每周 {weekly_hours} 小时估算，总可投入约 {capacity} 小时，低于达成该目标通常需要的 {need} 小时。")
    else:
        gaps.append(f"总可投入约 {capacity} 小时，基本覆盖达成该目标所需的 {need} 小时，节奏可控。")
    if vague:
        gaps.append("目标描述偏笼统，缺少可验证的完成标准，建议补充「做出什么算完成」。")
    if days < 14:
        gaps.append("期限不足两周，只能聚焦最小闭环，无法覆盖完整学习路线。")

    suggestions = [
        "把目标转化为一条可验证的完成标准，例如「能独立跑通一条从输入到输出的完整链路」。",
        "按 2 周一个阶段拆分，每阶段结束提交一次成果，避免最后集中赶工。"
        if days > 45 else "周期较短，建议只保留 2 个阶段，砍掉非必要任务。",
        "将目标范围收缩 30%，或把每周投入提高到 "
        f"{max(1, round(need / max(1, days / 7)))} 小时。"
        if capacity < need else "保持当前投入节奏，每两周做一次回顾。",
    ]
    return {
        "feasibility": feasibility,
        "capacity": capacity,
        "need": need,
        "days": days,
        "gaps": gaps,
        "suggestions": suggestions,
        "engine": ENGINE,
        "note": NOTE,
    }


def _build_plan_blueprint_rule(track: str, start: date, deadline: date) -> list[dict]:
    phases = TRACKS.get(track, TRACKS["general"])
    total_days = max(14, (deadline - start).days)
    seg = total_days // len(phases)
    out: list[dict] = []
    for i, phase in enumerate(phases):
        s = start + timedelta(days=seg * i)
        e = start + timedelta(days=min(total_days, seg * (i + 1) - 1))
        out.append({
            "title": phase["title"],
            "description": phase["desc"],
            "start_date": s,
            "end_date": e,
            "tasks": [
                {
                    "title": t["title"],
                    "description": f"围绕「{phase['title']}」推进的具体动作，完成后应能拿出可检查的产出。",
                    "criteria": list(t["criteria"]),
                    "est_hours": t["hours"],
                    "due_date": e,
                }
                for t in phase["tasks"]
            ],
        })
    return out


def _evaluate_submission_rule(criteria: list[str], content: str, file_name: str = "") -> dict:
    text_len = len(re.sub(r"\s+", "", content or ""))
    effective = text_len + (90 if file_name else 0)
    results = []
    for i, item in enumerate(criteria):
        need = 110 + i * 75
        results.append({"criterion": item, "passed": effective >= need})
    passed = sum(1 for r in results if r["passed"])
    score = round(passed / max(1, len(results)) * 100)
    if passed == len(results) and effective > 420:
        score = min(100, score + 4)

    advice = [f"未覆盖：{r['criterion']}" for r in results if not r["passed"]]
    if not advice:
        advice.append("已完成标准逐条达成，建议把这次产出整理进项目经历或作品集。")
    advice.append(
        "下一步可以把这个成果作为下一阶段任务的输入，避免重复劳动。" if score >= 80
        else "建议补充具体过程、数据或截图说明，再提交一次以获得更准确的评价。"
    )
    return {"score": score, "results": results, "advice": advice, "engine": ENGINE, "note": NOTE}


def _suggest_adjustments_rule(milestones: list[dict], weekly_hours: int) -> list[dict]:
    today = date.today()
    all_tasks = [t for m in milestones for t in m["tasks"]]
    total = len(all_tasks)
    done = sum(1 for t in all_tasks if t["status"] == "done")
    pct = round(done / max(1, total) * 100)
    overdue = [t for t in all_tasks if t["status"] != "done" and str(t["due_date"]) < str(today)]
    scores = [t["score"] for t in all_tasks if t.get("score")]

    out: list[dict] = []
    if overdue:
        out.append({
            "key": "postpone",
            "title": f"顺延 {len(overdue)} 项已过期任务",
            "detail": "把这些任务的截止时间整体后移 14 天，并下调本周任务量，避免计划持续失效。",
        })
    if pct >= 65:
        out.append({
            "key": "accelerate",
            "title": "提前进入下一阶段",
            "detail": f"当前完成率 {pct}%，可以缩短剩余阶段周期，把节省的时间用于成果打磨。",
        })
    idle = [
        m for m in milestones
        if m["start_date"] < today and all(t["status"] == "todo" for t in m["tasks"])
    ]
    if idle:
        out.append({
            "key": "compress",
            "milestone_id": idle[0]["id"],
            "title": f"压缩「{idle[0]['title']}」阶段",
            "detail": "该阶段已开始但没有任何任务启动，建议只保留 2 个核心任务，其余降级为可选。",
        })
    if scores and sum(scores) / len(scores) < 70:
        out.append({
            "key": "split",
            "title": "降低单任务难度",
            "detail": "已有成果评价偏低，建议把任务拆得更细，单次产出更容易达标。",
        })
    if not out:
        out.append({
            "key": "none",
            "title": "暂时不需要调整",
            "detail": "当前进度和计划匹配良好，保持节奏即可。",
        })
    return out


# --------------------------------------------------------------------------- #
# 大模型系统提示词
# --------------------------------------------------------------------------- #
_SYS_ANALYZE = (
    "你是大学生成长助手的分析模块。基于给定的目标与确定性数据，输出 JSON 对象，"
    "字段为 gaps（2-5 条当前差距/风险，具体、不空泛）和 suggestions（2-4 条可执行建议），"
    "以及 feasibility（18-96 的整数，可接受规则给出的参考值）。"
    "只输出 JSON，不要用 Markdown 包裹。语言为中文，语气务实、不制造焦虑。"
)
_SYS_PLAN = (
    "你是学习计划设计模块。基于给定目标与阶段骨架，输出 JSON 对象，字段 phases 为数组，"
    "长度与输入 phases 完全一致。每个元素含 title（阶段名，≤20字）、description（≤80字）、"
    "tasks（数组，长度与该阶段输入 tasks 一致，每项含 title ≤30字 和 criteria 数组，"
    "criteria 条数与输入一致且每条 ≤40字）。"
    "不要输出日期、ID、时长等字段，不要改变数组长度。只输出 JSON。语言为中文。"
)
_SYS_EVAL = (
    "你是成果评价模块。逐条比对完成标准与提交内容，输出 JSON 对象，"
    "字段为 results（数组，长度与输入 criteria 完全一致，每项含 passed 布尔值和 reason 简短理由 ≤60字）、"
    "score（0-100 整数）和 advice（2-4 条具体可执行的改进建议）。"
    "判定要基于内容证据，不要因为文字长就一律通过。只输出 JSON。语言为中文。"
)
_SYS_ADJUST = (
    "你是学习计划调整模块的文案助手。输入是规则引擎已确定的调整动作，"
    "输出 JSON 对象，字段 items 为数组，长度与输入一致，每项只含 title（≤24字）和 detail（≤90字）。"
    "不要输出 key、milestone_id 等字段，不要增减条目。只输出 JSON。语言为中文。"
)
_SYS_CHAT = (
    "你是「Evolve AI」大学生成长助手，语气亲切务实，回答简短（≤150字）。"
    "基于给定的上下文回答学生的问题，不编造数据，涉及分数时强调它只是反馈不是评价。"
    "输出 JSON 对象，字段 answer 为回答文本。只输出 JSON。语言为中文。"
)


# --------------------------------------------------------------------------- #
# 公开函数：规则打底 + 大模型增强 + 严格校验 + 自动降级
# --------------------------------------------------------------------------- #
def analyze_goal(
    *, title: str, detail: str, deadline: date, weekly_hours: int, skill_count: int, fact_count: int
) -> dict:
    result = _analyze_goal_rule(
        title=title, detail=detail, deadline=deadline, weekly_hours=weekly_hours,
        skill_count=skill_count, fact_count=fact_count,
    )
    if not llm.enabled():
        return result
    try:
        payload = {
            "title": title, "detail": detail, "deadline": str(deadline),
            "days": result["days"], "weekly_hours": weekly_hours,
            "capacity": result["capacity"], "need": result["need"],
            "reference_feasibility": result["feasibility"],
            "rule_gaps": result["gaps"],
        }
        data = llm.chat_json(_SYS_ANALYZE, json.dumps(payload, ensure_ascii=False), max_tokens=900)
        gaps = _valid_str_list(data.get("gaps"), 2, 6, 200)
        suggestions = _valid_str_list(data.get("suggestions"), 2, 5, 200)
        if gaps:
            result["gaps"] = gaps
        if suggestions:
            result["suggestions"] = suggestions
        if "feasibility" in data:
            result["feasibility"] = _safe_int(data["feasibility"], 18, 96, result["feasibility"])
        result["engine"] = llm.ENGINE_NAME
        result["note"] = llm.LLM_NOTE
    except Exception:
        pass
    return result


def build_plan_blueprint(
    track: str, start: date, deadline: date, *, goal_title: str = "", goal_detail: str = ""
) -> list[dict]:
    skeleton = _build_plan_blueprint_rule(track, start, deadline)
    if not llm.enabled():
        return skeleton
    try:
        payload = {
            "goal_title": goal_title or "（未提供）",
            "goal_detail": goal_detail or "",
            "phases": [
                {
                    "title": p["title"],
                    "description": p["description"],
                    "tasks": [
                        {"title": t["title"], "criteria": t["criteria"]}
                        for t in p["tasks"]
                    ],
                }
                for p in skeleton
            ],
        }
        data = llm.chat_json(_SYS_PLAN, json.dumps(payload, ensure_ascii=False), max_tokens=1800)
        phases = data.get("phases")
        if not isinstance(phases, list) or len(phases) != len(skeleton):
            return skeleton
        out = copy.deepcopy(skeleton)
        for i, raw in enumerate(phases):
            if not isinstance(raw, dict):
                continue
            if isinstance(raw.get("title"), str) and raw["title"].strip():
                out[i]["title"] = raw["title"].strip()[:120]
            if isinstance(raw.get("description"), str) and raw["description"].strip():
                out[i]["description"] = raw["description"].strip()[:300]
            tasks = raw.get("tasks")
            if not isinstance(tasks, list) or len(tasks) != len(out[i]["tasks"]):
                continue
            for j, rt in enumerate(tasks):
                if not isinstance(rt, dict):
                    continue
                if isinstance(rt.get("title"), str) and rt["title"].strip():
                    out[i]["tasks"][j]["title"] = rt["title"].strip()[:160]
                rc = _valid_str_list(rt.get("criteria"), 1, 6, 160)
                if rc and len(rc) == len(out[i]["tasks"][j]["criteria"]):
                    out[i]["tasks"][j]["criteria"] = rc
        return out
    except Exception:
        return skeleton


def evaluate_submission(criteria: list[str], content: str, file_name: str = "") -> dict:
    result = _evaluate_submission_rule(criteria, content, file_name)
    if not llm.enabled() or not criteria:
        return result
    try:
        payload = {"criteria": criteria, "content": content[:4000], "file_name": file_name}
        data = llm.chat_json(_SYS_EVAL, json.dumps(payload, ensure_ascii=False), max_tokens=1200)
        raw_results = data.get("results")
        if not isinstance(raw_results, list) or len(raw_results) != len(criteria):
            return result
        normalized = []
        for i, criterion in enumerate(criteria):
            item = raw_results[i]
            if not isinstance(item, dict) or not isinstance(item.get("passed"), bool):
                return result
            normalized.append({"criterion": criterion, "passed": item["passed"]})
        reasons = [
            f"{criteria[i]}：{item.get('reason', '')}".strip("：")
            for i, item in enumerate(raw_results)
            if isinstance(item, dict) and isinstance(item.get("reason"), str) and item["reason"].strip()
        ]
        advice = _valid_str_list(data.get("advice"), 1, 5, 300) or result["advice"]
        passed_count = sum(1 for r in normalized if r["passed"])
        score = round(passed_count / len(criteria) * 100)
        score = _safe_int(data.get("score"), 0, 100, score)
        result.update({
            "score": score,
            "results": normalized,
            "advice": advice,
            "reasons": reasons[:6],
            "engine": llm.ENGINE_NAME,
            "note": llm.LLM_NOTE,
        })
    except Exception:
        pass
    return result


def suggest_adjustments(milestones: list[dict], weekly_hours: int) -> list[dict]:
    items = _suggest_adjustments_rule(milestones, weekly_hours)
    if not llm.enabled():
        return items
    try:
        payload = {
            "weekly_hours": weekly_hours,
            "items": [{"key": i["key"], "title": i["title"], "detail": i["detail"]} for i in items],
        }
        data = llm.chat_json(_SYS_ADJUST, json.dumps(payload, ensure_ascii=False), max_tokens=900)
        refined = data.get("items")
        if not isinstance(refined, list) or len(refined) != len(items):
            return items
        out = []
        for i, raw in enumerate(refined):
            item = dict(items[i])
            if isinstance(raw, dict):
                if isinstance(raw.get("title"), str) and raw["title"].strip():
                    item["title"] = raw["title"].strip()[:120]
                if isinstance(raw.get("detail"), str) and raw["detail"].strip():
                    item["detail"] = raw["detail"].strip()[:300]
            out.append(item)
        return out
    except Exception:
        return items


def answer_question(question: str, context: dict) -> tuple[str | None, str]:
    """AI 助手自由问答。返回 (回答, 引擎)；模型不可用时返回 (None, 'rule-based')，
    让前端回退到内置的本地规则回答。"""
    if not llm.enabled():
        return None, ENGINE
    try:
        payload = {"question": question[:500], "context": context}
        data = llm.chat_json(_SYS_CHAT, json.dumps(payload, ensure_ascii=False), max_tokens=600)
        answer = data.get("answer")
        if isinstance(answer, str) and answer.strip():
            return answer.strip()[:800], llm.ENGINE_NAME
    except Exception:
        pass
    return None, ENGINE


# --------------------------------------------------------------------------- #
# 画像事实提取（M1 用户与个人认知中心）
# --------------------------------------------------------------------------- #
# 画像事实的合法分类键，与 seed.py / 前端认知中心的用法保持一致
FACT_KEYS = ("专业背景", "已掌握技能", "时间约束", "能力短板", "成长方向", "补充说明")

# 分类优先级从高到低：先判断更「硬」的事实（时间、短板、方向），再判断技能与背景
_FACT_KEY_PATTERNS: list[tuple[str, str, int]] = [
    (r"时间|小时|每周|周[一二三四五六日天]|晚上|周末|空闲|作息", "时间约束", 72),
    (r"不会|不熟|缺乏|短板|薄弱|没做过|没接触|跟不上", "能力短板", 68),
    (r"考研|考证|求职|实习|秋招|想做|希望|打算|目标|方向|准备|规划", "成长方向", 66),
    (r"会|掌握|学过|熟悉|用过|擅长|技能|能做", "已掌握技能", 70),
    (r"专业|学校|年级|就读|学院|大[一二三四五]", "专业背景", 74),
]


def _extract_profile_fact_rule(text: str) -> dict:
    """规则版画像提取：按关键词分类并清洗文本，输出一条带置信度的画像事实。"""
    clean = re.sub(r"\s+", " ", text or "").strip()[:300]
    key, confidence = "补充说明", 35
    for pattern, k, conf in _FACT_KEY_PATTERNS:
        if re.search(pattern, clean):
            key, confidence = k, conf
            break
    return {
        "key": key,
        "value": clean,
        "source": "AI 提取",
        "confidence": confidence,
        "engine": ENGINE,
        "note": NOTE,
    }


_SYS_EXTRACT = (
    "你是大学生成长助手的画像提取模块。从用户的一句话里提取一条可追溯的画像事实，"
    "输出 JSON 对象，字段为 key（只能是以下之一：专业背景、已掌握技能、时间约束、"
    "能力短板、成长方向、补充说明）、value（≤120字，保留用户原意并去掉寒暄）、"
    "confidence（0-100 整数，表示分类把握）。只输出 JSON。语言为中文。"
)


def extract_profile_fact(text: str) -> dict:
    """把用户的一句话提取为一条画像事实（key / value / 置信度），供认知中心落库。

    结果恒为「待确认」事实的素材：source 为「AI 提取」，confirmed 由业务层置 False，
    用户确认后才参与计划生成。规则结果保证结构合法，大模型只负责更自然的分类与改写。
    """
    result = _extract_profile_fact_rule(text)
    if not llm.enabled():
        return result
    try:
        data = llm.chat_json(_SYS_EXTRACT, json.dumps({"text": text[:500]}, ensure_ascii=False), max_tokens=400)
        key = data.get("key")
        if isinstance(key, str) and key in FACT_KEYS:
            result["key"] = key
        value = data.get("value")
        if isinstance(value, str) and value.strip():
            result["value"] = value.strip()[:300]
        if "confidence" in data:
            result["confidence"] = _safe_int(data["confidence"], 0, 100, result["confidence"])
        result["engine"] = llm.ENGINE_NAME
        result["note"] = llm.LLM_NOTE
    except Exception:
        pass
    return result
