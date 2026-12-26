"""新增学习数据的备份和事务内恢复，重建归属与关联编号。"""
import hashlib
import re
from collections import defaultdict
from datetime import date, datetime
from copy import deepcopy
from uuid import uuid4
from fastapi import HTTPException
from sqlalchemy import select
from .db import DB_PATH
from .models import (
    CourseSpace, CourseNote, LearningTurn, LearningRecord, CoursePractice, PracticeAttempt,
    StudySchedule, WordBook, WordProgress, WordSelection, WordReceipt, RestoreReference,
)

def backup_namespace(user):
    return hashlib.sha256((str(DB_PATH) + user.email).encode()).hexdigest()


def backup_uid(item):
    uid = item.get("backup_uid")
    if uid is not None and not re.fullmatch("[0-9a-f]{32}", uid):
        raise HTTPException(422, "备份中的对象标识无效")
    return uid


def learning_backup(user, db):
    courses = db.scalars(select(CourseSpace).where(CourseSpace.user_id == user.id)).all()
    course_ids = [course.id for course in courses]
    books = db.scalars(select(WordBook).where(WordBook.user_id == user.id)).all()
    def rows(model, query, fields):
        if hasattr(model, "backup_uid"):
            fields = [*fields, "backup_uid"]
        return [{field: getattr(row, field).isoformat() if isinstance(getattr(row, field), (date, datetime))
                 else getattr(row, field) for field in fields} for row in db.scalars(query).all()]
    practices = db.scalars(select(CoursePractice).where(CoursePractice.course_id.in_(course_ids))).all()
    selection = db.get(WordSelection, user.id)
    return {
        "namespace": backup_namespace(user),
        "courses": [{"id": course.id, "backup_uid": course.backup_uid, "name": course.name, "materials": course.materials,
                     "progress": course.progress, "questions": course.questions} for course in courses],
        "notes": rows(CourseNote, select(CourseNote).where(CourseNote.course_id.in_(course_ids)),
                      ["id", "course_id", "practice_id", "title", "content", "images", "created_at", "updated_at"]),
        "turns": rows(LearningTurn, select(LearningTurn).where(LearningTurn.course_id.in_(course_ids)),
                      ["id","course_id","question","attempt","mode","answer","sources","correction","created_at"]),
        "records": rows(LearningRecord, select(LearningRecord).where(LearningRecord.course_id.in_(course_ids)),
                        ["id","course_id","kind","data","created_at"]),
        "practices": rows(CoursePractice, select(CoursePractice).where(CoursePractice.course_id.in_(course_ids)),
                          ["id","course_id","question","kind","options","correct","answer_text","keywords",
                           "explanation","sources","due_date","interval","version","variant_of"]),
        "attempts": rows(PracticeAttempt, select(PracticeAttempt).where(PracticeAttempt.practice_id.in_([p.id for p in practices])),
                         ["id","practice_id","request_id","result","created_at"]),
        "schedules": rows(StudySchedule, select(StudySchedule).where(StudySchedule.user_id == user.id), ["id","data","created_at"]),
        "books": [{"id": book.id, "backup_uid": book.backup_uid, "name": book.name, "words": book.words, "translations": book.translations,
                   "source": book.source} for book in books],
        "word_progress": rows(WordProgress, select(WordProgress).where(WordProgress.book_id.in_([b.id for b in books])),
                              ["book_id","states","version","cursor"]),
        "word_receipts": rows(WordReceipt, select(WordReceipt).where(WordReceipt.user_id == user.id),
                              ["id","book_id","request_id","reward_key","result","day"]),
        "selected_book": selection.book_id if selection else None,
    }

def _legacy_object_matches(row, values, parent):
    """旧文件无稳定标识，不能仅凭同一整数编号认定还是原记录。"""
    if row is None or any(getattr(row, key) != val for key, val in parent.items()):
        return False
    if isinstance(row, CourseSpace):
        return row.name == values["name"]
    if isinstance(row, WordBook):
        return row.words == values["words"] and row.name == values["name"]
    if isinstance(row, CoursePractice):
        return row.question == values["question"]
    return row.created_at == values["created_at"]


