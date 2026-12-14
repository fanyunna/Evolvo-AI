"""八项改版的权限、问卷和导入回归，使用隔离数据库。"""
import os
import tempfile
from datetime import date
from pathlib import Path
from fastapi import HTTPException
from pydantic import ValidationError

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "revision.db")
from backend.app.db import Base, engine, SessionLocal, migrate
from backend.app.models import User, Exam, Homework
from backend.app.revision import (
    administrator, users, change_role, RoleInput, insights, preferences, PreferencesInput,
    import_homeworks, ImportInput,
)
Base.metadata.create_all(engine)
migrate()
migrate()

def rejected(code, operation):
    try:
        operation()
    except HTTPException as error:
        assert error.status_code == code
    else:
        raise AssertionError("expected permission rejection")

with SessionLocal() as db:
    admin = User(email="admin@test", name="管理员", password_hash="test", role="admin")
    normal = User(email="user@test", name="用户", password_hash="test")
    db.add_all([admin, normal])
    db.commit()
    assert normal.role == "user"
    rejected(403, lambda: administrator(normal))
    assert administrator(admin) == admin
    assert len(users(admin, db)) == 2
    rejected(400, lambda: change_role(admin.id, RoleInput(role="user"), admin, db))
    change_role(normal.id, RoleInput(role="admin"), admin, db)
    assert normal.role == "admin"
    change_role(normal.id, RoleInput(role="user"), admin, db)
    preferences(PreferencesInput(mbti="INFP", answers=[1, 2, 3, 4]), normal, db)
    rejected(422, lambda: preferences(PreferencesInput(answers=[0, 2, 3, 4]), normal, db))
    assert "INFP" in insights(normal, db)["preferences"]
    assert not insights(admin, db)["preferences"]
    db.add(Exam(user_id=normal.id, subject="数学", title="阶段测验", exam_date=date.today(), target_score=80, actual_score=60))
    db.commit()
    assert insights(normal, db)["subjects"][0]["evidence"][0]["score"] == 60
    assert not insights(admin, db)["subjects"]
    payload = ImportInput(items=[{"course":"数学", "title":"第一章", "due_date":"2027-01-01"}] * 2)
    assert import_homeworks(payload, normal, db)["created"] == 1
    assert import_homeworks(payload, normal, db)["created"] == 0
    assert db.query(Homework).filter_by(user_id=admin.id).count() == 0
engine.dispose()
temporary.cleanup()
print("PASS roles, ordinary-user defaults, admin checks, preferences, score evidence isolation and idempotent classified import")
