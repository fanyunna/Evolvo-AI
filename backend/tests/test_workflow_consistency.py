"""python -m backend.tests.test_workflow_consistency"""
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

temporary = TemporaryDirectory()
os.environ.update(EVOLVE_DB=str(Path(temporary.name) / "workflow.db"), DEEPSEEK_API_KEY="")

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from backend.app import api, learning as study, course_study
from backend.app.db import Base, engine, migrate, SessionLocal
from backend.app.models import CoursePractice, Exam, LearningTurn, ProfileDocument, ProfileFact, User
from backend.app.schemas import ExamIn, ExamPatch, FocusIn


def conflict(call):
    try:
        call()
    except HTTPException as ex:
        assert ex.status_code == 409
    else:
        raise AssertionError("陈旧写入应返回 409")


Base.metadata.create_all(engine)
# 模拟未引入考试提交编号的数据库。
with engine.begin() as conn:
    conn.exec_driver_sql("DROP INDEX uq_exams_user_request")
    conn.exec_driver_sql("ALTER TABLE exams DROP COLUMN request_id")
migrate()
migrate()
today = date.today()
with SessionLocal() as db:
    user = User(name="复测", email="workflow@example.test", password_hash="unused")
    db.add(user)
    db.commit()
    uid = user.id
    # 旧页的删除操作不能指向后来添加的画像事实或资料。
    for model in (ProfileFact, ProfileDocument):
        fields = {"key": "专业", "value": "数学"} if model == ProfileFact else {"filename": "学习计划.txt"}
        first = model(user_id=uid, **fields)
        db.add(first)
        db.commit()
        previous_id = first.id
        db.delete(first)
        db.commit()
        second = model(user_id=uid, **fields)
        db.add(second)
        db.commit()
        assert second.id > previous_id, model.__tablename__
    exam = dict(subject="数学", title="期中", exam_date=today, target_score=85, request_id="exam-request-01")
    try:
        ExamIn(**exam, actual_score=79.5)
    except ValidationError:
        pass
    else:
        raise AssertionError("非整数成绩不应被截断")
    assert not db.query(Exam).count()
    new = ExamIn(**exam, actual_score=79)
    item = api.create_exam(new, user, db)
    eid = item["id"]
    assert item["points_earned"] == 0 and not item["passed"] and item["recorded_at"]
    assert api.create_exam(new, user, db)["id"] == eid
    conflict(lambda: api.create_exam(ExamIn(**exam, actual_score=80), user, db))
    db.rollback()
    assert db.query(Exam).count() == 1
    assert api.weekly_report(user, db)["stats"]["points"] == 0
    assert api.update_exam(eid, ExamPatch(actual_score=85), user, db)["points_earned"] == 15
    assert api.update_exam(eid, ExamPatch(actual_score=92), user, db)["points_earned"] == 0
    assert api.update_exam(eid, ExamPatch(note="修改备注"), user, db)["actual_score"] == 92
    assert api.weekly_report(user, db)["stats"]["points"] == 15
    assert not study.schedule(study.ScheduleInput(), user, db)["days"][0]["items"]
    cleared = api.update_exam(eid, ExamPatch(actual_score=None), user, db)
    assert cleared["actual_score"] is None and cleared["recorded_at"] is None and not cleared["passed"]
    assert cleared["status"] == "upcoming" and api.weekly_report(user, db)["stats"]["exams_scored"] == 0
    assert api.update_exam(eid, ExamPatch(actual_score=0), user, db)["actual_score"] == 0
    assert api.weekly_report(user, db)["stats"]["points"] == 0
    for minutes, mode, delta in [(10, "focus", 5), (50, "focus", 5), (5, "short_break", 0)]:
        before = api.weekly_report(user, db)["stats"]["points"]
        saved = api.record_focus(FocusIn(minutes=minutes, mode=mode), user, db)
        assert api.weekly_report(user, db)["stats"]["points"] - before == saved["points_earned"] == delta

    cid = api.create_course_space(api.CourseSpaceInput(name="数学"), user, db)["id"]
    task = study.add_record(cid, study.RecordInput(kind="task", title="第一章"), user, db)
    finish = study.FinishInput(result="independent", note="完成", revision=task["revision"])
    study.finish_learning(cid, task["id"], finish, user, db)
    conflict(lambda: study.finish_learning(cid, task["id"], study.FinishInput(
        result="forgot", note="另一个标签页", revision=task["revision"]), user, db))
    conflict(lambda: study.remove_record(cid, task["id"], user, db, revision=task["revision"]))
    stale = study.RecordInput.model_validate({**task, "title": "改标题"})
    conflict(lambda: study.edit_record(cid, task["id"], stale, user, db))
    conflict(lambda: study.edit_record(cid, task["id"], study.RecordInput(
        kind="task", title="旧客户端", status="pending"), user, db))
    rows = study.records(cid, user, db)
    finished = next(r for r in rows if r["kind"] == "task")
    renamed = study.edit_record(cid, task["id"], study.RecordInput(
        kind="task", title="新标题", revision=finished["revision"]), user, db)
    assert renamed["status"] == "done" and renamed["revision"] != finished["revision"]
    assert study.finish_learning(cid, task["id"], finish, user, db)["already_finished"]
    assert len([r for r in study.records(cid, user, db) if r.get("source_task_id") == task["id"]]) == 1
    for _ in range(2):
        course = api.update_course_space(cid, api.CourseSpaceInput(name="微积分", progress=""), user, db)
        assert "第一章" in course["progress"]

    mistake = study.add_record(cid, study.RecordInput(kind="mistake", title="错题"), user, db)
    early_task = study.add_record(cid, study.RecordInput(kind="task", title="预习", due=today + timedelta(days=2)), user, db)
    question = CoursePractice(course_id=cid, question="选第一项", options=["甲","乙"], correct=0,
                              sources=[], explanation="甲")
    db.add(question)
    db.commit()
    preview = study.schedule(study.ScheduleInput(), user, db)
    study.confirm_schedule(study.ConfirmScheduleInput(preview=preview), user, db)
    assert len(study.learning_today(user, db)) == 3
    review = study.ReviewInput(result="independent", revision=mistake["revision"])
    study.review_record(cid, mistake["id"], review, user, db)
    conflict(lambda: study.review_record(cid, mistake["id"], review, user, db))
    course_study.answer_practice(cid, question.id, course_study.AttemptInput(
        choice=0, confidence=2, seconds=5, version=0, request_id="practice-test"), user, db)
    assert [r["id"] for r in study.learning_today(user, db)] == [early_task["id"]]

    # 删除排程中的学习任务后，新任务不能继承原来的编号或日期。
    study.remove_record(cid, early_task["id"], user, db)
    new_task = study.add_record(cid, study.RecordInput(
        kind="task", title="期末复习", due=today + timedelta(days=30)), user, db)
    assert new_task["id"] > early_task["id"]
    assert not study.learning_today(user, db)
    assert all(f"record-{early_task['id']}" != item["key"]
               for day in study.saved_schedule(user, db)["days"] for item in day["items"])

    turn = LearningTurn(course_id=cid, question="题目", attempt="", mode="hint", answer="原答案")
    db.add(turn)
    db.commit()
    linked = study.add_record(cid, study.RecordInput(
        kind="task", title="订正", source_turn_id=turn.id), user, db)
    done = study.FinishInput(result="independent", note="完成", revision=linked["revision"])
    study.finish_learning(cid, linked["id"], done, user, db)
    api.correct_turn(cid, turn.id, api.CorrectionInput(correction="更正"), user, db)
    assert study.finish_learning(cid, linked["id"], done, user, db)["already_finished"]
    due_today = study.learning_today(user, db)
    assert len(due_today) == 1 and due_today[0]["kind"] == "evidence"
    study.remove_record(cid, linked["id"], user, db)
    assert study.learning_today(user, db)[0]["source_task_id"] is None

    # 同日独立复习后再次纠错，应该根据新到期日重新安排，保留历次作答。
    for index in range(2):
        evidence = study.learning_today(user, db)[0]
        reviewed = study.review_record(cid, evidence["id"], study.ReviewInput(
            result="independent", revision=evidence["revision"]), user, db)
        assert reviewed["due"] == (today + timedelta(days=2)).isoformat()
        assert reviewed["streak"] == 1 and len(reviewed["reviews"]) == index + 1
        assert not study.learning_today(user, db)
        if index == 0:
            api.correct_turn(cid, turn.id, api.CorrectionInput(correction="再次更正"), user, db)

    # 考前诊断支持按截止日及确认的提前排程展示，编辑为已结束后移出今日。
    diagnosis = study.add_record(cid, study.RecordInput(kind="exam", title="考前诊断"), user, db)
    assert study.learning_today(user, db)[0]["kind"] == "exam"
    diagnosis = study.edit_record(cid, diagnosis["id"], study.RecordInput(
        kind="exam", title=diagnosis["title"], due=today + timedelta(days=1),
        revision=diagnosis["revision"]), user, db)
    assert not study.learning_today(user, db)
    preview = study.schedule(study.ScheduleInput(daily_minutes=25), user, db)
    study.confirm_schedule(study.ConfirmScheduleInput(preview=preview, daily_minutes=25), user, db)
    assert [item["id"] for item in study.learning_today(user, db)] == [diagnosis["id"]]
    study.edit_record(cid, diagnosis["id"], study.RecordInput(
        kind="exam", title=diagnosis["title"], status="done", revision=diagnosis["revision"]), user, db)
    assert not study.learning_today(user, db)

    # 模拟删除请求已读取旧行，但另一位编辑者在 DELETE 执行前提交了修改。
    original_find = study.find_record
    def edit_after_read(*args):
        snapshot = original_find(*args)
        with SessionLocal() as other:
            with patch.object(study, "find_record", original_find):
                study.edit_record(cid, new_task["id"], study.RecordInput(
                    kind="task", title="刚刚改过", revision=new_task["revision"]), other.get(User, uid), other)
        return snapshot

    with patch.object(study, "find_record", edit_after_read):
        conflict(lambda: study.remove_record(cid, new_task["id"], user, db, revision=new_task["revision"]))
    assert study.find_record(cid, new_task["id"], user, db).data["title"] == "刚刚改过"


def save_once(_):
    with SessionLocal() as db:
        req = ExamIn(**{**exam, "request_id": "simultaneous"}, actual_score=90)
        return api.create_exam(req, db.get(User, uid), db)


with ThreadPoolExecutor(2) as pool:
    results = list(pool.map(save_once, range(2)))
assert len({r["id"] for r in results}) == 1 and sum(r["points_earned"] for r in results) == 15
with SessionLocal() as db:
    assert len(db.scalars(select(Exam)).all()) == 2
    latest = results[0]["id"]
    u = db.get(User, uid)
    api.delete_exam(latest, u, db)
    replacement = api.create_exam(ExamIn(**{**exam, "title": "另一考试", "request_id": None}), u, db)
    assert replacement["id"] > latest
    try:
        api.update_exam(latest, ExamPatch(actual_score=95), u, db)
    except HTTPException as exc:
        assert exc.status_code == 404
    else:
        raise AssertionError("旧页面不应给新考试写入分数")
    assert db.get(Exam, replacement["id"]).actual_score is None
engine.dispose()
temporary.cleanup()
print("PASS 旧库升级、考试原子保存与并发重试、撤分、专注、学习草稿和排程")
