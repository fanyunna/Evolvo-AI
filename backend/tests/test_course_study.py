"""资料问答到诊断复习的完整回归，隔离数据库，模型使用确定性替身。"""
import base64
import json
import os
import tempfile
from pathlib import Path
from unittest.mock import patch
from datetime import date, timedelta
import fitz
from fastapi import HTTPException

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "study.db")
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import User, CoursePractice, PracticeAttempt
from backend.app.api import create_course_space, CourseSpaceInput, delete_course_space
from backend.app.learning import add_course_file, AttachmentInput, learning_today, schedule, ScheduleInput
from backend.app.course_study import (
    passages, source_chat, SourceInput, generate_practice, list_practice,
    answer_practice, AttemptInput,
)
Base.metadata.create_all(engine)

def rejects(code, action):
    try:
        action()
    except HTTPException as error:
        assert error.status_code == code
    else:
        raise AssertionError("expected rejection")

with SessionLocal() as db:
    user = User(email="study@test", name="test", password_hash="test")
    other = User(email="other@test", name="other", password_hash="test")
    db.add_all([user, other])
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="Physics"), user, db)["id"]
    document = fitz.open()
    document.new_page().insert_text((72,72), "Speed equals distance divided by time.")
    raw = document.tobytes()
    document.close()
    file_id = add_course_file(cid, AttachmentInput(filename="lesson.pdf", data=base64.b64encode(raw).decode()), user, db)["id"]
    chunks = passages(cid, file_id, user, db)
    assert chunks[0]["page"] == 1 and "Speed" in chunks[0]["text"]
    rejects(404, lambda: passages(cid, file_id, other, db))
    payload = SourceInput(file_id=file_id, question="Speed")
    with patch("backend.app.course_study.llm.enabled", return_value=True):
        with patch("backend.app.course_study.llm.chat", return_value=json.dumps({"answer":"distance/time", "source_ids":[1]})):
            assert source_chat(cid, payload, user, db)["sources"][0]["filename"] == "lesson.pdf"
        with patch("backend.app.course_study.llm.chat", return_value=json.dumps({"answer":"bad", "source_ids":[999]})):
            rejects(502, lambda: source_chat(cid, payload, user, db))
        generated = {"question":"How is speed calculated?", "options":["d/t","t/d","d*t","d+t"],
                     "correct":0, "explanation":"Divide distance by time.", "source_ids":[1]}
        with patch("backend.app.course_study.llm.chat", side_effect=[json.dumps(generated), json.dumps({"supported": True, "quote": "Speed equals distance divided by time.", "reason": "direct source"})]):
            practice = generate_practice(cid, payload, user, db)
    assert "correct" not in practice and "explanation" not in practice
    assert any(item["kind"] == "practice" for item in learning_today(user, db))
    first = AttemptInput(choice=1, confidence=3, seconds=15, version=0, request_id="attempt-0001")
    rejects(404, lambda: answer_practice(cid, practice["id"], first, other, db))
    result = answer_practice(cid, practice["id"], first, user, db)
    assert not result["correct"] and result["due"] == (date.today()+timedelta(days=1)).isoformat()
    assert answer_practice(cid, practice["id"], first, user, db) == result
    assert db.query(PracticeAttempt).count() == 1
    assert len(list_practice(cid, user, db)[0]["history"]) == 1
    rejects(409, lambda: answer_practice(cid, practice["id"], AttemptInput(
        choice=0, confidence=3, seconds=10, version=0, request_id="attempt-0002"), user, db))
    second = answer_practice(cid, practice["id"], AttemptInput(
        choice=0, confidence=3, seconds=10, version=1, request_id="attempt-0003"), user, db)
    assert second["correct"] and second["interval"] == 1
    planned = schedule(ScheduleInput(), user, db)
    assert any(item["key"] == "practice-"+str(practice["id"]) for day in planned["days"] for item in day["items"])
    assert not any(item["kind"] == "practice" for item in learning_today(user, db))
    with patch("backend.app.course_study.llm.enabled", return_value=False):
        rejects(503, lambda: source_chat(cid, payload, user, db))
    delete_course_space(cid, user, db)
    assert db.query(CoursePractice).count() == 0 and db.query(PracticeAttempt).count() == 0
engine.dispose()
temporary.cleanup()
print("PASS PDF sources, ownership, citations, hidden answers, diagnosis, idempotency, stale versions, due scheduling and cascade cleanup")


