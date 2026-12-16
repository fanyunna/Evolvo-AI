"""计划调整回归：目标澄清、预览差异、锁定保护、应用与版本恢复。"""
import os
import pathlib
import tempfile
from datetime import date, timedelta

from fastapi import HTTPException

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(pathlib.Path(temporary.name) / "plan-adjust.db")

from backend.app.db import Base, SessionLocal, engine
from backend.app.models import User, UserProfile
from backend.app.schemas import AdjustIn, GoalIn, TaskPatch
from backend.app.api import (
    adjust_plan,
    create_goal,
    generate_plan,
    get_plan,
    patch_task,
    preview_plan_adjustment,
    restore_plan_version,
)

Base.metadata.create_all(engine)


def rejected(code, action):
    try:
        action()
    except HTTPException as error:
        assert error.status_code == code, error
    else:
        raise AssertionError("expected rejection")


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

    from backend.app.models import Task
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

    applied = adjust_plan(goal["id"], AdjustIn(keys=["postpone"], expected_version=1), user, db)
    assert applied["version"] == 2
    after_tasks = {task["id"]: task for milestone in applied["milestones"] for task in milestone["tasks"]}
    assert after_tasks[movable_task["id"]]["due"] > before["milestones"][0]["tasks"][1]["due"]
    assert after_tasks[locked_task["id"]]["due"] == before["milestones"][0]["tasks"][2]["due"]
    assert after_tasks[done_task["id"]]["status"] == "done"

    history = get_plan(goal["id"], user, db)["history"]
    assert history[0]["from"] == 1 and history[0]["restorable"] is True

    restored = restore_plan_version(goal["id"], 1, user, db)
    assert restored["version"] == 3
    restored_tasks = {task["id"]: task for milestone in restored["milestones"] for task in milestone["tasks"]}
    assert restored_tasks[movable_task["id"]]["due"] == before["milestones"][0]["tasks"][1]["due"]
    assert restored_tasks[done_task["id"]]["status"] == "done"
    assert restored_tasks[locked_task["id"]]["locked"] is True

engine.dispose()
temporary.cleanup()
print("PASS goal clarification, preview-only diff, locked/done protection, stale version guard, apply and version restore")
