from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from .db import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    email = Column(String(120), unique=True, nullable=False, index=True)
    name = Column(String(60), nullable=False)
    password_hash = Column(String(200), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    profile = relationship("UserProfile", back_populates="user", uselist=False, cascade="all, delete-orphan")
    facts = relationship("ProfileFact", back_populates="user", cascade="all, delete-orphan")


class UserProfile(Base):
    __tablename__ = "user_profiles"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), unique=True, nullable=False, index=True)
    school = Column(String(80), default="")
    major = Column(String(80), default="")
    grade = Column(String(30), default="")
    skills = Column(JSON, default=list)
    interests = Column(JSON, default=list)
    weekly_hours = Column(Integer, default=8)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    user = relationship("User", back_populates="profile")


class ProfileFact(Base):
    """可追溯的画像事实：记录来源与用户确认状态。"""

    __tablename__ = "profile_facts"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    key = Column(String(40), nullable=False)
    value = Column(Text, nullable=False)
    source = Column(String(60), nullable=False, default="对话采集")
    confirmed = Column(Boolean, default=False, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    user = relationship("User", back_populates="facts")


class Goal(Base):
    __tablename__ = "goals"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    detail = Column(Text, default="")
    deadline = Column(Date, nullable=False)
    status = Column(String(20), default="active")
    analysis = Column(JSON, default=dict)
    feasibility = Column(Integer, default=0)
    created_at = Column(Date, default=date.today, nullable=False)


class Plan(Base):
    __tablename__ = "plans"

    id = Column(Integer, primary_key=True)
    goal_id = Column(Integer, ForeignKey("goals.id"), nullable=False, index=True)
    version = Column(Integer, default=1, nullable=False)
    created_at = Column(Date, default=date.today, nullable=False)

    milestones = relationship(
        "Milestone",
        back_populates="plan",
        cascade="all, delete-orphan",
        order_by="Milestone.order_index",
    )
    adjustments = relationship("PlanAdjustment", back_populates="plan", cascade="all, delete-orphan")


class PlanAdjustment(Base):
    __tablename__ = "plan_adjustments"

    id = Column(Integer, primary_key=True)
    plan_id = Column(Integer, ForeignKey("plans.id"), nullable=False, index=True)
    from_version = Column(Integer, nullable=False)
    to_version = Column(Integer, nullable=False)
    items = Column(JSON, default=list)
    created_at = Column(Date, default=date.today, nullable=False)

    plan = relationship("Plan", back_populates="adjustments")


class Milestone(Base):
    __tablename__ = "milestones"

    id = Column(Integer, primary_key=True)
    plan_id = Column(Integer, ForeignKey("plans.id"), nullable=False, index=True)
    title = Column(String(120), nullable=False)
    description = Column(Text, default="")
    start_date = Column(Date, nullable=False)
    end_date = Column(Date, nullable=False)
    order_index = Column(Integer, default=0, nullable=False)

    plan = relationship("Plan", back_populates="milestones")
    tasks = relationship("Task", back_populates="milestone", cascade="all, delete-orphan", order_by="Task.id")


class Task(Base):
    __tablename__ = "tasks"

    id = Column(Integer, primary_key=True)
    milestone_id = Column(Integer, ForeignKey("milestones.id"), nullable=False, index=True)
    title = Column(String(160), nullable=False)
    description = Column(Text, default="")
    criteria = Column(JSON, default=list)
    est_hours = Column(Integer, default=2)
    due_date = Column(Date, nullable=False)
    status = Column(String(20), default="todo", nullable=False)
    category = Column(String(40), default="未分类", nullable=False, index=True)  # 任务分类，用于工作台分组筛选

    milestone = relationship("Milestone", back_populates="tasks")
    submission = relationship("Submission", back_populates="task", uselist=False, cascade="all, delete-orphan")


class Submission(Base):
    __tablename__ = "submissions"

    id = Column(Integer, primary_key=True)
    task_id = Column(Integer, ForeignKey("tasks.id"), unique=True, nullable=False, index=True)
    content = Column(Text, nullable=False)
    file_name = Column(String(160), default="")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    task = relationship("Task", back_populates="submission")
    evaluation = relationship("Evaluation", back_populates="submission", uselist=False, cascade="all, delete-orphan")


class Evaluation(Base):
    __tablename__ = "evaluations"

    id = Column(Integer, primary_key=True)
    submission_id = Column(Integer, ForeignKey("submissions.id"), unique=True, nullable=False, index=True)
    score = Column(Integer, nullable=False)
    results = Column(JSON, default=list)
    advice = Column(JSON, default=list)
    engine = Column(String(30), default="rule-based")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    submission = relationship("Submission", back_populates="evaluation")


class ProgressLog(Base):
    __tablename__ = "progress_logs"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    type = Column(String(20), nullable=False)
    text = Column(String(300), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class Exam(Base):
    """考试：目标分与实际分记录，验证努力是否转化为结果（第 13 张表）。"""

    __tablename__ = "exams"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    subject = Column(String(60), nullable=False)
    title = Column(String(160), nullable=False)
    exam_date = Column(Date, nullable=False)
    target_score = Column(Integer, nullable=False)
    actual_score = Column(Integer, nullable=True)
    note = Column(Text, default="")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    recorded_at = Column(DateTime, nullable=True)


class Homework(Base):
    """作业：按科目分类管理，完成记录回流成长分析（第 12 张表）。"""

    __tablename__ = "homeworks"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    course = Column(String(40), nullable=False, default="其他", index=True)
    title = Column(String(160), nullable=False)
    detail = Column(Text, default="")
    due_date = Column(Date, nullable=False)
    priority = Column(String(10), default="normal")  # low / normal / high
    status = Column(String(20), default="todo", nullable=False)  # todo / doing / done
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    done_at = Column(DateTime, nullable=True)


__all__ = [
    "User",
    "UserProfile",
    "ProfileFact",
    "Goal",
    "Plan",
    "PlanAdjustment",
    "Milestone",
    "Task",
    "Submission",
    "Evaluation",
    "ProgressLog",
    "Homework",
    "Exam",
]
