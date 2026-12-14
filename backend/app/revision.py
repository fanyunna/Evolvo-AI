"""角色管理、学习偏好和作业批量导入。"""
import base64
import csv
import io
import json
import math
import re
import zipfile
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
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

# --------------------------------------------------------------------------- #
# 作业批量导入：字段别名 / 日期 / 优先级归一化
# --------------------------------------------------------------------------- #
IMPORT_COURSE_MAX = 40
IMPORT_TITLE_MAX = 160
IMPORT_DETAIL_MAX = 8000
MAX_PREVIEW_FILES = 20
MAX_PREVIEW_FILE_BYTES = 20 * 1024 * 1024
MAX_PREVIEW_TOTAL_BYTES = 60 * 1024 * 1024
MAX_PREVIEW_ITEMS = 300
MAX_PREVIEW_ERRORS = 200
MAX_TABLE_ROWS = 50000
MAX_TABLE_COLUMNS = 64
MAX_XLSX_UNZIPPED_BYTES = 80 * 1024 * 1024
SUPPORTED_IMPORT_EXTENSIONS = (".json", ".csv", ".xlsx", ".xls")

_FIELD_ALIASES: dict[str, tuple[str, ...]] = {
    "course": ("course", "科目", "课程", "课程名称", "课程名", "科目名称", "科目名", "subject"),
    "title": ("title", "作业", "作业名称", "作业标题", "作业内容", "标题", "任务", "任务名称", "任务内容"),
    "due_date": ("due_date", "截止日期", "截止时间", "截止日", "截止", "ddl", "deadline", "到期日", "到期日期", "日期", "时间"),
    "detail": ("detail", "备注", "备注说明", "详情", "说明", "详细说明", "作业要求", "description", "note"),
    "priority": ("priority", "优先级"),
}

# 位置列回退：没有可识别表头时按 course,title,due_date,detail,priority 读取。
_POSITIONAL_COLUMNS = {"course": 0, "title": 1, "due_date": 2, "detail": 3, "priority": 4}
_PRIORITY_GROUPS = {
    "high": {"高", "high", "h", "高优先", "高优先级", "紧急", "重要"},
    "normal": {"中", "normal", "medium", "m", "中优先", "中优先级", "普通", "一般", "默认"},
    "low": {"低", "low", "l", "低优先", "低优先级"},
}

_DATE_SEPARATED = re.compile(
    r"^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})"
    r"(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$"
)
_DATE_CHINESE = re.compile(r"^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日$")
_EXCEL_EPOCH = datetime(1899, 12, 30)


def _norm_key(value) -> str:
    """字段名归一化：忽略大小写、空白、下划线与连字符。"""
    return re.sub(r"[\s_\-]+", "", str(value or "").strip().lower())


_FIELD_LOOKUP: dict[str, str] = {
    _norm_key(alias): field for field, aliases in _FIELD_ALIASES.items() for alias in aliases
}


def _cell_text(value) -> str:
    """把 JSON / CSV / Excel 单元格统一转成文本，日期与整数保持可读。"""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else str(value)
    return str(value)


def _clean_text(value) -> str:
    return _cell_text(value).strip()


def _excel_serial_date(value: float) -> date | None:
    """Excel 序列值转日期（1900 日期系统，容错 1900 闰年问题）。"""
    try:
        if not math.isfinite(value):
            return None
        days = int(value)
        if days < 1 or days > 2958465:
            return None
        return (_EXCEL_EPOCH + timedelta(days=days)).date()
    except (OverflowError, ValueError):
        return None


def parse_due_date(value) -> date | None:
    """解析作业截止日期：支持 YYYY-MM-DD、YYYY/M/D、YYYY.M.D、YYYY年M月D日、Excel 日期/序列值。"""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return _excel_serial_date(float(value))
    text = _cell_text(value).strip()
    if not text:
        return None
    # 文本形式的 Excel 序列值（如从表格直接复制出的 45658）
    if re.fullmatch(r"\d{5}(?:\.\d+)?", text):
        serial = float(text)
        return _excel_serial_date(serial) if 20000 <= serial <= 80000 else None
    match = _DATE_SEPARATED.match(text)
    if match:
        year, month, day = int(match.group(1)), int(match.group(3)), int(match.group(4))
    else:
        match = _DATE_CHINESE.match(text)
        if not match:
            return None
        year, month, day = int(match.group(1)), int(match.group(2)), int(match.group(3))
    try:
        return date(year, month, day)
    except ValueError:
        return None


