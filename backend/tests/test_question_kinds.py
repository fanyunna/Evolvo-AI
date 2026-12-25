"""多题型端到端回归：选择/判断/填空/简答/实验题的出题、判分、批量作答与导出。
py -m backend.tests.test_question_kinds
"""
import base64
import json
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

import fitz

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "kinds.db")
from backend.app.db import Base, engine, SessionLocal
from sqlalchemy import select
from backend.app.models import User, CoursePractice, CourseSpace
from backend.app.api import create_course_space, CourseSpaceInput
from backend.app.learning import add_course_file, AttachmentInput
from backend.app.course_study import (
    generate_practice, SourceInput, answer_practice_batch, BatchAnswerIn,
    BatchAttemptItem, grade_answer, list_practice, export_practice,
    QUESTION_KINDS, ReviewGenerateInput,
)
Base.metadata.create_all(engine)

# 页面允许“全选”任意数量资料，入口不再因超过 8 份直接 422。
assert len(ReviewGenerateInput(file_ids=list(range(12))).file_ids) == 12

QUOTE = "Gradient descent minimizes loss by following the negative gradient. Attention mechanism weights tokens."

# 每种题型的模型出题返回值
GENERATED = {
    "choice": {"kind": "choice", "question": "Which minimizes loss?", "options": ["Gradient descent", "Attention", "Token", "Layer"],
               "correct": 0, "explanation": "梯度下降沿负梯度最小化损失", "source_ids": [1]},
    "truefalse": {"kind": "truefalse", "question": "梯度下降沿负梯度最小化损失。", "correct": 0,
                  "explanation": "见原文", "source_ids": [1]},
    "blank": {"kind": "blank", "question": "沿负____方向最小化损失。", "answer_text": "梯度",
              "keywords": ["梯度", "负梯度"], "explanation": "见原文", "source_ids": [1]},
    "short": {"kind": "short", "question": "简述梯度下降的作用。", "answer_text": "沿负梯度方向最小化损失",
              "keywords": ["梯度", "损失", "最小化"], "explanation": "见原文", "source_ids": [1]},
    "experiment": {"kind": "experiment", "question": "设计一个观察注意力权重的实验。",
                   "answer_text": "记录各 token 的注意力权重并可视化", "keywords": ["注意力", "权重", "token"],
                   "explanation": "见原文", "source_ids": [1]},
}


def make_practice(cid, user, kind, file_id, db):
    with patch("backend.app.course_study.llm.enabled", return_value=True):
        with patch("backend.app.course_study.llm.chat", side_effect=[
            json.dumps(GENERATED[kind]),
            json.dumps({"supported": True, "quote": QUOTE, "reason": "direct source"}),
        ]):
            return generate_practice(cid, SourceInput(file_id=file_id, question="topic", kind=kind), user, db)


