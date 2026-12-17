"""进阶 RAG 集成测试：增强层真实生效时，问答链路的引用溯源仍正确。
验证 rerank 改变 chunk 顺序后，cited_sources 仍能按模型给的 id 定位原文。
py -m backend.tests.test_rag_integration
"""
import base64
import json
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

import fitz

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "ragint.db")
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import User
from backend.app.api import create_course_space, CourseSpaceInput
from backend.app.learning import add_course_file, AttachmentInput
from backend.app import rag
from backend.app.course_study import source_chat, SourceInput
Base.metadata.create_all(engine)

with SessionLocal() as db:
    user = User(email="ragint@test", name="ragint", password_hash="x")
    db.add(user)
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="RAG集成课程"), user, db)["id"]
    doc = fitz.open()
    doc.new_page().insert_text((72, 72), "Speed equals distance divided by time. Light travels faster than sound.")
    raw = doc.tobytes()
    doc.close()
    file_id = add_course_file(cid, AttachmentInput(filename="s.pdf", data=base64.b64encode(raw).decode()), user, db)["id"]

    # 清空缓存确保走真实切片
    rag.clear_cache()

    # 按调用顺序模拟：① expand_query ② rerank ③ model_json 最终作答
    def fake_chat(messages, json_mode=False, max_tokens=1400):
        system = messages[0]["content"] if messages else ""
        if "改写器" in system:
            return json.dumps({"queries": ["速度怎么算 汽车", "路程除以时间", "speed distance"]}, ensure_ascii=False)
        if "重排器" in system:
            return json.dumps({"ids": [1]}, ensure_ascii=False)  # 只选片段1，改变候选顺序
        if "仅依据给定资料" in system:
            # 模型引用 source_ids=[1]，答对；溯源须定位到真实文件内容
            return json.dumps({"answer": "速度等于路程除以时间 [1]", "source_ids": [1]}, ensure_ascii=False)
        return json.dumps({})

    with patch("backend.app.course_study.llm.enabled", return_value=True), \
         patch("backend.app.llm.enabled", return_value=True), \
         patch("backend.app.llm.chat", side_effect=fake_chat):
        res = source_chat(cid, SourceInput(file_id=file_id, question="速度怎么计算"), user, db)

    assert res["answer"] and "[1]" in res["answer"], res
    assert len(res["sources"]) == 1, res
    assert res["sources"][0]["filename"] == "s.pdf", res  # 重排后仍能定位原文
    assert "Speed equals distance" in res["sources"][0]["text"], res

    # rerank 给出非法 id 时，cited_sources 硬校验应拦截，不会返回错误出处
    def bad_rank(messages, json_mode=False, max_tokens=1400):
        system = messages[0]["content"] if messages else ""
        if "改写器" in system:
            return json.dumps({"queries": ["速度"]}, ensure_ascii=False)
        if "重排器" in system:
            return json.dumps({"ids": [999]}, ensure_ascii=False)  # 非法 id
        return json.dumps({"answer": "答案 [1]", "source_ids": [999]}, ensure_ascii=False)

    rag.clear_cache(course_id=cid)
    from fastapi import HTTPException
    try:
        with patch("backend.app.course_study.llm.enabled", return_value=True), \
             patch("backend.app.llm.enabled", return_value=True), \
             patch("backend.app.llm.chat", side_effect=bad_rank):
            source_chat(cid, SourceInput(file_id=file_id, question="速度"), user, db)
        raise AssertionError("非法出处未被拦截")
    except HTTPException as e:
        assert e.status_code in (502, 503), e.status_code

engine.dispose()
print("进阶 RAG 集成测试：全部通过")
