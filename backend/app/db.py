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


def _migrate_row_ids():
    """旧页面可能继续使用已删除的编号。仅对仍使用可复用主键的旧表执行一次重建。"""
    from sqlalchemy import MetaData, Table
    from sqlalchemy.schema import CreateTable

    names = ("tasks", "exams", "homeworks", "course_spaces", "word_books",
             "learning_records", "course_notes", "profile_facts", "profile_documents")

    def pending(conn):
        definitions = dict(conn.exec_driver_sql("SELECT name, sql FROM sqlite_master WHERE type='table'").all())
        return [name for name in names if name in definitions and "AUTOINCREMENT" not in definitions[name].upper()]

    with engine.connect() as conn:
        if not pending(conn):
            return
        # SQLite 重建父表要求在事务外临时关闭本连接的外键执行，提交前核验关联。
        foreign_keys = conn.exec_driver_sql("PRAGMA foreign_keys").scalar_one()
        conn.commit()
        try:
            if foreign_keys:
                conn.exec_driver_sql("PRAGMA foreign_keys=OFF")
                conn.commit()
            with conn.begin():
                if not conn.connection.driver_connection.in_transaction:
                    conn.exec_driver_sql("BEGIN IMMEDIATE")
                before = set(conn.exec_driver_sql("PRAGMA foreign_key_check").all())
                for name in pending(conn):
                    old = Table(name, MetaData(), autoload_with=conn)
                    temp = f"{name}__autoincrement"
                    replacement = old.to_metadata(old.metadata, name=temp)
                    replacement.dialect_options["sqlite"]["autoincrement"] = True
                    extras = conn.exec_driver_sql("""
                        SELECT sql FROM sqlite_master WHERE tbl_name=?
                        AND type IN ('index', 'trigger') AND sql IS NOT NULL
                    """, (name,)).scalars().all()
                    conn.execute(CreateTable(replacement))
                    columns = ", ".join(conn.dialect.identifier_preparer.quote(c.name)
                                        for c in old.columns if c.computed is None)
                    conn.exec_driver_sql(f"INSERT INTO {temp} ({columns}) SELECT {columns} FROM {name}")
                    conn.exec_driver_sql(f"DROP TABLE {name}")
                    conn.exec_driver_sql(f"ALTER TABLE {temp} RENAME TO {name}")
                    for statement in extras:
                        conn.exec_driver_sql(statement)
                if set(conn.exec_driver_sql("PRAGMA foreign_key_check").all()) - before:
                    raise ValueError("数据库升级产生了无效关联，已回滚")
        finally:
            if foreign_keys:
                conn.exec_driver_sql("PRAGMA foreign_keys=ON")


def _migrate_plan_identity():
    """保留既有计划及成果，阻止版本冲突。"""
    with engine.begin() as conn:
        if not conn.connection.driver_connection.in_transaction:
            conn.exec_driver_sql("BEGIN IMMEDIATE")
        tables = set(inspect(conn).get_table_names())
        if not {"plans", "goals"} <= tables:
            return
        if any(i["name"] == "uq_plans_goal_version" and i["unique"] for i in inspect(conn).get_indexes("plans")):
            return
        # 每组相同目标和版本保留编号最小的路线。其它路线独立展示，
        # 只改所属目标，不移动其阶段、任务、成果或调整记录。
        duplicates = conn.exec_driver_sql("""
            SELECT p.id, p.goal_id FROM plans AS p
            JOIN (SELECT goal_id, version, MIN(id) AS first_id
                  FROM plans GROUP BY goal_id, version HAVING COUNT(*) > 1) AS d
            ON p.goal_id=d.goal_id AND p.version=d.version AND p.id<>d.first_id
            ORDER BY p.id
        """).all()
        has_uid = any(c["name"] == "backup_uid" for c in inspect(conn).get_columns("goals"))
        for plan_id, goal_id in duplicates:
            recovered = conn.exec_driver_sql(f"""
                INSERT INTO goals (user_id, title, detail, deadline, status, analysis, feasibility, created_at
                                   {', backup_uid' if has_uid else ''})
                SELECT user_id, substr(title,1,160) || '（恢复路线 #' || ? || '）', detail, deadline,
                       status, analysis, feasibility, created_at
                       {', lower(hex(randomblob(16)))' if has_uid else ''} FROM goals WHERE id=?
            """, (plan_id, goal_id))
            if recovered.rowcount != 1:
                raise ValueError(f"无法恢复路线 {plan_id}，找不到原目标 {goal_id}")
            conn.exec_driver_sql("UPDATE plans SET goal_id=? WHERE id=?", (recovered.lastrowid, plan_id))
        conn.exec_driver_sql("CREATE UNIQUE INDEX uq_plans_goal_version ON plans(goal_id, version)")


