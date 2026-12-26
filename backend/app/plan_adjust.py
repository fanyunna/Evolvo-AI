"""可预览、可锁定的学习计划调整引擎。

核心原则：
1. 调整只作用于计划结构与未完成待办，计划只向前调整、不提供版本回退；
2. 已完成任务和用户锁定任务自动保护；
3. 预览阶段只计算、不写库，确认后才应用；
4. 应用前用内存快照计算差异，任务状态与真实完成记录始终保留。
"""
from __future__ import annotations

import hashlib
import json
from copy import deepcopy
from datetime import date, timedelta

from sqlalchemy.orm import Session

from .models import Milestone, Plan, Task


def _iso(d: date | str) -> str:
    return d.isoformat() if isinstance(d, date) else str(d)[:10]


def _date(value: date | str) -> date:
    return value if isinstance(value, date) else date.fromisoformat(str(value)[:10])


def snapshot_plan(plan: Plan) -> dict:
    """把计划转成内存中的可计算快照（用于预览与差异计算，不作为回退版本保存）。"""
    return {
        "version": plan.version,
        "milestones": [
            {
                "id": milestone.id,
                "title": milestone.title,
                "description": milestone.description or "",
                "start": _iso(milestone.start_date),
                "end": _iso(milestone.end_date),
                "order_index": milestone.order_index,
                "tasks": [
                    {
                        "id": task.id,
                        "title": task.title,
                        "description": task.description or "",
                        "criteria": list(task.criteria or []),
                        "est_hours": task.est_hours,
                        "due": _iso(task.due_date),
                        "status": task.status,
                        "completed_at": task.completed_at.isoformat() if task.completed_at else None,
                        "submission_id": task.submission.id if task.submission else None,
                        "submitted_at": task.submission.created_at.isoformat() if task.submission else None,
                        "category": task.category or "未分类",
                        "locked": bool(getattr(task, "locked", False)),
                    }
                    for task in milestone.tasks
                ],
            }
            for milestone in plan.milestones
        ],
    }


def _task_index(snapshot: dict) -> dict[int, tuple[dict, dict]]:
    return {
        task["id"]: (task, milestone)
        for milestone in snapshot.get("milestones", [])
        for task in milestone.get("tasks", [])
    }


def compute_proposed(snapshot: dict, picked_items: list[dict], today: date) -> tuple[dict, list[str]]:
    """在不接触 ORM 对象的前提下计算调整后的计划。"""
    proposed = deepcopy(snapshot)
    warnings: list[str] = []

    for item in picked_items:
        key = item.get("key")
        if key == "postpone":
            for milestone in proposed["milestones"]:
                for task in milestone["tasks"]:
                    if task["status"] == "done" or task.get("locked"):
                        continue
                    due = _date(task["due"])
                    if due < today:
                        new_due = due + timedelta(days=14)
                        task["due"] = _iso(new_due)
                        if _date(milestone["end"]) < new_due:
                            milestone["end"] = _iso(new_due)

        elif key == "accelerate":
            for milestone in proposed["milestones"]:
                tasks = milestone["tasks"]
                if not tasks or any(task["status"] != "todo" for task in tasks):
                    continue
                if any(task.get("locked") for task in tasks):
                    warnings.append(f"「{milestone['title']}」包含锁定任务，已保持原时间。")
                    continue
                shift = min(5, max(0, (_date(milestone["start"]) - today).days))
                if shift <= 0:
                    continue
                milestone["start"] = _iso(_date(milestone["start"]) - timedelta(days=shift))
                milestone["end"] = _iso(_date(milestone["end"]) - timedelta(days=shift))
                for task in tasks:
                    task["due"] = _iso(_date(task["due"]) - timedelta(days=shift))

        elif key == "compress":
            target_id = item.get("milestone_id")
            target = next((m for m in proposed["milestones"] if m["id"] == target_id), None)
            if target:
                kept = []
                todo_seen = 0
                removed = 0
                for task in target["tasks"]:
                    if (task["status"] == "todo" and not task.get("locked")
                            and not task.get("completed_at") and task.get("submission_id") is None):
                        todo_seen += 1
                        if todo_seen > 2:
                            removed += 1
                            continue
                    kept.append(task)
                target["tasks"] = kept
                if not removed:
                    warnings.append(f"「{target['title']}」没有可压缩的未锁定待办任务。")

        elif key == "split":
            changed = 0
            for milestone in proposed["milestones"]:
                for task in milestone["tasks"]:
                    if task["status"] == "done" or task.get("locked"):
                        continue
                    old_hours = int(task["est_hours"])
                    new_hours = max(1, round(old_hours * 0.7))
                    if new_hours < old_hours:
                        task["est_hours"] = new_hours
                        changed += 1
            if not changed:
                warnings.append("没有可降低预计时长的未完成任务（已完成或已锁定任务已保护）。")

    return proposed, warnings


