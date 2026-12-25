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
        cols_info = {c["name"]: c for c in insp.get_columns("course_practices")}
        cols = set(cols_info)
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
        # 旧库的 correct 列是 NOT NULL；主观题 correct 为 NULL，SQLite 需重建表才能放宽约束。
        if "correct" in cols_info and not cols_info["correct"].get("nullable", True):
            with engine.begin() as conn:
                conn.execute(text("""
                    CREATE TABLE course_practices__new (
                        id INTEGER NOT NULL PRIMARY KEY,
                        course_id INTEGER NOT NULL,
                        question TEXT NOT NULL,
                        kind VARCHAR(16) NOT NULL DEFAULT 'choice',
                        options JSON NOT NULL,
                        correct INTEGER,
                        answer_text TEXT,
                        keywords JSON NOT NULL DEFAULT '[]',
                        explanation TEXT NOT NULL,
                        sources JSON NOT NULL,
                        due_date DATE NOT NULL,
                        interval INTEGER NOT NULL DEFAULT 0,
                        version INTEGER NOT NULL DEFAULT 0,
                        variant_of INTEGER
                    )
                """))
                conn.execute(text("""
                    INSERT INTO course_practices__new
                        (id, course_id, question, kind, options, correct, answer_text, keywords,
                         explanation, sources, due_date, interval, version, variant_of)
                    SELECT id, course_id, question, COALESCE(kind, 'choice'), options, correct, answer_text,
                           COALESCE(keywords, '[]'), explanation, sources, due_date, interval, version, variant_of
                    FROM course_practices
                """))
                conn.execute(text("DROP TABLE course_practices"))
                conn.execute(text("ALTER TABLE course_practices__new RENAME TO course_practices"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_course_practices_course_id ON course_practices (course_id)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_course_practices_variant_of ON course_practices (variant_of)"))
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



