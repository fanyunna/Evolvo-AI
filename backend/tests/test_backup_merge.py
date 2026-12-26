"""python -m backend.tests.test_backup_merge  验证备份身份、历史、回滚与旧库迁移。"""
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier

from fastapi import HTTPException

tmp = TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(tmp.name) / "merge.db")
os.environ["DEEPSEEK_API_KEY"] = ""

from backend.app import api, learning
from backend.app.db import Base, engine, migrate, SessionLocal
from backend.app.models import BackupIdentity, CourseSpace, ProgressLog, Task, User, UserProfile
from backend.app.schemas import AdjustIn, ExamIn, FactIn, FactPatch, GoalIn, HomeworkIn, ProfileIn, RestoreIn


def account(name):
    user = User(email=f"{name}@test", name=name, password_hash="unused", profile=UserProfile())
    db.add(user)
    db.commit()
    return user


def export(user):
    return json.loads(json.dumps(api.export_backup(user, db)))


def restore(user, backup):
    result = api.restore_backup(RestoreIn(payload=backup), user, db)
    db.expire_all()
    return result["imported"]


def assert_rejected(user, backup):
    before = export(user)
    try:
        restore(user, backup)
    except HTTPException as exc:
        assert exc.status_code == 422
    else:
        raise AssertionError("损坏的备份未被拒绝")
    after = export(user)
    for data in (before, after):
        data.pop("exported_at")
    assert before == after


def legacy_copy(data):
    return json.loads(json.dumps(data), object_hook=lambda row: {
        key: value for key, value in row.items() if key != "backup_uid"
    })


