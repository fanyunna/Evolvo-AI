"""接口冒烟测试（无第三方依赖，直接用标准库）。

用法：
    python -m backend.tests.test_api            # 需先启动服务（默认端口 8001）
    BASE=http://127.0.0.1:9000 python -m backend.tests.test_api   # 服务在其它端口时

注意：本项目默认端口为 8001（与 run.py / 启动网站.bat 一致）。
若启动时用 EVOLVE_PORT 改了端口，测试也需显式传 BASE，
否则会打到别的程序上，出现注册/路线为空等莫名其妙的失败。
"""

from __future__ import annotations

import json
import os
import random
import string
import sys
import urllib.error
import urllib.request
from datetime import date, timedelta

BASE = os.getenv("BASE", "http://127.0.0.1:8001")

passed = 0
failed = 0
results: list[tuple[bool, str, str]] = []


def call(method: str, path: str, body=None, token: str | None = None):
    url = BASE + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw


def check(name: str, cond: bool, detail: str = "") -> None:
    global passed, failed
    if cond:
        passed += 1
        results.append((True, name, detail))
    else:
        failed += 1
        results.append((False, name, detail))


def rand_email() -> str:
    return "u" + "".join(random.choices(string.ascii_lowercase + string.digits, k=8)) + "@test.local"


