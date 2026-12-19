from __future__ import annotations

import os
import pathlib

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

BASE_DIR = pathlib.Path(__file__).resolve().parent.parent
DB_PATH = os.getenv("EVOLVE_DB", str(BASE_DIR / "evolve.db"))

engine = create_engine(
    f"sqlite:///{DB_PATH}",
    connect_args={"check_same_thread": False},
    future=True,
)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def migrate():
    """轻量幂等迁移：为旧库补上新增列，避免 create_all 对已存在的表无效。"""
    insp = inspect(engine)
    if "users" in insp.get_table_names() and "role" not in {c["name"] for c in insp.get_columns("users")}:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN role VARCHAR(20) NOT NULL DEFAULT 'user'"))
    if "word_books" in insp.get_table_names() and "translations" not in {c["name"] for c in insp.get_columns("word_books")}:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE word_books ADD COLUMN translations JSON NOT NULL DEFAULT '{}'"))
    if "word_progress" in insp.get_table_names() and "cursor" not in {c["name"] for c in insp.get_columns("word_progress")}:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE word_progress ADD COLUMN cursor INTEGER NOT NULL DEFAULT 0"))
    if "profile_facts" in insp.get_table_names():
        if "document_id" not in {c["name"] for c in insp.get_columns("profile_facts")}:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE profile_facts ADD COLUMN document_id INTEGER"))
        with engine.begin() as conn:
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_profile_facts_document_id ON profile_facts (document_id)"))
    tables = set(insp.get_table_names())
    if "tasks" in tables:
        cols = {c["name"] for c in insp.get_columns("tasks")}
        if "category" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE tasks ADD COLUMN category VARCHAR(40) NOT NULL DEFAULT '未分类'"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_tasks_category ON tasks (category)"))
        if "locked" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE tasks ADD COLUMN locked BOOLEAN NOT NULL DEFAULT 0"))
    if "plan_adjustments" in tables:
        cols = {c["name"] for c in insp.get_columns("plan_adjustments")}
        if "snapshot" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE plan_adjustments ADD COLUMN snapshot JSON"))
    if "course_practices" in tables:
        cols = {c["name"] for c in insp.get_columns("course_practices")}
        if "variant_of" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE course_practices ADD COLUMN variant_of INTEGER"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_course_practices_variant_of ON course_practices (variant_of)"))
        # 多题型：老库默认按选择题处理，答案字段可空
        if "kind" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE course_practices ADD COLUMN kind VARCHAR(16) NOT NULL DEFAULT 'choice'"))
        if "answer_text" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE course_practices ADD COLUMN answer_text TEXT"))
        if "keywords" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE course_practices ADD COLUMN keywords JSON NOT NULL DEFAULT '[]'"))
    if "course_notes" in tables:
        cols = {c["name"] for c in insp.get_columns("course_notes")}
        if "practice_id" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE course_notes ADD COLUMN practice_id INTEGER"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_course_notes_practice_id ON course_notes (practice_id)"))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()



