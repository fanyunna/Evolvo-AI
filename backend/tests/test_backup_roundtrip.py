"""备份回归：合并保留现有数据，空账号恢复任务成果与历史日期。"""
import json
import os
import tempfile
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

from fastapi import HTTPException

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "backup.db")
os.environ["DEEPSEEK_API_KEY"] = ""

from backend.app import api, learning
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import Exam, Homework, Task, User, UserProfile
from backend.app.schemas import GoalIn, ProfileIn, RestoreIn, SubmitIn, TaskPatch


def snapshot(user, db):
    # 与网页下载再上传同样经过一次 JSON 序列化，避免共享内存里的字典。
    return json.loads(json.dumps(api.export_backup(user, db)))


def plan_tasks(backup):
    return [t for m in backup["goals"][0]["plans"][0]["milestones"] for t in m["tasks"]]


def weekly(user, db):
    stats = api.weekly_report(user, db)["stats"]
    return stats["homework_done"], stats["exams_scored"], stats["points"]


Base.metadata.create_all(engine)
with SessionLocal() as db:
    owner = User(email="original@test", name="源账号", password_hash="unused", profile=UserProfile())
    target = User(email="empty@test", name="新账号", password_hash="unused", profile=UserProfile())
    legacy = User(email="legacy@test", name="无画像账号", password_hash="unused")
    db.add_all([owner, target, legacy])
    db.commit()

    # 首次导回原账号时，不能覆盖导出后产生的复习记录或画像。
    cid = api.create_course_space(api.CourseSpaceInput(name="高数"), owner, db)["id"]
    record = learning.add_record(cid, learning.RecordInput(kind="mistake", title="复合函数"), owner, db)
    old = snapshot(owner, db)
    latest = learning.review_record(cid, record["id"], learning.ReviewInput(
        result="independent", note="已掌握链式法则"), owner, db)
    profile = api.update_profile(ProfileIn(weekly_hours=12, school="新学校", skills=["Python"]), owner, db)
    for _ in range(2):
        api.restore_backup(RestoreIn(payload=old), owner, db)
        db.expire_all()
        assert learning.records(cid, owner, db) == [latest]
        assert api.get_profile(owner, db) == profile

    # 新账号恢复任务、提交、评价和锁定状态，并且不能改变周报日期边界。
    today = date.today()
    now = datetime.combine(today, time(12, 20, 0, 123456)).astimezone(timezone.utc).replace(tzinfo=None)
    previous = now - timedelta(days=7)
    goal = api.create_goal(GoalIn(title="完成课程项目", deadline=today + timedelta(days=40)), owner, db)
    plan = api.generate_plan(goal["id"], owner, db)
    first, second = plan["milestones"][0]["tasks"][:2]
    api.submit_task(first["id"], SubmitIn(
        content="完成课程项目的第一阶段，提交设计文档并验证了所有样例。", file_name="成果.pdf"), owner, db)
    api.patch_task(second["id"], TaskPatch(locked=True), owner, db)
    completed = db.get(Task, first["id"])
    completed.completed_at = now - timedelta(minutes=1)
    submission = completed.submission
    submission.created_at = now
    submission.evaluation.created_at = now + timedelta(seconds=3)
    db.add_all([
        Homework(user_id=owner.id, course="数学", title="上周作业", status="done",
                 due_date=previous.date(), created_at=previous, done_at=previous),
        Exam(user_id=owner.id, subject="数学", title="本周考试", target_score=80, actual_score=90,
             exam_date=today, created_at=previous, recorded_at=now),
    ])
    db.commit()
    backup = snapshot(owner, db)
    original = plan_tasks(backup)
    assert original[0]["completed_at"] == completed.completed_at.isoformat()
    assert original[0]["submission"]["at"] == now.isoformat()
    assert backup["homeworks"][0]["done_at"] == previous.isoformat()
    assert backup["exams"][0]["recorded_at"] == now.isoformat()
    assert weekly(owner, db)[:2] == (0, 1)

    for _ in range(2):
        api.restore_backup(RestoreIn(payload=backup), target, db)
        db.expire_all()
        restored = snapshot(target, db)
        assert restored["profile"] == profile
        assert len(restored["goals"]) == len(restored["homeworks"]) == len(restored["exams"]) == 1
        items = plan_tasks(restored)
        assert len(items) == len(original) and items[0]["id"] != original[0]["id"]
        assert items[0]["status"] == "done" and items[1]["locked"]
        for field in ("completed_at", "submission", "evaluation"):
            assert items[0][field] == original[0][field]
        assert restored["homeworks"][0]["done_at"] == previous.isoformat()
        assert restored["exams"][0]["recorded_at"] == now.isoformat()
        assert weekly(target, db) == weekly(owner, db)
        assert api.compute_points(target.id, db) == api.compute_points(owner.id, db)

    # 导入中途发现损坏的评价时，已写入的目标、路线和画像应一起回滚。
    broken = snapshot(owner, db)
    plan_tasks(broken)[0]["evaluation"]["score"] = "无效"
    try:
        api.restore_backup(RestoreIn(payload=broken), legacy, db)
    except HTTPException as error:
        assert error.status_code == 422
    else:
        raise AssertionError("应拒绝损坏的评价")
    assert not snapshot(legacy, db)["goals"] and legacy.profile is None

    # 原账号主动清空了画像，即使各项等于初始值也不应回填。
    reset = api.update_profile(ProfileIn(), owner, db)
    api.restore_backup(RestoreIn(payload=backup), owner, db)
    assert api.get_profile(owner, db) == reset

    # 旧版导出只含日期，且部分字段缺省。
    backup["user"].pop("created_at")
    for field in ("submission", "evaluation"):
        original[0][field]["at"] = today.isoformat()
    original[1].pop("locked")
    original[1]["status"] = "done"
    for task in original:
        task.pop("completed_at")
    backup["progress_logs"] = [
        {"type": "task", "text": "完成任务「{}」".format(original[i]["title"]), "at": stamp.isoformat()}
        for i, stamp in ((0, now), (0, previous), (1, now), (3, previous), (5, now), (6, now))
    ]
    # 同名任务不能靠标题推断完成时间，明确为 null 的新字段也不应回填。
    original[3]["status"] = "done"
    original[4]["title"] = original[3]["title"]
    original[5].update(status="done", completed_at=None)
    original[6].update(status="done", submission={"content": "先交成果", "at": previous.isoformat()})
    backup["homeworks"][0]["done_at"] = previous.date().isoformat()
    backup["exams"][0]["recorded_at"] = today.isoformat()
    api.restore_backup(RestoreIn(payload=backup), legacy, db)
    db.expire_all()
    imported = snapshot(legacy, db)
    assert imported["profile"] == profile
    items = plan_tasks(imported)
    assert not items[1]["locked"]
    assert items[0]["submission"]["at"] == today.isoformat() + "T00:00:00"
    assert items[0]["completed_at"] == previous.isoformat()
    assert items[1]["completed_at"] == now.isoformat()
    assert items[3]["completed_at"] is None and items[5]["completed_at"] is None
    assert items[6]["completed_at"] == previous.isoformat()
    assert api.weekly_report(legacy, db)["stats"]["task_done"] == 1
    assert imported["homeworks"][0]["done_at"] == previous.date().isoformat() + "T00:00:00"
    assert imported["exams"][0]["recorded_at"] == today.isoformat() + "T00:00:00"
    api.restore_backup(RestoreIn(payload=backup), owner, db)
    db.expire_all()
    assert api.get_profile(owner, db) == reset
    assert db.get(Task, first["id"]).completed_at == now - timedelta(minutes=1)

engine.dispose()
temporary.cleanup()
print("PASS backup merge, task round trip, timestamps, weekly totals and legacy dates")
