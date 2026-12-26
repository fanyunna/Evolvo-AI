"""计划调整回归：目标澄清、预览差异、锁定保护、应用、只读调整记录（不支持回退）。"""
import os
import pathlib
import tempfile
from datetime import date, timedelta

from fastapi import HTTPException

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(pathlib.Path(temporary.name) / "plan-adjust.db")
os.environ["DEEPSEEK_API_KEY"] = ""

from backend.app.db import Base, SessionLocal, engine
from backend.app.models import Goal, Milestone, Task, User, UserProfile
from backend.app.schemas import AdjustIn, GoalIn, TaskPatch
from backend.app.api import (
    adjust_plan,
    create_goal,
    generate_plan,
    get_plan,
    patch_task,
    preview_plan_adjustment,
)

Base.metadata.create_all(engine)


def rejected(code, action):
    try:
        action()
    except HTTPException as error:
        assert error.status_code == code, error
    else:
        raise AssertionError("expected rejection")


def confirmation(preview):
    return AdjustIn(keys=preview["selected_keys"], expected_version=preview["current_version"],
                    preview_token=preview["preview_token"])


with SessionLocal() as db:
    user = User(email="plan@test", name="计划测试", password_hash="test")
    db.add(user)
    db.flush()
    db.add(UserProfile(user_id=user.id, weekly_hours=10, skills=["Python"]))
    db.commit()

    goal = create_goal(GoalIn(
        title="两个月内完成一个可展示的 AI 学习项目",
        detail="用于课程结课答辩",
        deadline=date.today() + timedelta(days=50),
        baseline="入门：能跟着课程学习，但还缺少体系化练习",
        motivation="完成课程答辩并写进简历",
        success_criteria="能独立做出前后端作品并完成一次演示",
        constraints="周三、周五晚上没空",
        weekly_hours=12,
    ), user, db)
    assert goal["clarification"]["baseline"].startswith("入门")
    assert db.get(UserProfile, user.id).weekly_hours == 12

    plan_data = generate_plan(goal["id"], user, db)
    tasks = [task for milestone in plan_data["milestones"] for task in milestone["tasks"]]
    done_task, movable_task, locked_task = tasks[0], tasks[1], tasks[2]
    patch_task(done_task["id"], TaskPatch(status="done"), user, db)
    patch_task(movable_task["id"], TaskPatch(status="doing"), user, db)
    patch_task(locked_task["id"], TaskPatch(locked=True), user, db)

    db.get(Task, movable_task["id"]).due_date = date.today() - timedelta(days=3)
    db.get(Task, locked_task["id"]).due_date = date.today() - timedelta(days=4)
    db.commit()

    before = get_plan(goal["id"], user, db)
    preview = preview_plan_adjustment(goal["id"], AdjustIn(keys=["postpone"], expected_version=before["version"]), user, db)
    changed_ids = {change["task_id"] for change in preview["changes"]}
    assert movable_task["id"] in changed_ids
    assert locked_task["id"] not in changed_ids
    assert done_task["id"] not in changed_ids
    assert preview["summary"]["protected_tasks"] >= 2
    assert get_plan(goal["id"], user, db)["version"] == 1

    rejected(409, lambda: preview_plan_adjustment(
        goal["id"], AdjustIn(keys=["postpone"], expected_version=99), user, db,
    ))

    applied = adjust_plan(goal["id"], confirmation(preview), user, db)
    assert applied["version"] == 2
    rejected(409, lambda: adjust_plan(goal["id"], confirmation(preview), user, db))
    after_tasks = {task["id"]: task for milestone in applied["milestones"] for task in milestone["tasks"]}
    assert after_tasks[movable_task["id"]]["due"] > before["milestones"][0]["tasks"][1]["due"]
    assert after_tasks[locked_task["id"]]["due"] == before["milestones"][0]["tasks"][2]["due"]
    assert after_tasks[done_task["id"]]["status"] == "done"

    history = get_plan(goal["id"], user, db)["history"]
    assert history[0]["from"] == 1 and history[0]["to"] == 2
    assert "restorable" not in history[0]
    from backend.app.models import PlanAdjustment
    stored_adjustment = db.query(PlanAdjustment).order_by(PlanAdjustment.id.desc()).first()
    assert stored_adjustment is not None and not stored_adjustment.snapshot

    # 计划只向前调整：不再提供恢复旧版本接口，历史记录仅可读回看。
    assert not hasattr(__import__("backend.app.api", fromlist=["api"]), "restore_plan_version")

    # 两个阶段均已开始且无进展，预览压缩 A。另一会话启动 A 的任务后不能改成压缩 B。
    today = date.today()
    gid = create_goal(GoalIn(title="计划压缩回归", deadline=today + timedelta(days=40)), user, db)["id"]
    original = generate_plan(gid, user, db)
    a, b = original["milestones"][:2]
    for phase in (a, b):
        db.get(Milestone, phase["id"]).start_date = today - timedelta(days=1)
    db.commit()
    request = AdjustIn(keys=["compress"], expected_version=1)
    before = preview_plan_adjustment(gid, request, user, db)
    assert [c["task_id"] for c in before["changes"]] == [a["tasks"][2]["id"]]
    rejected(409, lambda: adjust_plan(gid, request, user, db))  # 旧客户端没有预览标识
    cached = db.get(Task, a["tasks"][0]["id"])
    with SessionLocal() as other:
        patch_task(cached.id, TaskPatch(status="doing"), other.get(User, user.id), other)
    rejected(409, lambda: adjust_plan(gid, confirmation(before), user, db))
    unchanged = get_plan(gid, user, db)
    assert unchanged["version"] == 1 and not unchanged["history"]
    assert sum(len(m["tasks"]) for m in unchanged["milestones"]) == 12
    after = preview_plan_adjustment(gid, request, user, db)
    assert [c["task_id"] for c in after["changes"]] == [b["tasks"][2]["id"]]
    applied = adjust_plan(gid, confirmation(after), user, db)
    remaining = {t["id"] for m in applied["milestones"] for t in m["tasks"]}
    assert remaining == {t["id"] for m in original["milestones"] for t in m["tasks"]} - {b["tasks"][2]["id"]}

    # 短周期、不能整除阶段数、延迟到截止当日以及已经过期的目标。
    for days in (1, 7, 14, 0, -1):
        deadline = today + timedelta(days=days)
        gid = create_goal(GoalIn(title="课程设计作品", deadline=max(deadline, today + timedelta(days=1))), user, db)["id"]
        if days <= 0:
            goal_row = db.get(Goal, gid)
            goal_row.created_at = today - timedelta(days=7)
            goal_row.deadline = deadline
            db.commit()
        if days < 0:
            rejected(400, lambda: generate_plan(gid, user, db))
            rejected(404, lambda: get_plan(gid, user, db))
            continue
        phases = generate_plan(gid, user, db)["milestones"]
        assert len(phases) == 4 and sum(len(m["tasks"]) for m in phases) == 12
        assert phases[0]["start"] == today.isoformat() and phases[-1]["end"] == deadline.isoformat()
        assert all(today.isoformat() <= m["start"] <= t["due"] <= m["end"] <= deadline.isoformat()
                   for m in phases for t in m["tasks"])

engine.dispose()
temporary.cleanup()
print("PASS goal clarification, preview-only diff, locked/done protection, stale version guard, apply and read-only adjustment history")
