"""数值答案、作答历史与错题导出回归。python -m backend.tests.test_practice_history"""
import os
from datetime import date, datetime, time, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

temporary = TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "practice-history.db")

from backend.app.api import CourseSpaceInput, create_course_space
from backend.app.course_study import (
    AttemptInput, answer_practice, export_practice, grade_answer, list_practice,
)
from backend.app.db import Base, SessionLocal, engine
from backend.app.models import CoursePractice, PracticeAttempt, User


def check_numeric(reference, response, expected, kind="blank", keyword=None):
    item = CoursePractice(kind=kind, answer_text=reference, keywords=[keyword or reference])
    correct, _, hits = grade_answer(item, None, response)
    assert correct is expected, (reference, response, hits)
    assert bool(hits) is expected, (reference, response, hits)


check_numeric("3.14", "314", False)
check_numeric("3.14", "3.140", True)
check_numeric("2", "12", False)
check_numeric("2", "-2", False)
check_numeric("-2", "−2.0", True)
check_numeric("2", "+2", True)
check_numeric("2", "2、12", False)
check_numeric("12", "1 2", False)
check_numeric("2 米", "12米", False)
check_numeric("2 米", "2.00米", True)
check_numeric("2米", "− 2米", False)
check_numeric("2米", "2米/秒", False, keyword="2")
check_numeric("2℃", "－2℃", False)
check_numeric("-2", "- 2", True)
check_numeric("-2℃", "－ 2.0 ℃", True)
check_numeric("2", "＋ 2", True)
check_numeric("0.2米", "2e−1 米", True)
check_numeric("x+2", "x2", False)
check_numeric("x+2", "x ＋ 2.0", True)
check_numeric("x-2", "x + 2", False)
check_numeric("x-2", "x − 2", True)
check_numeric("x2", "x+2", False)
check_numeric("2℃", "2.0 °C", True)
check_numeric("2m", "2M", False)
check_numeric("1+2*3", "（1+2）×3", False)
check_numeric("(1+2)*3", "（1+2）×3", True)
check_numeric("-2", "（- 2）", True)
for text in ["升高了12度", "升高了2.5度", "升高了-2度", "升高了0.2度"]:
    check_numeric("升高2度", text, False, kind="short", keyword="2")
check_numeric("升高2度", "升高了2.0度", True, kind="short", keyword="2")

Base.metadata.create_all(engine)
with SessionLocal() as db:
    user = User(email="practice@test", name="测试", password_hash="test")
    db.add(user)
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="数学"), user, db)["id"]
    practice = CoursePractice(course_id=cid, question="填入圆周率的近似值____。",
                              kind="blank", answer_text="3.14", keywords=["3.14"],
                              options=[], sources=[], explanation="保留两位小数")
    db.add(practice)
    db.commit()
    untouched = list_practice(cid, user, db)[0]
    assert untouched["attempt_count"] == untouched["wrong_count"] == 0
    assert not untouched["ever_wrong"] and not untouched["history"]
    for i in range(11):
        payload = AttemptInput(answer="314" if i == 0 else "3.140", confidence=2,
                               seconds=15, version=i, request_id=f"attempt-{i}")
        result = answer_practice(cid, practice.id, payload, user, db)
        assert result["correct"] is (i > 0)
        if i == 0:
            assert result["interval"] == 1
        if i in (1, 10):
            row = list_practice(cid, user, db)[0]
            assert row["attempt_count"] == i + 1 and row["wrong_count"] == 1 and row["ever_wrong"]
            assert len(row["history"]) == min(10, i + 1)
            assert row["history"][0]["correct"]
            exported = export_practice(cid, "wrong", user, db)
            assert exported["total"] == 1
            item = exported["items"][0]
            assert item["wrong_count"] == 1 and item["attempt_count"] == len(item["history"]) == i + 1
            assert not item["history"][-1]["correct"] and item["mastery"] == "mastered"

    # UTC 01:00 在西五区是前一天的 20:00。到期题应能正常延长间隔。
    last = db.query(PracticeAttempt).filter_by(practice_id=practice.id).order_by(PracticeAttempt.id.desc()).first()
    last.created_at = datetime.combine(date.today(), time(1))
    practice.due_date = date.today()
    db.commit()
    with patch("backend.app.course_study._local_time", lambda stamp: stamp - timedelta(hours=5)):
        payload = AttemptInput(answer="3.14", confidence=2, seconds=10, version=11, request_id="next-day")
        result = answer_practice(cid, practice.id, payload, user, db)
        assert result["interval"] == 2 and result["due"] == (date.today() + timedelta(days=2)).isoformat()

engine.dispose()
temporary.cleanup()
print("PASS 数值填空、数字关键词边界、全量错题统计与导出")
