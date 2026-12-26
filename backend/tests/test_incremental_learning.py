"""python -m backend.tests.test_incremental_learning"""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

tmp = TemporaryDirectory()
os.environ.update(EVOLVE_DB=str(Path(tmp.name) / "incremental.db"), DEEPSEEK_API_KEY="")

from backend.app import api, course_study, learning, word_study
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import CoursePractice, User, UserProfile, WordBook
from backend.app.schemas import RestoreIn


def account(name):
    user = User(email=name + "@test", name=name, password_hash="unused", profile=UserProfile())
    db.add(user)
    db.commit()
    return user


def snapshot(user):
    return json.loads(json.dumps(api.export_backup(user, db)))


def merge(user, *snapshots):
    for data in snapshots:
        api.restore_backup(RestoreIn(payload=data), user, db)
        db.expire_all()
    return snapshot(user)["learning"]


def study(user, *, local=False, version=0):
    data = snapshot(user)["learning"]
    course_id = data["courses"][0]["id"]
    if version == 0:
        task = next(r for r in data["records"] if r["kind"] == "task")
        learning.finish_learning(course_id, task["id"], learning.FinishInput(
            result="forgot" if local else "independent", note="本地结果" if local else "完成复习"), user, db)
    else:
        evidence = next(r for r in data["records"] if r["kind"] == "evidence")
        learning.review_record(course_id, evidence["id"], learning.ReviewInput(
            result="assisted", note="仍需提示"), user, db)
    course_study.answer_practice(course_id, data["practices"][0]["id"], course_study.AttemptInput(
        choice=1 if local else 0, confidence=2, seconds=5, version=version,
        request_id=f"{user.id}-attempt-{version}"), user, db)
    word_study.grade_word(data["books"][0]["id"], word_study.GradeInput(
        word="write" if version else "read", mastery="new" if local else "known", version=version,
        request_id=f"{user.id}-word-id-{version}"), user, db)


Base.metadata.create_all(engine)
with SessionLocal() as db:
    owner = account("owner")
    cid = api.create_course_space(api.CourseSpaceInput(name="英语"), owner, db)["id"]
    learning.add_record(cid, learning.RecordInput(kind="task", title="复习"), owner, db)
    book = WordBook(user_id=owner.id, name="常用词", words=["read", "write"], source="csv")
    db.add_all([book, CoursePractice(course_id=cid, question="Q1", options=["A", "B", "C", "D"],
                                     correct=0, explanation="答案为 A", sources=[])])
    db.commit()
    word_study.select_book(book.id, owner, db)
    before = snapshot(owner)
    study(owner)
    after = snapshot(owner)
    study(owner, version=1)
    later = snapshot(owner)

    for name, series in (("forward", (before, after, after, before)), ("backwards", (after, before))):
        user = account(name)
        data = merge(user, *series)
        assert not learning.learning_today(user, db)
        assert data["courses"][0]["progress"] == after["learning"]["courses"][0]["progress"]
        task = next(r for r in data["records"] if r["kind"] == "task")
        assert task["data"]["status"] == "done"
        result = learning.finish_learning(task["course_id"], task["id"], learning.FinishInput(
            result="independent", note="完成复习"), user, db)
        assert result["already_finished"]
        evidence, = (r for r in data["records"] if r["kind"] == "evidence")
        assert evidence["data"]["source_task_id"] == task["id"]
        for index, current in enumerate([data, merge(user, later, after)], 1):
            expected = (after, later)[index - 1]["learning"]
            practice, = current["practices"]
            assert practice["version"] == len(current["attempts"]) == index
            assert practice["due_date"] == expected["practices"][0]["due_date"]
            assert practice["interval"] == expected["practices"][0]["interval"]
            progress, = current["word_progress"]
            assert progress["version"] == len(current["word_receipts"]) == index
            assert progress["states"] == expected["word_progress"][0]["states"]
            assert progress["cursor"] == expected["word_progress"][0]["cursor"]
            evidence, = (r for r in current["records"] if r["kind"] == "evidence")
            assert len(evidence["data"].get("reviews", [])) == index - 1

    # 课程和笔记应能连续更新，目的地改过的笔记仍保留本地内容。
    from backend.app.course_notes import create_course_note, update_course_note, NoteInput, NoteUpdateInput
    note = create_course_note(cid, NoteInput(title="基础", content="原始笔记"), owner, db)
    start = snapshot(owner)
    target = account("notes")
    merge(target, start)
    update_course_note(cid, note["id"], NoteUpdateInput(title="基础", content="后来补充"), owner, db)
    api.update_course_space(cid, api.CourseSpaceInput(name="英语进阶"), owner, db)
    newer = snapshot(owner)
    copied = merge(target, newer, start)
    assert copied["courses"][0]["name"] == "英语进阶"
    copied_note, = copied["notes"]
    assert copied_note["content"] == "后来补充"
    update_course_note(copied_note["course_id"], copied_note["id"],
                       NoteUpdateInput(title="基础", content="本机笔记"), target, db)
    update_course_note(cid, note["id"], NoteUpdateInput(title="基础", content="再次修改"), owner, db)
    assert merge(target, snapshot(owner))["notes"][0]["content"] == "本机笔记"

    # 不同设备都提交了学习结果，本地的结算与复习进度优先。
    user = account("local")
    merge(user, before)
    study(user, local=True)
    local = snapshot(user)["learning"]
    assert merge(user, later, before, after, later) == local

    # 只改了本地任务标题时保留该标题，独立推进结算状态。
    user = account("rename")
    task, = merge(user, before)["records"]
    learning.edit_record(task["course_id"], task["id"], learning.RecordInput(
        kind="task", title="本地标题"), user, db)
    updated = merge(user, after, before)
    changed = next(r["data"] for r in updated["records"] if r["kind"] == "task")
    assert changed["title"] == "本地标题" and changed["status"] == "done"

engine.dispose()
tmp.cleanup()
print("PASS incremental learning restore")