def migrate():
    """轻量幂等迁移：为旧库补上新增列，避免 create_all 对已存在的表无效。"""
    _migrate_row_ids()
    _migrate_plan_identity()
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
        if "completed_at" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE tasks ADD COLUMN completed_at DATETIME"))
                # 旧版直接提交成果不会产生完成日志。仅按同账号下唯一的任务名匹配旧日志。
                if {"milestones", "plans", "goals", "progress_logs", "submissions"} <= tables:
                    conn.execute(text("""
                        WITH unique_titles AS (
                            SELECT g.user_id, t.title, MIN(t.id) AS task_id
                            FROM tasks t JOIN milestones m ON t.milestone_id = m.id
                            JOIN plans p ON p.id = m.plan_id JOIN goals g ON g.id = p.goal_id
                            GROUP BY g.user_id, t.title HAVING COUNT(*) = 1
                        ), events AS (
                            SELECT task_id, created_at FROM submissions
                            UNION ALL
                            SELECT u.task_id, l.created_at FROM unique_titles u
                            JOIN progress_logs l ON l.user_id = u.user_id AND l.type = 'task'
                                AND l.text = '完成任务「' || u.title || '」'
                        ), first_done AS (
                            SELECT task_id, MIN(created_at) AS at FROM events GROUP BY task_id
                        )
                        UPDATE tasks SET completed_at = (SELECT at FROM first_done WHERE task_id = tasks.id)
                        WHERE status = 'done'
                    """))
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
    if "exams" in tables:
        with engine.begin() as conn:
            if "request_id" not in {c["name"] for c in insp.get_columns("exams")}:
                conn.execute(text("ALTER TABLE exams ADD COLUMN request_id VARCHAR(80)"))
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_exams_user_request ON exams (user_id, request_id)"))
    if "course_notes" in tables:
        cols = {c["name"] for c in insp.get_columns("course_notes")}
        if "practice_id" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE course_notes ADD COLUMN practice_id INTEGER"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_course_notes_practice_id ON course_notes (practice_id)"))
    _migrate_backup_identity(tables)


def _migrate_backup_identity(tables):
    """原有记录只分配一次身份，删除后新建的同号对象会获得新身份。"""
    from .models import BackupIdentity

    with engine.begin() as conn:
        inspector = inspect(conn)
        if "user_profiles" in tables and not any(
                c["name"] == "initialized" for c in inspector.get_columns("user_profiles")):
            conn.exec_driver_sql("ALTER TABLE user_profiles ADD COLUMN initialized BOOLEAN NOT NULL DEFAULT 0")
        if "restore_references" in tables:
            columns = {c["name"] for c in inspector.get_columns("restore_references")}
            for name in ("source_uid", "target_uid"):
                if name not in columns:
                    conn.exec_driver_sql(f"ALTER TABLE restore_references ADD COLUMN {name} VARCHAR(32)")
            if "imported_at" not in columns:
                conn.exec_driver_sql("ALTER TABLE restore_references ADD COLUMN imported_at DATETIME")
            if "baseline" not in columns:
                conn.exec_driver_sql("ALTER TABLE restore_references ADD COLUMN baseline VARCHAR(64)")
        for model in BackupIdentity.__subclasses__():
            table = model.__tablename__
            if table not in tables:
                continue
            if not any(c["name"] == "backup_uid" for c in inspector.get_columns(table)):
                conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN backup_uid VARCHAR(32)")
            conn.exec_driver_sql(f"CREATE INDEX IF NOT EXISTS ix_{table}_backup_uid ON {table} (backup_uid)")
            conn.exec_driver_sql(f"UPDATE {table} SET backup_uid=lower(hex(randomblob(16))) WHERE backup_uid IS NULL")


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()



