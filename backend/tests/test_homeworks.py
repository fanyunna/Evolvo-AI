"""作业分类模块端到端回归：登录 / 列表 / 新增 / 状态流转 / 积分回流 / 删除。

运行前需先在 BASE 端口启动服务（默认 8001）：
    BASE=http://127.0.0.1:8001 py -m backend.tests.test_homeworks
"""
from __future__ import annotations

import os
import urllib.error
import urllib.request

BASE = os.getenv("BASE", "http://127.0.0.1:8001").rstrip("/")
TOKEN = ""


def call(method: str, path: str, data=None):
    body = None
    headers = {"Content-Type": "application/json"}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    if data is not None:
        import json
        body = json.dumps(data).encode()
    req = urllib.request.Request(BASE + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            text = r.read().decode()
            return r.status, (json_loads(text) if text else None)
    except urllib.error.HTTPError as e:
        return e.code, json_loads(e.read().decode())


def json_loads(text):
    import json
    try:
        return json.loads(text)
    except Exception:
        return text


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print("  ok -", msg)


def run():
    global TOKEN
    print(f"== 作业分类接口回归 @ {BASE} ==")

    status, data = call("POST", "/api/auth/login", {"email": "demo@evolve.ai", "password": "123456"})
    check(status == 200, "登录")
    TOKEN = data["token"]

    status, data = call("GET", "/api/homeworks")
    check(status == 200, "作业列表接口")
    check(data["summary"]["total"] >= 5, f"演示作业已生成（{data['summary']['total']} 项）")
    check(len(data["courses"]) >= 3, f"按科目分组（{len(data['courses'])} 个科目）")
    check(data["summary"]["overdue"] >= 1, f"逾期统计（{data['summary']['overdue']} 项）")
    before_points = call("GET", "/api/analysis")[1]["points"]

    status, created = call("POST", "/api/homeworks", {
        "course": "测试科目", "title": "回归测试作业",
        "detail": "临时创建用于验证", "due_date": "2026-12-01", "priority": "high",
    })
    check(status == 200 and created["title"] == "回归测试作业", "新增作业")

    hw_id = created["id"]
    status, data = call("PATCH", f"/api/homeworks/{hw_id}", {"status": "doing"})
    check(status == 200 and data["status"] == "doing", "状态切到进行中")

    status, data = call("PATCH", f"/api/homeworks/{hw_id}", {"status": "done"})
    check(status == 200 and data["status"] == "done" and data["points_earned"] == 10, "标记完成 +10 积分")

    after_points = call("GET", "/api/analysis")[1]["points"]
    check(after_points == before_points + 10, f"积分回流成长分析（{before_points} → {after_points}）")

    status, data = call("GET", "/api/homeworks")
    check(any(c["course"] == "测试科目" for c in data["courses"]), "新科目出现在分组统计")

    status, data = call("DELETE", f"/api/homeworks/{hw_id}")
    check(status == 200 and data["ok"], "删除作业")

    status, data = call("PATCH", "/api/homeworks/999999", {"status": "done"})
    check(status == 404, "越权/不存在作业返回 404")

    print("== 全部通过 ==")


if __name__ == "__main__":
    run()
