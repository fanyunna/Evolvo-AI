"""仅在临时库测试首次启动与演示账号重建。"""
import os
import runpy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

temporary = TemporaryDirectory()
custom = Path(temporary.name) / "evolve-demo.db"
os.environ.update(EVOLVE_DB=str(custom), DEEPSEEK_API_KEY="")
from backend.app import seed
from backend.app.db import engine, SessionLocal
from backend.app.models import CourseNote, CourseSpace, User, WordBook, WordProgress, WordSelection


def launched_modules():
    here = Path.cwd()
    try:
        with patch("subprocess.run") as run:
            runpy.run_path(str(Path(__file__).resolve().parents[2] / "run.py"))
        return [call.args[0][2] for call in run.call_args_list]
    finally:
        os.chdir(here)


assert launched_modules() == ["backend.app.seed", "uvicorn"]
seed.run()
assert launched_modules() == ["uvicorn"]
with SessionLocal() as db:
    demo = db.query(User).filter_by(email=seed.DEMO_EMAIL).one()
    course = db.query(CourseSpace).filter_by(user_id=demo.id).first()
    book = WordBook(user_id=demo.id, name="演示账号的词书", words=["apple"])
    other = User(name="正常账号", email="other@example.test", password_hash="unused")
    db.add_all([book, other, CourseNote(course_id=course.id, title="旧笔记", content="内容")])
    db.flush()
    db.add_all([WordProgress(book_id=book.id, states={}), WordSelection(user_id=demo.id, book_id=book.id),
                WordBook(user_id=other.id, name="正常账号的词书", words=["banana"])])
    db.commit()
    owner = other.id

with patch.object(seed.ai_engine, "build_plan_blueprint", side_effect=RuntimeError("模拟中断")):
    try:
        seed.run()
    except RuntimeError as exc:
        assert str(exc) == "模拟中断"
    else:
        raise AssertionError("模拟失败应阻止提交")
with SessionLocal() as db:
    assert db.query(CourseNote).count() == 1 and db.query(WordBook).count() == 2

seed.run()
with SessionLocal() as db:
    assert db.query(WordBook).one().user_id == owner
    assert all(db.query(model).count() == 0 for model in (CourseNote, WordProgress, WordSelection))
    assert db.query(User).count() == 2

engine.dispose()
temporary.cleanup()
print("PASS 自定义库路径、重建演示数据失败回滚、演示笔记与词书清理、其他账号保留")
