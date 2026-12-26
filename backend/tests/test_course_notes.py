"""隔离数据库验证我的课程多模态笔记：图文创建、图片读取、编辑追加/移除、AI 识图降级、越权与级联清理。"""
import base64
import os
import pathlib
import shutil
import tempfile
import uuid
from unittest.mock import patch

_TEMP_ROOT = pathlib.Path(tempfile.gettempdir()) / f"evolve_course_notes_{uuid.uuid4().hex}"
_TEMP_ROOT.mkdir(parents=True, exist_ok=True)
os.environ["EVOLVE_DB"] = str(_TEMP_ROOT / "course_notes.db")

from fastapi import HTTPException
from pydantic import ValidationError
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import CourseNote, User
from backend.app.api import CourseSpaceInput, create_course_space, delete_course_space, router
from backend.app import course_notes
from backend.app.course_notes import (
    NoteImageInput,
    NoteInput,
    NoteRecognizeInput,
    NoteUpdateInput,
    create_course_note,
    delete_course_note,
    list_course_notes,
    note_image,
    recognize_note_image,
    update_course_note,
)
from backend.app.learning_backup import learning_backup

Base.metadata.create_all(engine)

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
PNG_URL = "data:image/png;base64," + base64.b64encode(PNG).decode()


def rejected(code, action, *fragments):
    try:
        action()
    except HTTPException as error:
        assert error.status_code == code, error
        for fragment in fragments:
            assert fragment in str(error.detail), (fragment, error.detail)
    else:
        raise AssertionError("expected rejection")


# 路由已注册在 /api 前缀下。
paths = {getattr(route, "path", "") for route in router.routes}
assert "/api/courses/{course_id}/notes" in paths, paths
assert "/api/courses/{course_id}/notes/{note_id}" in paths
assert "/api/courses/{course_id}/notes/recognize" in paths
assert "/api/courses/{course_id}/notes/{note_id}/images/{image_id}" in paths

with SessionLocal() as db:
    owner = User(email="notes-owner@test", name="owner", password_hash="test")
    other = User(email="notes-other@test", name="other", password_hash="test")
    db.add_all([owner, other])
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="计算机网络实验"), owner, db)["id"]

    # 1) 创建图文笔记：标题 + 感悟 + 图片；列表不返回 base64，图片接口单独取回二进制。
    created = create_course_note(cid, NoteInput(
        title="交换机远程登录",
        content="先本地配置 IP，再开启远程登录；AI 草稿要自己核对。",
        images=[NoteImageInput(filename=r"C:\照片\手写草稿.png", data=PNG_URL)],
    ), owner, db)
    assert created["title"] == "交换机远程登录"
    assert created["content"].startswith("先本地配置 IP")
    assert len(created["images"]) == 1 and "data" not in created["images"][0]
    assert created["images"][0]["filename"] == "手写草稿.png"
    assert created["images"][0]["size"] == len(PNG)
    image_id = created["images"][0]["id"]
    image_resp = note_image(cid, created["id"], image_id, owner, db)
    assert image_resp.body == PNG and image_resp.media_type == "image/png"
    listed = list_course_notes(cid, owner, db)
    assert len(listed) == 1 and listed[0]["id"] == created["id"]

    # 2) 编辑：修改文字、移除旧图、追加新图，最多 4 张。
    updated = update_course_note(cid, created["id"], NoteUpdateInput(
        title="交换机远程登录（补充）",
        content="补充：远程登录前要确保交换机已有可用的 IP 地址。",
        remove_image_ids=[image_id],
        add_images=[NoteImageInput(filename="拓扑图.png", data=PNG_URL)],
    ), owner, db)
    assert updated["title"] == "交换机远程登录（补充）"
    assert len(updated["images"]) == 1 and updated["images"][0]["id"] != image_id
    rejected(404, lambda: note_image(cid, created["id"], image_id, owner, db), "图片不存在")
    rejected(422, lambda: create_course_note(cid, NoteInput(title="空笔记", content="", images=[]), owner, db),
             "请填写笔记内容或上传至少一张图片")
    rejected(422, lambda: create_course_note(cid, NoteInput(
        title="坏图", content="x", images=[NoteImageInput(filename="a.png", data="data:image/png;base64,AAAA")]), owner, db),
        "图片数据无效")
    too_big = "data:image/png;base64," + base64.b64encode(PNG[:8] + b"0" * (5 * 1024 * 1024)).decode()
    rejected(422, lambda: create_course_note(cid, NoteInput(
        title="大图", content="x", images=[NoteImageInput(filename="big.png", data=too_big)]), owner, db),
        "5 MB")
    try:
        NoteInput(title="太多图", content="x", images=[NoteImageInput(data=PNG_URL)] * 5)
    except ValidationError:
        pass
    else:
        raise AssertionError("expected image count validation")

    # 3) AI 识图：未配置降级 503；可用时返回草稿；调用失败友好降级。
    with patch.object(course_notes.llm, "enabled", return_value=False):
        rejected(503, lambda: recognize_note_image(cid, NoteRecognizeInput(image=PNG_URL), owner, db), "AI 识图")
    with patch.object(course_notes.llm, "enabled", return_value=True), \
            patch.object(course_notes.llm, "chat", return_value="**要点**：本地初始化\n[待核对] IP 地址"):
        result = recognize_note_image(cid, NoteRecognizeInput(image=PNG_URL), owner, db)
        assert result["draft"].startswith("**要点**")
    with patch.object(course_notes.llm, "enabled", return_value=True), \
            patch.object(course_notes.llm, "chat", side_effect=RuntimeError("network")):
        rejected(503, lambda: recognize_note_image(cid, NoteRecognizeInput(image=PNG_URL), owner, db), "AI 识图失败")
    rejected(422, lambda: recognize_note_image(cid, NoteRecognizeInput(image="hello"), owner, db), "PNG")

    # 4) 归属隔离：其他账号不能读写该课程笔记。
    rejected(404, lambda: list_course_notes(cid, other, db), "课程不存在")
    rejected(404, lambda: update_course_note(cid, created["id"], NoteUpdateInput(content="越权"), other, db), "课程不存在")
    rejected(404, lambda: delete_course_note(cid, created["id"], other, db), "课程不存在")

    # 5) 备份包含笔记；删除笔记与删除课程都能清理。
    backup = learning_backup(owner, db)
    assert backup["notes"] and backup["notes"][0]["title"].startswith("交换机远程登录")
    delete_course_note(cid, created["id"], owner, db)
    assert list_course_notes(cid, owner, db) == []
    keep = create_course_note(cid, NoteInput(title="保留", content="级联清理测试"), owner, db)
    rejected(404, lambda: update_course_note(cid, created["id"], NoteUpdateInput(
        title="旧页面", content="旧笔记"), owner, db), "笔记不存在")
    assert list_course_notes(cid, owner, db)[0]["content"] == "级联清理测试"
    delete_course_space(cid, owner, db)
    assert db.query(CourseNote).filter_by(course_id=cid).count() == 0
    assert keep["title"] == "保留"

engine.dispose()
shutil.rmtree(_TEMP_ROOT, ignore_errors=True)
print("PASS course multimodal notes: create/list/image/update/delete, image validation, AI recognize fallback, ownership isolation, backup and cascade cleanup")
