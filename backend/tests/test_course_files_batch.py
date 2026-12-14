"""隔离数据库验证课程资料批量导入：成功、部分失败、结构错误、越权、下载与单文件共存。"""
import base64
import os
import pathlib
import shutil
import tempfile
import uuid
from unittest.mock import patch

# 本机部分 Windows 沙箱里 tempfile.mkdtemp 创建的 0700 目录不可访问；
# 显式用默认权限建一个唯一隔离目录，普通环境同样适用。
_TEMP_ROOT = pathlib.Path(tempfile.gettempdir()) / f"evolve_course_files_batch_{uuid.uuid4().hex}"
_TEMP_ROOT.mkdir(parents=True, exist_ok=True)
os.environ["EVOLVE_DB"] = str(_TEMP_ROOT / "course_files_batch.db")

from fastapi import HTTPException
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import LearningRecord, User
from backend.app.api import CourseSpaceInput, create_course_space, delete_course_space, router
from backend.app.learning import (
    ATTACHMENT_CONTENT_ERROR,
    ATTACHMENT_TYPE_ERROR,
    MAX_ATTACHMENT_BYTES,
    MAX_BATCH_ENCODED_BYTES,
    MAX_BATCH_FILES,
    MAX_BATCH_TOTAL_BYTES,
    AttachmentInput,
    BatchAttachmentInput,
    add_course_file,
    add_course_files_batch,
    list_course_files,
    open_course_file,
    records,
    remove_record,
)

Base.metadata.create_all(engine)


def encoded(raw: bytes) -> str:
    return base64.b64encode(raw).decode()


def rejected(code, action, *fragments):
    try:
        action()
    except HTTPException as error:
        assert error.status_code == code, error
        assert isinstance(error.detail, str) and error.detail, error.detail
        for fragment in fragments:
            assert fragment in error.detail, (fragment, error.detail)
    else:
        raise AssertionError("expected rejection")


# 新接口已注册在 /api 前缀下，且批量/单文件共用同一组上限常量。
assert any(getattr(route, "path", "") == "/api/courses/{course_id}/files/batch"
           and "POST" in (getattr(route, "methods", None) or set()) for route in router.routes)
assert MAX_ATTACHMENT_BYTES == 20 * 1024 * 1024
assert MAX_BATCH_FILES == 20
assert MAX_BATCH_TOTAL_BYTES == 60 * 1024 * 1024
assert MAX_BATCH_ENCODED_BYTES >= MAX_BATCH_TOTAL_BYTES * 4 // 3