def _advance_record(row, item):
    """只向前推进结算或复习状态，本地标题、正文与来源不被导入文件覆盖。"""
    data, incoming = row.data, item["data"]
    if row.kind != item["kind"]:
        return
    if row.kind == "task" and data.get("status") != "done" and not data.get("result"):
        if incoming.get("status") != "done" or not incoming.get("result"):
            return
        keys = ("status", "result", "result_note")
    elif row.kind in ("mistake", "evidence"):
        current, reviews = data.get("reviews", []), incoming.get("reviews", [])
        if len(reviews) <= len(current) or reviews[:len(current)] != current:
            return
        keys = ("status", "streak", "due", "reviews")
    else:
        return
    row.data = {**data, **{key: incoming[key] for key in keys if key in incoming}, "revision": uuid4().hex}


def _requests_by_parent(items, key):
    result = defaultdict(set)
    for item in items:
        result[int(item[key])].add(item["request_id"])
    return result


def restore_learning(section, user, db, schedule_ids, *, history=None):
    if section is None:
        return
    try:
        if not isinstance(section, dict) or not isinstance(section["namespace"], str):
            raise ValueError()
        namespace = section["namespace"][:80]
        kinds = ["courses","notes","turns","records","practices","attempts","schedules","books","word_progress","word_receipts"]
        for kind in kinds:
            if not isinstance(section.get(kind, []), list) or len(section.get(kind, [])) > 100000:
                raise ValueError()
        maps = {kind: dict(schedule_ids.get(kind) or {}) for kind in ("homeworks", "exams")}
        created = {}
        local_namespace = backup_namespace(user)
        seen = set()

        def restore(kind, model, item, values, *, linked=None):
            source_id = int(item["id"])
            uid = backup_uid(item)
            if source_id in maps.get(kind, {}) or (uid and (kind, uid) in seen):
                raise ValueError("备份中有重复标识")
            parent = {k: values[k] for k in ("user_id", "course_id", "practice_id") if k in values}
            row = reference = None
            if uid:
                seen.add((kind, uid))
                # 子表必须同时匹配新库的父记录，绝不沿用旧库的本地编号。
                values["backup_uid"] = uid
                row = db.scalar(select(model).filter_by(backup_uid=uid, **parent))
            if row is None and linked is not None:
                # 同一任务在两台设备分别结算时优先保留本地证据。
                row = linked
            if row is None:
                # 兼容先导入旧备份后导入新备份（或反过来）。不能用复用的编号覆盖原关联。
                reference = db.scalar(select(RestoreReference).where(
                    RestoreReference.user_id == user.id, RestoreReference.namespace == namespace,
                    RestoreReference.kind == kind, RestoreReference.source_id == source_id))
                if reference and (not uid or reference.source_uid in (None, uid)):
                    candidate = db.get(model, reference.target_id)
                    if candidate and reference.target_uid in (None, candidate.backup_uid):
                        if uid and reference.source_uid == uid and reference.target_uid:
                            if all(getattr(candidate, k) == v for k, v in parent.items()):
                                row = candidate
                        elif _legacy_object_matches(candidate, values, parent):
                            row = candidate
                            reference.target_uid = row.backup_uid
                            if uid:
                                reference.source_uid = uid
                elif not uid and not reference and namespace == local_namespace:
                    candidate = db.get(model, source_id)
                    if _legacy_object_matches(candidate, values, parent):
                        row = candidate
            if row is None:
                row = model(**values)
                db.add(row)
                db.flush()
                created.setdefault(kind, set()).add(row.id)
                if reference is None:
                    reference = RestoreReference(user_id=user.id, namespace=namespace, kind=kind, source_id=source_id)
                    db.add(reference)
                reference.target_id = row.id
                reference.target_uid = row.backup_uid
                reference.source_uid = uid
            if history is not None and uid and kind in {"courses", "notes"}:
                if row.id in created.get(kind, set()):
                    db.flush()
                    history.accept(kind, item, row)
                else:
                    fields = (("name", "materials", "progress", "questions") if kind == "courses"
                              else ("title", "content", "images", "created_at", "updated_at"))
                    def local():
                        current = {"backup_uid": row.backup_uid}
                        for field in fields:
                            value = getattr(row, field)
                            current[field] = value.isoformat() if isinstance(value, datetime) else value
                        return current
                    if history.accept(kind, item, row, local):
                        for field in fields:
                            setattr(row, field, values[field])
            maps.setdefault(kind, {})[source_id] = row.id
            return row
        def mapped(kind, value):
            if value is None:
                return None
            return maps[kind][int(value)]
        for item in section.get("courses", []):
            course = restore("courses", CourseSpace, item, {"user_id": user.id,
                **{key: item.get(key, "") for key in ("name","materials","progress","questions")}})
            if history is None and not course.progress and item.get("progress"):
                course.progress = item["progress"]
        for item in section.get("turns", []):
            restore("turns", LearningTurn, item, {"course_id": mapped("courses", item["course_id"]),
                **{key: item.get(key, "") for key in ("question","attempt","mode","answer","correction")},
                "sources": [], "created_at": datetime.fromisoformat(item["created_at"])})
        evidence = {(r.course_id, r.data["source_task_id"]): r for r in db.scalars(
            select(LearningRecord).where(LearningRecord.course_id.in_(maps.get("courses", {}).values()),
                                         LearningRecord.data["source_task_id"].as_integer().is_not(None)))}
        records = section.get("records", [])
        local_evidence = set()
        for item in sorted(records, key=lambda r: r["data"].get("source_task_id") is not None):
            course_id = mapped("courses", item["course_id"])
            source = item["data"].get("source_task_id")
            task_id = maps.get("records", {}).get(int(source)) if source is not None else None
            linked = evidence.get((course_id, task_id))
            row = restore("records", LearningRecord, item, {"course_id": course_id,
                "kind": item["kind"], "data": deepcopy(item["data"]),
                "created_at": datetime.fromisoformat(item["created_at"])}, linked=linked)
            if linked is not None and backup_uid(item) != row.backup_uid:
                local_evidence.add(int(item["id"]))
        def remap_json(value):
            if isinstance(value, list):
                return [remap_json(item) for item in value]
            if isinstance(value, dict):
                result = {}
                for key, item in value.items():
                    kind = {"file_id":"records","source_turn_id":"turns","source_task_id":"records"}.get(key)
                    result[key] = maps.get(kind, {}).get(int(item)) if kind and item is not None else remap_json(item)
                return result
            return value
        # 只对本次创建的关联快照重建编号，重复导入不会覆盖现有学习进度。
        for item in records:
            row = db.get(LearningRecord, mapped("records", item["id"]))
            if row.id in created.get("records", set()):
                data = remap_json(item["data"])
                data.pop("_restore_remapped", None)  # 旧备份中的临时标记
                row.data = data
            elif int(item["id"]) not in local_evidence:
                _advance_record(row, item)
        for item in section.get("turns", []):
            row = db.get(LearningTurn, mapped("turns", item["id"]))
            if row.id in created.get("turns", set()):
                row.sources = remap_json(item.get("sources", []))
        pending_variants = []
        # 仅版本更高不足以证明是后续进度。练习或词书在两端独立学习时，
        # 保留本地进度及其对应的回执，避免历史和到期日来自不同的作答。
        attempts = _requests_by_parent(section.get("attempts", []), "practice_id")
        local_practices = set()
        for item in section.get("practices", []):
            kind = item.get("kind") if item.get("kind") in ("choice","truefalse","blank","short","experiment") else "choice"
            options = item.get("options") if isinstance(item.get("options"), list) else []
            keywords = item.get("keywords") if isinstance(item.get("keywords"), list) else []
            record = restore("practices", CoursePractice, item, {
                "course_id": mapped("courses", item["course_id"]),
                "question": item["question"],
                "kind": kind,
                "options": options,
                "correct": item.get("correct"),
                "answer_text": item.get("answer_text"),
                "keywords": keywords,
                "explanation": item["explanation"],
                "interval": item.get("interval", 0),
                "version": item.get("version", 0),
                "due_date": date.fromisoformat(item["due_date"]),
                "sources": remap_json(item.get("sources", [])),
                "variant_of": None,
            })
            if record.id not in created.get("practices", set()):
                local = set(db.scalars(select(PracticeAttempt.request_id).where(
                    PracticeAttempt.practice_id == record.id)))
                if not local.issubset(attempts[int(item["id"])]) or record.version > item.get("version", 0):
                    local_practices.add(record.id)
                elif item.get("version", 0) > record.version:
                    record.version = item["version"]
                    record.due_date = date.fromisoformat(item["due_date"])
                    record.interval = item.get("interval", 0)
            if record.id in created.get("practices", set()) and item.get("variant_of") is not None:
                try:
                    pending_variants.append((record, int(item["variant_of"])))
                except (TypeError, ValueError):
                    pass
        # 变式题的原题 id 在恢复后统一映射到新库中的目标题目 id。
        for record, source_variant_of in pending_variants:
            target_id = maps.get("practices", {}).get(source_variant_of)
            if target_id is not None and target_id != record.id:
                record.variant_of = target_id
        # 笔记依赖课程与练习：在 practices 恢复之后再重建 practice_id 映射。
        for item in section.get("notes", []):
            created_at = datetime.fromisoformat(item["created_at"])
            updated_at = datetime.fromisoformat(item.get("updated_at") or item["created_at"])
            restore("notes", CourseNote, item, {
                "course_id": mapped("courses", item["course_id"]),
                "practice_id": mapped("practices", item["practice_id"]) if item.get("practice_id") else None,
                "title": str(item.get("title", ""))[:160],
                "content": str(item.get("content", ""))[:8000],
                "images": deepcopy(item.get("images") if isinstance(item.get("images"), list) else []),
                "created_at": created_at,
                "updated_at": updated_at,
            })
        for item in section.get("attempts", []):
            if mapped("practices", item["practice_id"]) in local_practices:
                continue
            restore("attempts", PracticeAttempt, item, {
                "practice_id": mapped("practices", item["practice_id"]), "request_id": item["request_id"],
                "result": item["result"], "created_at": datetime.fromisoformat(item["created_at"])})
        for item in section.get("books", []):
            restore("books", WordBook, item, {"user_id": user.id,
                **{key: item.get(key, {}) if key == "translations" else item.get(key, "") for key in ("name","words","translations","source")}})
        receipts = _requests_by_parent(section.get("word_receipts", []), "book_id")
        local_books = set()
        for item in section.get("word_progress", []):
            book_id = mapped("books", item["book_id"])
            progress = db.get(WordProgress, book_id)
            if progress is None:
                db.add(WordProgress(book_id=book_id, states=item["states"], version=item["version"], cursor=item.get("cursor", 0))); db.flush()
                continue
            local = set(db.scalars(select(WordReceipt.request_id).where(
                WordReceipt.user_id == user.id, WordReceipt.book_id == book_id)))
            if (not local.issubset(receipts[int(item["book_id"])]) or progress.version > item["version"]
                    or (progress.states and not local and progress.states != item["states"])):
                local_books.add(book_id)
            elif progress.version < item["version"]:
                progress.states = item["states"]
                progress.version = item["version"]
                progress.cursor = item.get("cursor", 0)
        for item in section.get("word_receipts", []):
            if maps.get("books", {}).get(item["book_id"]) in local_books:
                continue
            existing = db.scalar(select(WordReceipt).where(WordReceipt.user_id == user.id,
                WordReceipt.request_id == item["request_id"]))
            reward_key = item.get("reward_key")
            rewarded = db.scalar(select(WordReceipt).where(WordReceipt.user_id == user.id,
                WordReceipt.reward_key == reward_key)) if reward_key else None
            if not existing:
                db.add(WordReceipt(user_id=user.id, book_id=maps.get("books", {}).get(item["book_id"], 0),
                    request_id=item["request_id"], reward_key=None if rewarded else reward_key,
                    result=item["result"], day=date.fromisoformat(item["day"]))); db.flush()
        selected = section.get("selected_book")
        if selected and db.get(WordSelection, user.id) is None:
            db.add(WordSelection(user_id=user.id, book_id=mapped("books", selected)))
        for item in section.get("schedules", []):
            data = deepcopy(item["data"])
            for day in data.get("days", []) + [{"items": data.get("conflicts", [])}]:
                restored = []
                for task in day.get("items", []):
                    prefix, source_id = task["key"].split("-", 1)
                    kind = {"record":"records","practice":"practices","homework":"homeworks","exam":"exams"}[prefix]
                    if int(source_id) in maps.get(kind, {}):
                        restored.append({**task, "key": prefix + "-" + str(mapped(kind, source_id))})
                day["items"] = restored
                day["minutes"] = sum(task.get("minutes", 0) for task in restored)
                if "date" not in day:
                    data["conflicts"] = restored
            restore("schedules", StudySchedule, item, {"user_id": user.id, "data": data,
                                                            "created_at": datetime.fromisoformat(item["created_at"])})
    except (KeyError, ValueError, TypeError, AttributeError):
        db.rollback()
        raise HTTPException(422, "学习备份格式或关联不完整，导入已回滚")