def normalize_priority(value) -> str:
    """优先级归一化：高/high→high，中/normal/medium→normal，低/low→low，缺省或未知→normal。"""
    text = _clean_text(value).lower()
    for priority, aliases in _PRIORITY_GROUPS.items():
        if text in aliases:
            return priority
    return "normal"


class _PreviewLimitReached(Exception):
    """有效条目达到 300 条上限，停止继续解析。"""


class _TableRowLimit(Exception):
    """单个文件的数据行超过安全上限。"""


class _PreviewBuilder:
    """收集预览结果：单行/单文件错误写入 errors，不影响其他内容。"""

    def __init__(self, default_course: str = ""):
        self.default_course = _clean_text(default_course)
        self.items: list[dict] = []
        self.errors: list[dict] = []
        self._capped_error_note = False

    def error(self, filename: str, row: int | None, message: str) -> None:
        if len(self.errors) >= MAX_PREVIEW_ERRORS:
            if not self._capped_error_note:
                self._capped_error_note = True
                self.errors.append({"filename": filename, "row": None,
                                    "message": f"错误过多，仅显示前 {MAX_PREVIEW_ERRORS} 条"})
            return
        self.errors.append({"filename": filename, "row": row, "message": message})

    def add_item(self, item: dict) -> None:
        if len(self.items) >= MAX_PREVIEW_ITEMS:
            raise _PreviewLimitReached()
        self.items.append(item)


def _parse_row(builder: _PreviewBuilder, filename: str, row_number: int,
               raw_fields: dict, sheet_prefix: str = "") -> None:
    """公共行解析：别名取值、默认科目、日期/优先级归一化、字段长度校验。"""
    course = _clean_text(raw_fields.get("course"))
    title = _clean_text(raw_fields.get("title"))
    detail = _clean_text(raw_fields.get("detail"))
    due_raw = raw_fields.get("due_date")
    due = parse_due_date(due_raw)
    if not course:
        course = builder.default_course

    problems: list[str] = []
    if not course:
        problems.append("缺少科目（可在预览上方选择默认科目）")
    if not title:
        problems.append("缺少作业名称")
    due_blank = due_raw is None or (isinstance(due_raw, str) and not due_raw.strip())
    if due_blank:
        problems.append("缺少截止日期")
    elif due is None:
        shown = _clean_text(due_raw)[:40] or "空值"
        problems.append(f"截止日期格式不正确：{shown}（示例：2027-01-01）")
    if course and len(course) > IMPORT_COURSE_MAX:
        problems.append(f"科目名称过长（最多{IMPORT_COURSE_MAX}个字符）")
    if title and len(title) > IMPORT_TITLE_MAX:
        problems.append(f"作业名称过长（最多{IMPORT_TITLE_MAX}个字符）")
    if len(detail) > IMPORT_DETAIL_MAX:
        problems.append(f"备注过长（最多{IMPORT_DETAIL_MAX}个字符）")
    if problems:
        builder.error(filename, row_number, sheet_prefix + "；".join(problems))
        return

    builder.add_item({
        "course": course,
        "title": title,
        "due_date": due.isoformat() if due else "",
        "detail": detail,
        "priority": normalize_priority(raw_fields.get("priority")),
        "source_file": filename,
    })


def _row_is_blank(values) -> bool:
    return all(_clean_text(value) == "" for value in values)


def _detect_header(values) -> dict[str, int] | None:
    """首行别名表头识别：至少命中 2 个别名字段才视为表头，避免把普通数据行误判。"""
    mapping: dict[str, int] = {}
    for index, value in enumerate(values):
        field = _FIELD_LOOKUP.get(_norm_key(_cell_text(value)))
        if field and field not in mapping:
            mapping[field] = index
    return mapping if len(mapping) >= 2 else None


def _consume_rows(builder: _PreviewBuilder, filename: str, rows, sheet_name: str = "",
                  multi_sheet: bool = False, row_budget: list[int] | None = None) -> None:
    """解析 CSV / XLSX / XLS 的表格行：跳过空行、识别表头、无表头时按位置读取。"""
    prefix = f"工作表「{sheet_name}」：" if multi_sheet and sheet_name else ""
    header: dict[str, int] | None = None
    first_row_checked = False
    for row_number, raw_row in enumerate(rows, start=1):
        values = list(raw_row)[:MAX_TABLE_COLUMNS] if raw_row is not None else []
        if _row_is_blank(values):
            continue
        if row_budget is not None:
            row_budget[0] += 1
            if row_budget[0] > MAX_TABLE_ROWS:
                raise _TableRowLimit()
        if not first_row_checked:
            first_row_checked = True
            detected = _detect_header(values)
            if detected is not None:
                header = detected
                continue
        columns = header if header is not None else _POSITIONAL_COLUMNS
        raw_fields = {field: (values[index] if index < len(values) else None)
                      for field, index in columns.items()}
        _parse_row(builder, filename, row_number, raw_fields, prefix)


