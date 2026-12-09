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
    if "tasks" not in insp.get_table_names():
        return
    cols = {c["name"] for c in insp.get_columns("tasks")}
    if "category" not in cols:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE tasks ADD COLUMN category VARCHAR(40) NOT NULL DEFAULT '未分类'"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_tasks_category ON tasks (category)"))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
