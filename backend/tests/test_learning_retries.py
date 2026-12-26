"""python -m backend.tests.test_learning_retries"""
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from uuid import uuid4

temporary = TemporaryDirectory()
os.environ.update(EVOLVE_DB=str(Path(temporary.name) / "retries.db"), DEEPSEEK_API_KEY="")

from fastapi import HTTPException
from pydantic import ValidationError
from backend.app.db import Base, SessionLocal, engine
from backend.app.learning import RecordInput, add_record, edit_record
from backend.app.models import CourseSpace, LearningRecord, User


Base.metadata.create_all(engine)
with SessionLocal() as db:
    user = User(name="重试", email="retry@example.test", password_hash="unused")
    db.add(user)
    db.flush()
    course = CourseSpace(user_id=user.id, name="数学")
    other = CourseSpace(user_id=user.id, name="英语")
    db.add_all([course, other])
    db.commit()
    uid, cid, other_cid, stamp = user.id, course.id, other.id, course.updated_at

request = RecordInput(kind="task", title="第一章", request_id=uuid4().hex)
barrier = Barrier(2)


def create(_):
    with SessionLocal() as db:
        owner = db.get(User, uid)
        barrier.wait(timeout=10)
        return add_record(cid, request, owner, db)


with ThreadPoolExecutor(max_workers=2) as pool:
    first, second = pool.map(create, range(2))
assert first == second
assert "request_id" not in first


def conflict(course_id, payload):
    with SessionLocal() as db:
        try:
            add_record(course_id, payload, db.get(User, uid), db)
        except HTTPException as exc:
            assert exc.status_code == 409
        else:
            raise AssertionError("同编号不同内容应拒绝")


conflict(cid, request.model_copy(update={"title": "不同标题"}))
conflict(cid, request.model_copy(update={"kind": "evidence"}))
conflict(other_cid, request)
with SessionLocal() as db:
    owner = db.get(User, uid)
    assert add_record(cid, request, owner, db) == first
    assert db.get(CourseSpace, cid).updated_at == stamp
    assert db.query(LearningRecord).one().backup_uid == request.request_id
    edited = edit_record(cid, first["id"], RecordInput(
        kind="task", title="修订后", revision=first["revision"]), owner, db)
conflict(cid, request)

with SessionLocal() as db:
    owner = db.get(User, uid)
    assert db.query(LearningRecord).one().data["title"] == edited["title"] == "修订后"
    # 旧版客户端不带编号，仍允许两次新建同名记录。
    legacy = RecordInput(kind="task", title="第一章")
    assert add_record(cid, legacy, owner, db)["id"] != add_record(cid, legacy, owner, db)["id"]
    assert db.query(LearningRecord).count() == 3
try:
    RecordInput(kind="task", title="第一章", request_id="bad")
except ValidationError:
    pass
else:
    raise AssertionError("拒绝无效编号")

engine.dispose()
temporary.cleanup()
print("PASS 学习记录并发保存、响应丢失重试、编号冲突、旧版兼容")
