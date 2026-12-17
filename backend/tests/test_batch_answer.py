"""批量作答与错题本端到端回归，隔离数据库，模型使用确定性替身。
py -m backend.tests.test_batch_answer
"""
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
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "batch.db")
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import User, CoursePractice, PracticeAttempt
from backend.app.api import create_course_space, CourseSpaceInput
from backend.app.learning import add_course_file, AttachmentInput
from backend.app.course_study import (
    passages, generate_practice, list_practice, answer_practice_batch,
    BatchAnswerIn, BatchAttemptItem, AttemptInput, answer_practice, SourceInput,
)
Base.metadata.create_all(engine)


def make_practice(cid, user, question, correct, file_id, db):
    generated = {"question": question, "options": ["A", "B", "C", "D"],
                 "correct": correct, "explanation": "解释 " + question, "source_ids": [1]}
    with patch("backend.app.course_study.llm.enabled", return_value=True):
        with patch("backend.app.course_study.llm.chat", side_effect=[
            json.dumps(generated),
            json.dumps({"supported": True, "quote": "Speed equals distance divided by time.", "reason": "direct source"}),
        ]):
            return generate_practice(cid, SourceInput(file_id=file_id, question=question), user, db)


with SessionLocal() as db:
    user = User(email="batch@test", name="test", password_hash="test")
    other = User(email="other2@test", name="other", password_hash="test")
    db.add_all([user, other])
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="Math"), user, db)["id"]
    document = fitz.open()
    document.new_page().insert_text((72, 72), "Speed equals distance divided by time. Light travels fast.")
    raw = document.tobytes()
    document.close()
    file_id = add_course_file(cid, AttachmentInput(filename="m.pdf", data=base64.b64encode(raw).decode()), user, db)["id"]

    p1 = make_practice(cid, user, "Q1 speed?", 0, file_id, db)
    p2 = make_practice(cid, user, "Q2 light?", 1, file_id, db)
    p3 = make_practice(cid, user, "Q3 time?", 2, file_id, db)
    ids = [p1["id"], p2["id"], p3["id"]]

    # 批量提交：Q1 答对、Q2 答错、Q3 不选（不提交）
    items = [
        BatchAttemptItem(practice_id=ids[0], choice=0, confidence=3, used_hint=False, seconds=10, version=0, request_id="batch-rid-001"),
        BatchAttemptItem(practice_id=ids[1], choice=0, confidence=3, used_hint=False, seconds=12, version=0, request_id="batch-rid-002"),
    ]
    res = answer_practice_batch(cid, BatchAnswerIn(items=items), user, db)
    assert res["succeeded"] == 2 and res["failed"] == 0, res
    assert res["results"][str(ids[0])]["correct"] is True
    assert res["results"][str(ids[1])]["correct"] is False
    assert answer_practice_batch(cid, BatchAnswerIn(items=items), user, db)["succeeded"] == 2  # 幂等

    # 版本冲突：Q1 用旧 version 返回失败，但不影响其他题
    conflict = BatchAttemptItem(practice_id=ids[0], choice=1, confidence=3, seconds=5, version=0, request_id="batch-rid-003")
    fresh = BatchAttemptItem(practice_id=ids[2], choice=2, confidence=3, seconds=5, version=0, request_id="batch-rid-004")
    res2 = answer_practice_batch(cid, BatchAnswerIn(items=[conflict, fresh]), user, db)
    assert res2["failed"] == 1 and res2["succeeded"] == 1, res2
    assert str(ids[0]) in res2["errors"] and str(ids[2]) in res2["results"]

    # 错题统计：Q1 曾答对但后来版本冲突未再答；Q2 答错一次 → wrong_count=1；Q3 答对
    practices = {p["id"]: p for p in list_practice(cid, user, db)}
    assert practices[ids[1]]["wrong_count"] == 1 and practices[ids[1]]["ever_wrong"] is True
    assert practices[ids[0]]["wrong_count"] == 0 and practices[ids[0]]["ever_wrong"] is False
    assert practices[ids[2]]["wrong_count"] == 0
    assert practices[ids[1]]["attempt_count"] == 1

    # 所有权：其他用户批量作答被拒绝
    try:
        answer_practice_batch(cid, BatchAnswerIn(items=[
            BatchAttemptItem(practice_id=ids[0], choice=0, confidence=3, seconds=5, version=1, request_id="batch-rid-005")
        ]), other, db)
        raise AssertionError("expected rejection")
    except HTTPException as error:
        assert error.status_code == 404

    # 答错后单题重做，确认与批量互操作
    again = answer_practice(cid, ids[1], AttemptInput(choice=1, confidence=3, seconds=8, version=1, request_id="batch-rid-006"), user, db)
    assert again["correct"] is True

engine.dispose()
temporary.cleanup()
print("PASS batch answer partial success, idempotency, version conflict isolation, wrong-book stats, ownership and single/batch interop")
