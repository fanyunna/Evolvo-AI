"""初始化演示数据：一个可直接用于答辩演示的账号。

用法：
    python -m backend.seed          # 创建/刷新 demo 账号
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from sqlalchemy import delete, select

from .db import Base, SessionLocal, engine, migrate
from .models import (
    CoursePractice,
    CourseNote,
    CourseSpace,
    AIChatMessage,
    Evaluation,
    Exam,
    Goal,
    Homework,
    LearningRecord,
    LearningTurn,
    Milestone,
    Plan,
    PracticeAttempt,
    ProfileDocument,
    ProfileFact,
    ProgressLog,
    StudySchedule,
    Submission,
    Task,
    User,
    UserProfile,
    RestoreReference,
    WordBook,
    WordProgress,
    WordReceipt,
    WordSelection,
)
from .security import hash_password
from . import ai_engine

DEMO_EMAIL = "demo@evolve.ai"
DEMO_PASSWORD = "123456"


def run() -> None:
    Base.metadata.create_all(bind=engine)
    migrate()
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        old = db.scalars(select(User).where(User.email == DEMO_EMAIL)).first()
        if old:
            goal_ids = [g.id for g in db.scalars(select(Goal).where(Goal.user_id == old.id)).all()]
            for gid in goal_ids:
                for plan in db.scalars(select(Plan).where(Plan.goal_id == gid)):
                    db.delete(plan)
            db.flush()  # 先级联删除路线中的任务、成果和评价。
            db.execute(delete(Goal).where(Goal.user_id == old.id))
            db.execute(delete(Homework).where(Homework.user_id == old.id))
            db.execute(delete(Exam).where(Exam.user_id == old.id))
            db.execute(delete(ProfileFact).where(ProfileFact.user_id == old.id))
            db.execute(delete(ProfileDocument).where(ProfileDocument.user_id == old.id))
            db.execute(delete(AIChatMessage).where(AIChatMessage.user_id == old.id))
            db.execute(delete(ProgressLog).where(ProgressLog.user_id == old.id))
            db.execute(delete(StudySchedule).where(StudySchedule.user_id == old.id))
            db.execute(delete(RestoreReference).where(RestoreReference.user_id == old.id))
            db.execute(delete(WordSelection).where(WordSelection.user_id == old.id))
            db.execute(delete(WordReceipt).where(WordReceipt.user_id == old.id))
            book_ids = select(WordBook.id).where(WordBook.user_id == old.id)
            db.execute(delete(WordProgress).where(WordProgress.book_id.in_(book_ids)))
            db.execute(delete(WordBook).where(WordBook.user_id == old.id))
            # 课程空间及其学习记录：重新初始化演示数据时一并清理，避免残留旧课程
            course_ids = [c.id for c in db.scalars(
                select(CourseSpace).where(CourseSpace.user_id == old.id)).all()]
            if course_ids:
                db.execute(delete(CourseNote).where(CourseNote.course_id.in_(course_ids)))
                practice_ids = [p.id for p in db.scalars(
                    select(CoursePractice).where(CoursePractice.course_id.in_(course_ids))).all()]
                if practice_ids:
                    db.execute(delete(PracticeAttempt).where(PracticeAttempt.practice_id.in_(practice_ids)))
                db.execute(delete(CoursePractice).where(CoursePractice.course_id.in_(course_ids)))
                db.execute(delete(LearningRecord).where(LearningRecord.course_id.in_(course_ids)))
                db.execute(delete(LearningTurn).where(LearningTurn.course_id.in_(course_ids)))
                db.execute(delete(CourseSpace).where(CourseSpace.id.in_(course_ids)))
            db.delete(old)
            db.flush()  # 与新演示数据一起提交，初始化失败时保留原数据。

        today = date.today()

        user = User(
            email=DEMO_EMAIL,
            name="小林",
            password_hash=hash_password(DEMO_PASSWORD),
            created_at=now,
        )
        db.add(user)
        db.flush()

        db.add(UserProfile(
            user_id=user.id,
            school="浙江工商大学",
            major="计算机科学与技术",
            grade="大三",
            skills=["Python", "Java", "数据结构", "基础前端"],
            interests=["AI 应用开发", "后端工程", "个人项目"],
            weekly_hours=10,
        ))

        # 演示课程：与下方作业科目保持一致，其中「软件工程」暂无作业，
        # 用于演示「作业分类的科目与我的课程同步」（即使某门课还没有作业也会出现在下拉里）。
        demo_courses = [
            ("高等数学", "极限与连续、导数与微分、导数应用。"),
            ("线性代数", "矩阵运算、线性方程组、特征值与特征向量。"),
            ("大学英语", "Unit 3 听力与写作训练。"),
            ("数据结构", "线性表、栈与队列、树与二叉树、图。"),
            ("计算机组成原理", "存储器层次结构、指令系统与 CPU。"),
            ("软件工程", "需求分析、系统设计、测试与项目管理。"),
        ]
        for name, materials in demo_courses:
            db.add(CourseSpace(user_id=user.id, name=name, materials=materials))
        db.flush()

        facts = [
            ("专业背景", "计算机科学与技术 · 大三", "对话采集", True),
            ("已掌握技能", "Python、Java、数据结构、基础前端", "对话采集 + 简历解析", True),
            ("时间约束", "每周可投入约 10 小时，周三、周五晚上不可用", "对话采集", True),
            ("能力短板", "缺少工程化经验，未独立部署过项目", "AI 推断", False),
            ("成长方向", "想做出一个能写进简历的 AI 项目", "对话采集", True),
        ]
        for key, value, source, ok in facts:
            db.add(ProfileFact(user_id=user.id, key=key, value=value, source=source, confirmed=ok))

        title = "两个月内掌握 AI 应用开发，并完成一个可展示的个人项目"
        detail = "希望能独立调用大模型 API、用 FastAPI 搭后端、做出一个有前端页面的小产品，最后能放上 GitHub 并在答辩时演示。"
        deadline = today + timedelta(days=46)
        created = today - timedelta(days=12)

        analysis = ai_engine.analyze_goal(
            title=title, detail=detail, deadline=deadline,
            weekly_hours=10, skill_count=4, fact_count=5,
        )
        goal = Goal(
            user_id=user.id, title=title, detail=detail, deadline=deadline,
            created_at=created, analysis=analysis, feasibility=analysis["feasibility"],
        )
        db.add(goal)
        db.flush()

        plan = Plan(goal_id=goal.id, version=1, created_at=created)
        db.add(plan)
        db.flush()

        blueprint = ai_engine.build_plan_blueprint(
            ai_engine.pick_track(title, detail), created, deadline
        )

        # 预设进度：第 1 阶段完成，第 2 阶段进行中且有 2 项过期
        progress_map = {
            (0, 0): ("done", -7, 92), (0, 1): ("done", -6, 85), (0, 2): ("done", -4, 78),
            (1, 0): ("done", -2, 88), (1, 2): ("doing", None, None),
        }
        sample_submission = (
            "已完成该项，产出了可检查的材料：包含操作步骤、遇到的问题与最终结论。"
            "整理成文档并附上运行截图，逐条对照完成标准做过自查，并把遗留问题记在笔记末尾。"
        )

        for mi, phase in enumerate(blueprint):
            ms = Milestone(
                plan_id=plan.id, title=phase["title"], description=phase["description"],
                start_date=phase["start_date"], end_date=phase["end_date"], order_index=mi,
            )
            db.add(ms)
            db.flush()
            for ti, t in enumerate(phase["tasks"]):
                status, day_offset, score = progress_map.get((mi, ti), ("todo", None, None))
                due = t["due_date"]
                if status != "done" and mi == 1:
                    due = today - timedelta(days=1)
                # 分类默认取里程碑（阶段）名，演示数据里再按任务主题细化为科目
                category = phase["title"][:40]
                if "FastAPI" in t["title"] or "HTTP" in t["title"] or "API" in t["title"]:
                    category = "后端开发"
                elif "Python" in t["title"] or "Git" in t["title"]:
                    category = "工程基础"
                elif "Prompt" in t["title"] or "大模型" in t["title"] or "对话" in t["title"]:
                    category = "AI 应用"
                elif "前端" in t["title"] or "页面" in t["title"]:
                    category = "前端开发"
                elif "测试" in t["title"] or "交付" in t["title"]:
                    category = "质量与交付"
                task = Task(
                    milestone_id=ms.id, title=t["title"], description=t["description"],
                    criteria=t["criteria"], est_hours=t["est_hours"], due_date=due, status=status,
                    category=category,
                )
                db.add(task)
                db.flush()
                if status == "done":
                    task.completed_at = now + timedelta(days=day_offset)
                    sub = Submission(
                        task_id=task.id, content=sample_submission,
                        file_name=["能力清单.md", "project-setup.zip", "api-notes.md", "prompt-v2.md"][(mi + ti) % 4],
                        created_at=task.completed_at,
                    )
                    db.add(sub)
                    db.flush()
                    results = [
                        {"criterion": c, "passed": i < max(1, round(score / 100 * len(t["criteria"])))}
                        for i, c in enumerate(t["criteria"])
                    ]
                    advice = [f"未覆盖：{r['criterion']}" for r in results if not r["passed"]]
                    if not advice:
                        advice.append("已完成标准逐条达成，建议把这次产出整理进项目经历或作品集。")
                    advice.append("过程记录完整，可作为下一阶段任务的输入。")
                    db.add(Evaluation(
                        submission_id=sub.id, score=score,
                        results=results, advice=advice, engine="rule-based",
                        created_at=sub.created_at,
                    ))

        events = [
            ("goal", f"创建成长目标：{title}", -12),
            ("plan", "AI 生成第 1 版成长路线，共 4 个阶段 12 项任务", -12),
            ("task", "完成任务「梳理现有能力，形成能力清单」", -7),
            ("eval", "AI 成果分析：92 分 · 过程记录完整", -7),
            ("task", "完成任务「打通 Python 工程与 Git 协作基线」", -6),
            ("eval", "AI 成果分析：85 分 · 工程结构清晰", -6),
            ("task", "完成任务「理解 HTTP 与接口调用」", -4),
            ("eval", "AI 成果分析：78 分 · 缺少异常场景说明", -4),
            ("task", "完成任务「Prompt 工程与结构化输出」", -2),
            ("eval", "AI 成果分析：88 分 · 结构化输出方案可用", -2),
            ("task", "把第 2 阶段剩下的两项任务重新排了优先级", -1),
            ("task", "复查能力清单，补了一条可验证的例子", 0),
        ]
        for kind, text, offset in events:
            db.add(ProgressLog(
                user_id=user.id, type=kind, text=text,
                created_at=now + timedelta(days=offset),
            ))

        # 演示作业：按科目分类，含已完成 / 进行中 / 待办 / 逾期四种状态
        homework_demo = [
            ("高等数学", "第三章习题 1-20", "极限与连续，要求写出完整推导过程", 6, "high", "done", -3),
            ("高等数学", "第四章习题 1-15", "导数应用，周三前交学习委员", 2, "normal", "doing", -1),
            ("大学英语", "Unit 3 听力作业", "精听_unit3 并填写报告，上传学习通", 4, "normal", "todo", 0),
            ("大学英语", "英语作文：My Career Plan", "不少于 300 词，注意连接词使用", 9, "low", "todo", 0),
            ("数据结构", "实验二：栈与队列实现", "用 Python 实现顺序栈与循环队列，附测试用例", 1, "high", "todo", 0),
            ("数据结构", "二叉树遍历习题", "前中后序递归与非递归写法各一遍", -2, "high", "todo", 0),
            ("计算机组成原理", "课件第 5 章阅读笔记", "整理存储器层次结构要点", 12, "low", "done", -5),
        ]
        for course, title, detail, due_off, priority, status, done_off in homework_demo:
            hw = Homework(
                user_id=user.id, course=course, title=title, detail=detail,
                due_date=today + timedelta(days=due_off), priority=priority, status=status,
            )
            if status == "done":
                hw.done_at = now + timedelta(days=done_off)
            db.add(hw)
            db.flush()
            if status == "done":
                db.add(ProgressLog(
                    user_id=user.id, type="homework",
                    text=f"完成作业「{title}」· {course} +10 积分",
                    created_at=hw.done_at,
                ))

        # 演示考试：即将到来 + 已出成绩（含达成与未达成）
        exam_demo = [
            ("数据结构", "数据结构期中考试", 18, 85, None, "重点复习树与图"),
            ("大学英语", "英语四级模拟考", 45, 80, None, "听力是短板"),
            ("高等数学", "高等数学期末考试", 60, 90, None, ""),
            ("计算机组成原理", "组成原理小测", -4, 85, 92, "第 5 章存储器"),
            ("线性代数", "线代阶段测验", -10, 80, 76, "矩阵运算失分较多"),
        ]
        for subject, title, day_off, target, actual, note in exam_demo:
            ex = Exam(
                user_id=user.id, subject=subject, title=title,
                exam_date=today + timedelta(days=day_off), target_score=target,
                actual_score=actual, note=note,
            )
            if actual is not None:
                ex.recorded_at = now + timedelta(days=day_off)
            db.add(ex)
            db.flush()
            if actual is not None:
                result = "达成" if actual >= target else "未达成"
                db.add(ProgressLog(
                    user_id=user.id, type="exam",
                    text=f"考试「{title}」出分 {actual} 分，目标 {target} 分 · {result}",
                    created_at=ex.recorded_at,
                ))

        db.commit()
        print(f"演示账号已就绪：{DEMO_EMAIL} / {DEMO_PASSWORD}")
    finally:
        db.close()


if __name__ == "__main__":
    run()