def _parse_json(builder: _PreviewBuilder, filename: str, raw: bytes) -> None:
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = raw.decode("gb18030")
        except UnicodeDecodeError:
            builder.error(filename, None, "JSON 编码无法识别，请使用 UTF-8")
            return
    text = text.lstrip("\ufeff")
    try:
        data = json.loads(text)
    except (json.JSONDecodeError, ValueError):
        builder.error(filename, None, "JSON 解析失败，请检查文件格式")
        return
    if isinstance(data, dict) and isinstance(data.get("items"), list):
        rows = data["items"]
    elif isinstance(data, list):
        rows = data
    else:
        builder.error(filename, None, 'JSON 需为作业数组，或形如 {"items": [...]} 的对象')
        return
    for index, item in enumerate(rows, start=1):
        if index > MAX_TABLE_ROWS:
            builder.error(filename, None, f"单个文件最多解析 {MAX_TABLE_ROWS} 行，其余已忽略")
            return
        if not isinstance(item, dict):
            builder.error(filename, index, "每一项应为对象，包含科目、作业名称、截止日期等字段")
            continue
        if all(_clean_text(value) == "" for value in item.values()):
            continue
        raw_fields: dict = {}
        for key, value in item.items():
            field = _FIELD_LOOKUP.get(_norm_key(key))
            if field and field not in raw_fields:
                raw_fields[field] = value
        _parse_row(builder, filename, index, raw_fields)


