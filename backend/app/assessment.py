"""基线评估：目标澄清阶段用 3 道题判断当前起点。

设计要点：
1. 无大模型时用领域关键词匹配的规则题库出题，保证演示模式可用。
2. 配置 DeepSeek 后由模型针对目标定制出题，输出经过校验，非法回退规则题库。
3. 评分只按答对题数映射到四档起点，规则确定、可解释，不做语义推断。
"""

from __future__ import annotations

import json
import re

from . import llm

# 规则题库：按领域关键词匹配；每题有唯一正确选项与一句解释。
_RULES: dict[str, list[dict]] = {
    "编程": [
        {"question": "在函数式编程里，『纯函数』最重要的特征是？",
         "options": ["不修改外部状态，相同输入总得到相同输出", "运行速度一定比普通函数快", "只能接收一个参数", "必须调用其他函数"],
         "answer": 0, "explanation": "纯函数无副作用且可复现，这是可测试与可并行的前提。"},
        {"question": "版本控制中，用于在不改写历史的前提下合并分支的命令是？",
         "options": ["git reset --hard", "git merge", "git clean -fd", "git checkout -- ."],
         "answer": 1, "explanation": "git merge 保留双方历史；reset --hard 会改写指针并丢弃改动。"},
        {"question": "时间复杂度 O(log n) 最可能出现在哪种操作？",
         "options": ["遍历一维数组", "有序数组二分查找", "冒泡排序", "两层嵌套循环"],
         "answer": 1, "explanation": "二分查找每轮折半，因此是对数级；冒泡与嵌套循环是平方级。"},
    ],
    "数据": [
        {"question": "下面哪一项最能描述『过拟合』？",
         "options": ["训练集表现好但测试集明显变差", "训练集和测试集都很差", "模型完全不学习", "数据量太大导致内存溢出"],
         "answer": 0, "explanation": "过拟合是记住了训练噪声、泛化能力下降。"},
        {"question": "SQL 中用于按字段汇总分组的子句是？",
         "options": ["ORDER BY", "GROUP BY", "WHERE", "LIMIT"],
         "answer": 1, "explanation": "GROUP BY 负责分组，常与聚合函数配合使用。"},
        {"question": "衡量分类模型『查准率』的指标通常指？",
         "options": ["召回率 Recall", "精确率 Precision", "均方误差 MSE", "激活数 Activation"],
         "answer": 1, "explanation": "精确率关注预测为正的样本里有多少真的为正。"},
    ],
    "设计": [
        {"question": "面向对象设计中『开闭原则』指的是？",
         "options": ["对扩展开放、对修改封闭", "所有类都必须继承", "禁止使用接口", "方法越少越好"],
         "answer": 0, "explanation": "通过扩展而非修改来增加功能，降低回归风险。"},
        {"question": "敏捷开发中 Sprint 的典型含义是？",
         "options": ["一次固定周期的可交付迭代", "一次代码评审", "一个数据库事务", "一次上线事故"],
         "answer": 0, "explanation": "Sprint 是时间盒化的迭代，结束时产出可评审的增量。"},
        {"question": "需求文档中『验收标准』主要回答什么问题？",
         "options": ["怎么做", "做到什么程度算完成", "谁来做", "花多少钱"],
         "answer": 1, "explanation": "验收标准给出可验证的完成定义。"},
    ],
}

_GENERIC = [
    {"question": "制定学习计划时，第一步最应该做的是？",
     "options": ["明确目标与验收标准", "立刻把所有任务塞满日历", "先买齐所有工具", "直接开始刷题"],
     "answer": 0, "explanation": "先定清目标与完成标准，计划才有可检验的方向。"},
    {"question": "遇到连续多天没完成时，更合理的做法是？",
     "options": ["彻底放弃重来", "忽略不计", "局部修复排期并降低当日负载", "把截止日全部改成今天"],
     "answer": 2, "explanation": "局部修复保留已完成工作，比整份重排更稳妥。"},
    {"question": "关于『间隔复习』，正确的理解是？",
     "options": ["学完当天复习一次就够了", "按递增间隔多次回顾效果更好", "只在考试前一晚复习", "复习间隔越短越好"],
     "answer": 1, "explanation": "递增间隔的多次回顾更符合遗忘曲线。"},
]

