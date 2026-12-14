"""角色管理、学习偏好和作业批量导入。"""
from collections import defaultdict
from datetime import date
from typing import Literal
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from .api import router, get_current_user
from .db import get_db
from .models import User, ProfileFact, Homework, Exam

def administrator(user: User = Depends(get_current_user)):
    if user.role != "admin":
        raise HTTPException(403, "需要管理员权限")
    return user

@router.get("/admin/users")
def users(admin: User = Depends(administrator), db: Session = Depends(get_db)):
    return [{"id": user.id, "name": user.name, "email": user.email, "role": user.role}
            for user in db.scalars(select(User).order_by(User.id)).all()]

class RoleInput(BaseModel):
    role: Literal["admin", "user"]

@router.put("/admin/users/{user_id}/role")
def change_role(user_id: int, payload: RoleInput, admin: User = Depends(administrator),
                db: Session = Depends(get_db)):
    if user_id == admin.id:
        raise HTTPException(400, "请由另一位管理员修改你的角色")
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(404, "用户不存在")
    user.role = payload.role
    db.commit()
    return {"ok": True}

class PreferencesInput(BaseModel):
    mbti: str = Field(default="", pattern="^$|^[EI][NS][TF][JP]$")
    answers: list[int] = Field(min_length=4, max_length=4)

@router.get("/profile/learning-insights")
def insights(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    groups = defaultdict(list)
    for exam in db.scalars(select(Exam).where(Exam.user_id == user.id, Exam.actual_score.is_not(None)).order_by(Exam.exam_date)).all():
        groups[exam.subject].append({"title": exam.title, "date": exam.exam_date.isoformat(),
                                     "score": exam.actual_score, "target": exam.target_score})
    preference = db.scalar(select(ProfileFact).where(ProfileFact.user_id == user.id, ProfileFact.key == "学习偏好问卷"))
    return {"subjects": [{"subject": key, "evidence": value,
                         "suggestion": "增加针对性练习并结合实际作答核对" if value[-1]["score"] < value[-1]["target"] else "通过新题继续核对掌握情况"}
                        for key, value in groups.items()],
            "preferences": preference.value if preference else "",
            "note": "成绩作为科目学习参考，保留原始依据；MBTI为用户自填，问卷仅描述学习偏好。"}

@router.put("/profile/preferences")
def preferences(payload: PreferencesInput, user: User = Depends(get_current_user),
                db: Session = Depends(get_db)):
    if any(answer not in (1, 2, 3, 4, 5) for answer in payload.answers):
        raise HTTPException(422, "问卷选项应为1到5")
    import json
    value = json.dumps(payload.model_dump(), ensure_ascii=False)
    fact = db.scalar(select(ProfileFact).where(ProfileFact.user_id == user.id, ProfileFact.key == "学习偏好问卷"))
    if fact is None:
        fact = ProfileFact(user_id=user.id, key="学习偏好问卷", value=value, source="用户自填", confirmed=True)
        db.add(fact)
    else:
        fact.value = value
        fact.confirmed = True
    db.commit()
    return {"ok": True}

class ImportItem(BaseModel):
    course: str = Field(min_length=1, max_length=40)
    title: str = Field(min_length=1, max_length=160)
    due_date: date
    detail: str = Field(default="", max_length=8000)

class ImportInput(BaseModel):
    items: list[ImportItem] = Field(min_length=1, max_length=100)

@router.post("/homeworks/import")
def import_homeworks(payload: ImportInput, user: User = Depends(get_current_user),
                     db: Session = Depends(get_db)):
    created = 0
    for item in payload.items:
        if not item.course.strip() or not item.title.strip():
            raise HTTPException(422, "课程和标题不能为空")
    for item in payload.items:
        exists = db.scalar(select(Homework).where(Homework.user_id == user.id,
            Homework.course == item.course.strip(), Homework.title == item.title.strip(),
            Homework.due_date == item.due_date))
        if exists:
            continue
        db.add(Homework(user_id=user.id, course=item.course.strip(), title=item.title.strip(),
                        due_date=item.due_date, detail=item.detail))
        db.flush()
        created += 1
    db.commit()
    return {"created": created, "skipped": len(payload.items) - created}