def build_preview(
    before: dict,
    proposed: dict,
    picked_items: list[dict],
    *,
    today: date,
    capacity_hours: float,
    deadline: date | None = None,
    warnings: list[str] | None = None,
) -> dict:
    before_index = _task_index(before)
    after_index = _task_index(proposed)
    keys = [item["key"] for item in picked_items]
    changes: list[dict] = []

    for task_id, (old, old_ms) in before_index.items():
        if task_id not in after_index:
            changes.append({
                "type": "removed",
                "task_id": task_id,
                "title": old["title"],
                "milestone": old_ms["title"],
                "before_due": old["due"],
                "after_due": None,
                "before_hours": old["est_hours"],
                "after_hours": None,
                "reason": "压缩阶段，保留 2 个核心待办，移除此任务。",
            })
            continue
        new, new_ms = after_index[task_id]
        due_changed = old["due"] != new["due"]
        hours_changed = old["est_hours"] != new["est_hours"]
        if not due_changed and not hours_changed:
            continue
        reasons = []
        if due_changed:
            if "postpone" in keys and _date(old["due"]) < today:
                reasons.append("逾期任务顺延 14 天")
            elif "accelerate" in keys:
                reasons.append("未开始阶段整体提前")
            else:
                reasons.append("调整截止日期")
        if hours_changed:
            reasons.append("降低单任务预计时长")
        changes.append({
            "type": "both" if due_changed and hours_changed else "rescheduled" if due_changed else "shortened",
            "task_id": task_id,
            "title": old["title"],
            "milestone": new_ms["title"],
            "before_due": old["due"],
            "after_due": new["due"],
            "before_hours": old["est_hours"],
            "after_hours": new["est_hours"],
            "reason": "；".join(reasons),
        })

    before_milestones = {m["id"]: m for m in before["milestones"]}
    milestone_changes = []
    for milestone in proposed["milestones"]:
        old_ms = before_milestones.get(milestone["id"])
        if old_ms and (old_ms["start"] != milestone["start"] or old_ms["end"] != milestone["end"]):
            milestone_changes.append({
                "milestone_id": milestone["id"],
                "title": milestone["title"],
                "before_start": old_ms["start"],
                "after_start": milestone["start"],
                "before_end": old_ms["end"],
                "after_end": milestone["end"],
            })

    protected = []
    for task_id, (task, milestone) in before_index.items():
        if task["status"] == "done":
            protected.append({"task_id": task_id, "title": task["title"], "reason": "已完成，不会移动或删除"})
        elif task.get("locked"):
            protected.append({"task_id": task_id, "title": task["title"], "reason": "已锁定，不会自动调整"})

    hours_before = sum(t["est_hours"] for t, _ in before_index.values())
    hours_after = sum(t["est_hours"] for t, _ in after_index.values())
    remaining_before = sum(t["est_hours"] for t, _ in before_index.values() if t["status"] != "done")
    remaining_after = sum(t["est_hours"] for t, _ in after_index.values() if t["status"] != "done")
    overdue_before = sum(1 for t, _ in before_index.values() if t["status"] != "done" and _date(t["due"]) < today)
    overdue_after = sum(1 for t, _ in after_index.values() if t["status"] != "done" and _date(t["due"]) < today)
    moved = sum(1 for change in changes if change["type"] in {"rescheduled", "both"})
    shortened = sum(1 for change in changes if change["before_hours"] != change["after_hours"] and change["type"] != "removed")
    removed = sum(1 for change in changes if change["type"] == "removed")
    within_capacity = remaining_after <= capacity_hours + 0.05
    notes = list(warnings or [])
    beyond = [change for change in changes if deadline and change["after_due"]
              and change["before_due"] != change["after_due"] and _date(change["after_due"]) > deadline]
    if beyond:
        notes.append(f"有 {len(beyond)} 项任务调整后将超过目标截止日 {deadline}，"
                     f"最晚到 {max(change['after_due'] for change in beyond)}。确认前请核对日期。")
    if not within_capacity:
        notes.append(
            f"调整后剩余任务预计 {remaining_after} 小时，可用时间约 {round(capacity_hours, 1)} 小时，仍然偏紧。"
        )
    elif not changes:
        notes.append("当前选择不会改变任何任务。可以换一个调整动作，或保持现有计划。")

    # 任务状态、锁定和时间变化不一定增加计划版本，确认时还需核对实际预览内容。
    inputs = [before, proposed, keys, today.isoformat(), capacity_hours, deadline.isoformat() if deadline else None]
    preview_token = hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()
    return {
        "preview_token": preview_token,
        "current_version": before["version"],
        "proposed_version": before["version"] + 1,
        "selected_keys": keys,
        "summary": {
            "tasks_before": len(before_index),
            "tasks_after": len(after_index),
            "moved_tasks": moved,
            "shortened_tasks": shortened,
            "removed_tasks": removed,
            "protected_tasks": len(protected),
            "hours_before": hours_before,
            "hours_after": hours_after,
            "remaining_hours_before": remaining_before,
            "remaining_hours_after": remaining_after,
            "capacity_hours": round(capacity_hours, 1),
            "overdue_before": overdue_before,
            "overdue_after": overdue_after,
            "within_capacity": within_capacity,
        },
        "changes": changes,
        "milestone_changes": milestone_changes,
        "protected_tasks": protected[:12],
        "warnings": notes,
        "can_apply": bool(changes or milestone_changes),
    }