def _parse_csv(builder: _PreviewBuilder, filename: str, raw: bytes) -> None:
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = raw.decode("gb18030")
        except UnicodeDecodeError:
            builder.error(filename, None, "CSV 编码无法识别，请使用 UTF-8 或 GBK")
            return
    text = text.lstrip("\ufeff")
    try:
        dialect = csv.Sniffer().sniff(text[:8192], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    try:
        rows = list(csv.reader(io.StringIO(text), dialect))
    except csv.Error:
        builder.error(filename, None, "CSV 解析失败，请检查文件格式")
        return
    try:
        _consume_rows(builder, filename, rows, row_budget=[0])
    except _TableRowLimit:
        builder.error(filename, None, f"单个文件最多解析 {MAX_TABLE_ROWS} 行，其余已忽略")


def _parse_xlsx(builder: _PreviewBuilder, filename: str, raw: bytes) -> None:
    from openpyxl import load_workbook
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            if sum(info.file_size for info in archive.infolist()) > MAX_XLSX_UNZIPPED_BYTES:
                builder.error(filename, None, "Excel 展开后过大，请拆分文件")
                return
    except Exception:
        builder.error(filename, None, "Excel 文件解析失败，请检查是否损坏或加密")
        return
    try:
        workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except Exception:
        builder.error(filename, None, "Excel 文件解析失败，请检查是否损坏或加密")
        return
    row_budget = [0]
    try:
        sheets = list(workbook.worksheets)
        multi_sheet = len(sheets) > 1
        for sheet in sheets:
            rows = (list(row[:MAX_TABLE_COLUMNS]) for row in sheet.iter_rows(values_only=True))
            _consume_rows(builder, filename, rows, sheet.title, multi_sheet, row_budget)
    except _TableRowLimit:
        builder.error(filename, None, f"单个文件最多解析 {MAX_TABLE_ROWS} 行，其余已忽略")
    except _PreviewLimitReached:
        raise
    except Exception:
        builder.error(filename, None, "Excel 文件解析失败，请检查是否损坏或加密")
    finally:
        try:
            workbook.close()
        except Exception:
            pass


def _xls_sheet_rows(xlrd, sheet, datemode: int):
    for row_index in range(sheet.nrows):
        values: list = []
        for column in range(min(sheet.ncols, MAX_TABLE_COLUMNS)):
            cell = sheet.cell(row_index, column)
            if cell.ctype == xlrd.XL_CELL_DATE:
                try:
                    values.append(xlrd.xldate_as_datetime(cell.value, datemode))
                except Exception:
                    values.append(cell.value)
            elif cell.ctype in (xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK, xlrd.XL_CELL_ERROR):
                values.append(None)
            elif cell.ctype == xlrd.XL_CELL_BOOLEAN:
                values.append(bool(cell.value))
            else:
                values.append(cell.value)
        yield values


def _parse_xls(builder: _PreviewBuilder, filename: str, raw: bytes) -> None:
    try:
        import xlrd
    except ImportError:
        builder.error(filename, None, "后端缺少 XLS 解析依赖，请改用 XLSX 或 CSV")
        return
    try:
        workbook = xlrd.open_workbook(file_contents=raw, on_demand=True)
    except Exception:
        builder.error(filename, None, "XLS 文件解析失败，请检查是否损坏或加密")
        return
    row_budget = [0]
    try:
        sheets = workbook.sheets()
        multi_sheet = len(sheets) > 1
        for sheet in sheets:
            rows = _xls_sheet_rows(xlrd, sheet, workbook.datemode)
            _consume_rows(builder, filename, rows, sheet.name, multi_sheet, row_budget)
    except _TableRowLimit:
        builder.error(filename, None, f"单个文件最多解析 {MAX_TABLE_ROWS} 行，其余已忽略")
    except _PreviewLimitReached:
        raise
    except Exception:
        builder.error(filename, None, "XLS 文件解析失败，请检查是否损坏或加密")
    finally:
        try:
            workbook.release_resources()
        except Exception:
            pass


def build_homework_preview(payload: "ImportPreviewInput") -> dict:
    """解析 1~20 个作业文件并返回预览条目与错误明细；结构性超限返回 422。"""
    files = list(payload.files or [])
    if not files:
        raise HTTPException(422, "请至少选择一个文件")
    if len(files) > MAX_PREVIEW_FILES:
        raise HTTPException(422, f"一次最多解析 {MAX_PREVIEW_FILES} 个文件")

    decoded: list[tuple[str, bytes | None, str | None]] = []
    total_bytes = 0
    for entry in files:
        filename = entry.filename.strip() or "未命名文件"
        encoded = re.sub(r"\s+", "", entry.data or "")
        if len(encoded) % 4:
            encoded += "=" * (-len(encoded) % 4)
        try:
            raw = base64.b64decode(encoded, validate=True)
        except Exception:
            decoded.append((filename, None, "文件内容不是有效的 Base64 编码"))
            continue
        total_bytes += len(raw)
        if total_bytes > MAX_PREVIEW_TOTAL_BYTES:
            raise HTTPException(422, "文件总大小不能超过 60 MB")
        decoded.append((filename, raw, None))

    builder = _PreviewBuilder(payload.default_course or "")
    for filename, raw, decode_error in decoded:
        if decode_error:
            builder.error(filename, None, decode_error)
            continue
        if not raw:
            builder.error(filename, None, "文件为空")
            continue
        if len(raw) > MAX_PREVIEW_FILE_BYTES:
            builder.error(filename, None, "单个文件不能超过 20 MB")
            continue
        extension = Path(filename).suffix.lower()
        try:
            if extension == ".json":
                _parse_json(builder, filename, raw)
            elif extension == ".csv":
                _parse_csv(builder, filename, raw)
            elif extension == ".xlsx":
                _parse_xlsx(builder, filename, raw)
            elif extension == ".xls":
                _parse_xls(builder, filename, raw)
            else:
                builder.error(filename, None, "仅支持 " + " / ".join(SUPPORTED_IMPORT_EXTENSIONS) + " 文件")
        except _PreviewLimitReached:
            builder.errors.append({
                "filename": filename, "row": None,
                "message": f"有效作业最多 {MAX_PREVIEW_ITEMS} 条，超出部分已忽略",
            })
            break
    return {"items": builder.items, "errors": builder.errors}


class ImportPreviewFile(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    data: str = Field(default="", max_length=90_000_000)


class ImportPreviewInput(BaseModel):
    files: list[ImportPreviewFile] = Field(default_factory=list)
    default_course: str | None = Field(default=None, max_length=100)


@router.post("/homeworks/import/preview")
def preview_homeworks(payload: ImportPreviewInput, user: User = Depends(get_current_user)):
    """批量导入预览：只解析文件、不写数据库；单个文件或单行出错不影响其他内容。"""
    return build_homework_preview(payload)


# --------------------------------------------------------------------------- #
# 作业批量写入（兼容旧调用：ImportItem / ImportInput / import_homeworks）
# --------------------------------------------------------------------------- #
class ImportItem(BaseModel):
    course: str = Field(min_length=1, max_length=40)
    title: str = Field(min_length=1, max_length=160)
    due_date: date
    detail: str = Field(default="", max_length=8000)
    priority: str | None = Field(default=None, max_length=20)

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
                        due_date=item.due_date, detail=item.detail,
                        priority=normalize_priority(item.priority)))
        db.flush()
        created += 1
    db.commit()
    return {"created": created, "skipped": len(payload.items) - created}
