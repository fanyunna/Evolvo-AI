"""只推进由同一来源导入、且此后没有在本地编辑的条目。"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime

from sqlalchemy import select

from .models import RestoreReference


def _content(kind, data):
    # 两个账号的整数主键不同。倒计时和逾期标签也会随读取日期变化。
    if kind != "goals":
        ignored = {"id", "days_left", "overdue", "passed", "gap"}
        if kind == "notes":
            ignored.update({"course_id", "practice_id"})
        if kind == "exams":
            ignored.add("status")
        return {key: value for key, value in data.items() if key not in ignored}

    def strip_ids(row, *levels):
        clean = {k: v for k, v in row.items() if k not in {"id", "goal_id", "milestone_id"}}
        if levels:
            key = levels[0]
            clean[key] = [strip_ids(child, *levels[1:]) for child in row.get(key, [])]
        return clean

    return strip_ids(data, "plans", "milestones", "tasks")


def _digest(kind, data):
    raw = json.dumps(_content(kind, data), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class ImportHistory:
    """跟踪每条记录最后接受的快照。调用方负责在同一个数据库事务里写入内容。"""

    def __init__(self, db, user_id: int, namespace: str, exported_at: datetime | None, counts: dict):
        self.db = db
        self.user_id = user_id
        self.namespace = namespace
        self.stamp = exported_at
        self.counts = counts
        self.seen = set()

    def legacy_goal_id(self, item):
        """同一来源先导入没有目标标识的旧文件，升级后再导入时仍指向原来的副本。"""
        if not self.namespace or "id" not in item:
            return None
        ref = self.db.scalar(select(RestoreReference).filter_by(
            user_id=self.user_id, namespace=self.namespace, kind="goals", source_id=int(item["id"])))
        return ref.target_id if ref and not ref.source_uid else None

    def accept(self, kind, item, row, local=None):
        # 旧版没有可靠来源或时间。允许首次恢复，不自动覆盖已有记录。
        new = local is None
        if not self.stamp or not self.namespace or "id" not in item:
            return new
        if not item.get("backup_uid") and (not new or kind != "goals"):
            return new
        source_id = int(item["id"])
        if (kind, source_id) in self.seen:
            raise ValueError("备份中的来源编号重复")
        self.seen.add((kind, source_id))
        key = dict(user_id=self.user_id, namespace=self.namespace, kind=kind, source_id=source_id)
        ref = self.db.scalar(select(RestoreReference).filter_by(**key))
        if new:
            if ref is None:
                ref = RestoreReference(**key)
                self.db.add(ref)
            ref.source_uid = item.get("backup_uid")
            ref.target_id, ref.target_uid = row.id, row.backup_uid
        elif (ref is None or ref.source_uid != item["backup_uid"]
              or ref.target_id != row.id or ref.target_uid != row.backup_uid
              or not ref.imported_at or self.stamp <= ref.imported_at):
            return False
        incoming = _digest(kind, item)
        if not new:
            if incoming == ref.baseline:
                ref.imported_at = self.stamp
                return False
            if _digest(kind, local()) != ref.baseline:
                self.counts["conflicts"] += 1
                return False
            self.counts["updated"] += 1
        ref.baseline, ref.imported_at = incoming, self.stamp
        return True
