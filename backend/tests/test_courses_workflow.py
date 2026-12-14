import os, tempfile, pathlib
from unittest.mock import patch
temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(pathlib.Path(temporary.name) / "courses.db")
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import User
from backend.app.api import *
Base.metadata.create_all(engine)
with SessionLocal() as db:
    first = User(email="a@test", name="a", password_hash="test")
    second = User(email="b@test", name="b", password_hash="test")
    db.add_all([first, second])
    db.commit()
    course = create_course_space(CourseSpaceInput(name="数学", materials="函数求导需要识别复合结构"), first, db)
    cid = course["id"]
    assert list_course_spaces(second, db) == []
    try:
        course_turns(cid, second, db)
        raise AssertionError("isolation failed")
    except HTTPException as error:
        assert error.status_code == 404
    with patch("backend.app.api.llm.enabled", return_value=True), patch("backend.app.api.llm.chat", return_value="先识别内层函数"):
        turn = tutor_course(cid, TutorInput(question="函数求导", attempt="求外层", mode="hint"), first, db)
    assert turn["sources"]
    correct_turn(cid, turn["id"], CorrectionInput(correction="需要补充条件"), first, db)
    assert export_course_space(cid, first, db)["turns"][0]["correction"] == "需要补充条件"
    with patch("backend.app.api.llm.enabled", return_value=False):
        try:
            tutor_course(cid, TutorInput(question="下一步", mode="hint"), first, db)
            raise AssertionError("expected 503")
        except HTTPException as error:
            assert error.status_code == 503
    assert len(course_turns(cid, first, db)) == 1
    delete_course_space(cid, first, db)
    assert list_course_spaces(first, db) == []
engine.dispose()
temporary.cleanup()
print("PASS persistence, isolation, tutoring, retrieval, correction, export, failure, deletion")
