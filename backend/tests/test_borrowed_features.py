"""借鉴功能端到端回归：引用角标 / 调度理由 / Doctor 自检 / 基线评估 / 负荷提示。

BASE=http://127.0.0.1:8001 py -m backend.tests.test_borrowed_features
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request

from backend.app.course_study import with_inline_citations

BASE = os.getenv("BASE", "http://127.0.0.1:8001").rstrip("/")
TOKEN = ""


def call(method: str, path: str, data=None):
    headers = {"Content-Type": "application/json"}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(BASE + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            text = r.read().decode()
            return r.status, (json.loads(text) if text else None)
    except urllib.error.HTTPError as e:
        text = e.read().decode()
        try:
            return e.code, json.loads(text)
        except Exception:
            return e.code, text


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print("  ok -", msg)


def run():
    global TOKEN
    print(f"== 借鉴功能回归 @ {BASE} ==")
    status, data = call("POST", "/api/auth/login", {"email": "demo@evolve.ai", "password": "123456"})
    check(status == 200, "登录")
    TOKEN = data["token"]

    # 1. 引用角标规范化（纯函数）
    print("-- 引用角标规范化 --")
    sources = [{"id": 1}, {"id": 2}]
    check("[1]" in with_inline_citations("结论正确[1]。", sources), "模型已写角标时原样保留")
    out = with_inline_citations("结论正确。", sources)
    check("[1]" in out and "[2]" in out, "模型没写角标时自动追加")
    check(with_inline_citations("回答", []) == "回答", "无出处时不追加")

    # 2. Doctor 自检
    print("-- 系统自检 --")
    status, data = call("GET", "/api/system/doctor")
    check(status == 200, "自检接口可访问")
    names = [c["name"] for c in data["checks"]]
    check("数据库连接" in names and "数据表" in names and "AI 引擎" in names, "核心检查项齐全")
    check(data["summary"]["healthy"], "无致命异常")
    check(not any("sk-" in c.get("detail", "") for c in data["checks"]), "结果不泄露密钥")

    # 3. 基线评估
    print("-- 基线评估 --")
    status, data = call("POST", "/api/assessment/start",
                        {"title": "两个月内掌握 Python 后端开发", "detail": "课程项目需要"})
    check(status == 200, "出题接口可访问")
    check(len(data["questions"]) == 3, "返回 3 道题")
    check(all(len(q["options"]) == 4 and 0 <= q["answer"] <= 3 for q in data["questions"]), "每题 4 选项且答案合法")
    questions = data["questions"]
    answers = [q["answer"] for q in questions]
    status, score = call("POST", "/api/assessment/score", {"questions": questions, "answers": answers})
    check(status == 200, "评分接口可访问")
    check(score["correct"] == 3 and score["level"] == 3, "全对映射为进阶起点")
    check("进阶" in score["baseline"], "起点建议文本正确")
    status, score2 = call("POST", "/api/assessment/score", {"questions": questions, "answers": [0, 0, 0]})
    check(score2["correct"] >= 0 and 0 <= score2["level"] <= 3, "部分作答评分合法")

    # 4. 今日视图：调度理由 + 负荷
    print("-- 今日视图 --")
    status, data = call("GET", "/api/today")
    check(status == 200, "今日接口可访问")
    rows = data["tasks"] + data["homeworks"]
    check(all("reason" in r for r in rows), "每条待办都带调度理由")
    check(all(r["reason"] for r in rows), "调度理由非空")
    check("load" in data and len(data["load"]["daily"]) == 7, "负荷含 7 天数据")
    check(data["load"]["level"] in ("low", "medium", "high"), "负荷等级合法")
    check(bool(data["load"]["tip"]), "负荷提示非空")

    print("\n全部通过")


if __name__ == "__main__":
    run()
