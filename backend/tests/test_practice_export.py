"""题库/错题本导出接口端到端回归，隔离数据库，模型使用确定性替身。
py -m backend.tests.test_practice_export
"""
import base64
import json
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

import fitz
from fastapi import HTTPException

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "export.db")
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import User
from backend.app.api import create_course_space, CourseSpaceInput
from backend.app.learning import add_course_file, AttachmentInput
from backend.app.course_study import (
    generate_practice, export_practice, answer_practice_batch,
    BatchAnswerIn, BatchAttemptItem, SourceInput,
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
    user = User(email="exp@test", name="exp", password_hash="test")
    other = User(email="exp-other@test", name="other", password_hash="test")
    db.add_all([user, other])
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="导出测试课程"), user, db)["id"]
    document = fitz.open()
    document.new_page().insert_text((72, 72), "Speed equals distance divided by time. Light travels fast.")
    raw = document.tobytes()
    document.close()
    file_id = add_course_file(cid, AttachmentInput(filename="m.pdf", data=base64.b64encode(raw).decode()), user, db)["id"]

    p1 = make_practice(cid, user, "Q1 speed?", 0, file_id, db)
    p2 = make_practice(cid, user, "Q2 light?", 1, file_id, db)
    p3 = make_practice(cid, user, "Q3 time?", 2, file_id, db)
    ids = [p1["id"], p2["id"], p3["id"]]

    # Q1 答对（独立掌握），Q2 答错（进错题本），Q3 不作答（未接触）
    items = [
        BatchAttemptItem(practice_id=ids[0], choice=0, confidence=3, used_hint=False, seconds=10, version=0, request_id="exp-rid-01"),
        BatchAttemptItem(practice_id=ids[1], choice=0, confidence=3, used_hint=False, seconds=12, version=0, request_id="exp-rid-02"),
    ]
    answer_practice_batch(cid, BatchAnswerIn(items=items), user, db)

    # 全部导出
    all_data = export_practice(cid, "all", user, db)
    assert all_data["total"] == 3 and all_data["course_name"] == "导出测试课程", all_data
    first = all_data["items"][0]
    assert all(k in first for k in ("question", "options", "correct", "answer", "explanation",
                                    "sources", "mastery", "wrong_count", "history")), first
    assert first["answer"] == first["options"][first["correct"]], first  # 答案文本与索引一致
    assert first["explanation"].startswith("解释"), first

    # 错题本只含答错那道
    wrong = export_practice(cid, "wrong", user, db)
    assert wrong["total"] == 1 and wrong["items"][0]["question"] == "Q2 light?", wrong
    assert wrong["items"][0]["wrong_count"] == 1, wrong

    # 已掌握 / 待复习
    mastered = export_practice(cid, "mastered", user, db)
    assert mastered["total"] == 1 and mastered["items"][0]["question"] == "Q1 speed?", mastered
    review = export_practice(cid, "review", user, db)
    assert review["total"] == 2 and all(i["mastery"] != "mastered" for i in review["items"]), review

    # 非法范围被拒绝
    try:
        export_practice(cid, "bogus", user, db)
        raise AssertionError("非法范围未被拒绝")
    except HTTPException as e:
        assert e.status_code == 400

    # 越权访问他人课程被拒绝
    try:
        export_practice(cid, "all", other, db)
        raise AssertionError("越权未被拒绝")
    except HTTPException as e:
        assert e.status_code == 404

engine.dispose()
print("题库/错题本导出测试：全部通过")
