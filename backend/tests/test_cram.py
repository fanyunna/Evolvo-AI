"""隔离数据库验证突击复习划重点：规则降级、AI 提炼、多资料汇总、参数校验、越权与归属。"""
import base64
import os
import pathlib
import shutil
import tempfile
import uuid
from unittest.mock import patch

_TEMP_ROOT = pathlib.Path(tempfile.gettempdir()) / f"evolve_cram_{uuid.uuid4().hex}"
_TEMP_ROOT.mkdir(parents=True, exist_ok=True)
os.environ["EVOLVE_DB"] = str(_TEMP_ROOT / "cram.db")

from fastapi import HTTPException
from pydantic import ValidationError
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import User
from backend.app.api import CourseSpaceInput, create_course_space, router
from backend.app.learning import add_course_file, AttachmentInput
from backend.app.cram import generate_cram, CramInput

Base.metadata.create_all(engine)


def rejected(code, action, *fragments):
    try:
        action()
    except HTTPException as error:
        assert error.status_code == code, error
        for fragment in fragments:
            assert fragment in str(error.detail), (fragment, error.detail)
    else:
        raise AssertionError("expected rejection")


def txt_payload(name, text):
    return AttachmentInput(filename=name, data=base64.b64encode(text.encode("utf-8")).decode())


paths = {getattr(route, "path", "") for route in router.routes}
assert "/api/courses/{course_id}/cram/generate" in paths, paths

TEXT_A = (
    "计算机网络的核心是分组交换。分组交换把数据拆成分组，每个分组独立选择路由。"
    "TCP 是面向连接的传输协议，提供可靠传输；UDP 是无连接的，传输快但不保证可靠。"
    "IP 地址分为网络号和主机号，子网掩码用于区分网络号与主机号。"
    "路由选择算法包括距离向量和链路状态两类。分组交换、路由选择、子网掩码是重中之重。" * 3
)
TEXT_B = (
    "操作系统中进程是资源分配的基本单位，线程是 CPU 调度的基本单位。"
    "进程间通信方式有管道、信号量、共享内存和消息传递。"
    "死锁产生的四个必要条件：互斥、请求保持、不可剥夺、循环等待。"
    "虚拟内存通过分页和分段实现，页面置换算法有 FIFO 和 LRU。" * 3
)

with SessionLocal() as db:
    owner = User(email="cram-owner@test", name="owner", password_hash="test")
    other = User(email="cram-other@test", name="other", password_hash="test")
    db.add_all([owner, other])
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="期末冲刺"), owner, db)["id"]
    fa = add_course_file(cid, txt_payload("计算机网络.txt", TEXT_A), owner, db)
    fb = add_course_file(cid, txt_payload("操作系统.txt", TEXT_B), owner, db)

    # 1) 规则降级：无模型时按词频提炼，结构完整、带出处。
    with patch("backend.app.cram.llm.enabled", return_value=False):
        doc = generate_cram(cid, CramInput(file_ids=[fa["id"]], goal="明天考试", depth="brief"), owner, db)
    assert doc["engine"] == "rule"
    assert doc["course_name"] == "期末冲刺" and doc["goal"] == "明天考试"
    assert doc["total_files"] == 1 and len(doc["sections"]) == 1
    section = doc["sections"][0]
    assert section["filename"] == "计算机网络.txt"
    assert section["points"] and isinstance(section["points"][0]["title"], str)
    assert section["points"][0]["source"]["filename"] == "计算机网络.txt"
    assert doc["advice"]
    print("PASS rule fallback: frequency-based highlights with source")

    # 2) 多份资料汇总：两份资料都进入 sections，出处在各自文件。
    with patch("backend.app.cram.llm.enabled", return_value=False):
        doc2 = generate_cram(cid, CramInput(file_ids=[fa["id"], fb["id"]]), owner, db)
    assert doc2["total_files"] == 2 and len(doc2["sections"]) == 2
    assert {s["filename"] for s in doc2["sections"]} == {"计算机网络.txt", "操作系统.txt"}
    assert any("→" in a for a in doc2["advice"]), doc2["advice"]
    print("PASS multi-file aggregation with per-file sources")

    # 3) AI 路径：mock chat_json 返回结构化重点，字段映射与出处补全正确。
    ai_result = {
        "summary": "资料讲解分组交换与传输协议。",
        "points": [
            {"title": "分组交换", "detail": "数据拆成分组独立路由", "page": 1},
            {"title": "TCP 与 UDP", "detail": "可靠与快速的区别", "page": None},
        ],
        "must_memorize": ["TCP 可靠", "UDP 快速"],
        "confusable": ["TCP 有连接 vs UDP 无连接"],
    }
    with patch("backend.app.cram.llm.enabled", return_value=True), \
         patch("backend.app.cram.llm.chat_json", return_value=ai_result):
        doc3 = generate_cram(cid, CramInput(file_ids=[fa["id"]], depth="detailed"), owner, db)
    assert doc3["engine"] == "ai"
    s3 = doc3["sections"][0]
    assert s3["summary"] == ai_result["summary"]
    assert len(s3["points"]) == 2 and s3["points"][0]["title"] == "分组交换"
    assert s3["points"][0]["source"]["page"] == 1
    assert s3["must_memorize"] == ["TCP 可靠", "UDP 快速"]
    assert len(s3["confusable"]) == 1
    print("PASS AI path: structured highlights mapped with sources")

    # 4) AI 调用失败时自动降级到规则引擎，不抛错。
    with patch("backend.app.cram.llm.enabled", return_value=True), \
         patch("backend.app.cram.llm.chat_json", side_effect=RuntimeError("model down")):
        doc4 = generate_cram(cid, CramInput(file_ids=[fa["id"]]), owner, db)
    assert doc4["engine"] == "rule" and doc4["sections"][0]["points"]
    print("PASS AI failure falls back to rule engine")

    # 5) 参数校验：空资料列表、非法深度。
    try:
        CramInput(file_ids=[], depth="standard")
    except ValidationError:
        pass
    else:
        raise AssertionError("empty file_ids should be rejected")
    rejected(400, lambda: generate_cram(cid, CramInput(file_ids=[fa["id"]], depth="bogus"), owner, db), "深度")
    print("PASS parameter validation: empty files and invalid depth")

    # 6) 越权：他人不能对本课程资料划重点，也不认识别归属的资料 id。
    rejected(404, lambda: generate_cram(cid, CramInput(file_ids=[fa["id"]]), other, db))
    rejected(404, lambda: generate_cram(cid, CramInput(file_ids=[999999]), owner, db), "资料不存在")
    print("PASS ownership isolation and unknown file id")

engine.dispose()
shutil.rmtree(_TEMP_ROOT, ignore_errors=True)
print("突击复习划重点测试：全部通过")
