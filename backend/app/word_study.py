"""单词学习进度与幂等计分。服务端是进度唯一来源。"""
from datetime import date, timedelta
from collections import Counter
from typing import Literal
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from .api import router, get_current_user
from .db import get_db
from .models import User, WordBook, WordProgress, WordSelection, WordReceipt, ProgressLog
from .wordbooks import owned_book

def review_points(user_id, db, start=None):
    query = select(WordReceipt).where(WordReceipt.user_id == user_id, WordReceipt.reward_key.is_not(None))
    if start:
        query = query.where(WordReceipt.day >= start)
    counts = Counter(receipt.day for receipt in db.scalars(query).all())
    return sum(count // 5 for count in counts.values())

def progress_data(book, db):
    progress = db.get(WordProgress, book.id)
    return {"id": book.id, "name": book.name, "words": book.words,
            "translations": book.translations or {}, "states": progress.states if progress else {},
            "version": progress.version if progress else 0, "cursor": progress.cursor if progress else 0}

@router.get("/word-study/current")
def current_book(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    selection = db.get(WordSelection, user.id)
    book = db.scalar(select(WordBook).where(WordBook.user_id == user.id, WordBook.id == selection.book_id)) if selection else None
    return progress_data(book, db) if book else None

@router.put("/wordbooks/{book_id}/select")
def select_book(book_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    book = owned_book(book_id, user, db)
    selection = db.get(WordSelection, user.id)
    if selection is None:
        db.add(WordSelection(user_id=user.id, book_id=book.id))
    else:
        selection.book_id = book.id
    if db.get(WordProgress, book.id) is None:
        db.add(WordProgress(book_id=book.id, states={}, version=0))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "词书已在其他设备选择，请重试")
    return progress_data(book, db)

class GradeInput(BaseModel):
    word: str = Field(min_length=1, max_length=80)
    mastery: Literal["new", "fuzzy", "known"]
    version: int = Field(ge=0)
    request_id: str = Field(min_length=8, max_length=80)

@router.post("/wordbooks/{book_id}/grade")
def grade_word(book_id: int, payload: GradeInput, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    book = owned_book(book_id, user, db)
    previous = db.scalar(select(WordReceipt).where(WordReceipt.user_id == user.id, WordReceipt.request_id == payload.request_id))
    if previous:
        if previous.book_id != book.id or previous.result.get("word") != payload.word:
            raise HTTPException(409, "提交编号已用于其他作答")
        return previous.result
    if payload.word not in book.words:
        raise HTTPException(422, "单词不属于当前词书")
    progress = db.get(WordProgress, book.id)
    if progress is None:
        raise HTTPException(409, "请先选择词书")
    states = dict(progress.states)
    before = states.get(payload.word, {})
    today = date.today()
    # 提前答对或同日重练只更新状态，不把原到期日顺延到今天加间隔。
    interval = before.get("interval", 0)
    due = before.get("due", today.isoformat())
    if payload.mastery != "known":
        interval = 1
        due = (today + timedelta(days=1)).isoformat()
    elif before.get("reviewed") != today.isoformat() and due <= today.isoformat():
        interval = min(30, max(2, interval * 2))
        due = (today + timedelta(days=interval)).isoformat()
    states[payload.word] = {"mastery": payload.mastery, "interval": interval,
                            "due": due, "reviewed": today.isoformat()}
    cursor = (book.words.index(payload.word) + 1) % len(book.words)
    changed = db.execute(update(WordProgress).where(WordProgress.book_id == book.id, WordProgress.version == payload.version)
                         .values(states=states, version=payload.version + 1, cursor=cursor),
                         execution_options={"synchronize_session": False})
    if changed.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "其他设备已更新进度，请刷新后继续")
    reward_key = today.isoformat() + ":" + payload.word
    already = db.scalar(select(WordReceipt).where(WordReceipt.user_id == user.id, WordReceipt.reward_key == reward_key))
    before_points = review_points(user.id, db)
    receipt = WordReceipt(user_id=user.id, book_id=book.id, request_id=payload.request_id,
                          reward_key=None if already else reward_key, day=today, result={})
    db.add(receipt)
    try:
        db.flush()
        points = review_points(user.id, db) - before_points
        result = {"word": payload.word, "state": states[payload.word], "version": payload.version + 1, "points_earned": points, "cursor": cursor}
        receipt.result = result
        if not already:
            db.add(ProgressLog(user_id=user.id, type="word_review", text=("复习单词 " + payload.word)[:300]))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "作答已在其他设备更新，请刷新")
    db.expire_all()
    return result


class LegacyProgressInput(BaseModel):
    states: dict[str, Literal["new", "fuzzy", "known"]] = Field(max_length=20000)

@router.put("/wordbooks/{book_id}/legacy-progress")
def migrate_legacy(book_id: int, payload: LegacyProgressInput,
                   user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    book = owned_book(book_id, user, db)
    progress = db.get(WordProgress, book.id)
    if progress is None or progress.version != 0 or progress.states:
        raise HTTPException(409, "词书已有服务端进度，不能用旧记录覆盖")
    if any(word not in book.words for word in payload.states):
        raise HTTPException(422, "旧记录包含当前词书之外的单词")
    states = {word: {"mastery": mastery, "interval": 0, "due": date.today().isoformat(),
                     "reviewed": "", "source": "用户确认迁移的本机旧记录"}
              for word, mastery in payload.states.items()}
    changed = db.execute(update(WordProgress).where(WordProgress.book_id == book.id, WordProgress.version == 0)
                         .values(states=states, version=1), execution_options={"synchronize_session": False})
    if changed.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "进度已更新，请刷新")
    db.commit()
    return {"ok": True, "count": len(states)}
