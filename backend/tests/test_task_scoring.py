"""python -m backend.tests.test_task_scoring  验证完成与成果计分及旧库迁移。"""
import os
import tempfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "scoring.db")
os.environ["DEEPSEEK_API_KEY"] = ""

from backend.app import api
from backend.app.db import Base, SessionLocal, engine, migrate
from backend.app.models import ProgressLog, Task, User
from backend.app.schemas import GoalIn, SubmitIn, TaskPatch

Base.metadata.create_all(engine)
today = date.today()
monday = today - timedelta(days=today.weekday())
week_start = datetime.combine(monday, datetime.min.time()).astimezone(timezone.utc).replace(tzinfo=None)
submit = SubmitIn(content="已提交课程项目的测试记录，包含环境、操作步骤、验证结果与反思。")


def new_tasks(db, user):
    goal = api.create_goal(GoalIn(title="完成课程大作业", deadline=today + timedelta(days=28)), user, db)
    plan = api.generate_plan(goal["id"], user, db)
    return [task["id"] for task in plan["milestones"][0]["tasks"]]


def weekly(db, user):
    stats = api.weekly_report(user, db)["stats"]
    return stats["task_done"], stats["evals"], stats["points"]


with SessionLocal() as db:
    for mark_first in (False, True):
        user = User(name="测试", email=f"{mark_first}@test", password_hash="test")
        db.add(user)
        db.commit()
        first, second, third = new_tasks(db, user)
        if mark_first:
            api.patch_task(first, TaskPatch(status="done"), user, db)
        api.submit_task(first, submit, user, db)
        assert weekly(db, user) == (1, 1, 35)
        assert api.compute_points(user.id, db)["total"] == 35

        stamp = db.get(Task, first).completed_at
        assert stamp and stamp >= week_start
        api.patch_task(first, TaskPatch(status="done"), user, db)
        api.submit_task(first, submit, user, db)
        assert db.get(Task, first).completed_at == stamp
        assert db.query(ProgressLog).filter_by(user_id=user.id, type="task").count() == 1
        assert weekly(db, user) == (1, 1, 35)

        # 同名的不同任务不能按日志文案去重。
        db.get(Task, second).title = db.get(Task, first).title
        db.commit()
        api.submit_task(second, submit, user, db)
        assert weekly(db, user) == (2, 2, 70)
        api.patch_task(third, TaskPatch(status="done"), user, db)
        assert weekly(db, user) == (3, 2, 140)  # 完成 3 项、评价 2 次、通关 1 阶段
        assert api.compute_points(user.id, db)["total"] == 140

        # 上周完成的任务本周补交成果，周一零点边界按本地日历计算。
        last_week = week_start - timedelta(seconds=1)
        db.get(Task, first).completed_at = last_week
        db.get(Task, second).completed_at = week_start
        db.get(Task, second).submission.evaluation.created_at = last_week
        db.commit()
        assert weekly(db, user) == (2, 1, 105)
        assert api.compute_points(user.id, db)["total"] == 140

    # 旧版数据有按任务关联的提交、按标题记的完成日志，以及没有可用时间的任务。
    user = User(name="旧库", email="legacy@test", password_hash="test")
    db.add(user)
    db.commit()
    a, b, c = new_tasks(db, user)
    # 本地周一 00:01，东八区的 UTC 日期仍为上周日。
    db.add(ProgressLog(user_id=user.id, type="focus", text="专注 25 分钟",
                       created_at=week_start + timedelta(minutes=1)))
    db.commit()
    assert api.focus_stats(user, db)["week"] == {"count": 1, "minutes": 25}
    assert api.weekly_report(user, db)["stats"]["focus_minutes"] == 25
    api.submit_task(a, submit, user, db)
    db.query(ProgressLog).filter_by(user_id=user.id, type="task").delete()
    db.get(Task, a).submission.created_at = last_week
    db.get(Task, b).status = db.get(Task, c).status = "done"
    db.add(ProgressLog(user_id=user.id, type="task", text=f"完成任务「{db.get(Task, b).title}」",
                       created_at=week_start))
    db.commit()

with engine.begin() as conn:
    conn.exec_driver_sql("ALTER TABLE tasks DROP COLUMN completed_at")
migrate()
migrate()
with SessionLocal() as db:
    assert db.get(Task, a).completed_at == last_week
    assert db.get(Task, b).completed_at == week_start
    assert db.get(Task, c).completed_at is None

engine.dispose()
temporary.cleanup()
print("PASS 任务完成、补交、同名任务、跨周积分及旧库迁移")
