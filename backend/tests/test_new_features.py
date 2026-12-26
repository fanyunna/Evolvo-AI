"""本轮新增功能端到端回归：今日视图 / 考试 / 周报 / 备份恢复 / 复习记录。

BASE=http://127.0.0.1:8001 py -m backend.tests.test_new_features
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from datetime import date, timedelta

BASE = os.getenv("BASE", "http://127.0.0.1:8001").rstrip("/")
TOKEN = ""


def call(method: str, path: str, data=None):
    headers = {"Content-Type": "application/json"}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(BASE + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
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
    print(f"== 新功能回归 @ {BASE} ==")
    status, data = call("POST", "/api/auth/login", {"email": "demo@evolve.ai", "password": "123456"})
    check(status == 200, "登录")
    TOKEN = data["token"]

    # 今日视图
    status, data = call("GET", "/api/today")
    check(status == 200, "今日视图接口")
    check("tasks" in data and "homeworks" in data and "focus" in data, "聚合了任务/作业/番茄")
    check("counts" in data, "含逾期/今日统计")
    print(f"       今日 {len(data['tasks'])} 任务 / {len(data['homeworks'])} 作业")

    # 考试
    status, data = call("GET", "/api/exams")
    check(status == 200, "考试列表")
    check(data["summary"]["total"] >= 3, f"演示考试 {data['summary']['total']} 场")
    check(data["summary"]["achievement"] in (50, 100) or data["summary"]["scored"] == 2, f"达成率 {data['summary']['achievement']}%")
    before_points = call("GET", "/api/analysis")[1]["points"]

    status, ex = call("POST", "/api/exams", {
        "subject": "测试科目", "title": "回归测试考试",
        "exam_date": (date.today() + timedelta(days=5)).isoformat(), "target_score": 80,
    })
    check(status == 200 and ex["status"] == "upcoming", "新增考试")
    status, ex2 = call("PATCH", f"/api/exams/{ex['id']}", {"actual_score": 85})
    check(status == 200 and ex2["passed"] and ex2["points_earned"] == 15, "填成绩达标 +15 积分")
    after_points = call("GET", "/api/analysis")[1]["points"]
    check(after_points == before_points + 15, f"考试积分回流（{before_points} → {after_points}）")
    status, analysis = call("GET", "/api/analysis")
    check(analysis["exam"]["achievement"] > 0, "分析含考试达成率")
    check(any(b["key"] == "exam" and b["got"] for b in analysis["badges"]), "目标达成者徽章点亮")
    check(all("condition" in b for b in analysis["badges"]), "徽章带条件说明")

    # 周报
    status, data = call("GET", "/api/weekly-report")
    check(status == 200, "周报接口")
    check("highlights" in data and len(data["highlights"]) > 0, f"周报有亮点（{len(data['highlights'])} 条）")
    check(len(data["daily"]) == 7, "周报含 7 天数据")

    # 复习记录
    status, data = call("POST", "/api/review/record", {"total": 10, "known": 6, "fuzzy": 3, "forgot": 1})
    check(status == 200 and data["points_earned"] == 0, "旧汇总接口不发积分，积分由逐词作答产生")

    # 备份导出
    status, backup = call("GET", "/api/backup")
    check(status == 200 and backup["format"] == "evolve-ai-backup", "导出备份")
    check("goals" in backup and "homeworks" in backup and "exams" in backup and "progress_logs" in backup, "备份含全部数据表")
    check(all("plans" in g for g in backup["goals"]), "备份的目标含路线")
    check("password_hash" not in json.dumps(backup), "备份不含密码哈希")
    hw_before = len(backup["homeworks"])

    # 恢复（幂等：同一份导入两次不应重复）
    status, res = call("POST", "/api/restore", {"payload": backup})
    check(status == 200, "导入备份")
    status, res2 = call("POST", "/api/restore", {"payload": backup})
    check(status == 200, "再次导入备份")
    status, after = call("GET", "/api/backup")
    check(len(after["homeworks"]) == hw_before, f"重复导入幂等（作业仍 {hw_before} 项）")

    # 删除测试考试
    call("DELETE", f"/api/exams/{ex['id']}")

    print("== 全部通过 ==")


if __name__ == "__main__":
    run()

