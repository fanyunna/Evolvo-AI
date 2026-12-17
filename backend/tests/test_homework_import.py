"""作业分类：科目与「我的课程」同步 + 多文件批量导入预览/写入回归。

使用隔离临时数据库，直接调用接口函数；不触碰 backend/evolve.db。
运行（从 Evolvo-AI 根目录）：
    D:/anaconda1/python.exe -m backend.tests.test_homework_import
"""
from __future__ import annotations

import base64
import io
import json
import os
import shutil
import tempfile
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path

# 注意：本机部分 Windows 沙箱里 tempfile.mkdtemp 创建的 0700 目录不可访问，
# 因此显式用 os.makedirs 建一个隔离目录（普通环境同样适用）。
_TEMP_ROOT = Path(tempfile.gettempdir()) / f"evolve_homework_import_{uuid.uuid4().hex}"
_TEMP_ROOT.mkdir(parents=True, exist_ok=True)
os.environ["EVOLVE_DB"] = str(_TEMP_ROOT / "homework_import.db")

from fastapi import HTTPException  # noqa: E402
from openpyxl import Workbook  # noqa: E402
from pydantic import ValidationError  # noqa: E402

from backend.app.api import list_homeworks  # noqa: E402
from backend.app.db import Base, SessionLocal, engine, migrate  # noqa: E402
from backend.app.models import CourseSpace, Homework, User  # noqa: E402
from backend.app.revision import (  # noqa: E402
    ImportInput,
    ImportItem,
    ImportPreviewFile,
    ImportPreviewInput,
    build_homework_preview,
    import_homeworks,
    normalize_priority,
    parse_due_date,
    preview_homeworks,
)

Base.metadata.create_all(engine)
migrate()

TODAY = date.today()


def iso(days: int) -> str:
    return (TODAY + timedelta(days=days)).isoformat()


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def preview(files, default_course=None, user=None):
    payload = ImportPreviewInput(
        files=[ImportPreviewFile(filename=name, data=data) for name, data in files],
        default_course=default_course,
    )
    return preview_homeworks(payload, user)


def rejected(code, operation):
    try:
        operation()
    except HTTPException as error:
        assert error.status_code == code, f"expected {code}, got {error.status_code}: {error.detail}"
        return error
    raise AssertionError(f"expected HTTPException {code}")


def check(condition, message):
    if not condition:
        raise AssertionError(message)
    print("  ok -", message)


# --------------------------------------------------------------------------- #
# 1. 日期 / 优先级归一化
# --------------------------------------------------------------------------- #
print("== 日期与优先级归一化 ==")
check(parse_due_date("2027-01-05") == date(2027, 1, 5), "YYYY-MM-DD")
check(parse_due_date("2027/1/5") == date(2027, 1, 5), "YYYY/M/D")
check(parse_due_date("2027.01.05") == date(2027, 1, 5), "YYYY.M.D")
check(parse_due_date("2027年1月5日") == date(2027, 1, 5), "YYYY年M月D日")
check(parse_due_date(" 2027-01-05 23:59 ") == date(2027, 1, 5), "带时间的文本日期取日期部分")
check(parse_due_date(datetime(2027, 1, 5, 8, 30)) == date(2027, 1, 5), "datetime 单元格")
check(parse_due_date(date(2027, 1, 5)) == date(2027, 1, 5), "date 对象")
check(parse_due_date(45658) == date(2025, 1, 1), "Excel 序列值（数值）")
check(parse_due_date(45658.75) == date(2025, 1, 1), "Excel 序列值（带小数）")
check(parse_due_date("45658") == date(2025, 1, 1), "Excel 序列值（文本）")
check(parse_due_date("2027-02-30") is None, "不存在的日期报错")
check(parse_due_date("2027-13-01") is None, "非法月份报错")
check(parse_due_date("明天") is None, "无法识别的文本报错")
check(parse_due_date("") is None and parse_due_date(None) is None, "空日期返回 None")

check(normalize_priority("高") == "high" and normalize_priority("HIGH") == "high", "高/high→high")
check(normalize_priority("中") == "normal" and normalize_priority("medium") == "normal", "中/medium→normal")
check(normalize_priority("低") == "low" and normalize_priority("Low") == "low", "低/low→low")
check(normalize_priority(None) == "normal" and normalize_priority("") == "normal", "缺省→normal")
check(normalize_priority(" 高优先级 ") == "high" and normalize_priority("未知") == "normal", "别名/未知值")

