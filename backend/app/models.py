from __future__ import annotations

from datetime import date, datetime
from uuid import uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from .db import Base


class BackupIdentity:
    """跨备份保留的对象身份。各账号可有各自的副本，查找时须限定归属。"""

    backup_uid = Column(String(32), default=lambda: uuid4().hex, nullable=False, index=True)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    role = Column(String(20), default="user", nullable=False)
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
    initialized = Column(Boolean, default=False, nullable=False)  # 已保存或导入，允许主动留空
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    user = relationship("User", back_populates="profile")


class ProfileFact(BackupIdentity, Base):
    """可追溯的画像事实：记录来源与用户确认状态。"""

    __tablename__ = "profile_facts"
    __table_args__ = {"sqlite_autoincrement": True}

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    key = Column(String(40), nullable=False)
    value = Column(Text, nullable=False)
    source = Column(String(60), nullable=False, default="对话采集")
    confirmed = Column(Boolean, default=False, nullable=False)
    # 关联到 profile_documents.id；仅为普通整数列，重分析/删除资料时按它清理事实。
    document_id = Column(Integer, nullable=True, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    user = relationship("User", back_populates="facts")


class ProfileDocument(Base):
    """AI 认知中心里从本地上传的资料：保存正文、分析结果与引擎信息。"""

    __tablename__ = "profile_documents"
    __table_args__ = {"sqlite_autoincrement": True}

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    filename = Column(String(200), nullable=False, default="")
    category = Column(String(20), nullable=False, default="resume_note")
    size = Column(Integer, nullable=False, default=0)
    text = Column(Text, nullable=False, default="")
    text_chars = Column(Integer, nullable=False, default=0)
    summary = Column(Text, nullable=False, default="")
    engine = Column(String(30), nullable=False, default="rule-based")
    note = Column(Text, nullable=False, default="")
    analysis = Column(JSON, default=dict)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    analyzed_at = Column(DateTime, nullable=True)


class Goal(BackupIdentity, Base):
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
    __table_args__ = (Index("uq_plans_goal_version", "goal_id", "version", unique=True),)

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
    # 历史兼容字段：计划只向前调整，不再保存可回退快照，也不提供恢复旧版本功能。
    snapshot = Column(JSON, default=dict)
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


class Task(BackupIdentity, Base):
    __tablename__ = "tasks"
    # 删除压缩项后，旧工作台仍可能持有其编号。SQLite 不得把它分给新任务。
    __table_args__ = {"sqlite_autoincrement": True}

    id = Column(Integer, primary_key=True)
    milestone_id = Column(Integer, ForeignKey("milestones.id"), nullable=False, index=True)
    title = Column(String(160), nullable=False)
    description = Column(Text, default="")
    criteria = Column(JSON, default=list)
    est_hours = Column(Integer, default=2)
    due_date = Column(Date, nullable=False)
    status = Column(String(20), default="todo", nullable=False)
    completed_at = Column(DateTime, nullable=True)  # 首次完成时间，UTC，与成果提交时间分开记录
    category = Column(String(40), default="未分类", nullable=False, index=True)  # 任务分类，用于工作台分组筛选
    locked = Column(Boolean, default=False, nullable=False)  # 用户锁定：计划调整时不移动、不压缩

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


class ProgressLog(BackupIdentity, Base):
    __tablename__ = "progress_logs"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    type = Column(String(20), nullable=False)
    text = Column(String(300), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class AIChatMessage(Base):
    """AI 学伴对话历史：跨页面、跨刷新保留，供模型理解上下文。"""

    __tablename__ = "ai_chat_messages"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    role = Column(String(16), nullable=False)  # user / assistant
    content = Column(Text, nullable=False)
    engine = Column(String(30), default="rule-based", nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class Exam(BackupIdentity, Base):
    """考试：目标分与实际分记录，验证努力是否转化为结果（第 13 张表）。"""

    __tablename__ = "exams"
    __table_args__ = (Index("uq_exams_user_request", "user_id", "request_id", unique=True),
                      {"sqlite_autoincrement": True})

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    subject = Column(String(60), nullable=False)
    title = Column(String(160), nullable=False)
    exam_date = Column(Date, nullable=False)
    target_score = Column(Integer, nullable=False)
    actual_score = Column(Integer, nullable=True)
    request_id = Column(String(80), nullable=True)
    note = Column(Text, default="")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    recorded_at = Column(DateTime, nullable=True)


class Homework(BackupIdentity, Base):
    """作业：按科目分类管理，完成记录回流成长分析（第 12 张表）。"""

    __tablename__ = "homeworks"
    __table_args__ = {"sqlite_autoincrement": True}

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
    "ProfileDocument",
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

class CourseSpace(BackupIdentity, Base):
    __tablename__ = "course_spaces"
    __table_args__ = {"sqlite_autoincrement": True}

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    materials = Column(Text, default="", nullable=False)
    progress = Column(Text, default="", nullable=False)
    questions = Column(Text, default="", nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class CourseNote(BackupIdentity, Base):
    """我的课程 · 多模态学习笔记：知识点/做题笔记 + 文字感悟 + 自己的复习图片。"""
    __tablename__ = "course_notes"
    __table_args__ = {"sqlite_autoincrement": True}

    id = Column(Integer, primary_key=True)
    course_id = Column(Integer, ForeignKey("course_spaces.id"), nullable=False, index=True)
    practice_id = Column(Integer, ForeignKey("course_practices.id"), nullable=True, index=True)  # 空=通用知识点笔记，非空=某道题的做题/错题笔记
    title = Column(String(160), default="", nullable=False)
    content = Column(Text, default="", nullable=False)
    images = Column(JSON, default=list, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

class LearningTurn(BackupIdentity, Base):
    __tablename__ = "learning_turns"

    id = Column(Integer, primary_key=True)
    course_id = Column(Integer, ForeignKey("course_spaces.id"), nullable=False, index=True)
    question = Column(Text, nullable=False)
    attempt = Column(Text, nullable=False)
    mode = Column(String(30), nullable=False)
    answer = Column(Text, nullable=False)
    sources = Column(JSON, default=list)
    correction = Column(Text, default="", nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

class LearningRecord(BackupIdentity, Base):
    __tablename__ = "learning_records"
    __table_args__ = {"sqlite_autoincrement": True}

    id = Column(Integer, primary_key=True)
    course_id = Column(Integer, ForeignKey("course_spaces.id"), nullable=False, index=True)
    kind = Column(String(30), nullable=False)
    data = Column(JSON, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

class StudySchedule(BackupIdentity, Base):
    __tablename__ = "study_schedules"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    data = Column(JSON, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class WordBook(BackupIdentity, Base):
    translations = Column(JSON, default=dict, nullable=False)
    __tablename__ = "word_books"
    __table_args__ = {"sqlite_autoincrement": True}
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    words = Column(JSON, nullable=False)
    source = Column(String(200), default="", nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class CoursePractice(BackupIdentity, Base):
    __tablename__ = "course_practices"
    id = Column(Integer, primary_key=True)
    course_id = Column(Integer, ForeignKey("course_spaces.id"), nullable=False, index=True)
    question = Column(Text, nullable=False)
    kind = Column(String(16), nullable=False, default="choice")  # 题型：choice/truefalse/blank/short/experiment
    options = Column(JSON, nullable=False)
    correct = Column(Integer, nullable=True)  # 客观题正确选项索引；主观题为 None
    answer_text = Column(Text, nullable=True)  # 填空/简答/实验题的参考答案文本
    keywords = Column(JSON, nullable=False, default=list)  # 主观题采分关键词
    explanation = Column(Text, nullable=False)
    sources = Column(JSON, nullable=False)
    due_date = Column(Date, default=date.today, nullable=False)
    interval = Column(Integer, default=0, nullable=False)
    version = Column(Integer, default=0, nullable=False)
    variant_of = Column(Integer, nullable=True, index=True)  # 错题变式题关联的原题 id


class PracticeAttempt(BackupIdentity, Base):
    __tablename__ = "practice_attempts"
    __table_args__ = (UniqueConstraint("practice_id", "request_id"),)
    id = Column(Integer, primary_key=True)
    practice_id = Column(Integer, ForeignKey("course_practices.id"), nullable=False, index=True)
    request_id = Column(String(80), nullable=False)
    result = Column(JSON, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

class WordProgress(Base):
    cursor = Column(Integer, default=0, nullable=False)
    __tablename__ = "word_progress"
    book_id = Column(Integer, ForeignKey("word_books.id"), primary_key=True)
    states = Column(JSON, default=dict, nullable=False)
    version = Column(Integer, default=0, nullable=False)


class WordSelection(Base):
    __tablename__ = "word_selection"
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    book_id = Column(Integer, nullable=False)


class WordReceipt(Base):
    __tablename__ = "word_receipts"
    __table_args__ = (UniqueConstraint("user_id", "request_id"), UniqueConstraint("user_id", "reward_key"))
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    book_id = Column(Integer, nullable=False)
    request_id = Column(String(80), nullable=False)
    reward_key = Column(String(120), nullable=True)
    result = Column(JSON, nullable=False)
    day = Column(Date, default=date.today, nullable=False)

class RestoreReference(Base):
    __tablename__ = "restore_references"
    __table_args__ = (UniqueConstraint("user_id", "namespace", "kind", "source_id"),)
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    namespace = Column(String(80), nullable=False)
    kind = Column(String(30), nullable=False)
    source_id = Column(Integer, nullable=False)
    target_id = Column(Integer, nullable=False)
    source_uid = Column(String(32), nullable=True)
    target_uid = Column(String(32), nullable=True)
    imported_at = Column(DateTime, nullable=True)
    baseline = Column(String(64), nullable=True)