with SessionLocal() as db:
    user = User(email="kinds@test", name="test", password_hash="test")
    other = User(email="other@test", name="other", password_hash="test")
    db.add_all([user, other])
    db.commit()
    cid = create_course_space(CourseSpaceInput(name="Physics"), user, db)["id"]
    document = fitz.open()
    document.new_page().insert_text((72, 72), QUOTE)
    raw = document.tobytes()
    document.close()
    file_id = add_course_file(cid, AttachmentInput(filename="m.pdf", data=base64.b64encode(raw).decode()), user, db)["id"]

    # 1. 五种题型出题：全部成功入库，kind 与字段正确
    created = {}
    for kind in QUESTION_KINDS:
        p = make_practice(cid, user, kind, file_id, db)
        assert p["kind"] == kind, (kind, p)
        created[kind] = p
        # 作答前的响应不泄露答案与采分关键词
        assert "answer_text" not in p and "keywords" not in p, p
        stored_practice = db.get(CoursePractice, p["id"])
        assert stored_practice is not None
        if kind in ("choice", "truefalse"):
            assert len(p["options"]) >= 2  # 正确答案不对外暴露（防偷看），判分在 grade_answer 中验证
        else:
            assert stored_practice.answer_text and isinstance(stored_practice.keywords, list) and stored_practice.keywords
    print("PASS 五种题型出题与字段结构（响应不泄露答案）")

    # 2. grade_answer 判分逻辑
    def load_practice(pid):
        return db.get(CoursePractice, pid)

    p_choice = load_practice(created["choice"]["id"])
    assert grade_answer(p_choice, 0, "")[0] is True    # 客观题选对
    assert grade_answer(p_choice, 1, "")[0] is False   # 客观题选错

    p_tf = load_practice(created["truefalse"]["id"])
    assert grade_answer(p_tf, 0, "")[0] is True
    assert grade_answer(p_tf, 1, "")[0] is False

    p_blank = load_practice(created["blank"]["id"])
    assert grade_answer(p_blank, None, "沿负梯度方向")[0] is True   # 关键词全命中
    assert grade_answer(p_blank, None, "沿正方向")[0] is False      # 缺关键词

    p_short = load_practice(created["short"]["id"])
    assert grade_answer(p_short, None, "梯度下降最小化损失")[0] is True   # 命中率>=0.6
    assert grade_answer(p_short, None, "随便写的")[0] is False
    assert grade_answer(p_short, None, "")[0] is False                   # 空答案判错

    p_exp = load_practice(created["experiment"]["id"])
    assert grade_answer(p_exp, None, "记录注意力权重并可视化 token")[0] is True
    assert grade_answer(p_exp, None, "不知道")[0] is False
    print("PASS 客观题索引判分 + 主观题关键词命中率判分")

    # 3. 批量混合作答：客观题传 choice，主观题传 answer
    items = [
        BatchAttemptItem(practice_id=created["choice"]["id"], choice=0, confidence=3, seconds=5, version=0, request_id="k-rid-001"),
        BatchAttemptItem(practice_id=created["truefalse"]["id"], choice=1, confidence=3, seconds=5, version=0, request_id="k-rid-002"),  # 答错
        BatchAttemptItem(practice_id=created["blank"]["id"], answer="沿负梯度方向", confidence=3, seconds=5, version=0, request_id="k-rid-003"),
        BatchAttemptItem(practice_id=created["short"]["id"], answer="不知道", confidence=3, seconds=5, version=0, request_id="k-rid-004"),  # 答错
        BatchAttemptItem(practice_id=created["experiment"]["id"], answer="记录注意力权重并可视化 token", confidence=3, seconds=5, version=0, request_id="k-rid-005"),
    ]
    res = answer_practice_batch(cid, BatchAnswerIn(items=items), user, db)
    assert res["succeeded"] == 5 and res["failed"] == 0, res
    assert res["results"][str(created["choice"]["id"])]["correct"] is True
    assert res["results"][str(created["truefalse"]["id"])]["correct"] is False
    assert res["results"][str(created["blank"]["id"])]["correct"] is True
    assert res["results"][str(created["short"]["id"])]["correct"] is False
    assert res["results"][str(created["experiment"]["id"])]["correct"] is True
    assert res["results"][str(created["blank"]["id"])]["kind"] == "blank"
    assert res["results"][str(created["blank"]["id"])]["hit_keywords"]
    print("PASS 批量混合题型作答与判分结果")

    # 4. 导出：主观题含参考答案文本与关键词，客观题含选项
    exp = export_practice(cid, scope="all", user=user, db=db)
    by_q = {item["question"]: item for item in exp["items"]}
    exp_choice = by_q[GENERATED["choice"]["question"]]
    assert exp_choice["answer"] == "Gradient descent" and exp_choice["options"]
    exp_blank = by_q[GENERATED["blank"]["question"]]
    assert exp_blank["answer"] == "梯度" and "梯度" in exp_blank["keywords"]
    assert exp_blank["kind"] == "blank"
    print("PASS 导出含各题型正确答案与采分关键词")

    # 5. 越权：他人课程导出 404
    try:
        export_practice(cid, scope="all", user=other, db=db)
        raise AssertionError("越权未拦截")
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 404, exc
    print("PASS 越权隔离")

    # 6. 题库接口带 kind 字段
    listed = {p["question"]: p for p in list_practice(cid, user, db)}
    for kind in QUESTION_KINDS:
        item = listed[GENERATED[kind]["question"]]
        assert item["kind"] == kind
        assert "answer_text" not in item and "keywords" not in item, item
    print("PASS 题库接口返回题型字段且不泄露主观题答案")

    # 7. 备份恢复保留题型、参考答案、采分关键词与变式题关联
    from backend.app.learning_backup import learning_backup, restore_learning
    backup = learning_backup(user, db)
    restored_user = User(email="kinds-restored@test", name="restored", password_hash="test")
    db.add(restored_user)
    db.commit()
    restore_learning(backup, restored_user, db, {"homeworks": [], "exams": []})
    db.commit()
    db.expire_all()
    restored_course = db.scalar(select(CourseSpace).where(CourseSpace.user_id == restored_user.id))
    restored = {
        item.question: item for item in db.scalars(
            select(CoursePractice).where(CoursePractice.course_id == restored_course.id)
        ).all()
    }
    restored_blank = restored[GENERATED["blank"]["question"]]
    assert restored_blank.kind == "blank"
    assert restored_blank.answer_text == "梯度"
    assert restored_blank.keywords == ["梯度", "负梯度"]
    print("PASS 备份恢复保留多题型字段与参考答案")

engine.dispose()
import gc
gc.collect()
try:
    temporary.cleanup()
except PermissionError:
    pass  # Windows 上偶发文件占用，忽略即可
print("多题型端到端测试：全部通过")