with SessionLocal() as db:
    owner = User(email="batch-owner@test", name="owner", password_hash="test")
    other = User(email="batch-other@test", name="other", password_hash="test")
    db.add_all([owner, other])
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="数据结构"), owner, db)["id"]

    # 1) 批量成功：路径清理、响应结构、入库和下载。
    first = b"%PDF-1.7 batch one"
    second = "第一份笔记".encode("utf-8")
    result = add_course_files_batch(cid, BatchAttachmentInput(files=[
        {"filename": "课件/第一章.pdf", "data": encoded(first)},
        {"filename": r"C:\Users\demo\笔记.txt", "data": encoded(second)},
    ]), owner, db)
    assert result["count"] == 2 and result["failed"] == [], result
    assert [item["filename"] for item in result["added"]] == ["第一章.pdf", "笔记.txt"]
    assert [item["size"] for item in result["added"]] == [len(first), len(second)]
    assert all(isinstance(item["id"], int) for item in result["added"])
    listed = list_course_files(cid, owner, db)
    assert [item["filename"] for item in listed] == ["第一章.pdf", "笔记.txt"]
    first_id, second_id = result["added"][0]["id"], result["added"][1]["id"]
    assert open_course_file(cid, first_id, False, owner, db).body == first
    download = open_course_file(cid, second_id, True, owner, db)
    assert download.body == second and download.headers["content-disposition"].startswith("attachment;")
    # 附件不混入学习记录列表。
    assert not any(item["id"] in {first_id, second_id} for item in records(cid, owner, db))

    # 2) 部分失败：空文件、非法 base64、坏扩展名、超单文件 20 MB、超长文件名都不打断其他文件。
    valid_text = b"valid note"
    oversized = encoded(b"0" * (MAX_ATTACHMENT_BYTES + 1))
    long_name = "长" * 201 + ".txt"
    partial = add_course_files_batch(cid, BatchAttachmentInput(files=[
        {"filename": "正常.txt", "data": encoded(valid_text)},
        {"filename": "空白.txt", "data": ""},
        {"filename": "坏编码.pdf", "data": "@@@not-base64@@@"},
        {"filename": "程序.exe", "data": encoded(b"MZ")},
        {"filename": "超大.pdf", "data": oversized},
        {"filename": long_name, "data": encoded(b"x")},
    ]), owner, db)
    assert partial["count"] == 1 and [item["filename"] for item in partial["added"]] == ["正常.txt"]
    assert partial["added"][0]["size"] == len(valid_text)
    assert [item["filename"] for item in partial["failed"]] == [
        "空白.txt", "坏编码.pdf", "程序.exe", "超大.pdf", long_name,
    ]
    reasons = {item["filename"]: item["reason"] for item in partial["failed"]}
    assert reasons["空白.txt"] == ATTACHMENT_CONTENT_ERROR
    assert reasons["坏编码.pdf"] == ATTACHMENT_CONTENT_ERROR
    assert reasons["超大.pdf"] == ATTACHMENT_CONTENT_ERROR
    assert reasons["程序.exe"] == ATTACHMENT_TYPE_ERROR
    assert "200" in reasons[long_name]
    assert [item["filename"] for item in list_course_files(cid, owner, db)] == ["第一章.pdf", "笔记.txt", "正常.txt"]
    stored = db.query(LearningRecord).filter_by(course_id=cid, kind="attachment").all()
    assert [item.data["filename"] for item in stored] == ["第一章.pdf", "笔记.txt", "正常.txt"]

    # 全部失败也返回 200 汇总（count=0），不写入任何记录。
    all_failed = add_course_files_batch(cid, BatchAttachmentInput(files=[
        {"filename": "坏.exe", "data": encoded(b"x")},
        {"filename": "空.pdf", "data": ""},
    ]), owner, db)
    assert all_failed["added"] == [] and all_failed["count"] == 0
    assert [item["filename"] for item in all_failed["failed"]] == ["坏.exe", "空.pdf"]
    assert db.query(LearningRecord).filter_by(course_id=cid, kind="attachment").count() == 3

    # 3) 结构性错误统一 422，detail 为中文说明；失败请求不产生写入。
    rejected(422, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=[]), owner, db), "1 个文件")
    rejected(422, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=None), owner, db), "files")
    rejected(422, lambda: add_course_files_batch(cid, {"files": []}, owner, db), "1 个文件")
    rejected(422, lambda: add_course_files_batch(cid, BatchAttachmentInput(files="not-a-list"), owner, db), "数组")
    rejected(422, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=["bad"]), owner, db), "第 1 个")
    rejected(422, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=[{"filename": "a.pdf"}]), owner, db),
             "base64")
    rejected(422, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=[{"filename": 123, "data": encoded(b"x")}]), owner, db),
             "filename")
    rejected(422, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=[{"filename": "a.pdf", "data": 123}]), owner, db),
             "base64")
    # 非法 base64 只影响单个文件：同批合法文件仍能成功，不整批失败。
    mixed_encoding = add_course_files_batch(cid, BatchAttachmentInput(files=[
        {"filename": "同批合法.txt", "data": encoded(b"save me")},
        {"filename": "坏编码.pdf", "data": "@@@not-base64@@@"},
    ]), owner, db)
    assert mixed_encoding["count"] == 1
    assert [item["filename"] for item in mixed_encoding["added"]] == ["同批合法.txt"]
    assert mixed_encoding["failed"] == [{"filename": "坏编码.pdf", "reason": ATTACHMENT_CONTENT_ERROR}]
    assert "同批合法.txt" in {item["filename"] for item in list_course_files(cid, owner, db)}
    assert db.query(LearningRecord).filter_by(course_id=cid, kind="attachment").count() == 4
    too_many = [{"filename": f"文件{index}.txt", "data": encoded(b"x")} for index in range(MAX_BATCH_FILES + 1)]
    rejected(422, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=too_many), owner, db), "20")
    assert db.query(LearningRecord).filter_by(course_id=cid, kind="attachment").count() == 4
    # 恰好 20 个属于合法边界。
    exactly = [{"filename": f"批量{index}.txt", "data": encoded(b"ok")} for index in range(MAX_BATCH_FILES)]
    allowed = add_course_files_batch(cid, BatchAttachmentInput(files=exactly), owner, db)
    assert allowed["count"] == MAX_BATCH_FILES and allowed["failed"] == []
    # 单次请求总解码大小超限：用小阈值验证同一判定分支（真实阈值 60 MB 已在上方断言）。
    with patch("backend.app.learning.MAX_BATCH_TOTAL_BYTES", 1024 * 1024):
        rejected(422, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=[
            {"filename": "总1.txt", "data": encoded(b"a" * 600 * 1024)},
            {"filename": "总2.txt", "data": encoded(b"b" * 600 * 1024)},
        ]), owner, db), "总大小", "1 MB")
    # 请求文本（base64）总量超限同样 422，避免大量坏编码绕过解码后的总量检查。
    with patch("backend.app.learning.MAX_BATCH_ENCODED_BYTES", 1024 * 1024):
        rejected(422, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=[
            {"filename": "编码1.txt", "data": encoded(b"a" * 600 * 1024)},
            {"filename": "编码2.txt", "data": encoded(b"b" * 600 * 1024)},
        ]), owner, db), "总大小")
    assert db.query(LearningRecord).filter_by(course_id=cid, kind="attachment").count() == 4 + MAX_BATCH_FILES

    # 4) 越权与不存在的课程返回 404。
    rejected(404, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=[
        {"filename": "越权.txt", "data": encoded(b"x")},
    ]), other, db), "课程不存在")
    rejected(404, lambda: add_course_files_batch(cid, BatchAttachmentInput(files=[]), other, db), "课程不存在")
    rejected(404, lambda: add_course_files_batch(99999999, BatchAttachmentInput(files=[
        {"filename": "不存在.txt", "data": encoded(b"x")},
    ]), owner, db), "课程不存在")
    rejected(404, lambda: list_course_files(cid, other, db), "课程不存在")
    rejected(404, lambda: open_course_file(cid, first_id, False, other, db), "课程不存在")
    assert db.query(LearningRecord).filter_by(course_id=cid, kind="attachment").count() == 4 + MAX_BATCH_FILES

    # 5) 与现有单文件接口共存：单文件文案/行为不变，批量与单文件资料混合列出、下载、移除。
    single = add_course_file(cid, AttachmentInput(filename="单文件.pdf", data=encoded(b"%PDF-single")), owner, db)
    assert single["filename"] == "单文件.pdf" and single["size"] == len(b"%PDF-single")
    rejected(422, lambda: add_course_file(cid, AttachmentInput(filename="病毒.exe", data=encoded(b"x")), owner, db),
             ATTACHMENT_TYPE_ERROR)
    rejected(422, lambda: add_course_file(cid, AttachmentInput(filename="坏.pdf", data="@@@"), owner, db),
             ATTACHMENT_CONTENT_ERROR)
    rejected(422, lambda: add_course_file(cid, AttachmentInput(filename="空.pdf", data=""), owner, db),
             ATTACHMENT_CONTENT_ERROR)
    after = add_course_files_batch(cid, BatchAttachmentInput(files=[
        {"filename": "后续.txt", "data": encoded(b"after single")},
        {"filename": "后续.exe", "data": encoded(b"x")},
    ]), owner, db)
    assert after["count"] == 1 and [item["filename"] for item in after["failed"]] == ["后续.exe"]
    by_name = {item["filename"]: item["id"] for item in list_course_files(cid, owner, db)}
    assert {"第一章.pdf", "笔记.txt", "正常.txt", "单文件.pdf", "后续.txt"} <= set(by_name)
    assert open_course_file(cid, by_name["单文件.pdf"], False, owner, db).body == b"%PDF-single"
    assert open_course_file(cid, by_name["后续.txt"], False, owner, db).body == b"after single"
    remove_record(cid, by_name["后续.txt"], owner, db)
    assert "后续.txt" not in {item["filename"] for item in list_course_files(cid, owner, db)}

    # 6) 删除课程后附件记录级联清理。
    delete_course_space(cid, owner, db)
    assert db.query(LearningRecord).filter_by(course_id=cid).count() == 0

engine.dispose()
shutil.rmtree(_TEMP_ROOT, ignore_errors=True)
print("PASS course files batch import: batch success, partial failures, structural 422s, ownership 404s, listing/download/removal, single-file coexistence and cascade cleanup")
