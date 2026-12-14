"""数据丢失、备份恢复、跨会话词书同步和真实作答积分回归。"""
import base64
import os
import pathlib
import tempfile
from datetime import date
from fastapi import HTTPException
from sqlalchemy import select
temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(pathlib.Path(temporary.name) / "regression.db")
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import *
from backend.app.models import (
    CourseSpace, LearningRecord, StudySchedule, WordBook, WordProgress, WordSelection,
    WordReceipt, CoursePractice, PracticeAttempt,
)
from backend.app.api import create_course_space, CourseSpaceInput, delete_course_space, export_backup, restore_backup
from backend.app.schemas import RestoreIn
from backend.app.learning import (
    add_record, edit_record, review_record, RecordInput, ReviewInput, add_course_file, AttachmentInput,
)
from backend.app.wordbooks import create_book, BookInput, delete_book
from backend.app.word_study import select_book, current_book, grade_word, GradeInput, review_points

def rejected(code, action):
    try:
        action()
    except HTTPException as error:
        assert error.status_code == code, error
    else:
        raise AssertionError("expected error")

Base.metadata.create_all(engine)
with SessionLocal() as db:
    owner = User(email="owner@test", name="owner", password_hash="test")
    other = User(email="other@test", name="other", password_hash="test")
    db.add_all([owner, other]); db.commit()
    owner_id, other_id = owner.id, other.id
    from backend.app.word_study import migrate_legacy, LegacyProgressInput
    legacy_book = create_book(BookInput(name="旧记录迁移测试", words=["hello"]), owner, db)
    select_book(legacy_book["id"], owner, db)
    migrate_legacy(legacy_book["id"], LegacyProgressInput(states={"hello":"known"}), owner, db)
    assert current_book(owner, db)["states"]["hello"]["mastery"] == "known"
    assert review_points(owner.id, db) == 0
    rejected(409, lambda: migrate_legacy(legacy_book["id"], LegacyProgressInput(states={"hello":"new"}), owner, db))
    delete_book(legacy_book["id"], owner, db)
    cid = create_course_space(CourseSpaceInput(name="数学"), owner, db)["id"]
    second = create_course_space(CourseSpaceInput(name="英语"), owner, db)["id"]
    record = add_record(cid, RecordInput(kind="mistake", title="需复习"), owner, db)
    review_record(cid, record["id"], ReviewInput(result="independent", note="重做"), owner, db)
    before = dict(db.get(LearningRecord, record["id"]).data)
    edit_record(cid, record["id"], RecordInput(kind="mistake", title="改标题"), owner, db)
    after = db.get(LearningRecord, record["id"]).data
    assert before["reviews"] == after["reviews"] and before["streak"] == after["streak"]
    assert before["due"] == after["due"] and before["status"] == after["status"]
    again = review_record(cid, record["id"], ReviewInput(result="independent"), owner, db)
    assert again["streak"] == before["streak"]
    other_record = add_record(second, RecordInput(kind="task", title="英语任务"), owner, db)
    saved = StudySchedule(user_id=owner.id, data={"days":[{
        "date":date.today().isoformat(), "minutes":50,
        "items":[{"key":"record-"+str(record["id"]), "minutes":25},{"key":"record-"+str(other_record["id"]), "minutes":25}]}],
        "conflicts":[]})
    db.add(saved); db.commit()
    delete_course_space(cid, owner, db)
    db.refresh(saved)
    assert saved.data["days"][0]["minutes"] == 25
    assert saved.data["days"][0]["items"][0]["key"] == "record-"+str(other_record["id"])
    attachment = add_course_file(second, AttachmentInput(filename="test.txt", data=base64.b64encode(b"hello").decode()), owner, db)
    book = create_book(BookInput(name="中英词书", words=["apple","banana","cat","dog","earth"],
                                translations={"apple":"苹果"}), owner, db)
    selected = select_book(book["id"], owner, db)
    assert selected["version"] == 0
    assert current_book(other, db) is None
    first_request = GradeInput(word="apple", mastery="known", version=0, request_id="request-0001")
    first = grade_word(book["id"], first_request, owner, db)
    assert grade_word(book["id"], first_request, owner, db) == first
    assert db.query(WordReceipt).count() == 1
    rejected(404, lambda: grade_word(book["id"], first_request, other, db))
    rejected(409, lambda: grade_word(book["id"], GradeInput(word="banana", mastery="known", version=0, request_id="stale-00001"), owner, db))
    version = first["version"]
    for index, word in enumerate(["banana","cat","dog","earth"]):
        result = grade_word(book["id"], GradeInput(word=word, mastery="known", version=version, request_id="valid-word-"+str(index)), owner, db)
        version = result["version"]
    assert review_points(owner.id, db) == 1 and result["points_earned"] == 1
    repeated = grade_word(book["id"], GradeInput(word="apple", mastery="known", version=version, request_id="repeat-0001"), owner, db)
    assert repeated["state"]["interval"] == first["state"]["interval"]
    assert review_points(owner.id, db) == 1
    practice = CoursePractice(course_id=second, question="测试题", options=["A","B","C","D"],
        correct=0, explanation="原文支持", sources=[{"file_id": attachment["id"], "text":"hello", "page":1}], version=1)
    db.add(practice); db.flush()
    db.add(PracticeAttempt(practice_id=practice.id, request_id="backup-attempt",
                          result={"correct": True, "choice":0}))
    db.commit()
    backup = export_backup(owner, db)
    assert backup["version"] == 2 and backup["learning"]["books"]
    restore_backup(RestoreIn(payload=backup), owner, db)
    assert db.query(WordBook).filter_by(user_id=owner.id).count() == 1
    restore_backup(RestoreIn(payload=backup), other, db)
    restore_backup(RestoreIn(payload=backup), other, db)
    assert db.query(WordBook).filter_by(user_id=other.id).count() == 1
    restored = current_book(other, db)
    assert restored["translations"]["apple"] == "苹果"
    assert restored["states"]["apple"]["mastery"] == "known"
    restored_course = db.scalar(select(CourseSpace).where(CourseSpace.user_id == other.id))
    restored_practice = db.scalar(select(CoursePractice).where(CoursePractice.course_id == restored_course.id))
    assert restored_practice and db.scalar(select(PracticeAttempt).where(PracticeAttempt.practice_id == restored_practice.id))
    source_file = db.get(LearningRecord, restored_practice.sources[0]["file_id"])
    assert source_file.course_id == restored_course.id
    grade_word(restored["id"], GradeInput(word="apple", mastery="fuzzy", version=restored["version"], request_id="after-restore"), other, db)
    restore_backup(RestoreIn(payload=backup), other, db)
    assert current_book(other, db)["states"]["apple"]["mastery"] == "fuzzy"
    from copy import deepcopy
    malformed = deepcopy(backup)
    malformed["learning"]["namespace"] = "malformed-test"
    malformed["learning"]["records"][0]["course_id"] = 99999999
    count_before = db.query(CourseSpace).count()
    rejected(422, lambda: restore_backup(RestoreIn(payload=malformed), other, db))
    assert db.query(CourseSpace).count() == count_before
    assert len(db.scalars(select(CourseSpace).where(CourseSpace.user_id == other.id)).all()) == 1
    restored_records = db.scalars(select(LearningRecord).join(CourseSpace, LearningRecord.course_id == CourseSpace.id).where(CourseSpace.user_id == other.id)).all()
    assert any(item.kind == "attachment" and item.data["filename"] == "test.txt" for item in restored_records)
with SessionLocal() as device:
    owner = device.get(User, owner_id)
    synced = current_book(owner, device)
    assert synced["states"]["apple"]["mastery"] == "known"
    assert synced["version"] == repeated["version"]
    assert synced["cursor"] == repeated["cursor"]
engine.dispose(); temporary.cleanup()
print("PASS editing preserves history, scoped schedule deletion, idempotent daily scoring, stale device protection, cross-session sync, bilingual progress backup and repeated restore")




