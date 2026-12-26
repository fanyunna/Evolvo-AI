"""路线持久身份、压缩保护及并发回归。python -m backend.tests.test_plan_integrity"""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import os
from pathlib import Path
import tempfile
import threading
from unittest.mock import patch

from fastapi import HTTPException
from sqlalchemy import inspect
from sqlalchemy.exc import IntegrityError

temp = tempfile.TemporaryDirectory()
os.environ.update(EVOLVE_DB=str(Path(temp.name) / "plan.db"), DEEPSEEK_API_KEY="")

from backend.app import api, ai_engine
from backend.app.db import Base, SessionLocal, engine, migrate
from backend.app.models import Goal, Milestone, Plan, PlanAdjustment, Task, User
from backend.app.schemas import GoalIn, AdjustIn, SubmitIn, TaskPatch

today = date.today()
yesterday = today - timedelta(days=1)
compress = AdjustIn(keys=["compress"])
work = SubmitIn(content="已完成课程实践目标并提交报告，附原始数据、实验记录、测试结果。")


def new_goal(db, user, days=28):
    return api.create_goal(GoalIn(title="复习课程知识", deadline=today+timedelta(days=days)), user, db)["id"]


def confirm(preview):
    return AdjustIn(keys=preview["selected_keys"], expected_version=preview["current_version"],
                    preview_token=preview["preview_token"])


def rejected(code, action):
    try:
        action()
    except HTTPException as exc:
        assert exc.status_code == code, exc
    else:
        raise AssertionError(f"Expected HTTP {code}")


# 模拟旧版数据库，使用原有非 AUTOINCREMENT 主键、索引和已关联成果。
Base.metadata.create_all(engine)
with engine.begin() as conn:
    ddl = conn.exec_driver_sql("SELECT sql FROM sqlite_master WHERE name='tasks'").scalar_one()
    conn.exec_driver_sql("DROP TABLE tasks")
    conn.exec_driver_sql(ddl.replace("AUTOINCREMENT", ""))
    conn.exec_driver_sql("CREATE INDEX ix_tasks_milestone_id ON tasks(milestone_id)")
    conn.exec_driver_sql("DROP INDEX uq_plans_goal_version")

with SessionLocal() as db:
    user = User(name="review", email="plan@example.test", password_hash="test")
    db.add(user)
    db.commit()
    uid = user.id
    gid = new_goal(db, user)
    first = api.generate_plan(gid, user, db)
    duplicate = Plan(goal_id=gid, version=1)
    duplicate.adjustments.append(PlanAdjustment(from_version=0, to_version=1, items=["历史"]))
    stage = Milestone(title="原有阶段", start_date=yesterday, end_date=today)
    task = Task(title="原有任务", due_date=today)
    stage.tasks.append(task)
    duplicate.milestones.append(stage)
    separate_version = Plan(goal_id=gid, version=2)
    db.add_all([duplicate, separate_version])
    db.commit()
    api.submit_task(task.id, work, user, db)
    duplicate_id, task_id, separate_id = duplicate.id, task.id, separate_version.id

with engine.begin() as conn:
    conn.exec_driver_sql("PRAGMA foreign_keys=ON")
migrate()
migrate()
with SessionLocal() as db:
    assert db.connection().exec_driver_sql("PRAGMA foreign_keys").scalar_one() == 1
    assert db.query(Goal).count() == 2
    assert db.get(Plan, first["id"]).goal_id == db.get(Plan, separate_id).goal_id == gid
    recovered = db.get(Plan, duplicate_id)
    assert recovered.goal_id != gid and db.get(Goal, recovered.goal_id).user_id == uid
    assert recovered.adjustments[0].items == ["历史"]
    task = db.get(Task, task_id)
    assert task.milestone.plan_id == duplicate_id and task.submission.content == work.content
    assert task.submission.evaluation and task.completed_at
    assert any(i["name"] == "ix_tasks_milestone_id" for i in inspect(engine).get_indexes("tasks"))
    assert not db.connection().exec_driver_sql("PRAGMA foreign_key_check").all()
    db.add(Plan(goal_id=gid, version=1))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
    else:
        raise AssertionError("duplicate plan version accepted")

