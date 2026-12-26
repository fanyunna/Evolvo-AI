"""隔离数据库验证学习功能，模型输出使用可控替身。"""
import base64
import os
import pathlib
import tempfile
from datetime import date, timedelta
from unittest.mock import patch

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(pathlib.Path(temporary.name) / "learning.db")
from fastapi import HTTPException
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import User, LearningRecord
from backend.app.api import (
    create_course_space, CourseSpaceInput, tutor_course, TutorInput,
    delete_course_space, export_course_space, update_course_space, list_course_spaces,
)
from backend.app.learning import (
    MaterialInput, material_preview, RecordInput, add_record, edit_record, remove_record, records, ReviewInput,
    review_record, GenerateInput, generate, ImageInput, recognize,
    ScheduleInput, schedule, ConfirmScheduleInput, confirm_schedule, saved_schedule, report,
)
Base.metadata.create_all(engine)

def rejected(code, operation):
    try:
        operation()
    except HTTPException as error:
        assert error.status_code == code, error
    else:
        raise AssertionError("expected rejection")

with SessionLocal() as db:
    owner = User(email="owner@test", name="owner", password_hash="test")
    other = User(email="other@test", name="other", password_hash="test")
    db.add_all([owner, other])
    db.commit()
    course = create_course_space(CourseSpaceInput(name="高数", materials="微积分", questions="如何求导？"), owner, db)
    cid = course["id"]
    from backend.app.learning import AttachmentInput, add_course_file, list_course_files, open_course_file
    attachment = add_course_file(cid, AttachmentInput(filename="课件.pdf", data=base64.b64encode(b"%PDF-test").decode()), owner, db)
    assert list_course_files(cid, owner, db)[0]["id"] == attachment["id"]
    assert open_course_file(cid, attachment["id"], False, owner, db).body == b"%PDF-test"
    rejected(404, lambda: open_course_file(cid, attachment["id"], False, other, db))
    assert not any(item["id"] == attachment["id"] for item in records(cid, owner, db))
    remove_record(cid, attachment["id"], owner, db)
    assert list_course_files(cid, owner, db) == []
    imported = material_preview(cid, MaterialInput(filename="test.txt", data=base64.b64encode("课程摘录".encode()).decode()), owner, db)
    assert imported["draft"] == "课程摘录"
    rejected(422, lambda: material_preview(cid, MaterialInput(filename="bad.docx", data="invalid"), owner, db))
    another = create_course_space(CourseSpaceInput(name="英语"), owner, db)["id"]
    with patch("backend.app.api.llm.enabled", return_value=True), patch("backend.app.api.llm.chat", return_value="提示"):
        turn = tutor_course(cid, TutorInput(question="求导", mode="hint"), owner, db)
    rejected(422, lambda: add_record(another, RecordInput(kind="evidence", title="错误关联", source_turn_id=turn["id"]), owner, db))
    entry = add_record(cid, RecordInput(kind="mistake", title="复合函数", source_turn_id=turn["id"],
                                       error_type="概念混淆"), owner, db)
    rejected(404, lambda: records(cid, other, db))
    reviewed = review_record(cid, entry["id"], ReviewInput(result="independent", note="独立重做"), owner, db)
    assert reviewed["due"] == (date.today() + timedelta(days=2)).isoformat()
    assert reviewed["reviews"][0]["note"] == "独立重做"
    assert report(cid, owner, db)["independent"] == 1
    assert export_course_space(cid, owner, db)["records"]
    with patch("backend.app.learning.llm.enabled", return_value=True), patch("backend.app.learning.llm.chat", return_value="诊断草稿"):
        for action in ("summary", "exam", "explain"):
            assert generate(cid, GenerateInput(action=action, scope="第一章"), owner, db)["draft"]
        image = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"test").decode()
        assert recognize(cid, ImageInput(image=image), owner, db)["draft"]
    rejected(422, lambda: recognize(cid, ImageInput(image="not-image"), owner, db))
    add_record(another, RecordInput(kind="task", title="英语写作", minutes=120), owner, db)
    preview = schedule(ScheduleInput(daily_minutes=30), owner, db)
    assert preview["conflicts"] and all(day["minutes"] <= 30 for day in preview["days"])
    from backend.app.learning import FinishInput, finish_learning, learning_today
    task = add_record(cid, RecordInput(kind="task", title="闭环任务"), owner, db)
    assert any(item["id"] == task["id"] for item in learning_today(owner, db))
    rejected(404, lambda: finish_learning(cid, task["id"], FinishInput(result="independent", note="完成"), other, db))
    first_finish = finish_learning(cid, task["id"], FinishInput(result="assisted", note="提示后完成，需练习"), owner, db)
    assert not first_finish["already_finished"]
    current = next(c for c in list_course_spaces(owner, db) if c["id"] == cid)
    assert "提示后完成，需练习" in current["progress"]
    renamed = update_course_space(cid, CourseSpaceInput(name="高等数学"), owner, db)
    assert renamed["name"] == "高等数学"
    assert all(renamed[key] == current[key] for key in ("materials", "progress", "questions"))
    old_draft = CourseSpaceInput(name="微积分", materials=course["materials"], progress=course["progress"],
                                 questions=course["questions"])
    assert update_course_space(cid, old_draft, owner, db)["progress"] == current["progress"]
    edited = update_course_space(cid, CourseSpaceInput(name="微积分", questions=""), owner, db)
    assert edited["questions"] == "" and edited["progress"] == current["progress"]
    assert finish_learning(cid, task["id"], FinishInput(result="assisted", note="重试"), owner, db)["already_finished"]
    assert not any(item["id"] == task["id"] for item in learning_today(owner, db))
    evidence = [item for item in records(cid, owner, db) if item.get("source_task_id") == task["id"]]
    assert len(evidence) == 1 and evidence[0]["kind"] == "mistake"
    preview = schedule(ScheduleInput(daily_minutes=30), owner, db)
    saved = confirm_schedule(ConfirmScheduleInput(daily_minutes=30, preview=preview), owner, db)
    assert saved_schedule(owner, db)["id"] == saved["id"]
    assert saved_schedule(other, db) is None
    assert confirm_schedule(ConfirmScheduleInput(daily_minutes=30, preview=preview), owner, db)["id"] == saved["id"]
    add_record(cid, RecordInput(kind="task", title="新任务"), owner, db)
    rejected(409, lambda: confirm_schedule(ConfirmScheduleInput(daily_minutes=30, preview=preview), owner, db))
    edit_record(cid, entry["id"], RecordInput(kind="mistake", title="修订", status="done"), owner, db)
    assert records(cid, owner, db)[-1]["title"] == "修订"
    remove_record(cid, entry["id"], owner, db)
    delete_course_space(cid, owner, db)
    assert not db.query(LearningRecord).filter_by(course_id=cid).all()
engine.dispose()
temporary.cleanup()
print("PASS learning records, evidence ownership, reviews, report, generation, images, schedule conflicts, confirmation, stale detection, export and cascade deletion")



