"""2026-12-19 修复回归：旧库多题型迁移、主观题变式降级、突击复习去重与出处校验。"""
import json
import os
import pathlib
import shutil
import sqlite3
import tempfile
import uuid
from datetime import date
from unittest.mock import patch

_TEMP_ROOT = pathlib.Path(tempfile.gettempdir()) / f"evolve_fix_regressions_{uuid.uuid4().hex}"
_TEMP_ROOT.mkdir(parents=True, exist_ok=True)
_DB = _TEMP_ROOT / "legacy.db"

# 模拟多题型改造前的旧库：course_practices.correct 为 NOT NULL，且没有 kind/answer_text/keywords/variant_of
con = sqlite3.connect(_DB)
con.executescript("""
CREATE TABLE course_spaces (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    name VARCHAR(100) NOT NULL,
    materials TEXT NOT NULL DEFAULT '',
    progress TEXT NOT NULL DEFAULT '',
    questions TEXT NOT NULL DEFAULT '',
    updated_at DATETIME
);
CREATE TABLE course_practices (
    id INTEGER PRIMARY KEY,
    course_id INTEGER NOT NULL,
    question TEXT NOT NULL,
    options JSON NOT NULL,
    correct INTEGER NOT NULL,
    explanation TEXT NOT NULL,
    sources JSON NOT NULL,
    due_date DATE NOT NULL,
    interval INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 0
);
""")
con.commit()
con.close()

os.environ["EVOLVE_DB"] = str(_DB)

from fastapi import HTTPException
from sqlalchemy import select
from backend.app.db import Base, engine, migrate, SessionLocal
from backend.app.models import User, CoursePractice
from backend.app.api import create_course_space, CourseSpaceInput
from backend.app.course_study import generate_practice_variant, grade_answer
from backend.app.cram import CramInput, _ai_highlights

migrate()
Base.metadata.create_all(engine)

# 1) 旧库迁移后 correct 允许 NULL，主观题可正常插入
con = sqlite3.connect(_DB)
info = {r[1]: r for r in con.execute("PRAGMA table_info(course_practices)")}
con.close()
assert {"kind", "answer_text", "keywords", "variant_of"} <= set(info), info.keys()
assert info["correct"][3] == 0, info["correct"]  # notnull=0

with SessionLocal() as db:
    user = User(email="fix@test", name="fix", password_hash="test")
    db.add(user)
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="修复测试课"), user, db)["id"]
    subjective = CoursePractice(
        course_id=cid, question="迁移后的主观题", kind="short", options=[], correct=None,
        answer_text="参考答案", keywords=["参考", "答案"], explanation="解析", sources=[],
        due_date=date.today(), interval=0, version=0,
    )
    db.add(subjective)
    db.commit()
    assert subjective.id and subjective.correct is None
    print("PASS legacy migration rebuilds course_practices and accepts NULL correct")

    # 2) 主观题无模型变式：生成合法的主观题结构，且可判分
    source_chunk = {
        "id": 1, "file_id": None, "filename": "优化方法.txt", "page": 1, "location": "文本段",
        "text": "梯度下降是一种优化方法，它沿着负梯度方向更新参数。学习率控制每次更新的步长，学习率过大可能震荡。",
    }
    original = CoursePractice(
        course_id=cid, question="请简述梯度下降的核心思想", kind="short", options=[], correct=None,
        answer_text="沿负梯度方向更新参数", keywords=["梯度", "参数"], explanation="解析",
        sources=[source_chunk], due_date=date.today(), interval=0, version=0,
    )
    db.add(original)
    db.commit()
    db.refresh(original)
    with patch("backend.app.course_study.llm.enabled", return_value=False):
        variant = generate_practice_variant(cid, original.id, user, db)
    stored_variant = db.get(CoursePractice, variant["id"])
    assert variant["fallback"] is True and variant["kind"] == "short", variant
    assert stored_variant.correct is None and stored_variant.options == []
    assert stored_variant.answer_text and stored_variant.keywords
    assert grade_answer(stored_variant, None, stored_variant.answer_text)[0] is True
    print("PASS subjective variant local fallback is valid and gradable")

    # 3) 模型返回题型不一致时自动回退为合法的原题型变式，不再生成坏题
    second = CoursePractice(
        course_id=cid, question="另一道简答题", kind="short", options=[], correct=None,
        answer_text="参考答案", keywords=["参考"], explanation="解析", sources=[source_chunk],
        due_date=date.today(), interval=0, version=0,
    )
    db.add(second)
    db.commit()
    db.refresh(second)
    wrong_kind = {
        "kind": "choice", "question": "模型答非所问地返回了选择题", "options": ["A", "B", "C", "D"],
        "correct": 0, "explanation": "解析", "source_ids": [1],
    }
    with patch("backend.app.course_study.llm.enabled", return_value=True), \
         patch("backend.app.course_study.llm.chat", return_value=json.dumps(wrong_kind)):
        fallback_variant = generate_practice_variant(cid, second.id, user, db)
    stored_fallback = db.get(CoursePractice, fallback_variant["id"])
    assert fallback_variant["kind"] == "short" and fallback_variant["fallback"] is True, fallback_variant
    assert stored_fallback.options == [] and stored_fallback.correct is None
    assert stored_fallback.answer_text and stored_fallback.keywords
    print("PASS variant kind mismatch falls back to valid subjective variant")

    # 4) 突击复习 file_ids 去重 + AI 输出了不存在的页码时不伪造出处
    assert CramInput(file_ids=[1, 1, 2, 2]).file_ids == [1, 2]
    chunks = [
        {"id": 1, "page": 1, "location": "页", "text": "交换机启动时从 Flash 加载 IOS 镜像。"},
        {"id": 2, "page": 2, "location": "页", "text": "VLAN 用于隔离广播域，不同 VLAN 之间通信需要三层设备。"},
    ]
    ai_result = {
        "summary": "交换机和 VLAN。",
        "points": [
            {"title": "IOS 镜像", "detail": "从 Flash 加载", "page": 1},
            {"title": "不存在的页码", "detail": "模型编造的页码", "page": 999},
        ],
        "must_memorize": ["Flash", "VLAN"],
        "confusable": [],
    }
    with patch("backend.app.cram.llm.chat_json", return_value=ai_result):
        highlights = _ai_highlights(chunks, "资料.txt", "", "standard")
    pages = [p["source"]["page"] for p in highlights["points"]]
    assert pages == [1, None], pages
    assert highlights["points"][1]["source"]["location"] == ""
    print("PASS cram dedupes file ids and drops nonexistent source pages")

engine.dispose()
shutil.rmtree(_TEMP_ROOT, ignore_errors=True)
print("修复回归测试：全部通过")
