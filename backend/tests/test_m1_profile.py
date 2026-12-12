"""M1 用户与个人认知中心回归：注册登录 / 画像更新 / 画像事实 CRUD / AI 画像事实提取 / 数据隔离。

运行前需先在 BASE 端口启动服务（默认 8001）：
    BASE=http://127.0.0.1:8001 py -m backend.tests.test_m1_profile
"""
from __future__ import annotations

import json
import os
import random
import string
import urllib.error
import urllib.request

BASE = os.getenv("BASE", "http://127.0.0.1:8001").rstrip("/")
TOKEN = ""


def call(method: str, path: str, data=None, token: str | None = None):
    headers = {"Content-Type": "application/json"}
    auth = token if token is not None else TOKEN
    if auth:
        headers["Authorization"] = f"Bearer {auth}"
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(BASE + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            text = r.read().decode()
            return r.status, (json.loads(text) if text else None)
    except urllib.error.HTTPError as e:
        return e.code, json_loads(e.read().decode())


def json_loads(text):
    try:
        return json.loads(text)
    except Exception:
        return text


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print("  ok -", msg)


def rand_email() -> str:
    return "m1" + "".join(random.choices(string.ascii_lowercase + string.digits, k=8)) + "@test.local"


def run():
    global TOKEN
    print(f"== M1 用户与个人认知中心回归 @ {BASE} ==")

    # ---- 注册与登录 ----
    email = rand_email()
    status, data = call("POST", "/api/auth/register", {"email": email, "password": "123456", "name": "M1测试"})
    check(status == 200 and "token" in data, "注册新账号返回令牌")
    TOKEN = data["token"]

    status, data = call("POST", "/api/auth/login", {"email": email, "password": "wrong"})
    check(status == 401, "错误密码登录被拒绝")

    status, data = call("POST", "/api/auth/login", {"email": email, "password": "123456"})
    check(status == 200, "正确密码登录成功")

    status, data = call("GET", "/api/auth/me")
    check(status == 200 and data["email"] == email, "获取当前用户信息")
    check(data["profile"]["facts"] == [], "新账号画像事实为空")

    # ---- 画像更新 ----
    status, data = call("PUT", "/api/profile", {
        "school": "浙江工商大学", "major": "计算机科学与技术", "grade": "大三",
        "skills": ["Python", "SQL"], "interests": ["AI"], "weekly_hours": 10,
    })
    check(status == 200 and data["weekly_hours"] == 10, "更新个人画像")
    check(data["skills"] == ["Python", "SQL"], "技能标签按数组返回")

    # ---- AI 画像事实提取：分类正确性 ----
    cases = [
        ("我每周大概有10个小时可以学习，主要想学AI应用开发", "时间约束"),
        ("我还不会Docker，也没做过部署", "能力短板"),
        ("我掌握了Python和Java，学过数据结构", "已掌握技能"),
        ("打算考研，目标方向是人工智能", "成长方向"),
        ("我是计算机科学与技术专业大三学生", "专业背景"),
        ("最近在忙课程设计", "补充说明"),
    ]
    for text, expect_key in cases:
        status, data = call("POST", "/api/profile/facts/extract", {"text": text})
        check(status == 200 and data["key"] == expect_key, f"AI 提取分类「{expect_key}」（{text[:12]}…）")
        check(data["confirmed"] is False, "提取事实默认为待确认")
        check(data["source"] == "AI 提取", "提取事实来源标记为「AI 提取」")
        check(isinstance(data.get("confidence"), int), "返回分类置信度")

    # 空文本被拒绝
    status, _ = call("POST", "/api/profile/facts/extract", {"text": ""})
    check(status == 422, "过短输入被参数校验拒绝")

    # ---- 画像事实 CRUD ----
    status, fact = call("POST", "/api/profile/facts", {
        "key": "能力短板", "value": "缺少工程经验", "source": "对话采集", "confirmed": False,
    })
    check(status == 200 and fact["confirmed"] is False, "新增画像事实（待确认）")
    fid = fact["id"]

    status, fact = call("PATCH", f"/api/profile/facts/{fid}", {"confirmed": True})
    check(status == 200 and fact["confirmed"] is True, "确认画像事实")

    status, fact = call("PATCH", f"/api/profile/facts/{fid}", {"value": "缺少工程化与部署经验"})
    check(status == 200 and fact["value"] == "缺少工程化与部署经验", "修改画像事实内容")

    status, data = call("GET", "/api/profile")
    check(status == 200 and any(f["id"] == fid for f in data["facts"]), "画像接口返回全部事实")

    status, data = call("DELETE", f"/api/profile/facts/{fid}")
    check(status == 200 and data["ok"], "删除画像事实")

    # ---- 数据隔离：他人画像事实不可见、不可改 ----
    other = rand_email()
    status, data = call("POST", "/api/auth/register", {"email": other, "password": "123456", "name": "另一个人"})
    token_b = data["token"]
    status, mine = call("POST", "/api/profile/facts", {
        "key": "时间约束", "value": "每周 5 小时", "source": "对话采集", "confirmed": True,
    }, token=TOKEN)
    status, _ = call("GET", "/api/profile", token=token_b)
    status, _ = call("PATCH", f"/api/profile/facts/{mine['id']}", {"confirmed": False}, token=token_b)
    check(status == 404, "他人画像事实不可修改（404）")
    status, _ = call("DELETE", f"/api/profile/facts/{mine['id']}", token=token_b)
    check(status == 404, "他人画像事实不可删除（404）")

    print("== 全部通过 ==")


if __name__ == "__main__":
    run()
