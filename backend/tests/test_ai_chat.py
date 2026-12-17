"""AI 对话历史回归：持久化、规则记忆、模型上下文、清空与账号隔离。"""
import json
import os
import pathlib
import tempfile
from unittest.mock import patch

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(pathlib.Path(temporary.name) / "ai-chat.db")

from backend.app.db import Base, SessionLocal, engine
from backend.app.models import User
from backend.app.schemas import ChatIn
from backend.app.api import ai_chat, ai_messages, clear_ai_messages

Base.metadata.create_all(engine)

with SessionLocal() as db:
    user = User(email="chat@test", name="对话测试", password_hash="test")
    other = User(email="other-chat@test", name="其他用户", password_hash="test")
    db.add_all([user, other])
    db.commit()

    context = {
        "summary": {"done": 2, "total": 5, "pct": 40, "pace": 30, "overdue": 1},
        "active_goal": {"title": "完成课程项目", "feasibility": 62, "deadline": "2027-01-20"},
    }
    with patch("backend.app.ai_engine.llm.enabled", return_value=False):
        first = ai_chat(ChatIn(question="今天先做什么？", context=context), user, db)
        second = ai_chat(ChatIn(question="我刚才问了什么？", context={}), user, db)
    assert first["engine"] == "rule-based" and first["fallback"] is True
    assert first["answer"] and "逾期" in first["answer"]
    assert "今天先做什么" in second["answer"]

    messages = ai_messages(limit=20, user=user, db=db)
    assert [message["role"] for message in messages] == ["user", "assistant", "user", "assistant"]
    assert ai_messages(limit=20, user=other, db=db) == []

    with patch("backend.app.ai_engine.llm.enabled", return_value=True), patch(
        "backend.app.ai_engine.llm.chat_json", return_value={"answer": "结合刚才的进度继续说。"}
    ) as mocked:
        third = ai_chat(ChatIn(question="继续说说下一步", context=context), user, db)
    assert third["engine"] == "deepseek" and third["fallback"] is False
    payload = json.loads(mocked.call_args.args[1])
    assert len(payload["history"]) == 4
    assert payload["history"][0]["content"] == "今天先做什么？"

    cleared = clear_ai_messages(user, db)
    assert cleared["deleted"] == 6
    assert ai_messages(limit=20, user=user, db=db) == []

engine.dispose()
temporary.cleanup()
print("PASS AI history persistence, rule memory, LLM history context, clear and user isolation")
