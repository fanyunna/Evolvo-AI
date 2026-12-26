from __future__ import annotations

from datetime import date

from pydantic import BaseModel, Field, field_validator


class RegisterIn(BaseModel):
    email: str = Field(min_length=5, max_length=120)
    password: str = Field(min_length=6, max_length=64)
    name: str = Field(min_length=1, max_length=30)


class LoginIn(BaseModel):
    email: str
    password: str


class ProfileIn(BaseModel):
    school: str = ""
    major: str = ""
    grade: str = ""
    skills: list[str] = []
    interests: list[str] = []
    weekly_hours: int = Field(default=8, ge=1, le=60)


class FactIn(BaseModel):
    key: str = Field(min_length=1, max_length=40)
    value: str = Field(min_length=1, max_length=500)
    source: str = "对话采集"
    confirmed: bool = False


class FactPatch(BaseModel):
    value: str | None = None
    confirmed: bool | None = None


class GoalIn(BaseModel):
    title: str = Field(min_length=4, max_length=200)
    detail: str = ""
    deadline: date
    baseline: str = Field(default="", max_length=300)
    motivation: str = Field(default="", max_length=300)
    success_criteria: str = Field(default="", max_length=500)
    constraints: str = Field(default="", max_length=500)
    weekly_hours: int | None = Field(default=None, ge=1, le=60)


class TaskPatch(BaseModel):
    goal_id: int | None = None  # 旧客户端不带此字段
    status: str | None = None
    category: str | None = Field(default=None, max_length=40)
    locked: bool | None = None


class SubmitIn(BaseModel):
    goal_id: int | None = None
    content: str = Field(min_length=1)
    file_name: str = ""


class AdjustIn(BaseModel):
    keys: list[str]
    expected_version: int | None = None
    preview_token: str | None = None


class ChatIn(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    context: dict = {}


VOCAB_TEXT_LIMIT = 20_000


class VocabIn(BaseModel):
    text: str = Field(min_length=1, max_length=VOCAB_TEXT_LIMIT)
    min_length: int = 3


class FocusIn(BaseModel):
    minutes: int = Field(ge=1, le=180)
    mode: str = "focus"  # focus / short_break / long_break
    task_id: int | None = None
    task_title: str = ""


class ReviewPlanIn(BaseModel):
    words: list[str] = Field(min_length=1, max_length=VOCAB_TEXT_LIMIT)
    title: str = "英语词汇复习"
    days: int = 7

    @field_validator("words")
    @classmethod
    def check_word_list(cls, words: list[str]) -> list[str]:
        # 从允许长度的原文中提取的去重词表必须可以直接生成计划。
        if sum(map(len, words)) + len(words) - 1 > VOCAB_TEXT_LIMIT:
            raise ValueError("词表超过 20000 字符，请拆分后生成计划")
        return words


class HomeworkIn(BaseModel):
    course: str = Field(min_length=1, max_length=40)
    title: str = Field(min_length=1, max_length=160)
    detail: str = ""
    due_date: date
    priority: str = "normal"


class HomeworkPatch(BaseModel):
    course: str | None = Field(default=None, max_length=40)
    title: str | None = Field(default=None, max_length=160)
    detail: str | None = None
    due_date: date | None = None
    priority: str | None = None
    status: str | None = None


class ExamIn(BaseModel):
    subject: str = Field(min_length=1, max_length=60)
    title: str = Field(min_length=1, max_length=160)
    exam_date: date
    target_score: int = Field(ge=0, le=100)
    actual_score: int | None = Field(default=None, ge=0, le=100)
    request_id: str | None = Field(default=None, min_length=8, max_length=80)
    note: str = ""


class ExamPatch(BaseModel):
    subject: str | None = Field(default=None, max_length=60)
    title: str | None = Field(default=None, max_length=160)
    exam_date: date | None = None
    target_score: int | None = Field(default=None, ge=0, le=100)
    actual_score: int | None = Field(default=None, ge=0, le=100)
    note: str | None = None


class RestoreIn(BaseModel):
    """数据恢复请求：payload 为备份文件完整内容。"""
    payload: dict


class ReviewRecordIn(BaseModel):
    total: int = Field(ge=1, le=500)
    known: int = Field(ge=0, le=500)
    fuzzy: int = Field(ge=0, le=500)
    forgot: int = Field(ge=0, le=500)


class AssessmentStartIn(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    detail: str = Field(default="", max_length=1000)


class AssessmentScoreIn(BaseModel):
    questions: list[dict] = Field(min_length=1, max_length=10)
    answers: list[int] = Field(min_length=1, max_length=10)
