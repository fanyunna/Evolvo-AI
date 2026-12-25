"""新增学习数据的备份和事务内恢复，重建归属与关联编号。"""
import hashlib
from datetime import date, datetime
from copy import deepcopy
from fastapi import HTTPException
from sqlalchemy import select
from .db import DB_PATH
from .models import (
    CourseSpace, CourseNote, LearningTurn, LearningRecord, CoursePractice, PracticeAttempt,
    StudySchedule, WordBook, WordProgress, WordSelection, WordReceipt, RestoreReference,
    Homework, Exam,
)

def learning_backup(user, db):
    courses = db.scalars(select(CourseSpace).where(CourseSpace.user_id == user.id)).all()
    course_ids = [course.id for course in courses]
    books = db.scalars(select(WordBook).where(WordBook.user_id == user.id)).all()
    def rows(model, query, fields):
        return [{field: getattr(row, field).isoformat() if isinstance(getattr(row, field), (date, datetime))
                 else getattr(row, field) for field in fields} for row in db.scalars(query).all()]
    practices = db.scalars(select(CoursePractice).where(CoursePractice.course_id.in_(course_ids))).all()
    selection = db.get(WordSelection, user.id)
    return {
        "namespace": hashlib.sha256((str(DB_PATH) + user.email).encode()).hexdigest(),
        "courses": [{"id": course.id, "name": course.name, "materials": course.materials,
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
        "books": [{"id": book.id, "name": book.name, "words": book.words, "translations": book.translations,
                   "source": book.source} for book in books],
        "word_progress": rows(WordProgress, select(WordProgress).where(WordProgress.book_id.in_([b.id for b in books])),
                              ["book_id","states","version","cursor"]),
        "word_receipts": rows(WordReceipt, select(WordReceipt).where(WordReceipt.user_id == user.id),
                              ["id","book_id","request_id","reward_key","result","day"]),
        "selected_book": selection.book_id if selection else None,
    }

def restore_learning(section, user, db, legacy):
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
        maps = {}
        created = {}
        def restore(kind, model, source_id, values):
            source_id = int(source_id)
            reference = db.scalar(select(RestoreReference).where(
                RestoreReference.user_id == user.id, RestoreReference.namespace == namespace,
                RestoreReference.kind == kind, RestoreReference.source_id == source_id))
            row = db.get(model, reference.target_id) if reference else None
            local_namespace = hashlib.sha256((str(DB_PATH) + user.email).encode()).hexdigest()
            if row is None and reference is None and namespace == local_namespace:
                candidate = db.get(model, source_id)
                if candidate is not None:
                    if hasattr(candidate, "user_id"):
                        row = candidate if candidate.user_id == user.id else None
                    elif hasattr(candidate, "course_id"):
                        parent = db.get(CourseSpace, candidate.course_id)
                        row = candidate if parent and parent.user_id == user.id else None
                    elif hasattr(candidate, "practice_id"):
                        practice = db.get(CoursePractice, candidate.practice_id)
                        parent = db.get(CourseSpace, practice.course_id) if practice else None
                        row = candidate if parent and parent.user_id == user.id else None
            if row is None:
                row = model(**values)
                db.add(row); db.flush()
                created.setdefault(kind, set()).add(row.id)
                if reference:
                    reference.target_id = row.id
                else:
                    db.add(RestoreReference(user_id=user.id, namespace=namespace, kind=kind,
                                            source_id=source_id, target_id=row.id))
                db.flush()
            maps.setdefault(kind, {})[source_id] = row.id
            return row
        def mapped(kind, value):
            if value is None:
                return None
            return maps[kind][int(value)]
        for item in section.get("courses", []):
            restore("courses", CourseSpace, item["id"], {"user_id": user.id,
                **{key: item.get(key, "") for key in ("name","materials","progress","questions")}})
        for item in section.get("turns", []):
            restore("turns", LearningTurn, item["id"], {"course_id": mapped("courses", item["course_id"]),
                **{key: item.get(key, "") for key in ("question","attempt","mode","answer","correction")},
                "sources": [], "created_at": datetime.fromisoformat(item["created_at"])})
        for item in section.get("records", []):
            restore("records", LearningRecord, item["id"], {"course_id": mapped("courses", item["course_id"]),
                "kind": item["kind"], "data": deepcopy(item["data"]),
                "created_at": datetime.fromisoformat(item["created_at"])})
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
        for item in section.get("records", []):
            row = db.get(LearningRecord, mapped("records", item["id"]))
            if not row.data.get("_restore_remapped"):
                row.data = {**remap_json(item["data"]), "_restore_remapped": True}
        for item in section.get("turns", []):
            row = db.get(LearningTurn, mapped("turns", item["id"]))
            if row.id in created.get("turns", set()):
                row.sources = remap_json(item.get("sources", []))
        pending_variants = []
        for item in section.get("practices", []):
            kind = item.get("kind") if item.get("kind") in ("choice","truefalse","blank","short","experiment") else "choice"
            options = item.get("options") if isinstance(item.get("options"), list) else []
            keywords = item.get("keywords") if isinstance(item.get("keywords"), list) else []
            record = restore("practices", CoursePractice, item["id"], {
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
            if item.get("variant_of") is not None:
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
            restore("notes", CourseNote, item["id"], {
                "course_id": mapped("courses", item["course_id"]),
                "practice_id": mapped("practices", item["practice_id"]) if item.get("practice_id") else None,
                "title": str(item.get("title", ""))[:160],
                "content": str(item.get("content", ""))[:8000],
                "images": deepcopy(item.get("images") if isinstance(item.get("images"), list) else []),
                "created_at": created_at,
                "updated_at": updated_at,
            })
        for item in section.get("attempts", []):
            restore("attempts", PracticeAttempt, item["id"], {
                "practice_id": mapped("practices", item["practice_id"]), "request_id": item["request_id"],
                "result": item["result"], "created_at": datetime.fromisoformat(item["created_at"])})
        for item in section.get("books", []):
            restore("books", WordBook, item["id"], {"user_id": user.id,
                **{key: item.get(key, {}) if key == "translations" else item.get(key, "") for key in ("name","words","translations","source")}})
        for item in section.get("word_progress", []):
            book_id = mapped("books", item["book_id"])
            if db.get(WordProgress, book_id) is None:
                db.add(WordProgress(book_id=book_id, states=item["states"], version=item["version"], cursor=item.get("cursor", 0))); db.flush()
        for item in section.get("word_receipts", []):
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
        for kind, model, date_key in (("homeworks", Homework, "due_date"), ("exams", Exam, "exam_date")):
            maps[kind] = {}
            for item in legacy.get(kind, []):
                if "id" not in item:
                    continue
                row = db.scalar(select(model).where(model.user_id == user.id, model.title == item["title"],
                                                    getattr(model, date_key) == date.fromisoformat(item[date_key])))
                if row:
                    maps[kind][item["id"]] = row.id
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
            restore("schedules", StudySchedule, item["id"], {"user_id": user.id, "data": data,
                                                            "created_at": datetime.fromisoformat(item["created_at"])})
    except (KeyError, ValueError, TypeError, AttributeError):
        db.rollback()
        raise HTTPException(422, "学习备份格式或关联不完整，导入已回滚")




