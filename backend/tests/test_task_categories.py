"""任务分类字段端到端测试：计划返回分类 / PATCH 改分类 / 备份保留分类。"""
import os
import urllib.request
import json

BASE = os.getenv("BASE", "http://127.0.0.1:8001")
TOKEN = None


def call(method, path, body=None, auth=True):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + "/api" + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if auth and TOKEN:
        req.add_header("Authorization", "Bearer " + TOKEN)
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read().decode())


def main():
    global TOKEN
    TOKEN = call("POST", "/auth/login", {"email": "demo@evolve.ai", "password": "123456"}, auth=False)["token"]

    goals = call("GET", "/goals")
    assert goals, "没有目标"
    gid = goals[0]["id"]
    plan = call("GET", f"/goals/{gid}/plan")

    tasks = [t for m in plan["milestones"] for t in m["tasks"]]
    assert tasks, "计划里没有任务"
    cats = {t.get("category") for t in tasks}
    assert None not in cats, "有任务缺少 category 字段"
    assert "未分类" not in cats or len(cats) > 1, "演示数据分类没有细化"
    print(f"[1] 计划任务全部带分类：{sorted(cats)}")

    target = tasks[0]
    old = target.get("category")
    updated = call("PATCH", f"/tasks/{target['id']}", {"category": "测试分类"})
    assert updated["category"] == "测试分类", "PATCH 改分类失败"
    print(f"[2] PATCH 改分类成功：{old} -> {updated['category']}")

    call("PATCH", f"/tasks/{target['id']}", {"category": old})

    status = call("PATCH", f"/tasks/{target['id']}", {"status": "doing"})
    assert status["status"] == "doing" and status["category"] == old, "改状态时分类丢失"
    call("PATCH", f"/tasks/{target['id']}", {"status": target["status"]})
    print("[3] 改状态不影响分类：OK")

    backup = call("GET", "/backup")
    dumped = None
    for g in backup["goals"]:
        for p in g.get("plans", []):
            for m in p.get("milestones", []):
                for t in m.get("tasks", []):
                    if t["id"] == target["id"]:
                        dumped = t.get("category")
    assert dumped == old, f"备份分类丢失：{dumped} != {old}"
    print(f"[4] 备份导出保留分类：{dumped}")

    print("全部通过")


if __name__ == "__main__":
    main()