def apply_snapshot_to_plan(
    db: Session,
    plan: Plan,
    target: dict,
    *,
    preserve_status: bool = True,
    delete_missing: bool = False,
) -> None:
    """把预览确认后的计划结构写回 ORM，保留任务完成状态与锁定状态；不用于回退旧版本。"""
    milestones_by_id = {milestone.id: milestone for milestone in plan.milestones}
    keep_task_ids: set[int] = set()

    for ms_data in target.get("milestones", []):
        milestone = milestones_by_id.get(ms_data["id"])
        if milestone is None:
            continue
        milestone.title = str(ms_data.get("title") or milestone.title)[:120]
        milestone.description = str(ms_data.get("description") or "")
        milestone.start_date = _date(ms_data["start"])
        milestone.end_date = _date(ms_data["end"])
        milestone.order_index = int(ms_data.get("order_index", milestone.order_index))
        existing_tasks = {task.id: task for task in milestone.tasks}

        for task_data in ms_data.get("tasks", []):
            task = existing_tasks.get(task_data.get("id"))
            keep_task_ids.add(task_data.get("id"))
            if task is None:
                db.add(Task(
                    milestone_id=milestone.id,
                    title=str(task_data.get("title") or "未命名任务")[:160],
                    description=str(task_data.get("description") or ""),
                    criteria=list(task_data.get("criteria") or []),
                    est_hours=max(1, int(task_data.get("est_hours") or 2)),
                    due_date=_date(task_data["due"]),
                    status=task_data.get("status", "todo") if not preserve_status else "todo",
                    category=str(task_data.get("category") or "未分类")[:40],
                    locked=bool(task_data.get("locked", False)),
                ))
                continue
            task.title = str(task_data.get("title") or task.title)[:160]
            task.description = str(task_data.get("description") or "")
            task.criteria = list(task_data.get("criteria") or [])
            task.est_hours = max(1, int(task_data.get("est_hours") or task.est_hours))
            task.due_date = _date(task_data["due"])
            task.category = str(task_data.get("category") or task.category or "未分类")[:40]
            task.locked = bool(task_data.get("locked", False))
            if not preserve_status:
                task.status = task_data.get("status", task.status)

        if delete_missing:
            for task in list(milestone.tasks):
                if (task.id not in keep_task_ids and task.status == "todo" and not task.locked
                        and task.completed_at is None and task.submission is None):
                    db.delete(task)

    db.flush()
