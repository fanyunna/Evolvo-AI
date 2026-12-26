"""重复、逆序导入及来源与本地独立修改时的路线、作业和考试。"""
import json
import os
from copy import deepcopy
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

temporary = TemporaryDirectory()
os.environ.update(EVOLVE_DB=str(Path(temporary.name) / "incremental.db"), DEEPSEEK_API_KEY="")

from fastapi import HTTPException
from backend.app import api
from backend.app.db import Base, SessionLocal, engine
from backend.app.models import User, UserProfile
from backend.app.schemas import (
    ExamIn, ExamPatch, GoalIn, HomeworkIn, HomeworkPatch, RestoreIn, SubmitIn, TaskPatch,
)


def account(name):
    u = User(name=name, email=name+"@example.test", password_hash="unused", profile=UserProfile())
    db.add(u)
    db.commit()
    return u


def export(user):
    return json.loads(json.dumps(api.export_backup(user, db)))


def restore(user, data):
    result = api.restore_backup(RestoreIn(payload=data), user, db)
    db.expire_all()
    return result["imported"]


def task(data):
    return data["goals"][0]["plans"][0]["milestones"][0]["tasks"][0]


Base.metadata.create_all(engine)
with SessionLocal() as db:
    src = account("source")
    day = date.today() + timedelta(days=40)
    goal = api.create_goal(GoalIn(title="复习微积分课程", deadline=day), src, db)
    exam = api.create_exam(ExamIn(subject="数学", title="期末", target_score=80, exam_date=day), src, db)
    hw = api.create_homework(HomeworkIn(course="数学", title="定积分", due_date=day), src, db)
    initial = export(src)
    api.generate_plan(goal["id"], src, db)
    planned = export(src)
    api.submit_task(task(planned)["id"], SubmitIn(content="提交定积分作业，已完成全部习题并核对解题过程。"), src, db)
    api.update_exam(exam["id"], ExamPatch(actual_score=90), src, db)
    api.update_homework(hw["id"], HomeworkPatch(status="done"), src, db)
    completed = export(src)
    expected = api.compute_points(src.id, db)
    assert expected["total"] == 60

    for name, series in (("forward", (initial, planned, completed)), ("skip", (initial, completed)),
                         ("reverse", (completed, planned, initial))):
        user = account(name)
        for data in series:
            restore(user, data)
        saved = export(user)
        assert len(saved["goals"]) == len(saved["goals"][0]["plans"]) == 1
        assert task(saved)["submission"] == task(completed)["submission"]
        assert task(saved)["evaluation"] == task(completed)["evaluation"]
        assert saved["exams"][0]["actual_score"] == 90 and saved["homeworks"][0]["status"] == "done"
        assert api.compute_points(user.id, db) == expected
        for data in (completed, initial, export(src)):
            assert restore(user, data)["updated"] == 0
        assert export(user)["goals"] == saved["goals"]

    # 若新的备份缺失此前已完成的成果，整次导入必须回滚。
    broken = export(src)
    task(broken).update(submission=None, evaluation=None)
    try:
        restore(user, broken)
    except HTTPException as error:
        assert error.status_code == 422
    else:
        raise AssertionError("不完整的后续快照不能抹掉成果")
    assert export(user)["goals"] == saved["goals"]

    local = account("local")
    restore(local, planned)
    draft = export(local)
    api.patch_task(task(draft)["id"], TaskPatch(category="本地分类"), local, db)
    api.update_exam(draft["exams"][0]["id"], ExamPatch(actual_score=92), local, db)
    api.update_homework(draft["homeworks"][0]["id"], HomeworkPatch(title="本地作业"), local, db)
    assert restore(local, completed)["conflicts"] == 3
    final = export(local)
    assert task(final)["category"] == "本地分类" and task(final)["submission"] is None
    assert final["exams"][0]["actual_score"] == 92 and final["homeworks"][0]["title"] == "本地作业"

    # 旧备份没有目标稳定编号。导回时仍能按旧规则匹配，不会重复新建。
    legacy = deepcopy(completed)
    legacy["goals"][0].pop("backup_uid")
    assert restore(local, legacy)["goals"] == 0
    assert len(export(local)["goals"]) == 1
    mixed = account("mixed")
    assert restore(mixed, legacy)["goals"] == 1
    assert restore(mixed, completed)["goals"] == 0
    assert api.compute_points(mixed.id, db) == expected
    assert not db.connection().exec_driver_sql("PRAGMA foreign_key_check").all()
engine.dispose()
temporary.cleanup()
print("PASS 增量、逆序、重复导入和本地修改保护")