# 起点分档，与前端 BASELINES 四档保持一致。
_LEVELS = [
    (0, "零基础：刚开始接触，需要从核心概念和入门练习开始"),
    (1, "入门：能跟着课程学习，但还缺少体系化练习"),
    (2, "有基础：已经能独立完成小练习，希望系统提升"),
    (3, "进阶：目标明确，主要想补短板或完成综合项目"),
]


def _pick_domain(title: str, detail: str = "") -> str:
    text = f"{title} {detail or ''}".lower()
    if any(k in text for k in ("编程", "代码", "开发", "python", "java", "前端", "后端", "算法", "软件")):
        return "编程"
    if any(k in text for k in ("数据", "分析", "模型", "机器学习", "ai", "统计", "sql", "算法")):
        return "数据"
    if any(k in text for k in ("设计", "产品", "管理", "项目", "论文", "写作", "考试")):
        return "设计"
    return "通用"


def _normalize_questions(value, count: int = 3) -> list[dict] | None:
    if not isinstance(value, list) or len(value) != count:
        return None
    items = []
    for raw in value:
        if not isinstance(raw, dict):
            return None
        question = str(raw.get("question", "")).strip()
        options = raw.get("options")
        answer = raw.get("answer")
        if not question or not isinstance(options, list) or len(options) != 4:
            return None
        options = [str(o).strip() for o in options]
        if not all(options) or type(answer) is not int or not (0 <= answer <= 3):
            return None
        items.append({"question": question[:300], "options": options,
                      "answer": answer, "explanation": str(raw.get("explanation", "")).strip()[:300]})
    return items


def _rule_questions(title: str, detail: str = "") -> tuple[list[dict], str]:
    domain = _pick_domain(title, detail)
    bank = _RULES.get(domain, _GENERIC)
    if domain == "通用":
        bank = _GENERIC
    return [dict(q) for q in bank[:3]], domain


def start_assessment(title: str, detail: str = "") -> dict:
    """出 3 道基线题；有大模型则定制出题，失败回退规则题库。"""
    questions, domain = _rule_questions(title, detail)
    source = "rule-based"
    if llm.enabled():
        try:
            data = llm.chat_json(
                "你是学习诊断出题老师。只依据用户给出的目标领域出3道基础概念选择题，"
                "难度由浅入深，每题4个选项且仅1个正确答案。返回JSON："
                '{"questions":[{"question":"题干","options":["A","B","C","D"],"answer":0,"explanation":"一句话解释"}]}。'
                "不要涉及目标之外的专业知识，不要输出答案之外的多余字段。",
                f"目标：{title}\n背景：{detail or '无'}", max_tokens=1200,
            )
            custom = _normalize_questions(data.get("questions"))
            if custom:
                questions, source = custom, "deepseek"
        except Exception:  # noqa: BLE001 - 任何模型异常都回退规则题库
            pass
    return {"questions": questions, "domain": domain, "engine": source, "count": len(questions)}


def score_assessment(answers: list) -> dict:
    """按答对题数映射起点，返回可解释的建议。"""
    if not isinstance(answers, list) or len(answers) != 3 or any(type(a) is not int or not (0 <= a <= 3) for a in answers):
        raise ValueError("answers 必须是长度为 3、取值为 0-3 的整数数组")
    # 答案正确性由调用方传入的 questions 比对，这里只接收每题对错标记。
    correct = sum(1 for a in answers if a == 1)
    level = min(3, correct)
    text = _LEVELS[level][1]
    return {
        "correct": correct,
        "total": len(answers),
        "accuracy": round(correct / len(answers), 2),
        "level": level,
        "baseline": text,
        "note": f"答对 {correct}/{len(answers)} 题。{text}。可在下一步手动微调。",
    }


def score_with_questions(questions: list[dict], answers: list[int]) -> dict:
    """对照题目答案评分，返回起点建议。answers 为每题所选选项索引。"""
    if not isinstance(answers, list) or len(answers) != len(questions) or any(type(a) is not int for a in answers):
        raise ValueError("作答数量与题目数量不一致")
    correct = sum(1 for q, a in zip(questions, answers) if a == q["answer"])
    level = min(3, correct)
    return {
        "correct": correct,
        "total": len(questions),
        "accuracy": round(correct / len(questions), 2),
        "level": level,
        "baseline": _LEVELS[level][1],
        "note": f"基线小测答对 {correct}/{len(questions)} 题，建议起点：{_LEVELS[level][1]}",
    }
