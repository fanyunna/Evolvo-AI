"""M1 用户与个人认知中心：认证 + 个人画像 + 画像事实（带来源与确认状态）。

对应产品方案的模块一。职责边界：
1. 账号：注册 / 登录（JWT）/ 当前用户信息；
2. 画像主体：学校、专业、年级、技能、兴趣、每周可投入时间；
3. 画像事实（ProfileFact）：每条事实记录来源与用户确认状态，未确认的事实
   不参与计划生成 —— 这是「AI 长期理解用户」的核心设计；
4. AI 画像事实提取：对用户的一句话做分类与清洗，落库为「AI 提取」来源的
   待确认事实，由 ai_engine.extract_profile_fact 完成（规则 + 大模型双模式）。

路由全部前缀 /api，路径、tags 与返回结构与重构前完全一致，业务层无感知。
"""

from __future__ import annotations

import re

from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ai_engine
from .db import get_db
from .models import ProfileFact, ProgressLog, User, UserProfile
from .schemas import FactExtractIn, FactIn, FactPatch, LoginIn, ProfileIn, RegisterIn
from .security import create_token, decode_token, hash_password, verify_password

m1_router = APIRouter(prefix="/api")
bearer = HTTPBearer(auto_error=False)


# --------------------------------------------------------------------------- #
# 依赖：当前用户
# --------------------------------------------------------------------------- #
def get_current_user(
    cred: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if cred is None:
        raise HTTPException(status_code=401, detail="未登录")
    uid = decode_token(cred.credentials)
    if uid is None:
        raise HTTPException(status_code=401, detail="登录已过期，请重新登录")
    user = db.get(User, uid)
    if user is None:
        raise HTTPException(status_code=401, detail="用户不存在")
    return user


# --------------------------------------------------------------------------- #
# 序列化 / 内部工具
# --------------------------------------------------------------------------- #
def fact_dict(f: ProfileFact) -> dict:
    return {
        "id": f.id,
        "key": f.key,
        "value": f.value,
        "source": f.source,
        "confirmed": f.confirmed,
        "updated_at": f.updated_at.strftime("%Y-%m-%d") if f.updated_at else None,
    }


def profile_dict(profile: UserProfile | None, facts: list[ProfileFact]) -> dict:
    p = profile or UserProfile(skills=[], interests=[], weekly_hours=8)
    return {
        "school": p.school or "",
        "major": p.major or "",
        "grade": p.grade or "",
        "skills": p.skills or [],
        "interests": p.interests or [],
        "weekly_hours": p.weekly_hours or 8,
        "facts": [fact_dict(f) for f in facts],
    }


def log_event(db: Session, user_id: int, kind: str, text: str) -> None:
    db.add(ProgressLog(user_id=user_id, type=kind, text=text[:300]))


def _facts_of(db: Session, user_id: int) -> list[ProfileFact]:
    return list(db.scalars(select(ProfileFact).where(ProfileFact.user_id == user_id).order_by(ProfileFact.id)).all())


# --------------------------------------------------------------------------- #
# 认证
# --------------------------------------------------------------------------- #
@m1_router.post("/auth/register", tags=["认证"])
def register(body: RegisterIn, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        raise HTTPException(status_code=400, detail="邮箱格式不正确")
    if db.scalars(select(User).where(User.email == email)).first():
        raise HTTPException(status_code=409, detail="该邮箱已注册")
    user = User(email=email, name=body.name.strip(), password_hash=hash_password(body.password))
    db.add(user)
    db.flush()
    db.add(UserProfile(user_id=user.id, skills=[], interests=[], weekly_hours=8))
    log_event(db, user.id, "account", "创建账号")
    db.commit()
    db.refresh(user)
    return {"token": create_token(user.id), "user": {"id": user.id, "name": user.name, "email": user.email}}


@m1_router.post("/auth/login", tags=["认证"])
def login(body: LoginIn, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    user = db.scalars(select(User).where(User.email == email)).first()
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="邮箱或密码不正确")
    return {"token": create_token(user.id), "user": {"id": user.id, "name": user.name, "email": user.email}}


@m1_router.get("/auth/me", tags=["认证"])
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    facts = _facts_of(db, user.id)
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "profile": profile_dict(user.profile, facts),
    }


# --------------------------------------------------------------------------- #
# 画像
# --------------------------------------------------------------------------- #
@m1_router.get("/profile", tags=["画像"])
def get_profile(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return profile_dict(user.profile, _facts_of(db, user.id))


@m1_router.put("/profile", tags=["画像"])
def update_profile(body: ProfileIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    profile = user.profile
    if profile is None:
        profile = UserProfile(user_id=user.id)
        db.add(profile)
    profile.school = body.school
    profile.major = body.major
    profile.grade = body.grade
    profile.skills = body.skills
    profile.interests = body.interests
    profile.weekly_hours = body.weekly_hours
    db.commit()
    return profile_dict(profile, _facts_of(db, user.id))


@m1_router.post("/profile/facts", tags=["画像"])
def add_fact(body: FactIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    fact = ProfileFact(user_id=user.id, key=body.key, value=body.value, source=body.source, confirmed=body.confirmed)
    db.add(fact)
    db.commit()
    db.refresh(fact)
    return fact_dict(fact)


@m1_router.patch("/profile/facts/{fact_id}", tags=["画像"])
def patch_fact(fact_id: int, body: FactPatch, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    fact = db.get(ProfileFact, fact_id)
    if fact is None or fact.user_id != user.id:
        raise HTTPException(status_code=404, detail="画像信息不存在")
    if body.value is not None:
        fact.value = body.value
    if body.confirmed is not None:
        fact.confirmed = body.confirmed
    db.commit()
    db.refresh(fact)
    return fact_dict(fact)


@m1_router.delete("/profile/facts/{fact_id}", tags=["画像"])
def delete_fact(fact_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    fact = db.get(ProfileFact, fact_id)
    if fact is None or fact.user_id != user.id:
        raise HTTPException(status_code=404, detail="画像信息不存在")
    db.delete(fact)
    db.commit()
    return {"ok": True}


@m1_router.post("/profile/facts/extract", tags=["画像"])
def extract_fact(body: FactExtractIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """AI 画像事实提取：对用户输入的一句话分类并清洗，落库为「AI 提取」来源的待确认事实。

    与 add_fact 的区别：key 由 AI 判定而不是前端传，且 confirmed 恒为 False，
    必须经用户确认后才参与计划生成。
    """
    result = ai_engine.extract_profile_fact(body.text)
    fact = ProfileFact(
        user_id=user.id,
        key=result["key"],
        value=result["value"],
        source=result.get("source", "AI 提取"),
        confirmed=False,
    )
    db.add(fact)
    db.flush()
    log_event(db, user.id, "profile", f"AI 提取画像事实：{fact.key}")
    db.commit()
    db.refresh(fact)
    out = fact_dict(fact)
    out["confidence"] = result.get("confidence", 0)
    out["engine"] = result.get("engine", "rule-based")
    out["note"] = result.get("note", "")
    return out
