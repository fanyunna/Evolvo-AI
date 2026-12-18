"""我的课程 · 多模态学习笔记。

支持每个知识点保存文字笔记/感悟 + 最多 4 张自己的复习图片（PNG/JPEG，单张 ≤5 MB），
并可调用支持图片输入的大模型把图片整理为可编辑的笔记草稿（失败时仍可手动记录）。
"""
from __future__ import annotations

import base64
import secrets
from datetime import datetime

from fastapi import Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .api import router, get_current_user, owned_course
from .db import get_db
from .models import CourseNote, CoursePractice, User
from . import llm

MAX_NOTE_IMAGES = 4
MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_IMAGES_FIELD = 7_500_000


class NoteImageInput(BaseModel):
    filename: str = Field(default="图片", max_length=200)
    data: str = Field(min_length=1, max_length=MAX_IMAGES_FIELD)


class NoteInput(BaseModel):
    title: str = Field(default="", max_length=160)
    content: str = Field(default="", max_length=8000)
    images: list[NoteImageInput] = Field(default_factory=list, max_length=MAX_NOTE_IMAGES)


class NoteUpdateInput(BaseModel):
    title: str | None = Field(default=None, max_length=160)
    content: str | None = Field(default=None, max_length=8000)
    add_images: list[NoteImageInput] = Field(default_factory=list, max_length=MAX_NOTE_IMAGES)
    remove_image_ids: list[str] = Field(default_factory=list, max_length=MAX_NOTE_IMAGES)


class NoteRecognizeInput(BaseModel):
    image: str = Field(max_length=8_000_000)


class PracticeNoteInput(BaseModel):
    content: str = Field(default="", max_length=8000)
    add_images: list[NoteImageInput] = Field(default_factory=list, max_length=MAX_NOTE_IMAGES)
    remove_image_ids: list[str] = Field(default_factory=list, max_length=MAX_NOTE_IMAGES)


def _clean_filename(filename: str) -> str:
    name = (filename or "").replace("\\", "/").split("/")[-1].strip()
    return name[:120] or "图片"


def _decode_image_data(data: str) -> tuple[bytes, str]:
    if not isinstance(data, str) or not data.startswith(("data:image/png;base64,", "data:image/jpeg;base64,")):
        raise HTTPException(422, "仅支持 PNG 或 JPEG 图片")
    mime = "image/png" if data.startswith("data:image/png;base64,") else "image/jpeg"
    try:
        raw = base64.b64decode(data.split(",", 1)[1], validate=True)
    except Exception:
        raise HTTPException(422, "图片数据无效")
    if not raw:
        raise HTTPException(422, "图片内容为空")
    if len(raw) > MAX_IMAGE_BYTES:
        raise HTTPException(422, "单张图片不能超过 5 MB")
    if mime == "image/png" and not raw.startswith(b"\x89PNG\r\n\x1a\n"):
        raise HTTPException(422, "图片数据无效")
    if mime == "image/jpeg" and not raw.startswith(b"\xff\xd8\xff"):
        raise HTTPException(422, "图片数据无效")
    return raw, mime


def _build_image(payload: NoteImageInput) -> dict:
    raw, mime = _decode_image_data(payload.data)
    return {
        "id": secrets.token_hex(6),
        "filename": _clean_filename(payload.filename),
        "mime": mime,
        "size": len(raw),
        "data": base64.b64encode(raw).decode("ascii"),
    }


def _image_meta(image: dict) -> dict:
    return {key: image.get(key) for key in ("id", "filename", "mime", "size")}


def _note_data(note: CourseNote) -> dict:
    return {
        "id": note.id,
        "course_id": note.course_id,
        "practice_id": getattr(note, "practice_id", None),
        "title": note.title or "",
        "content": note.content or "",
        "images": [_image_meta(image) for image in (note.images or []) if isinstance(image, dict)],
        "created_at": note.created_at.isoformat() if note.created_at else None,
        "updated_at": note.updated_at.isoformat() if note.updated_at else None,
    }


def _find_note(course_id: int, note_id: int, db: Session) -> CourseNote:
    note = db.scalar(select(CourseNote).where(
        CourseNote.id == note_id, CourseNote.course_id == course_id))
    if note is None:
        raise HTTPException(404, "笔记不存在")
    return note


def _find_practice(course_id: int, practice_id: int, db: Session) -> CoursePractice:
    practice = db.scalar(select(CoursePractice).where(
        CoursePractice.id == practice_id, CoursePractice.course_id == course_id))
    if practice is None:
        raise HTTPException(404, "练习不存在")
    return practice