# 预览后提交成果或手动完成，再重新打开。旧预览必须失效，新预览不能删除。
with SessionLocal() as db:
    u = db.get(User, uid)
    for submit in (False, True):
        gid = new_goal(db, u)
        stage = api.generate_plan(gid, u, db)["milestones"][0]
        db.get(Milestone, stage["id"]).start_date = yesterday
        db.commit()
        preview = api.preview_plan_adjustment(gid, compress, u, db)
        tid = preview["changes"][0]["task_id"]
        with SessionLocal() as other:
            user = other.get(User, uid)
            if submit:
                result = api.submit_task(tid, work, user, other)
                assert result["evaluation"]["score"] == 0
            else:
                api.patch_task(tid, TaskPatch(status="done"), user, other)
            api.patch_task(tid, TaskPatch(status="todo"), user, other)
        rejected(409, lambda: api.adjust_plan(gid, confirm(preview), u, db))
        rejected(409, lambda: api.preview_plan_adjustment(gid, compress, u, db))
        assert db.get(Task, tid).completed_at is not None
        if submit:
            assert db.get(Task, tid).submission.content == work.content
            assert db.get(Task, tid).submission.evaluation.score == 0
            assert "split" in {i["key"] for i in api.plan_suggestions(gid, u, db)["items"]}

    # 第一个符合条件的阶段只剩两项，继续压缩后一个阶段，恰好删除最大任务编号。
    gid = new_goal(db, u)
    stages = api.generate_plan(gid, u, db)["milestones"]
    for stage in stages[-2:]:
        db.get(Milestone, stage["id"]).start_date = yesterday
    db.commit()
    for stage in stages[-2:]:
        removed = stage["tasks"][-1]["id"]
        preview = api.preview_plan_adjustment(gid, compress, u, db)
        assert [c["task_id"] for c in preview["changes"]] == [removed]
        api.adjust_plan(gid, confirm(preview), u, db)
        assert db.get(Task, removed) is None
    new_id = new_goal(db, u)
    fresh = api.generate_plan(new_id, u, db)["milestones"][0]["tasks"][0]
    assert fresh["id"] > removed and fresh["goal_id"] == new_id
    rejected(404, lambda: api.submit_task(removed, work, u, db))
    rejected(404, lambda: api.patch_task(removed, TaskPatch(status="done"), u, db))
    rejected(404, lambda: api.submit_task(fresh["id"], SubmitIn(content=work.content, goal_id=gid), u, db))
    rejected(404, lambda: api.patch_task(fresh["id"], TaskPatch(status="done", goal_id=gid), u, db))
    assert db.get(Task, fresh["id"]).status == "todo" and db.get(Task, fresh["id"]).submission is None

    gid = new_goal(db, u, days=1)
    t = api.generate_plan(gid, u, db)["milestones"][0]["tasks"][0]
    db.get(Task, t["id"]).due_date = yesterday
    db.commit()
    api.patch_task(t["id"], TaskPatch(status="doing", goal_id=gid), u, db)
    suggestions = api.plan_suggestions(gid, u, db)["items"]
    assert "进行中任务顺延" in next(i["detail"] for i in suggestions if i["key"] == "postpone")
    rejected(409, lambda: api.preview_plan_adjustment(gid, AdjustIn(keys=["postpone", "postpone"]), u, db))
    preview = api.preview_plan_adjustment(gid, AdjustIn(keys=["postpone"]), u, db)
    assert any("超过目标截止日" in warning for warning in preview["warnings"])
    after = api.adjust_plan(gid, confirm(preview), u, db)
    assert after["milestones"][0]["tasks"][0]["due"] == (yesterday + timedelta(days=14)).isoformat()

    gid = new_goal(db, u)


def race(function, action):
    ready = threading.Barrier(2)

    def simultaneous(*args, **kwargs):
        result = function(*args, **kwargs)
        ready.wait(timeout=10)
        return result

    def worker(_):
        with SessionLocal() as db:
            try:
                action(db, db.get(User, uid))
                return 200
            except HTTPException as exc:
                return exc.status_code

    with patch.object(ai_engine, function.__name__, simultaneous), ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(worker, range(2))) == [200, 409]


race(ai_engine.build_plan_blueprint, lambda db, u: api.generate_plan(gid, u, db))
with SessionLocal() as db:
    assert db.query(Plan).filter_by(goal_id=gid).count() == 1
    tid = api.current_plan(db, gid).milestones[0].tasks[0].id
race(ai_engine.evaluate_submission, lambda db, u: api.submit_task(tid, work, u, db))


def resubmit(db, u):
    # 同一会话已读取旧成果。竞争者替换成果后，不能把缓存对象当成最新提交。
    task = db.get(Task, tid)
    previous = task.submission
    assert previous
    api.submit_task(tid, work, u, db)


race(ai_engine.evaluate_submission, resubmit)
with SessionLocal() as db:
    u = db.get(User, uid)
    row = next(g for g in api.list_goals(u, db) if g["id"] == gid)
    assert row["plan"]["done_count"] == 1 and api.compute_points(uid, db, goal_id=gid)["total"] == 35

engine.dispose()
temp.cleanup()
print("PASS 压缩保护、任务身份、旧库迁移、并发创建及提交、顺延警告、零分建议")
