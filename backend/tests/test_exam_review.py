"""期末复习题库回归：多文件批量出题、批量原文审核、错题变式题与复用。"""
import base64
import json
import os
import pathlib
import tempfile
from unittest.mock import patch

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(pathlib.Path(temporary.name) / "exam-review.db")

from backend.app.db import Base, SessionLocal, engine
from backend.app.models import User
from backend.app.api import create_course_space, CourseSpaceInput
from backend.app.learning import add_course_file, AttachmentInput
from backend.app.course_study import (
    AttemptInput,
    ReviewGenerateInput,
    answer_practice,
    generate_practice_variant,
    generate_review_set,
    list_practice,
)

Base.metadata.create_all(engine)

with SessionLocal() as db:
    user = User(email="exam@test", name="测试", password_hash="test")
    other = User(email="other@test", name="其他", password_hash="test")
    db.add_all([user, other])
    db.commit()
    course_id = create_course_space(CourseSpaceInput(name="生物化学"), user, db)["id"]
    first_text = "光合作用把光能转化为化学能。叶绿体是光合作用的主要场所。"
    second_text = "细胞呼吸在线粒体中进行，并释放能量。葡萄糖是主要呼吸底物。"
    file_a = add_course_file(
        course_id,
        AttachmentInput(filename="第一章.txt", data=base64.b64encode(first_text.encode()).decode()),
        user, db,
    )["id"]
    file_b = add_course_file(
        course_id,
        AttachmentInput(filename="第二章.txt", data=base64.b64encode(second_text.encode()).decode()),
        user, db,
    )["id"]

    generated = {
        "questions": [
            {
                "question": "光合作用的主要场所是哪里？",
                "options": ["叶绿体", "线粒体", "细胞核", "核糖体"],
                "correct": 0,
                "explanation": "资料指出叶绿体是光合作用的主要场所。",
                "source_ids": [1],
            },
            {
                "question": "细胞呼吸主要发生在哪里？",
                "options": ["叶绿体", "线粒体", "液泡", "高尔基体"],
                "correct": 1,
                "explanation": "资料指出细胞呼吸在线粒体中进行。",
                "source_ids": [2],
            },
        ]
    }
    verified = {
        "items": [
            {"index": 0, "supported": True, "quote": "叶绿体是光合作用的主要场所", "reason": "原文支持"},
            {"index": 1, "supported": True, "quote": "细胞呼吸在线粒体中进行", "reason": "原文支持"},
        ]
    }
    with patch("backend.app.course_study.llm.enabled", return_value=True), patch(
        "backend.app.course_study.llm.chat", side_effect=[json.dumps(generated, ensure_ascii=False), json.dumps(verified, ensure_ascii=False)]
    ):
        result = generate_review_set(
            course_id,
            ReviewGenerateInput(file_ids=[file_a, file_b], topic="细胞能量", count=2),
            user, db,
        )
    assert result["count"] == 2 and len(result["created"]) == 2
    assert all(item["variant_of"] is None for item in result["created"])

    original_id = result["created"][0]["id"]
    wrong = answer_practice(
        course_id, original_id,
        AttemptInput(choice=1, confidence=2, used_hint=False, seconds=20, version=0, request_id="wrong-0001"),
        user, db,
    )
    assert wrong["correct"] is False

    variant_payload = {
        "question": "下列哪项是光合作用发生的场所？",
        "options": ["线粒体", "叶绿体", "溶酶体", "中心体"],
        "correct": 1,
        "explanation": "叶绿体是光合作用的主要场所。",
        "source_ids": [1],
    }
    variant_verified = {"supported": True, "quote": "叶绿体是光合作用的主要场所", "reason": "原文支持"}
    with patch("backend.app.course_study.llm.enabled", return_value=True), patch(
        "backend.app.course_study.llm.chat",
        side_effect=[json.dumps(variant_payload, ensure_ascii=False), json.dumps(variant_verified, ensure_ascii=False)],
    ):
        variant = generate_practice_variant(course_id, original_id, user, db)
    assert variant["variant_of"] == original_id and variant["reused"] is False
    assert generate_practice_variant(course_id, original_id, user, db)["reused"] is True
    assert len(list_practice(course_id, user, db)) == 3

    # 未配置大模型时的本地兜底：直接从资料句子生成带原文依据的填空题。
    # 显式关闭模型，避免开发机上配置了 Key 时测试走向真实 AI 路径。
    with patch("backend.app.course_study.llm.enabled", return_value=False):
        local = generate_review_set(
            course_id,
            ReviewGenerateInput(file_ids=[file_a, file_b], topic="", count=2),
            user, db,
        )
    assert local["fallback"] is True and local["count"] == 2
    assert all("____" in item["question"] for item in local["created"])
    local_original = local["created"][0]
    with patch("backend.app.course_study.llm.enabled", return_value=False):
        local_variant = generate_practice_variant(course_id, local_original["id"], user, db)
    assert local_variant["fallback"] is True and local_variant["variant_of"] == local_original["id"]

engine.dispose()
temporary.cleanup()
print("PASS multi-file exam generation, batch source verification, local fallback, wrong-answer variant and idempotent reuse")