@router.get("/courses/{course_id}/notes")
def list_course_notes(course_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned_course(course_id, user, db)
    notes = db.scalars(select(CourseNote).where(
        CourseNote.course_id == course_id,
        CourseNote.practice_id.is_(None),
    ).order_by(CourseNote.updated_at.desc(), CourseNote.id.desc())).all()
    return [_note_data(note) for note in notes]


@router.post("/courses/{course_id}/notes")
def create_course_note(course_id: int, payload: NoteInput,
                       user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned_course(course_id, user, db)
    images = [_build_image(item) for item in payload.images]
    content = payload.content.strip()
    if not content and not images:
        raise HTTPException(422, "请填写笔记内容或上传至少一张图片")
    title = payload.title.strip() or (content[:24] if content else "图片笔记")
    note = CourseNote(course_id=course_id, title=title, content=content, images=images)
    db.add(note)
    db.commit()
    db.refresh(note)
    return _note_data(note)


@router.put("/courses/{course_id}/notes/{note_id}")
def update_course_note(course_id: int, note_id: int, payload: NoteUpdateInput,
                       user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned_course(course_id, user, db)
    note = _find_note(course_id, note_id, db)
    content = payload.content.strip() if payload.content is not None else (note.content or "")
    title = payload.title.strip() if payload.title is not None else (note.title or "")
    remove_ids = set(payload.remove_image_ids or [])
    images = [image for image in (note.images or [])
              if isinstance(image, dict) and image.get("id") not in remove_ids]
    if len(images) + len(payload.add_images) > MAX_NOTE_IMAGES:
        raise HTTPException(422, f"每篇笔记最多保存 {MAX_NOTE_IMAGES} 张图片")
    images.extend(_build_image(item) for item in payload.add_images)
    if not content and not images:
        raise HTTPException(422, "请填写笔记内容或保留至少一张图片")
    note.title = title or (content[:24] if content else "图片笔记")
    note.content = content
    note.images = images
    note.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(note)
    return _note_data(note)


@router.delete("/courses/{course_id}/notes/{note_id}")
def delete_course_note(course_id: int, note_id: int,
                       user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned_course(course_id, user, db)
    note = _find_note(course_id, note_id, db)
    db.delete(note)
    db.commit()
    return {"ok": True}


@router.get("/courses/{course_id}/notes/{note_id}/images/{image_id}")
def note_image(course_id: int, note_id: int, image_id: str,
               user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned_course(course_id, user, db)
    note = _find_note(course_id, note_id, db)
    image = next((item for item in (note.images or [])
                  if isinstance(item, dict) and item.get("id") == image_id), None)
    if image is None:
        raise HTTPException(404, "图片不存在")
    try:
        raw = base64.b64decode(str(image.get("data", "")), validate=True)
    except Exception:
        raise HTTPException(404, "图片数据损坏")
    return Response(content=raw, media_type=image.get("mime") or "application/octet-stream",
                    headers={"Cache-Control": "private, max-age=300"})


@router.post("/courses/{course_id}/notes/recognize")
def recognize_note_image(course_id: int, payload: NoteRecognizeInput,
                         user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned_course(course_id, user, db)
    _decode_image_data(payload.image)
    if not llm.enabled():
        raise HTTPException(503, "AI 识图需要先配置支持图片输入的大模型；你仍可手动填写笔记并保存图片")
    try:
        draft = llm.chat([
            {
                "role": "system",
                "content": (
                    "你是学习笔记助手。请识别图片中的文字、公式、图表和知识点，"
                    "整理成可写入学习笔记的要点：保留关键公式（LaTeX）和术语，"
                    "不确定处标记[待核对]，不要脱离图片编造内容，也不要直接解题。"
                ),
            },
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "请识别这张图片并整理为笔记草稿，交由我核对和补充感悟。"},
                    {"type": "image_url", "image_url": {"url": payload.image}},
                ],
            },
        ])
        if not draft.strip():
            raise ValueError()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, "AI 识图失败，当前模型可能不支持图片或网络异常；仍可手动填写笔记")
    return {"draft": draft.strip()}


# --------------------------------------------------------------------------- #
# 做题 / 错题笔记：每道题一份图文笔记，供做题时记录错因、感悟和手写图片
# --------------------------------------------------------------------------- #
def _practice_note(course_id: int, practice_id: int, db: Session) -> CourseNote | None:
    return db.scalar(select(CourseNote).where(
        CourseNote.course_id == course_id,
        CourseNote.practice_id == practice_id,
    ).order_by(CourseNote.id.desc()))


@router.get("/courses/{course_id}/practice/{practice_id}/note")
def get_practice_note(course_id: int, practice_id: int,
                      user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned_course(course_id, user, db)
    _find_practice(course_id, practice_id, db)
    note = _practice_note(course_id, practice_id, db)
    return {"note": _note_data(note) if note else None}


@router.put("/courses/{course_id}/practice/{practice_id}/note")
def save_practice_note(course_id: int, practice_id: int, payload: PracticeNoteInput,
                       user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned_course(course_id, user, db)
    _find_practice(course_id, practice_id, db)
    content = payload.content.strip()
    note = _practice_note(course_id, practice_id, db)
    if note is None:
        add_images = [_build_image(item) for item in payload.add_images]
        if not content and not add_images:
            raise HTTPException(422, "写点笔记或上传至少一张图片后再保存")
        note = CourseNote(
            course_id=course_id,
            practice_id=practice_id,
            title="做题笔记",
            content=content,
            images=add_images,
        )
        db.add(note)
    else:
        remove_ids = set(payload.remove_image_ids or [])
        images = [image for image in (note.images or [])
                  if isinstance(image, dict) and image.get("id") not in remove_ids]
        if len(images) + len(payload.add_images) > MAX_NOTE_IMAGES:
            raise HTTPException(422, f"每篇笔记最多保存 {MAX_NOTE_IMAGES} 张图片")
        images.extend(_build_image(item) for item in payload.add_images)
        if not content and not images:
            raise HTTPException(422, "写点笔记或保留至少一张图片；如需清空可删除笔记")
        note.title = "做题笔记"
        note.content = content
        note.images = images
        note.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(note)
    return {"note": _note_data(note)}


@router.delete("/courses/{course_id}/practice/{practice_id}/note")
def delete_practice_note(course_id: int, practice_id: int,
                         user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned_course(course_id, user, db)
    _find_practice(course_id, practice_id, db)
    note = _practice_note(course_id, practice_id, db)
    if note is not None:
        db.delete(note)
        db.commit()
    return {"ok": True, "note": None}