# --------------------------------------------------------------------------- #
# 2. 准备数据：科目同步（我的课程 + 作业科目）
# --------------------------------------------------------------------------- #
with SessionLocal() as db:
    alice = User(email="alice@test", name="飞絮", password_hash="test")
    feixu = User(email="feixu@test", name="飞絮二号", password_hash="test")
    bob = User(email="bob@test", name="鲍勃", password_hash="test")
    carol = User(email="carol@test", name="导入用户", password_hash="test")
    dave = User(email="dave@test", name="新用户", password_hash="test")
    db.add_all([alice, feixu, bob, carol, dave])
    db.commit()

    # alice：两门课程（大学英语暂无作业），作业覆盖 待办/进行中/已完成/逾期/作业独有科目
    db.add_all([
        CourseSpace(user_id=alice.id, name="高等数学", updated_at=datetime(2026, 1, 1, 10, 0)),
        CourseSpace(user_id=alice.id, name="大学英语", updated_at=datetime(2026, 1, 2, 10, 0)),
    ])
    db.add_all([
        Homework(user_id=alice.id, course="高等数学", title="高数-待办-未来", due_date=TODAY + timedelta(days=5), status="todo"),
        Homework(user_id=alice.id, course="高等数学", title="高数-待办-逾期", due_date=TODAY - timedelta(days=2), status="todo", priority="high"),
        Homework(user_id=alice.id, course="高等数学", title="高数-完成", due_date=TODAY - timedelta(days=1), status="done", done_at=datetime.now()),
        Homework(user_id=alice.id, course="操作系统", title="OS-待办-逾期", due_date=TODAY - timedelta(days=1), status="todo"),
        Homework(user_id=alice.id, course="操作系统", title="OS-完成", due_date=TODAY - timedelta(days=3), status="done", done_at=datetime.now()),
        Homework(user_id=alice.id, course="数据结构", title="DS-待办", due_date=TODAY + timedelta(days=3), status="todo"),
        Homework(user_id=alice.id, course="数据结构", title="DS-进行中", due_date=TODAY + timedelta(days=1), status="doing"),
    ])
    # feixu：只有我的课程、没有作业；同时重名课程用于验证去重
    db.add_all([
        CourseSpace(user_id=feixu.id, name="编译原理", updated_at=datetime(2026, 2, 2, 9, 0)),
        CourseSpace(user_id=feixu.id, name="计算机网络", updated_at=datetime(2026, 2, 1, 9, 0)),
        CourseSpace(user_id=feixu.id, name="编译原理", updated_at=datetime(2026, 2, 3, 9, 0)),
    ])
    # bob：与 alice 同名课程但数据互相隔离
    db.add(CourseSpace(user_id=bob.id, name="高等数学", updated_at=datetime(2026, 3, 1, 9, 0)))
    db.add(Homework(user_id=bob.id, course="高等数学", title="Bob作业", due_date=TODAY + timedelta(days=2), status="todo"))
    # carol：一门有作业的课程 + 一门无作业课程，稍后用于导入集成
    db.add_all([
        CourseSpace(user_id=carol.id, name="高等数学", updated_at=datetime(2026, 4, 1, 9, 0)),
        CourseSpace(user_id=carol.id, name="软件工程", updated_at=datetime(2026, 4, 2, 9, 0)),
    ])
    db.commit()

    # --- 2.1 alice：已有作业 + 课程同步 + 原有字段保留 ---
    data = list_homeworks(alice, db)
    check(set(data.keys()) == {"items", "courses", "subjects", "summary"}, "返回保留 items/courses/summary 并新增 subjects")
    check(data["summary"] == {"total": 7, "todo": 4, "doing": 1, "done": 2, "overdue": 2, "this_week": 3}, "summary 语义不变")
    check([c["course"] for c in data["courses"]] == ["高等数学", "操作系统", "数据结构"], "courses 仍只含作业科目（-total, name）")
    check(data["courses"][0] == {"course": "高等数学", "total": 3, "todo": 2, "done": 1, "overdue": 1}, "courses 统计字段不变")
    names = [s["name"] for s in data["subjects"]]
    check(names == ["大学英语", "高等数学", "操作系统", "数据结构"], f"subjects 顺序：我的课程在前、作业科目在后 -> {names}")
    by_name = {s["name"]: s for s in data["subjects"]}
    check(by_name["大学英语"] == {
        "name": "大学英语", "total": 0, "todo": 0, "done": 0, "overdue": 0,
        "from_course": True, "from_homework": False,
    }, "无作业的我的课程也出现，total=0 且标记来源")
    check(by_name["高等数学"] == {
        "name": "高等数学", "total": 3, "todo": 2, "done": 1, "overdue": 1,
        "from_course": True, "from_homework": True,
    }, "课程与作业同名的科目合并统计")
    check(by_name["操作系统"] == {
        "name": "操作系统", "total": 2, "todo": 1, "done": 1, "overdue": 1,
        "from_course": False, "from_homework": True,
    }, "仅作业出现的科目排在课程之后")
    check(by_name["数据结构"]["total"] == 2 and by_name["数据结构"]["todo"] == 2 and by_name["数据结构"]["from_course"] is False, "doing 计入 todo 的既有口径保持")

    # --- 2.2 feixu：6 门课但无作业的「飞絮」场景 + 重名课程去重 ---
    feixu_data = list_homeworks(feixu, db)
    check(feixu_data["items"] == [] and feixu_data["courses"] == [], "无作业时 items/courses 为空")
    check(feixu_data["summary"]["total"] == 0, "无作业时 summary 为 0")
    check([(s["name"], s["total"], s["from_course"], s["from_homework"]) for s in feixu_data["subjects"]]
          == [("编译原理", 0, True, False), ("计算机网络", 0, True, False)],
          "无作业也能拿到课程下拉，重名课程去重并保持 updated_at 倒序")

    # --- 2.3 用户隔离 ---
    bob_data = list_homeworks(bob, db)
    check([(s["name"], s["total"]) for s in bob_data["subjects"]] == [("高等数学", 1)], "用户隔离：bob 只看到自己的课程/作业")
    check([s["name"] for s in list_homeworks(alice, db)["subjects"]] == ["大学英语", "高等数学", "操作系统", "数据结构"], "bob 的数据不污染 alice")
    empty_data = list_homeworks(dave, db)
    check(empty_data["subjects"] == [] and empty_data["items"] == [], "无课程无作业时 subjects 为空数组")

    # ----------------------------------------------------------------------- #
    # 3. JSON 预览：别名、优先级、日期、逐行错误、默认科目、结构变体
    # ----------------------------------------------------------------------- #
    print("== JSON 预览 ==")
    long_course = "超长科目" * 11  # 44 字
    long_title = "长" * 161
    long_detail = "详" * 8001
    plan_rows = [
        {"课程": "高等数学", "作业名称": "第一章习题", "截止日期": "2027-01-05", "备注": "写推导", "优先级": "高"},
        {"subject": "大学英语", "title": "Unit 1", "deadline": "2027/1/6", "description": "听力", "priority": "LOW"},
        {"course": "数据结构", "title": "实验一", "ddl": "2027年1月7日"},
        {"course": "数据结构", "title": "实验二", "due_date": "2027.1.8", "note": "带测试", "priority": "中"},
        {"course": "", "title": "缺科目行", "due_date": "2027-01-09"},
        {"course": "线性代数", "title": "", "due_date": "2027-01-10"},
        {"course": "线性代数", "title": "坏日期", "due_date": "2027-02-30"},
        {"course": "线性代数", "title": "缺日期"},
        {},
        {"课程": "   ", "title": " ", "due_date": " "},
        "not-an-object",
        {"course": " 高等数学 ", "title": "  去空格  ", "due_date": " 2027-01-13 "},
        {"course": long_course, "title": "超长科目", "due_date": "2027-01-14"},
        {"course": "数学", "title": long_title, "due_date": "2027-01-14"},
        {"course": "数学", "title": "超长备注", "due_date": "2027-01-14", "detail": long_detail},
        {"course": "数学", "title": "数值序列", "due_date": 45658},
        {"course": "数学", "title": "文本序列", "due_date": "45659"},
    ]
    result = preview([("plan.json", b64(json.dumps(plan_rows, ensure_ascii=False).encode("utf-8")))], user=alice)
    items, errors = result["items"], result["errors"]
    check(len(items) == 7, f"JSON 解析出 7 条有效项（实际 {len(items)}）")
    check(all(item["source_file"] == "plan.json" for item in items), "每条带 source_file")
    first = items[0]
    check(first == {
        "course": "高等数学", "title": "第一章习题", "due_date": "2027-01-05",
        "detail": "写推导", "priority": "high", "source_file": "plan.json",
    }, "中文别名 + 高优先级 + 备注")
    check(items[1]["course"] == "大学英语" and items[1]["due_date"] == "2027-01-06"
          and items[1]["detail"] == "听力" and items[1]["priority"] == "low", "英文别名 + deadline + LOW")
    check(items[2]["due_date"] == "2027-01-07" and items[2]["priority"] == "normal" and items[2]["detail"] == "", "ddl + 中文日期 + 缺省优先级")
    check(items[3]["due_date"] == "2027-01-08" and items[3]["priority"] == "normal" and items[3]["detail"] == "带测试", "YYYY.M.D + note + 中优先级")
    check(items[4] == {
        "course": "高等数学", "title": "去空格", "due_date": "2027-01-13",
        "detail": "", "priority": "normal", "source_file": "plan.json",
    }, "字段值去首尾空白")
    check(items[5]["due_date"] == "2025-01-01" and items[6]["due_date"] == "2025-01-02", "JSON 中 Excel 序列值/文本序列值")
    error_rows = [e["row"] for e in errors]
    check(error_rows == [5, 6, 7, 8, 11, 13, 14, 15], f"逐行错误 row 从 1 开始且跳过空行 -> {error_rows}")
    check(all(e["filename"] == "plan.json" for e in errors), "错误带文件名")
    error_text = {e["row"]: e["message"] for e in errors}
    check("缺少科目" in error_text[5], "缺科目报错（未选默认科目）")
    check("缺少作业名称" in error_text[6], "缺标题报错")
    check("截止日期格式不正确" in error_text[7] and "2027-02-30" in error_text[7], "非法日期报错并显示原值")
    check("缺少截止日期" in error_text[8], "缺日期报错")
    check("每一项应为对象" in error_text[11], "非对象项报错")
    check("科目名称过长" in error_text[13], "科目超长报错")
    check("作业名称过长" in error_text[14], "标题超长报错")
    check("备注过长" in error_text[15], "备注超长报错")

    # 默认科目：只补空科目，不覆盖文件内已有科目
    default_rows = [
        {"title": "默认科目A", "due_date": "2027-02-01"},
        {"course": "线性代数", "title": "保留科目", "due_date": "2027-02-02"},
        {"course": "   ", "title": "空白科目", "due_date": "2027-02-03"},
    ]
    default_result = preview([("default.json", b64(json.dumps(default_rows, ensure_ascii=False).encode("utf-8")))],
                             default_course="大学英语", user=alice)
    check([item["course"] for item in default_result["items"]] == ["大学英语", "线性代数", "大学英语"], "default_course 只补空科目")
    check(default_result["errors"] == [], "默认科目补齐后无错误")

    # {"items": [...]} 结构、非数组结构、坏 JSON
    wrapped = {"items": [{"course": "数学", "title": "包装数组", "due_date": "2027-03-01"}], "meta": {"v": 1}}
    wrapped_result = preview([("wrapped.json", b64(json.dumps(wrapped, ensure_ascii=False).encode("utf-8")))], user=alice)
    check(len(wrapped_result["items"]) == 1 and wrapped_result["items"][0]["title"] == "包装数组", "支持 {\"items\": [...]}")
    bad_shape = preview([("shape.json", b64(json.dumps({"foo": []}).encode("utf-8")))], user=alice)
    check(len(bad_shape["items"]) == 0 and len(bad_shape["errors"]) == 1
          and bad_shape["errors"][0]["row"] is None and "JSON 需为" in bad_shape["errors"][0]["message"], "JSON 结构错误为文件级错误")
    bad_json = preview([("bad.json", b64(b"{not json"))], user=alice)
    check(len(bad_json["items"]) == 0 and "JSON 解析失败" in bad_json["errors"][0]["message"], "坏 JSON 为文件级错误")

    # ----------------------------------------------------------------------- #
    # 4. CSV 预览：BOM / 中文别名表头 / GBK 回退 / 默认科目 / 位置列 / 分隔符
    # ----------------------------------------------------------------------- #
    print("== CSV 预览 ==")
    csv_bom = (
        "\ufeff课程,作业名称,截止日期,备注,优先级\n"
        "高等数学,CSV作业一,2027-03-01,第一行备注,高\n"
        "大学英语,CSV作业二,2027/3/2,,\n"
        "数据结构,CSV作业三,2027年3月3日,备注三,低\n"
        "线性代数,,2027-03-04,缺标题,中\n"
        "线性代数,坏日期,2027-13-01,,高\n"
    )
    csv_result = preview([("alias.csv", b64(csv_bom.encode("utf-8")))], user=alice)
    check(len(csv_result["items"]) == 3, f"BOM + 中文别名表头解析 3 条（实际 {len(csv_result['items'])}）")
    csv_items = csv_result["items"]
    check(csv_items[0]["title"] == "CSV作业一" and csv_items[0]["detail"] == "第一行备注"
          and csv_items[0]["priority"] == "high" and csv_items[0]["due_date"] == "2027-03-01", "CSV 第一条字段/优先级")
    check(csv_items[1]["priority"] == "normal" and csv_items[1]["due_date"] == "2027-03-02" and csv_items[1]["detail"] == "", "CSV 空优先级/空备注")
    check(csv_items[2]["due_date"] == "2027-03-03" and csv_items[2]["priority"] == "low", "CSV 中文日期")
    check([(e["row"], e["message"]) for e in csv_result["errors"]][0][0] == 5
          and "缺少作业名称" in csv_result["errors"][0]["message"], "CSV 表头占第 1 行，缺标题报第 5 行")
    check(csv_result["errors"][1]["row"] == 6 and "截止日期格式不正确" in csv_result["errors"][1]["message"], "CSV 非法日期报第 6 行")

    # 英文别名 + 大小写/空白/下划线不敏感
    csv_english = " Course , TITLE , Due Date , Description , Priority \n操作系统,英文表头作业,2027-04-01,说明,medium\n"
    english_result = preview([("english.csv", b64(csv_english.encode("utf-8")))], user=alice)
    check(len(english_result["items"]) == 1 and english_result["items"][0]["course"] == "操作系统"
          and english_result["items"][0]["detail"] == "说明" and english_result["items"][0]["priority"] == "normal",
          "英文表头别名大小写/空白不敏感")

    # GBK + 默认科目（文件里没有课程列）
    csv_gbk = "作业名称,截止日期,备注,优先级\n第一次作业,2027-05-01,GBK编码,高\n第二次作业,2027.5.2,,低\n"
    gbk_result = preview([("gbk.csv", b64(csv_gbk.encode("gbk")))], default_course="计算机网络", user=alice)
    check([(i["course"], i["title"], i["priority"], i["detail"]) for i in gbk_result["items"]]
          == [("计算机网络", "第一次作业", "high", "GBK编码"), ("计算机网络", "第二次作业", "low", "")],
          "GBK 回退 + 默认科目补齐")
    check(gbk_result["errors"] == [], "GBK CSV 无错误")

    # 无表头时按位置：course,title,due_date,detail,priority，并跳过空行
    csv_positional = "数学,位置作业一,2027-06-01,位置备注,high\n\n物理,位置作业二,2027/6/2,,\n"
    positional_result = preview([("positional.csv", b64(csv_positional.encode("utf-8")))], user=alice)
    check([(i["course"], i["title"], i["due_date"], i["detail"], i["priority"]) for i in positional_result["items"]]
          == [("数学", "位置作业一", "2027-06-01", "位置备注", "high"),
              ("物理", "位置作业二", "2027-06-02", "", "normal")],
          "无表头按位置解析 + 跳过空行")
    check(positional_result["errors"] == [], "位置解析无错误")

    # 分号分隔
    csv_semicolon = "课程;作业名称;截止日期;备注;优先级\n化学;分号作业;2027-07-01;备注;低\n"
    semicolon_result = preview([("semi.csv", b64(csv_semicolon.encode("utf-8")))], user=alice)
    check(len(semicolon_result["items"]) == 1 and semicolon_result["items"][0]["priority"] == "low", "CSV 分号分隔自动识别")

    # 常见中文表头「时间」也按截止日期识别
    csv_time_header = "课程,作业,时间,备注\n化学,时间表作业,2027-07-02,用时间列\n"
    time_header_result = preview([("time.csv", b64(csv_time_header.encode("utf-8")))], user=alice)
    check(len(time_header_result["items"]) == 1 and time_header_result["items"][0]["due_date"] == "2027-07-02"
          and time_header_result["items"][0]["detail"] == "用时间列", "表头别名「时间」识别为截止日期")

    # 无表头但首行数据里带“作业”等字样，不应误判成表头
    csv_not_header = "英语,作业,2027-08-01,课后练习,高\n"
    not_header_result = preview([("data.csv", b64(csv_not_header.encode("utf-8")))], user=alice)
    check(len(not_header_result["items"]) == 1 and not_header_result["items"][0]["title"] == "作业", "单个别名不误判为表头")

    # ----------------------------------------------------------------------- #
    # 5. XLSX 预览：openpyxl 多 sheet、日期单元格 / 序列值 / 错误行
    # ----------------------------------------------------------------------- #
    print("== XLSX 预览 ==")
    workbook = Workbook()
    sheet1 = workbook.active
    sheet1.title = "高等数学"
    sheet1.append(["课程", "作业名称", "截止日期", "备注", "优先级"])
    sheet1.append(["高等数学", "XLSX日期作业", date(2027, 8, 1), "日期单元格", "高"])
    sheet1.append(["高等数学", "XLSX序列作业", 45658, "序列值", "低"])
    sheet1.append(["高等数学", "XLSX错误日期", "2027-02-30", "", "中"])
    sheet1.append([None, None, None, None, None])
    sheet1.append(["高等数学", "XLSX带时间", datetime(2027, 8, 2, 23, 59), "", ""])
    sheet2 = workbook.create_sheet("英语")
    sheet2.append(["作业名称", "截止日期", "备注"])
    sheet2.append(["英语多表作业", "2027-08-03", "第二张表"])
    sheet3 = workbook.create_sheet("位置表")
    sheet3.append(["物理", "多表位置作业", "2027/8/4", "位置说明", "high"])
    xlsx_buffer = io.BytesIO()
    workbook.save(xlsx_buffer)

    xlsx_result = preview([("multi.xlsx", b64(xlsx_buffer.getvalue()))], default_course="大学英语", user=alice)
    xlsx_items, xlsx_errors = xlsx_result["items"], xlsx_result["errors"]
    check(len(xlsx_items) == 5, f"XLSX 多 sheet 解析 5 条（实际 {len(xlsx_items)}）")
    check([(i["course"], i["title"], i["due_date"], i["priority"], i["source_file"]) for i in xlsx_items] == [
        ("高等数学", "XLSX日期作业", "2027-08-01", "high", "multi.xlsx"),
        ("高等数学", "XLSX序列作业", "2025-01-01", "low", "multi.xlsx"),
        ("高等数学", "XLSX带时间", "2027-08-02", "normal", "multi.xlsx"),
        ("大学英语", "英语多表作业", "2027-08-03", "normal", "multi.xlsx"),
        ("物理", "多表位置作业", "2027-08-04", "high", "multi.xlsx"),
    ], "XLSX 日期单元格/序列值/多 sheet/默认科目/位置表")
    check(len(xlsx_errors) == 1 and xlsx_errors[0]["row"] == 4
          and xlsx_errors[0]["filename"] == "multi.xlsx"
          and "工作表「高等数学」" in xlsx_errors[0]["message"]
          and "截止日期格式不正确" in xlsx_errors[0]["message"], "XLSX 错误带 sheet 名与物理行号")

    # XLSX 无表头 / 默认科目：不传默认科目时缺科目的行报错
    xlsx_no_default = preview([("multi.xlsx", b64(xlsx_buffer.getvalue()))], user=alice)
    check(len(xlsx_no_default["items"]) == 4, "未选默认科目时缺科目行不入库")
    missing_course = [e for e in xlsx_no_default["errors"] if "缺少科目" in e["message"]]
    check(len(missing_course) == 1 and missing_course[0]["row"] == 2 and "工作表「英语」" in missing_course[0]["message"],
          "第二张表缺科目行报错并标明工作表")

    # ----------------------------------------------------------------------- #
    # 6. 文件级错误、混合批次与结构超限
    # ----------------------------------------------------------------------- #
    print("== 文件级错误与结构限制 ==")
    mixed = [
        ("good.JSON", b64(json.dumps([{"course": "数学", "title": "好文件", "due_date": "2027-09-01"}],
                                     ensure_ascii=False).encode("utf-8"))),
        ("unsupported.txt", b64(b"hello")),
        ("broken.json", b64(b"{oops")),
        ("empty.csv", b64(b"")),
        ("badbase64.json", "!!!not-base64!!!"),
        ("broken.xlsx", b64(b"not a zip file")),
        ("broken.xls", b64(b"not an xls file")),
    ]
    mixed_result = preview(mixed, user=alice)
    check(len(mixed_result["items"]) == 1 and mixed_result["items"][0]["title"] == "好文件"
          and mixed_result["items"][0]["source_file"] == "good.JSON", "单文件失败不中断其他文件，扩展名大小写不敏感")
    mixed_errors = mixed_result["errors"]
    check([e["filename"] for e in mixed_errors] == ["unsupported.txt", "broken.json", "empty.csv", "badbase64.json", "broken.xlsx", "broken.xls"],
          f"文件级错误逐个记录 -> {[e['filename'] for e in mixed_errors]}")
    check(all(e["row"] is None for e in mixed_errors), "文件级错误 row=null")
    mixed_text = {e["filename"]: e["message"] for e in mixed_errors}
    check("仅支持" in mixed_text["unsupported.txt"], "不支持扩展名提示")
    check("JSON 解析失败" in mixed_text["broken.json"], "坏 JSON 提示")
    check("文件为空" in mixed_text["empty.csv"], "空文件提示")
    check("Base64" in mixed_text["badbase64.json"], "非法 Base64 提示")
    check("Excel 文件解析失败" in mixed_text["broken.xlsx"], "坏 XLSX 提示")
    check("XLS 文件解析失败" in mixed_text["broken.xls"], "坏 XLS 提示")

    # 单文件 20MB 上限：文件级错误，不影响同批其他文件
    oversize = b"\0" * (20 * 1024 * 1024 + 1)
    oversize_result = preview([
        ("too-big.json", b64(oversize)),
        ("small.json", b64(json.dumps([{"course": "数学", "title": "小文件", "due_date": "2027-09-02"}]).encode())),
    ], user=alice)
    check(len(oversize_result["items"]) == 1 and oversize_result["items"][0]["title"] == "小文件", "单文件超 20MB 不中断其他文件")
    check(any(e["filename"] == "too-big.json" and e["row"] is None and "20 MB" in e["message"] for e in oversize_result["errors"]),
          "单文件超 20MB 记文件级错误")

    # 结构性错误 422：空 files、超过 20 个文件、总解码超 60MB
    empty_error = rejected(422, lambda: preview([], user=alice))
    check("至少" in empty_error.detail, "空 files 返回 422")
    too_many = [(f"f{index}.json", b64(b"[]")) for index in range(21)]
    too_many_error = rejected(422, lambda: preview(too_many, user=alice))
    check("20" in too_many_error.detail, "超过 20 个文件返回 422")
    chunk = b"\0" * (16 * 1024 * 1024)
    chunk_data = b64(chunk)
    total_error = rejected(422, lambda: preview([(f"big{index}.json", chunk_data) for index in range(4)], user=alice))
    check("60 MB" in total_error.detail, "总解码超过 60MB 返回 422")

    # 300 条有效项上限
    many_rows = [{"course": "数学", "title": f"批量{i}", "due_date": "2027-09-10"} for i in range(1, 306)]
    many_result = preview([("many.json", b64(json.dumps(many_rows, ensure_ascii=False).encode("utf-8")))], user=alice)
    check(len(many_result["items"]) == 300 and many_result["items"][-1]["title"] == "批量300", "最多 300 条有效项")
    check(len(many_result["errors"]) == 1 and many_result["errors"][0]["row"] is None
          and "300" in many_result["errors"][0]["message"], "超出 300 条时给出忽略提示")
    exact_rows = many_rows[:300]
    exact_result = preview([("exact.json", b64(json.dumps(exact_rows, ensure_ascii=False).encode("utf-8")))], user=alice)
    check(len(exact_result["items"]) == 300 and exact_result["errors"] == [], "恰好 300 条不报超限")

    # ----------------------------------------------------------------------- #
    # 7. 导入：priority 生效、去重、用户隔离、100 条上限、预览→导入串联
    # ----------------------------------------------------------------------- #
    print("== 确认导入 ==")
    import_rows = [
        {"course": "高等数学", "title": "导入作业A", "due_date": iso(30), "detail": "A备注", "priority": "高"},
        {"course": "大学英语", "title": "导入作业B", "due_date": iso(31), "priority": "LOW"},
        {"course": "新科目", "title": "导入作业C", "due_date": iso(32)},
        {"course": "高等数学", "title": "导入作业A", "due_date": iso(30), "detail": "重复项", "priority": "low"},
        {"course": "高等数学", "title": "导入作业A", "due_date": iso(33), "priority": "normal"},
    ]
    import_preview = preview([("import.json", b64(json.dumps(import_rows, ensure_ascii=False).encode("utf-8")))], user=carol)
    check(len(import_preview["items"]) == 5 and import_preview["errors"] == [], "导入前预览 5 条")
    payload = ImportInput(items=import_preview["items"])  # 含 source_file 也应被忽略
    first_import = import_homeworks(payload, carol, db)
    check(first_import == {"created": 4, "skipped": 1}, f"按 (user, course, title, due_date) 去重 -> {first_import}")
    second_import = import_homeworks(payload, carol, db)
    check(second_import == {"created": 0, "skipped": 5}, "重复导入全部跳过")
    carol_rows = db.query(Homework).filter_by(user_id=carol.id).order_by(Homework.id).all()
    check(len(carol_rows) == 4, "数据库写入 4 条")
    stored = {(h.course, h.title, h.due_date.isoformat()): h for h in carol_rows}
    check(stored[("高等数学", "导入作业A", iso(30))].priority == "high"
          and stored[("高等数学", "导入作业A", iso(30))].detail == "A备注", "priority=高 写入为 high")
    check(stored[("大学英语", "导入作业B", iso(31))].priority == "low", "priority=LOW 写入为 low")
    check(stored[("新科目", "导入作业C", iso(32))].priority == "normal", "缺省 priority 写入为 normal")
    check(stored[("高等数学", "导入作业A", iso(33))].priority == "normal", "同标题不同日期不视为重复")

    # 预览→导入后，科目同步反映导入结果
    carol_data = list_homeworks(carol, db)
    carol_subjects = {s["name"]: s for s in carol_data["subjects"]}
    check([s["name"] for s in carol_data["subjects"]] == ["软件工程", "高等数学", "大学英语", "新科目"],
          f"导入后 subjects 顺序：先课程后作业科目 -> {[s['name'] for s in carol_data['subjects']]}")
    check(carol_subjects["软件工程"]["total"] == 0 and carol_subjects["软件工程"]["from_course"] is True
          and carol_subjects["软件工程"]["from_homework"] is False, "无作业课程保留在 subjects")
    check(carol_subjects["高等数学"]["total"] == 2 and carol_subjects["高等数学"]["from_homework"] is True, "导入作业计入已有课程")
    check(carol_subjects["大学英语"]["from_course"] is False and carol_subjects["大学英语"]["total"] == 1, "导入产生作业独有科目")

    # 用户隔离：同一批预览内容为 dave 导入互不影响
    dave_preview = preview([("import.json", b64(json.dumps(import_rows, ensure_ascii=False).encode("utf-8")))], user=dave)
    dave_import = import_homeworks(ImportInput(items=dave_preview["items"]), dave, db)
    check(dave_import == {"created": 4, "skipped": 1}, "另一用户导入同内容不受影响")
    check(db.query(Homework).filter_by(user_id=dave.id).count() == 4, "dave 拥有自己的 4 条")
    check(db.query(Homework).filter_by(user_id=carol.id).count() == 4, "carol 数据不被 dave 影响")
    dave_data = list_homeworks(dave, db)
    check([(s["name"], s["from_course"], s["from_homework"]) for s in dave_data["subjects"]]
          == [("高等数学", False, True), ("大学英语", False, True), ("新科目", False, True)],
          "无课程用户导入后科目全部来自作业，按 total desc/name 排序")

    # 直接写入：priority 可省略/归一化；空白课程或标题 422；最多 100 项
    direct = import_homeworks(ImportInput(items=[
        {"course": "直接导入", "title": "省略优先级", "due_date": iso(40)},
        {"course": "直接导入", "title": "中文优先级", "due_date": iso(41), "priority": "高"},
        {"course": "直接导入", "title": "大小写优先级", "due_date": iso(42), "priority": "LOW"},
        {"course": "直接导入", "title": "未知优先级", "due_date": iso(43), "priority": "whatever"},
    ]), dave, db)
    check(direct == {"created": 4, "skipped": 0}, "旧格式（无 priority）调用保持兼容")
    direct_rows = {h.title: h.priority for h in db.query(Homework).filter_by(user_id=dave.id, course="直接导入").all()}
    check(direct_rows == {"省略优先级": "normal", "中文优先级": "high", "大小写优先级": "low", "未知优先级": "normal"},
          "ImportItem 可选 priority 归一化后生效")
    error = rejected(422, lambda: import_homeworks(
        ImportInput(items=[{"course": "  ", "title": "x", "due_date": iso(44)}]), dave, db))
    check("不能为空" in error.detail, "空白科目仍返回 422")
    try:
        ImportInput(items=[{"course": "数学", "title": f"超限{i}", "due_date": iso(45)} for i in range(101)])
    except ValidationError:
        pass
    else:
        raise AssertionError("expected ValidationError for 101 items")
    check(True, "每次最多 100 项保持不变")
    try:
        ImportInput(items=[])
    except ValidationError:
        pass
    else:
        raise AssertionError("expected ValidationError for empty items")
    check(True, "空 items 仍被拒绝")

    # ----------------------------------------------------------------------- #
    # 8. 旧接口/旧结构兼容 + 预览工具函数
    # ----------------------------------------------------------------------- #
    print("== 兼容性 ==")
    legacy_item = ImportItem(course="数学", title="旧调用", due_date=date(2027, 1, 1))
    check(legacy_item.priority is None and legacy_item.detail == "", "ImportItem 旧构造方式保持兼容")
    legacy_payload = ImportInput(items=[{"course": "数学", "title": "旧调用", "due_date": "2027-01-01"}])
    check(legacy_payload.items[0].due_date == date(2027, 1, 1), "ImportInput 旧字典构造保持兼容")
    direct_preview = build_homework_preview(ImportPreviewInput(
        files=[ImportPreviewFile(filename="d.json", data=b64(json.dumps(
            [{"course": "数学", "title": "helper", "due_date": "2027-01-01"}]).encode()))]))
    check(len(direct_preview["items"]) == 1, "build_homework_preview 可独立调用")

engine.dispose()
shutil.rmtree(_TEMP_ROOT, ignore_errors=True)
print("PASS subjects sync, JSON/CSV/XLSX parsing, aliases/dates/priorities, row/file errors, limits, dedup import and user isolation")