Base.metadata.create_all(engine)
with SessionLocal() as db:
    # 同账号和迁移后的账号中，课程数字编号和其下的记录编号都可能被复用。
    owner = account("owner")
    first = api.create_course_space(api.CourseSpaceInput(name="高数"), owner, db)["id"]
    learning.add_record(first, learning.RecordInput(kind="mistake", title="链式求导"), owner, db)
    math = export(owner)
    for u, data in ((owner, math), (account("copy"), math), (account("legacy"), legacy_copy(math))):
        restore(u, data)
        old = api.list_course_spaces(u, db)[0]
        api.delete_course_space(old["id"], u, db)
        new = api.create_course_space(api.CourseSpaceInput(name="英语"), u, db)
        learning.add_record(new["id"], learning.RecordInput(kind="task", title="复习词汇"), u, db)
        for _ in range(2):
            restore(u, data)
            courses = api.list_course_spaces(u, db)
            assert len(courses) == 2
            assert {c["name"]: [r["title"] for r in learning.records(c["id"], u, db)]
                    for c in courses} == {"高数": ["链式求导"], "英语": ["复习词汇"]}

    # 原账号课程改名后导回旧版快照，不应重复生成原课程。
    current = next(c for c in api.list_course_spaces(owner, db) if c["name"] == "高数")
    api.update_course_space(current["id"], api.CourseSpaceInput(name="微积分"), owner, db)
    restore(owner, math)
    assert {c["name"] for c in api.list_course_spaces(owner, db)} == {"微积分", "英语"}
    for flip in (True, False):
        u = account(f"mixed-{flip}")
        old, new = legacy_copy(math), math
        for data in ((old, new, old, new) if flip else (new, old, new, old)):
            restore(u, data)
            assert len(export(u)["learning"]["courses"]) == len(export(u)["learning"]["records"]) == 1

    source, target = account("source"), account("target")
    api.update_profile(ProfileIn(school="旧校", weekly_hours=12), source, db)
    api.add_fact(FactIn(key="时间限制", value="周末不能上课", source="手动添加", confirmed=True), source, db)
    day = date.today() + timedelta(days=3)
    for subject in ("数学", "英语"):
        api.create_homework(HomeworkIn(title="第一章", course=subject, due_date=day), source, db)
        api.create_exam(ExamIn(title="期末考试", subject=subject, exam_date=day, target_score=85), source, db)
    api.create_exam(ExamIn(title="期末考试", subject="数学", exam_date=day, target_score=95), target, db)
    schedule = learning.schedule(learning.ScheduleInput(), source, db)
    learning.confirm_schedule(learning.ConfirmScheduleInput(preview=schedule), source, db)
    copy = export(source)
    assert restore(target, copy)["exams"] == 1
    restored = export(target)
    assert restored["profile"]["school"] == "旧校"
    fact, = restored["profile"]["facts"]
    assert fact["confirmed"] and fact["value"] == "周末不能上课" and fact["source"] == "手动添加"
    assert {e["subject"]: e["target_score"] for e in restored["exams"]} == {"数学": 95, "英语": 85}
    mapping = {f"homework-{h['id']}": h["course"] for h in restored["homeworks"]}
    mapping.update({f"exam-{e['id']}": e["subject"] for e in restored["exams"]})
    items = [item for day_data in learning.saved_schedule(target, db)["days"] for item in day_data["items"]]
    assert {item["key"]: item["course"] for item in items} == mapping
    api.patch_fact(fact["id"], FactPatch(value="周一不能上课", confirmed=False), target, db)
    saved = api.update_profile(ProfileIn(), target, db)
    restore(target, copy)
    assert api.get_profile(target, db) == saved
    assert len(export(target)["exams"]) == 2

    # 计划历史与版本一起导入。某个日期、任务数或版本出错时不能留下半份目标。
    plan_owner, plan_target = account("plan-owner"), account("plan-target")
    goal = api.create_goal(GoalIn(title="课程设计作品", deadline=date.today()+timedelta(days=40)), plan_owner, db)
    plan = api.generate_plan(goal["id"], plan_owner, db)
    db.get(Task, plan["milestones"][0]["tasks"][0]["id"]).due_date = date.today()-timedelta(days=2)
    db.commit()
    preview = api.preview_plan_adjustment(goal["id"], AdjustIn(keys=["postpone"]), plan_owner, db)
    api.adjust_plan(goal["id"], AdjustIn(keys=preview["selected_keys"], expected_version=preview["current_version"],
                                         preview_token=preview["preview_token"]), plan_owner, db)
    original = export(plan_owner)
    for damage in ("due", "missing", "duplicate"):
        broken = deepcopy(original)
        plans = broken["goals"][0]["plans"]
        tasks = plans[0]["milestones"][0]["tasks"]
        if damage == "due":
            tasks[-1]["due"] = "incorrect"
        elif damage == "missing":
            tasks.pop()
        else:
            plans.append(deepcopy(plans[0]))
        assert_rejected(plan_target, broken)
    before = api.get_plan(goal["id"], plan_owner, db)
    for _ in range(2):
        restore(plan_target, original)
        new_goal, = api.list_goals(plan_target, db)
        after = api.get_plan(new_goal["id"], plan_target, db)
        assert before["history"] and before["history"] == after["history"]
        assert before["version"] == after["version"] == 2
        assert sum(len(m["tasks"]) for m in after["milestones"]) == 12

    # 同日同一时刻、文案相同的两个事件，旧格式下也要保留两次。
    focus = account("focus")
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    snapshots = []
    for _ in range(2):
        db.add(ProgressLog(user_id=focus.id, type="focus", text="专注 25 分钟", created_at=now))
        db.commit()
        snapshots.append(export(focus))
    for name, (a, b) in (("native", snapshots), ("old", legacy_copy(snapshots)),
                         ("mixed", [legacy_copy(snapshots[0]), snapshots[1]])):
        u = account(name)
        assert [restore(u, backup)["logs"] for backup in (a, b, b)] == [1, 1, 0]
        assert api.focus_stats(u, db)["total"] == {"count": 2, "minutes": 50}
    # 两份只含一个事件的同日文件，事件完全同文、同一时刻，却有不同的稳定编号。
    u = account("same-time")
    last = deepcopy(snapshots[1])
    last["progress_logs"] = last["progress_logs"][-1:]
    assert [restore(u, backup)["logs"] for backup in (snapshots[0], last, last)] == [1, 1, 0]
    u = account("overlap")
    overlapping = (snapshots[0], legacy_copy(snapshots[1]), snapshots[1])
    assert [restore(u, backup)["logs"] for backup in overlapping] == [1, 1, 0]

    concurrent = account("concurrent")
    uid = concurrent.id
    barrier = Barrier(2)

    def merge(_):
        with SessionLocal() as connection:
            recipient = connection.get(User, uid)
            barrier.wait(timeout=10)
            return api.restore_backup(RestoreIn(payload=original), recipient, connection)["imported"]["goals"]

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(merge, range(2))) == [0, 1]
    assert len(api.list_goals(concurrent, db)) == 1

# 旧表补列不重建业务数据，再次迁移不重新分配标识。
with engine.begin() as conn:
    for model in BackupIdentity.__subclasses__():
        table = model.__tablename__
        conn.exec_driver_sql(f"DROP INDEX ix_{table}_backup_uid")
        conn.exec_driver_sql(f"ALTER TABLE {table} DROP COLUMN backup_uid")
    conn.exec_driver_sql("ALTER TABLE user_profiles DROP COLUMN initialized")
    conn.exec_driver_sql("ALTER TABLE restore_references DROP COLUMN source_uid")
    conn.exec_driver_sql("ALTER TABLE restore_references DROP COLUMN target_uid")
migrate()
with SessionLocal() as db:
    ids = {r.id: r.backup_uid for r in db.query(CourseSpace)}
    assert ids and len(set(ids.values())) == len(ids) and all(ids.values())
migrate()
with SessionLocal() as db:
    assert ids == {r.id: r.backup_uid for r in db.query(CourseSpace)}
    assert db.query(UserProfile).count() > 0
engine.dispose()
tmp.cleanup()
print("PASS 备份对象身份、画像合并、关联日程、整份回滚、调整记录、专注事件与旧库迁移")
