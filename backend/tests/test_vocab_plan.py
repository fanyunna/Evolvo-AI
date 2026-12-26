"""提取结果可以完整生成一个复习计划，包括原先超出 200 词的长词表。"""
import os
from pathlib import Path
from tempfile import TemporaryDirectory

temporary = TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "vocab-plan.db")
os.environ["DEEPSEEK_API_KEY"] = ""

from backend.app import api
from backend.app.db import Base, SessionLocal, engine
from backend.app.models import User
from backend.app.schemas import ReviewPlanIn, VocabIn

Base.metadata.create_all(engine)
with SessionLocal() as db:
    user = User(name="测试", email="plan@test", password_hash="test")
    db.add(user)
    db.commit()
    compound = api.build_vocab(VocabIn(text="ice-cream isn’t mother-in-law state-of-the-art independence"), user)
    assert compound["words"] == ["ice-cream", "independence", "isn't", "mother-in-law", "state-of-the-art"]
    assert api.create_review_plan(ReviewPlanIn(words=compound["words"]), user, db)["word_count"] == 5
    for size, prefix in ((200, "term"), (201, "term"), (201, "x" * 70), (1001, "word")):
        sample = [prefix + chr(97 + i // 676) + chr(97 + i // 26 % 26) + chr(97 + i % 26)
                  for i in range(size - 1)] + ["isn't"]
        vocab = api.build_vocab(VocabIn(text=" ".join(sample)), user)
        assert vocab["count"] == size
        created = api.create_review_plan(ReviewPlanIn(words=vocab["words"]), user, db)
        assert created["word_count"] == size
        plan = api.get_plan(created["goal_id"], user, db)
        assert len(plan["milestones"]) == 7
        learned = []
        for ms in plan["milestones"]:
            for task in ms["tasks"]:
                description = task["description"]
                assert len(description) <= 2000
                if description.startswith("新学："):
                    group = description[3:].split("。")[0].split("、")
                    assert 1 <= len(group) <= 50
                    learned.extend(group)
        assert learned == vocab["words"]

engine.dispose()
temporary.cleanup()
print("PASS 长词表生成计划，无丢词或重复，任务可完整备份")