def main() -> int:
    status, body = call("GET", "/api/health")
    check("TC00 服务健康检查", status == 200 and body.get("status") == "ok", f"{status}")

    # ---- 注册与登录 ----
    email = rand_email()
    status, body = call("POST", "/api/auth/register", {"email": email, "password": "123456", "name": "测试同学"})
    check("TC01 正常注册", status == 200 and "token" in (body or {}), f"{status}")
    token = (body or {}).get("token", "")

    status, _ = call("POST", "/api/auth/register", {"email": email, "password": "123456", "name": "重复"})
    check("TC02 重复邮箱注册被拒绝", status == 409, f"{status}")

    status, _ = call("POST", "/api/auth/register", {"email": "bad-email", "password": "123456", "name": "x"})
    check("TC03 非法邮箱被拒绝", status == 400, f"{status}")

    status, _ = call("POST", "/api/auth/login", {"email": email, "password": "wrong"})
    check("TC04 错误密码登录失败", status == 401, f"{status}")

    status, body = call("GET", "/api/auth/me", token=token)
    check("TC05 携带令牌获取个人信息", status == 200 and body.get("email") == email, f"{status}")

    status, _ = call("GET", "/api/auth/me")
    check("TC06 无令牌访问被拒绝", status == 401, f"{status}")

    # ---- 画像 ----
    status, body = call("PUT", "/api/profile", {
        "school": "浙江工商大学", "major": "计算机科学与技术", "grade": "大三",
        "skills": ["Python", "SQL"], "interests": ["AI"], "weekly_hours": 10,
    }, token=token)
    check("TC07 更新个人画像", status == 200 and body.get("weekly_hours") == 10, f"{status}")
    status, body = call("PATCH", "/api/profile", {"major": "人工智能", "skills": ["Machine Learning"]}, token=token)
    check("TC07a 修改专业和技能", status == 200 and body["major"] == "人工智能", f"{status}")
    status, body = call("PATCH", "/api/profile", {"grade": "大四"}, token=token)
    check("TC07b 仅改年级保留其他页保存的新值", status == 200 and body["grade"] == "大四"
          and body["major"] == "人工智能" and body["skills"] == ["Machine Learning"]
          and body["weekly_hours"] == 10, f"{status}")

    status, fact = call("POST", "/api/profile/facts",
                        {"key": "能力短板", "value": "缺少工程经验", "source": "AI 推断", "confirmed": False},
                        token=token)
    check("TC08 新增画像事实", status == 200 and fact.get("confirmed") is False, f"{status}")
    fid = fact.get("id")

    status, body = call("PATCH", f"/api/profile/facts/{fid}", {"confirmed": True}, token=token)
    check("TC09 确认画像事实", status == 200 and body.get("confirmed") is True, f"{status}")

    # ---- 目标 ----
    past = (date.today() - timedelta(days=1)).isoformat()
    status, _ = call("POST", "/api/goals", {"title": "测试过期目标", "detail": "", "deadline": past}, token=token)
    check("TC10 过期期限的目标被拒绝", status == 400, f"{status}")

    deadline = (date.today() + timedelta(days=50)).isoformat()
    status, goal = call("POST", "/api/goals",
                        {"title": "两个月内掌握 AI 应用开发并完成一个项目", "detail": "希望部署上线", "deadline": deadline},
                        token=token)
    check("TC11 创建目标并返回可行性分析",
          status == 200 and goal.get("analysis", {}).get("feasibility", 0) > 0, f"{status}")
    gid = goal.get("id")

    # ---- 路线 ----
    status, plan = call("POST", f"/api/goals/{gid}/plan", token=token)
    ms = (plan or {}).get("milestones", [])
    tasks = [t for m in ms for t in m.get("tasks", [])]
    check("TC12 生成成长路线（4 阶段 12 任务）",
          status == 200 and len(ms) == 4 and len(tasks) == 12, f"{status} / {len(ms)} 阶段 {len(tasks)} 任务")

    status, _ = call("POST", f"/api/goals/{gid}/plan", token=token)
    check("TC13 重复生成路线被拒绝", status == 409, f"{status}")

    status, plan = call("GET", f"/api/goals/{gid}/plan", token=token)
    check("TC14 读取路线版本号为 1", status == 200 and plan.get("version") == 1, f"{status}")

    # ---- 任务 ----
    tid = tasks[0]["id"]
    status, t = call("PATCH", f"/api/tasks/{tid}", {"status": "doing"}, token=token)
    check("TC15 任务状态更新为进行中", status == 200 and t.get("status") == "doing", f"{status}")

    status, _ = call("POST", f"/api/tasks/{tid}/submit", {"content": "太短", "file_name": ""}, token=token)
    check("TC16 过短的成果说明被拒绝", status == 400, f"{status}")

    long_text = "完成了本项任务，产出了可检查的成果，逐条对照完成标准做了自查，并记录了遇到的问题与解决过程。" * 3
    status, t = call("POST", f"/api/tasks/{tid}/submit",
                     {"content": long_text, "file_name": "notes.md"}, token=token)
    score = ((t or {}).get("evaluation") or {}).get("score", -1)
    check("TC17 提交成果并生成 AI 评价", status == 200 and score >= 0 and t.get("status") == "done", f"{status} / {score} 分")

    # ---- 计划调整 ----
    status, sug = call("GET", f"/api/goals/{gid}/plan/suggestions", token=token)
    check("TC18 获取计划调整建议", status == 200 and len(sug.get("items", [])) >= 1, f"{status}")

    keys = [i["key"] for i in sug.get("items", []) if i["key"] != "none"]
    status, preview = call("POST", f"/api/goals/{gid}/plan/preview",
                           {"keys": keys, "expected_version": 1}, token=token)
    check("TC18a 预览返回确认标识", status == 200 and preview.get("preview_token"), f"{status}")
    status, plan = call("POST", f"/api/goals/{gid}/plan/adjust", {
        "keys": preview["selected_keys"], "expected_version": preview["current_version"],
        "preview_token": preview["preview_token"],
    }, token=token)
    check("TC19 应用调整后版本号递增", status == 200 and plan.get("version") == 2, f"{status}")

    status, plan = call("GET", f"/api/goals/{gid}/plan", token=token)
    still_done = any(t["status"] == "done" for m in plan.get("milestones", []) for t in m.get("tasks", []))
    check("TC20 调整后已完成任务仍被保留", still_done, "")

    # ---- 分析 ----
    status, ana = call("GET", f"/api/analysis?goal_id={gid}", token=token)
    check("TC21 成长分析看板可用",
          status == 200 and ana.get("summary", {}).get("total") == 12 and len(ana.get("abilities", [])) == 6,
          f"{status}")

    # ---- 越权 ----
    other = rand_email()
    status, body = call("POST", "/api/auth/register", {"email": other, "password": "123456", "name": "另一个用户"})
    token_b = (body or {}).get("token", "")
    status, _ = call("GET", f"/api/goals/{gid}/plan", token=token_b)
    check("TC22 越权访问他人目标被拒绝", status == 404, f"{status}")

    status, body = call("GET", "/api/goals", token=token_b)
    check("TC23 他人目标列表为空（数据隔离）", status == 200 and body == [], f"{status}")

    # ---- 输出 ----
    print()
    for ok, name, detail in results:
        mark = "PASS" if ok else "FAIL"
        print(f"[{mark}] {name}" + (f"   ({detail})" if detail else ""))
    print(f"\n合计 {passed + failed} 条用例：通过 {passed}，失败 {failed}")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
