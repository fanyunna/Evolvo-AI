"""隔离数据库验证做题/错题笔记：图文笔记、列表与导出携带笔记、AI 识图复用、归属隔离、备份映射与级联清理。"""
import base64
import os
import pathlib
import shutil
import tempfile
import uuid
from datetime import date

_TEMP_ROOT = pathlib.Path(tempfile.gettempdir()) / f"evolve_practice_notes_{uuid.uuid4().hex}"
_TEMP_ROOT.mkdir(parents=True, exist_ok=True)
os.environ["EVOLVE_DB"] = str(_TEMP_ROOT / "practice_notes.db")

from fastapi import HTTPException
from sqlalchemy import select
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import CourseNote, CoursePractice, CourseSpace, User
from backend.app.api import CourseSpaceInput, create_course_space, delete_course_space, router
from backend.app.course_notes import (
    NoteImageInput,
    NoteInput,
    PracticeNoteInput,
    create_course_note,
    delete_practice_note,
    get_practice_note,
    list_course_notes,
    note_image,
    save_practice_note,
)
from backend.app.course_study import export_practice, list_practice
from backend.app.learning_backup import learning_backup, restore_learning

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


paths = {getattr(route, "path", "") for route in router.routes}
assert "/api/courses/{course_id}/practice/{practice_id}/note" in paths

with SessionLocal() as db:
    owner = User(email="pnt-owner@test", name="owner", password_hash="test")
    other = User(email="pnt-other@test", name="other", password_hash="test")
    restored_user = User(email="pnt-restored@test", name="restored", password_hash="test")
    db.add_all([owner, other, restored_user])
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="计算机网络实验"), owner, db)["id"]
    practice = CoursePractice(
        course_id=cid, question="交换机远程登录前需要先完成什么？",
        options=["配置本地 IP 并开启远程登录", "直接修改 VLAN", "关闭 Console", "删除 IOS"],
        correct=0, explanation="交换机需要先有可用的 IP 地址并开启远程登录。", sources=[],
        due_date=date.today(), interval=0, version=0,
    )
    db.add(practice)
    second_practice = CoursePractice(
        course_id=cid, question="交换机启动时 IOS 存储在哪里？",
        options=["Flash", "RAM", "ROM 引导区", "Console"], correct=0,
        explanation="IOS 镜像通常存储在 Flash。", sources=[],
        due_date=date.today(), interval=0, version=0,
    )
    db.add(second_practice)
    db.commit()
    pid = practice.id
    pid2 = second_practice.id

    # 1) 做题笔记：文字 + 图片；通用「笔记感悟」列表不混入做题笔记。
    created = save_practice_note(cid, pid, PracticeNoteInput(
        content="错因：以前以为交换机默认就有 IP。下次先检查本地配置和远程登录是否开启。",
        add_images=[NoteImageInput(filename="错题截图.png", data=PNG_URL)],
    ), owner, db)["note"]
    assert created["practice_id"] == pid and created["title"] == "做题笔记"
    assert len(created["images"]) == 1 and "data" not in created["images"][0]
    image_id = created["images"][0]["id"]
    assert note_image(cid, created["id"], image_id, owner, db).body == PNG
    assert get_practice_note(cid, pid, owner, db)["note"]["content"].startswith("错因")
    assert list_course_notes(cid, owner, db) == []
    assert create_course_note(cid, NoteInput(title="通用笔记", content="知识点感悟"), owner, db)["practice_id"] is None
    assert [n["title"] for n in list_course_notes(cid, owner, db)] == ["通用笔记"]

    # 2) 列表、导出都携带做题笔记；导出包含笔记正文与图片元数据。
    listed = list_practice(cid, owner, db)
    assert len(listed) == 2
    listed_note = next(item["note"] for item in listed if item["id"] == pid)
    assert listed_note["content"].startswith("错因")
    exported = export_practice(cid, "all", owner, db)
    assert exported["total"] == 2
    export_note = next(item["note"] for item in exported["items"] if item["question"].startswith("交换机远程登录"))
    assert export_note["content"].startswith("错因") and export_note["images"][0]["id"] == image_id

    # 3) 编辑：换图、追加图；超过 4 张或清空为空白会被拒绝。
    updated = save_practice_note(cid, pid, PracticeNoteInput(
        content="更新：先配 IP、开 Telnet，再远程登录。",
        remove_image_ids=[image_id],
        add_images=[NoteImageInput(filename="拓扑.png", data=PNG_URL), NoteImageInput(filename="命令.png", data=PNG_URL)],
    ), owner, db)["note"]
    assert updated["content"].startswith("更新") and len(updated["images"]) == 2
    assert all(img["id"] != image_id for img in updated["images"])
    rejected(422, lambda: save_practice_note(cid, pid, PracticeNoteInput(
        content="太多图", add_images=[NoteImageInput(filename=f"x{i}.png", data=PNG_URL) for i in range(3)]), owner, db),
        "最多保存 4 张图片")
    rejected(422, lambda: save_practice_note(cid, pid, PracticeNoteInput(
        content="", remove_image_ids=[img["id"] for img in updated["images"]]), owner, db),
        "写点笔记或保留至少一张图片")
    rejected(404, lambda: save_practice_note(cid, pid + 999, PracticeNoteInput(content="x"), owner, db), "练习不存在")
    rejected(422, lambda: save_practice_note(cid, pid2, PracticeNoteInput(content="  "), owner, db), "写点笔记")

    # 4) 归属隔离。
    rejected(404, lambda: get_practice_note(cid, pid, other, db), "课程不存在")
    rejected(404, lambda: save_practice_note(cid, pid, PracticeNoteInput(content="越权"), other, db), "课程不存在")

    # 5) 备份导出带 practice_id；恢复后 practice_id 映射到新练习，图片保留。
    backup = learning_backup(owner, db)
    exported_note = next(item for item in backup["notes"] if item.get("practice_id"))
    assert exported_note["practice_id"] == pid
    restore_learning(backup, restored_user, db, {"homeworks": [], "exams": []})
    db.commit()
    db.expire_all()
    restored_course = db.scalar(select(CourseSpace).where(CourseSpace.user_id == restored_user.id))
    assert restored_course is not None
    restored_practice_ids = {p.id for p in db.scalars(select(CoursePractice).where(
        CoursePractice.course_id == restored_course.id)).all()}
    assert len(restored_practice_ids) == 2
    restored_notes = db.scalars(select(CourseNote).where(CourseNote.course_id == restored_course.id)).all()
    restored_practice_note = next(n for n in restored_notes if n.practice_id is not None)
    assert restored_practice_note.practice_id in restored_practice_ids
    assert restored_practice_note.content.startswith("更新") and len(restored_practice_note.images) == 2

    # 6) 删除做题笔记；删除课程时做题笔记与普通笔记一并清理。
    assert delete_practice_note(cid, pid, owner, db)["ok"] is True
    assert get_practice_note(cid, pid, owner, db)["note"] is None
    assert next(item["note"] for item in list_practice(cid, owner, db) if item["id"] == pid) is None
    save_practice_note(cid, pid, PracticeNoteInput(content="删除课程前保留"), owner, db)
    delete_course_space(cid, owner, db)
    assert db.query(CourseNote).filter_by(course_id=cid).count() == 0

engine.dispose()
shutil.rmtree(_TEMP_ROOT, ignore_errors=True)
print("PASS practice multimodal notes: upsert with images, practice list/export notes, validation, ownership, backup practice_id mapping and cascade cleanup")
