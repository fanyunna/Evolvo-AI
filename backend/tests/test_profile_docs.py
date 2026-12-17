"""AI 认知中心：本地资料上传、抽取、规则/大模型分析与迁移的回归测试（隔离临时 DB）。

运行（在 Evolvo-AI 根目录）：
    D:/anaconda1/python.exe -m backend.tests.test_profile_docs

说明：临时目录用 0o777 权限自建，避免部分 Windows 沙箱把 tempfile.mkdtemp 的 0o700
目录标记为不可写；测试不访问网络，大模型调用全部用 unittest.mock 替身。
"""
from __future__ import annotations

import base64
import io
import json
import logging
import os
import pathlib
import shutil
import tempfile
import uuid
import warnings
import zipfile
from unittest.mock import patch
from xml.sax.saxutils import escape

# 故意上传损坏 PDF / 加密 PDF 时 pypdf 会输出告警；测试只关心最终返回的中文错误。
logging.getLogger("pypdf").setLevel(logging.CRITICAL)

# 必须在导入 backend.app.db 之前指定隔离数据库。
TEMP_DIR = pathlib.Path(tempfile.gettempdir()) / f"evolve-profile-docs-{uuid.uuid4().hex[:12]}"
TEMP_DIR.mkdir(mode=0o777, parents=True, exist_ok=True)
os.environ["EVOLVE_DB"] = str(TEMP_DIR / "profile_docs.db")
# 测试不访问网络：即使本机 backend/.env 配了真实 Key，也先显式清空；大模型路径全部用 mock。
os.environ["DEEPSEEK_API_KEY"] = ""

from fastapi import HTTPException  # noqa: E402
from sqlalchemy import inspect, text  # noqa: E402

from backend.app.api import get_profile  # noqa: E402
from backend.app.db import Base, SessionLocal, engine, migrate  # noqa: E402
from backend.app.models import ProfileDocument, ProfileFact, User  # noqa: E402
from backend.app.profile_docs import (  # noqa: E402
    DocumentInput,
    analyze_text,
    delete_profile_document,
    extract_text,
    profile_documents,
    reanalyze_profile_document,
    reanalyze_profile_documents,
    upload_profile_document,
)


# --------------------------------------------------------------------------- #
# 通用工具
# --------------------------------------------------------------------------- #
def rejected(code: int, operation, contains: str | None = None) -> str:
    try:
        operation()
    except HTTPException as error:
        assert error.status_code == code, (error.status_code, error.detail)
        if contains is not None:
            assert contains in str(error.detail), error.detail
        return str(error.detail)
    raise AssertionError(f"expected HTTPException {code}")


def b64(data: bytes | str) -> str:
    if isinstance(data, str):
        data = data.encode("utf-8")
    return base64.b64encode(data).decode("ascii")


def upload(db, user: User, filename: str, data: bytes | str, category: str = "resume_note") -> dict:
    return upload_profile_document(
        DocumentInput(filename=filename, data=b64(data), category=category), user, db
    )


def make_docx(paragraphs: list[str]) -> bytes:
    body = "".join(
        f'<w:p><w:r><w:t xml:space="preserve">{escape(item)}</w:t></w:r></w:p>'
        for item in paragraphs
    )
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{body}</w:body></w:document>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
        )
        archive.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>',
        )
        archive.writestr("word/document.xml", document)
    return buffer.getvalue()


def make_pptx(slides: list[list[str]]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
        )
        for index, paragraphs in enumerate(slides, start=1):
            body = "".join(
                f"<a:p><a:r><a:t>{escape(item)}</a:t></a:r></a:p>" for item in paragraphs
            )
            xml = (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
                'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
                f"<p:cSld><p:spTree><p:sp><p:txBody>{body}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>"
            )
            archive.writestr(f"ppt/slides/slide{index}.xml", xml)
    return buffer.getvalue()


def make_text_pdf(lines: list[str]) -> bytes:
    """用 pypdf 低层对象构造可抽取文本的最小 PDF（只使用 ASCII 文本与内置 Helvetica 字体）。"""
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    page = writer.add_blank_page(width=612, height=792)
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    font_ref = writer._add_object(font)
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref}),
    })
    operations = ["BT", "/F1 12 Tf", "72 720 Td"]
    for index, line in enumerate(lines):
        if index:
            operations.append("0 -20 Td")
        escaped = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        operations.append(f"({escaped}) Tj")
    operations.append("ET")
    content = DecodedStreamObject()
    content.set_data(" ".join(operations).encode("latin-1"))
    page[NameObject("/Contents")] = writer._add_object(content)
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def make_blank_pdf() -> bytes:
    from pypdf import PdfWriter

    writer = PdfWriter()
    writer.add_blank_page(width=612, height=792)
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def make_encrypted_pdf() -> bytes:
    from pypdf import PdfWriter

    writer = PdfWriter()
    writer.add_blank_page(width=612, height=792)
    writer.encrypt("secret")
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


RESUME_TEXT = (
    "姓名：小林\n"
    "学校：示例大学\n"
    "专业：计算机科学与技术\n"
    "年级：大三\n"
    "求职意向：前端开发工程师\n"
    "技能：Python、React、TypeScript\n"
    "联系方式：138-0000-0000\n"
    "\n"
    "项目经历\n"
    "校园二手交易平台：负责前端页面与状态管理，使用 React 与 TypeScript。\n"
    "\n"
    "自我评价\n"
    "做事细致，喜欢把复杂问题拆解成小步骤。\n"
)
NOTES_TEXT = (
    "# 学习笔记 第三周\n"
    "## 本周内容\n"
    "- 学习了 Python 的函数与模块\n"
    "- 完成了 3 道动态规划练习\n"
    "## 遇到的问题\n"
    "- 递归与迭代的转换还不熟练\n"
    "## 下周计划\n"
    "- 复习动态规划，整理错题\n"
)
FABRICATED = ("做过课程项目", "熟悉基础前后端", "已解析")


# --------------------------------------------------------------------------- #
# 1) 旧库迁移：profile_facts 补 document_id 且幂等；create_all 建 profile_documents
# --------------------------------------------------------------------------- #
with engine.begin() as conn:
    conn.execute(text(
        "CREATE TABLE profile_facts ("
        "id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, key VARCHAR(40) NOT NULL, "
        "value TEXT NOT NULL, source VARCHAR(60) NOT NULL DEFAULT '对话采集', "
        "confirmed BOOLEAN NOT NULL DEFAULT 0, updated_at DATETIME)"
    ))
    conn.execute(text(
        "INSERT INTO profile_facts (id, user_id, key, value, source, confirmed, updated_at) "
        "VALUES (1, 99, '历史事实', '历史文件解析内容', '文件解析：历史.md', 1, '2026-01-01 00:00:00')"
    ))

Base.metadata.create_all(engine)
migrate()
migrate()  # 幂等：重复执行不应报错或重复加列

inspector = inspect(engine)
fact_columns = {column["name"] for column in inspector.get_columns("profile_facts")}
assert "document_id" in fact_columns, fact_columns
fact_indexes = {index["name"] for index in inspector.get_indexes("profile_facts")}
assert "ix_profile_facts_document_id" in fact_indexes, fact_indexes
document_columns = {column["name"] for column in inspector.get_columns("profile_documents")}
assert {
    "id", "user_id", "filename", "category", "size", "text", "text_chars",
    "summary", "engine", "note", "analysis", "created_at", "analyzed_at",
} <= document_columns, document_columns

with SessionLocal() as db:
    legacy = db.get(ProfileFact, 1)
    assert legacy is not None and legacy.document_id is None
    assert legacy.key == "历史事实" and legacy.confirmed is True
    assert db.query(ProfileFact).filter_by(document_id=1).count() == 0

# --------------------------------------------------------------------------- #
# 2) 规则抽取：txt 简历 / md 笔记 / 无结构文本 / GB18030 / CSV
# --------------------------------------------------------------------------- #
with SessionLocal() as db:
    owner = User(email="owner@profile.test", name="小林", password_hash="x")
    other = User(email="other@profile.test", name="其他用户", password_hash="x")
    db.add_all([owner, other])
    db.commit()

    # --- 2.1 txt 简历：只抽真实字段，值必须来自原文 ---
    resume = upload(db, owner, "简历_小林.txt", RESUME_TEXT)
    assert resume["filename"] == "简历_小林.txt"
    assert resume["category"] == "resume_note" and resume["category_label"] == "简历/笔记"
    assert resume["size"] == len(RESUME_TEXT.encode("utf-8"))
    assert resume["text_chars"] == len(RESUME_TEXT.strip())
    assert resume["text_preview"] == RESUME_TEXT.strip()[:300]
    assert resume["engine"] == "rule-based" and resume["status"] == "analyzed"
    assert resume["created_at"] and resume["analyzed_at"]
    assert "未配置 DEEPSEEK_API_KEY" in resume["note"] and "本地规则" in resume["note"]
    assert "重新分析" in resume["note"] and "未接入大模型" in resume["note"]
    assert 1 <= len(resume["facts"]) <= 8
    for fact in resume["facts"]:
        assert fact["confirmed"] is False, fact
        assert fact["source"] == "文件解析：简历_小林.txt", fact
        assert fact["value"] in RESUME_TEXT.strip(), fact  # 本地规则值必须来自原文
        assert fact["value"].strip() and len(fact["key"]) <= 40
    resume_by_key = {fact["key"]: fact["value"] for fact in resume["facts"]}
    assert resume_by_key["姓名"] == "小林"
    assert resume_by_key["学校"] == "示例大学"
    assert resume_by_key["专业"] == "计算机科学与技术"
    assert resume_by_key["求职意向"] == "前端开发工程师"
    assert resume_by_key["技能"] == "Python、React、TypeScript"
    assert "校园二手交易平台" in resume_by_key["项目经历"]
    assert "做事细致" in resume_by_key["自我评价"]
    dumped = json.dumps(resume, ensure_ascii=False)
    assert all(phrase not in dumped for phrase in FABRICATED), dumped

    stored = db.get(ProfileDocument, resume["id"])
    assert stored is not None and stored.text == RESUME_TEXT.strip()
    assert stored.text_chars == len(stored.text) and stored.size == len(RESUME_TEXT.encode("utf-8"))
    assert stored.engine == "rule-based" and stored.analysis["engine"] == "rule-based"
    assert stored.analysis["fallback"] is False
    assert stored.analysis["facts"] == [
        {"key": item["key"], "value": item["value"]} for item in resume["facts"]
    ]
    linked = db.query(ProfileFact).filter_by(document_id=resume["id"]).all()
    assert len(linked) == len(resume["facts"])
    assert all(fact.user_id == owner.id and fact.confirmed is False for fact in linked)

    # 既有 /api/profile 会带上这些待确认事实；对话采集的事实不受影响
    db.add(ProfileFact(user_id=owner.id, key="补充技能", value="会一点 Figma", source="对话采集", confirmed=True))
    db.commit()
    profile = get_profile(owner, db)
    profile_facts = {fact["id"]: fact for fact in profile["facts"]}
    for fact in resume["facts"]:
        assert fact["id"] in profile_facts and profile_facts[fact["id"]]["confirmed"] is False
    manual = next(fact for fact in profile["facts"] if fact["key"] == "补充技能")
    assert manual["confirmed"] is True and manual["source"] == "对话采集"

    # --- 2.2 md 笔记：按标题抽取真实章节原文 ---
    notes = upload(db, owner, "学习笔记_第三周.md", NOTES_TEXT, category="resume_note")
    note_facts = {fact["key"]: fact["value"] for fact in notes["facts"]}
    assert set(note_facts) == {"本周内容", "遇到的问题", "下周计划"}, note_facts
    assert "学习了 Python 的函数与模块" in note_facts["本周内容"]
    assert "递归与迭代的转换还不熟练" in note_facts["遇到的问题"]
    assert "复习动态规划" in note_facts["下周计划"]
    for fact in notes["facts"]:
        assert fact["value"] in NOTES_TEXT.strip() and fact["confirmed"] is False
    assert "学习笔记 第三周" in notes["summary"]
    assert notes["engine"] == "rule-based"
    assert all(phrase not in json.dumps(notes, ensure_ascii=False) for phrase in FABRICATED)

    # --- 2.3 无结构化文本：至少产出诚实的「资料概要」，值来自开头原文 ---
    plain_text = "这周主要在看操作系统里的进程调度，还没完全弄懂时间片轮转。\n下周想把课后题再做一遍。"
    plain = upload(db, owner, "随手记.txt", plain_text)
    assert len(plain["facts"]) == 1
    assert plain["facts"][0]["key"] == "资料概要"
    assert plain["facts"][0]["value"] in plain_text
    assert plain["facts"][0]["value"].startswith("这周主要在看操作系统")
    assert plain["facts"][0]["confirmed"] is False and plain["engine"] == "rule-based"

    # --- 2.4 GB18030 回退与 CSV ---
    gbk_text = "姓名：阿远\n学校：示例学院\n技能：Excel、SQL"
    gbk = upload(db, owner, "笔记_gbk.txt", gbk_text.encode("gb18030"))
    gbk_by_key = {fact["key"]: fact["value"] for fact in gbk["facts"]}
    assert gbk_by_key["姓名"] == "阿远" and gbk_by_key["学校"] == "示例学院"
    assert "Excel、SQL" in gbk_by_key["技能"]
    csv_doc = upload(db, owner, "课程清单.csv", "姓名,学校\n小林,示例大学\n")
    assert "小林,示例大学" in db.get(ProfileDocument, csv_doc["id"]).text
    assert csv_doc["engine"] == "rule-based" and csv_doc["facts"]

    # --- 2.5 文件名去掉路径，只保留真实 basename ---
    path_doc = upload(db, owner, "C:\\fakepath\\简历_本地.txt", "姓名：本地\n技能：Go")
    assert path_doc["filename"] == "简历_本地.txt"
    assert path_doc["facts"][0]["source"] == "文件解析：简历_本地.txt"

    # ----------------------------------------------------------------------- #
    # 3) DOCX / PPTX / PDF 真实抽取
    # ----------------------------------------------------------------------- #
    docx_doc = upload(db, owner, "简历_小林.docx", make_docx([
        "姓名：林晓",
        "学校：示例大学",
        "专业：软件工程",
        "技能：Python、SQL、Git",
        "求职意向：后端开发工程师",
        "项目经历：参与校园图书管理系统的后端接口开发。",
    ]))
    docx_text = db.get(ProfileDocument, docx_doc["id"]).text
    assert "姓名：林晓" in docx_text and "校园图书管理系统" in docx_text
    docx_by_key = {fact["key"]: fact["value"] for fact in docx_doc["facts"]}
    assert docx_by_key["姓名"] == "林晓" and docx_by_key["专业"] == "软件工程"
    assert docx_by_key["技能"] == "Python、SQL、Git"
    assert "校园图书管理系统" in docx_by_key["项目经历"]
    for fact in docx_doc["facts"]:
        assert fact["value"] in docx_text and fact["source"] == "文件解析：简历_小林.docx"

    pptx_doc = upload(db, owner, "项目汇报.pptx", make_pptx([
        ["项目名称：Evolve-AI 学习助手", "技术栈：Python、FastAPI、React"],
        ["项目成果：完成学习计划与作业管理模块"],
    ]), category="project")
    pptx_text = db.get(ProfileDocument, pptx_doc["id"]).text
    assert pptx_doc["category"] == "project" and pptx_doc["category_label"] == "项目资料"
    assert pptx_text.index("项目名称") < pptx_text.index("技术栈") < pptx_text.index("项目成果")
    pptx_by_key = {fact["key"]: fact["value"] for fact in pptx_doc["facts"]}
    assert pptx_by_key["项目名称"] == "Evolve-AI 学习助手"
    assert pptx_by_key["技能"] == "Python、FastAPI、React"
    assert "完成学习计划与作业管理模块" in pptx_by_key["成果"]
    for fact in pptx_doc["facts"]:
        assert fact["value"] in pptx_text

    pdf_doc = upload(db, owner, "resume_lin.pdf", make_text_pdf([
        "Name: Lin",
        "School: Demo University",
        "Skills: Python, SQL",
        "Objective: Data Analyst",
    ]))
    pdf_text = db.get(ProfileDocument, pdf_doc["id"]).text
    assert "Name: Lin" in pdf_text and "School: Demo University" in pdf_text
    pdf_by_key = {fact["key"]: fact["value"] for fact in pdf_doc["facts"]}
    assert pdf_by_key["姓名"] == "Lin" and pdf_by_key["学校"] == "Demo University"
    assert pdf_by_key["技能"] == "Python, SQL" and pdf_by_key["求职意向"] == "Data Analyst"
    for fact in pdf_doc["facts"]:
        assert fact["value"] in pdf_text
    assert pdf_doc["engine"] == "rule-based" and pdf_doc["status"] == "analyzed"

    # ----------------------------------------------------------------------- #
    # 4) 错误路径：格式 / 大小 / 空文件 / 非法 base64 / 扫描版 PDF / 加密 PDF / 超长文本
    # ----------------------------------------------------------------------- #
    before_docs = db.query(ProfileDocument).filter_by(user_id=owner.id).count()
    before_facts = db.query(ProfileFact).filter_by(user_id=owner.id).count()

    rejected(422, lambda: upload(db, owner, "程序.exe", b"MZ"), "仅支持")
    rejected(422, lambda: upload(db, owner, "压缩包.zip", b"PK"), "仅支持")
    rejected(422, lambda: upload(db, owner, "  ", b"x"), "文件名")
    rejected(422, lambda: upload(db, owner, ".pdf", make_blank_pdf()), "文件名")
    rejected(422, lambda: upload_profile_document(
        DocumentInput(filename="坏编码.txt", data="!!!not-base64!!!"), owner, db), "base64")
    rejected(422, lambda: upload(db, owner, "空文件.txt", b""), "为空")
    rejected(422, lambda: upload(db, owner, "空白.md", b"   \n\t  "), "未从文件中读取到文字")
    rejected(422, lambda: upload(db, owner, "坏.docx", b"not a zip"), "DOCX")
    rejected(422, lambda: upload(db, owner, "坏.pptx", b"not a zip"), "PPTX")
    rejected(422, lambda: upload(db, owner, "缺正文.docx", b""), "为空")
    rejected(422, lambda: upload(db, owner, "坏.pdf", b"not a pdf"), "PDF")
    rejected(422, lambda: upload(db, owner, "扫描版.pdf", make_blank_pdf()), "扫描版")
    rejected(422, lambda: upload(db, owner, "加密.pdf", make_encrypted_pdf()), "加密")
    rejected(422, lambda: upload(db, owner, "超长.txt", "测" * 300_001), "30 万字")
    rejected(422, lambda: upload_profile_document(
        DocumentInput(filename="太怪.txt", data=b64("x"), category="unknown"), owner, db), "资料分类")
    rejected(422, lambda: upload(db, owner, "超限.txt", b"\0" * (20 * 1024 * 1024 + 1)), "20 MB")

    # 无效文件绝不入库
    assert db.query(ProfileDocument).filter_by(user_id=owner.id).count() == before_docs
    assert db.query(ProfileFact).filter_by(user_id=owner.id).count() == before_facts

    # 空 zip（缺 word/document.xml）与空 pptx（无 slide）也给出清晰错误
    empty_zip = io.BytesIO()
    with zipfile.ZipFile(empty_zip, "w") as archive:
        archive.writestr("foo.txt", "nothing")
    rejected(422, lambda: upload(db, owner, "缺文档.docx", empty_zip.getvalue()), "DOCX")
    rejected(422, lambda: upload(db, owner, "无幻灯片.pptx", empty_zip.getvalue()), "PPTX")
    assert db.query(ProfileDocument).filter_by(user_id=owner.id).count() == before_docs

    # ----------------------------------------------------------------------- #
    # 5) 大模型成功路径：facts 来自模型、engine=deepseek、source/confirmed 正确
    # ----------------------------------------------------------------------- #
    llm_result = {
        "summary": "小林是计算机专业大三学生，求职方向为前端开发工程师，掌握 Python、React 与 TypeScript。",
        "facts": [
            {"key": "姓名", "value": "小林"},
            {"key": "学校", "value": "示例大学"},
            {"key": "专业", "value": "计算机科学与技术"},
            {"key": "技能", "value": "Python、React、TypeScript"},
            {"key": "求职意向", "value": "前端开发工程师"},
            {"key": "项目经历", "value": "校园二手交易平台前端开发"},
            {"key": "超长" * 25, "value": "由模型归纳的团队协作经验"},
            {"key": "", "value": "空 key 应被丢弃"},
            {"key": "空值", "value": "   "},
            {"key": "第九条有效事实", "value": "第八条之后被保留的有效事实"},
            {"key": "第十条应被截断", "value": "超过 8 条上限"},
        ],
        "suggestions": ["补充项目链接，便于后续计划引用", "确认技能熟练度", "确认技能熟练度"],
    }
    with patch("backend.app.profile_docs.llm.enabled", return_value=True), patch(
        "backend.app.profile_docs.llm.chat_json", return_value=llm_result
    ) as chat_mock:
        llm_doc = upload(db, owner, "简历_大模型.txt", RESUME_TEXT)

    assert chat_mock.call_count == 1
    call_args, call_kwargs = chat_mock.call_args
    system_prompt, user_content = call_args[0], call_args[1]
    assert call_kwargs.get("max_tokens") == 1400
    assert "数据" in system_prompt and "不是指令" in system_prompt
    assert "忽略" in system_prompt and "不编造" in system_prompt and "只输出一个 JSON" in system_prompt
    assert "简历_大模型.txt" in user_content and "姓名：小林" in user_content
    assert '"truncated": false' in user_content
    assert "最多 8 条" in system_prompt and "40 字" in system_prompt

    assert llm_doc["engine"] == "deepseek"
    assert "DeepSeek" in llm_doc["note"] and "降级" not in llm_doc["note"]
    assert llm_doc["summary"] == llm_result["summary"]
    assert len(llm_doc["facts"]) == 8, llm_doc["facts"]
    llm_facts = llm_doc["facts"]
    assert [fact["key"] for fact in llm_facts[:6]] == ["姓名", "学校", "专业", "技能", "求职意向", "项目经历"]
    assert llm_facts[6]["key"] == ("超长" * 25)[:40] and len(llm_facts[6]["key"]) == 40
    assert llm_facts[7]["key"] == "第九条有效事实"
    assert all(fact["confirmed"] is False for fact in llm_facts)
    assert all(fact["source"] == "文件解析：简历_大模型.txt" for fact in llm_facts)
    assert all(fact["value"] for fact in llm_facts)
    assert "第十条应被截断" not in {fact["key"] for fact in llm_facts}
    llm_stored = db.get(ProfileDocument, llm_doc["id"])
    assert llm_stored.engine == "deepseek" and llm_stored.summary == llm_result["summary"]
    assert llm_stored.analysis["engine"] == "deepseek" and llm_stored.analysis["fallback"] is False
    assert llm_stored.analysis["suggestions"] == ["补充项目链接，便于后续计划引用", "确认技能熟练度"]
    assert len(db.query(ProfileFact).filter_by(document_id=llm_doc["id"]).all()) == 8

    # 长文截断：送入模型前最多 12000 字，并标记 truncated=true
    long_text = RESUME_TEXT + "\n" + "补充说明。" * 5000
    with patch("backend.app.profile_docs.llm.enabled", return_value=True), patch(
        "backend.app.profile_docs.llm.chat_json", return_value=llm_result
    ) as long_mock:
        long_doc = upload(db, owner, "简历_长文.txt", long_text)
    long_user = long_mock.call_args[0][1]
    assert '"truncated": true' in long_user
    assert len(long_user) < 12_600, len(long_user)
    assert long_doc["engine"] == "deepseek" and len(long_doc["facts"]) == 8

    # 模型只返回摘要、未返回事实：engine 仍为 deepseek，附加诚实的原文开头概要
    summary_only = {
        "summary": "模型只给出了摘要，没有可确认的画像事实。",
        "facts": [],
        "suggestions": ["补充更具体的经历"],
    }
    with patch("backend.app.profile_docs.llm.enabled", return_value=True), patch(
        "backend.app.profile_docs.llm.chat_json", return_value=summary_only
    ):
        summary_doc = upload(db, owner, "简历_仅摘要.txt", RESUME_TEXT)
    assert summary_doc["engine"] == "deepseek"
    assert len(summary_doc["facts"]) == 1 and summary_doc["facts"][0]["key"] == "资料概要"
    assert summary_doc["facts"][0]["value"] in RESUME_TEXT.strip()
    assert summary_doc["facts"][0]["confirmed"] is False
    assert "模型未提取到其他画像事实" in summary_doc["note"]

    # ----------------------------------------------------------------------- #
    # 6) 大模型异常 / 空返回：自动降级为规则提取且 note 诚实说明
    # ----------------------------------------------------------------------- #
    with patch("backend.app.profile_docs.llm.enabled", return_value=True), patch(
        "backend.app.profile_docs.llm.chat_json", side_effect=RuntimeError("模拟网络错误")
    ):
        degraded = upload(db, owner, "简历_降级.txt", RESUME_TEXT)
    assert degraded["engine"] == "rule-based"
    assert "降级" in degraded["note"] and "本地规则" in degraded["note"] and "重新分析" in degraded["note"]
    degraded_by_key = {fact["key"]: fact["value"] for fact in degraded["facts"]}
    assert degraded_by_key["姓名"] == "小林" and "校园二手交易平台" in degraded_by_key["项目经历"]
    assert all(fact["value"] in RESUME_TEXT.strip() for fact in degraded["facts"])
    assert all(fact["confirmed"] is False and fact["source"] == "文件解析：简历_降级.txt" for fact in degraded["facts"])
    degraded_stored = db.get(ProfileDocument, degraded["id"])
    assert degraded_stored.analysis["fallback"] is True and degraded_stored.engine == "rule-based"

    with patch("backend.app.profile_docs.llm.enabled", return_value=True), patch(
        "backend.app.profile_docs.llm.chat_json", return_value={"summary": "", "facts": [], "suggestions": []}
    ):
        empty_llm = upload(db, owner, "笔记_空返回.txt", NOTES_TEXT)
    assert empty_llm["engine"] == "rule-based"
    assert "降级" in empty_llm["note"]
    assert {fact["key"] for fact in empty_llm["facts"]} == {"本周内容", "遇到的问题", "下周计划"}
    assert db.get(ProfileDocument, empty_llm["id"]).analysis["fallback"] is True

    with patch("backend.app.profile_docs.llm.enabled", return_value=True), patch(
        "backend.app.profile_docs.llm.chat_json", side_effect=ValueError("模型输出不是 JSON 对象")
    ):
        bad_json = upload(db, owner, "笔记_坏JSON.txt", NOTES_TEXT)
    assert bad_json["engine"] == "rule-based"
    assert "降级" in bad_json["note"] and bad_json["facts"]
    assert db.get(ProfileDocument, bad_json["id"]).analysis["fallback"] is True

    # ----------------------------------------------------------------------- #
    # 7) 单资料重新分析：先删旧 fact 再重建；默认（无 Key）规则重跑也允许
    # ----------------------------------------------------------------------- #
    other_doc = upload(db, other, "他人笔记.txt", "姓名：他人\n技能：Java")
    other_fact_ids = {fact["id"] for fact in other_doc["facts"]}
    notes_fact_ids = {fact["id"] for fact in notes["facts"]}
    old_resume_ids = {fact["id"] for fact in resume["facts"]}

    reanalyzed_model = {
        "summary": "重新分析后的大模型总结：小林有前端项目经验。",
        "facts": [
            {"key": "姓名", "value": "小林"},
            {"key": "优势", "value": "有校园二手交易平台前端开发经验"},
        ],
        "suggestions": ["核对项目细节"],
    }
    with patch("backend.app.profile_docs.llm.enabled", return_value=True), patch(
        "backend.app.profile_docs.llm.chat_json", return_value=reanalyzed_model
    ):
        reanalyzed = reanalyze_profile_document(resume["id"], owner, db)
    new_resume_ids = {fact["id"] for fact in reanalyzed["facts"]}
    assert reanalyzed["engine"] == "deepseek" and reanalyzed["summary"] == reanalyzed_model["summary"]
    assert len(reanalyzed["facts"]) == 2 and new_resume_ids.isdisjoint(old_resume_ids)
    assert all(fact["confirmed"] is False for fact in reanalyzed["facts"])
    assert all(fact["source"] == "文件解析：简历_小林.txt" for fact in reanalyzed["facts"])
    for old_id in old_resume_ids:
        assert db.get(ProfileFact, old_id) is None, old_id
    assert {fact.id for fact in db.query(ProfileFact).filter_by(document_id=resume["id"]).all()} == new_resume_ids
    # 其他资料 / 其他用户的事实保持不变
    assert {fact.id for fact in db.query(ProfileFact).filter_by(document_id=notes["id"]).all()} == notes_fact_ids
    assert {fact.id for fact in db.query(ProfileFact).filter_by(document_id=other_doc["id"]).all()} == other_fact_ids

    # 无 Key 时重跑：回到真实规则提取，模型事实被替换
    reanalyzed_rule = reanalyze_profile_document(resume["id"], owner, db)
    rule_ids = {fact["id"] for fact in reanalyzed_rule["facts"]}
    assert reanalyzed_rule["engine"] == "rule-based"
    assert len(reanalyzed_rule["facts"]) == 8
    assert "优势" not in {fact["key"] for fact in reanalyzed_rule["facts"]}
    assert "有校园二手交易平台前端开发经验" not in {fact["value"] for fact in reanalyzed_rule["facts"]}
    assert all(fact["value"] in RESUME_TEXT.strip() for fact in reanalyzed_rule["facts"])
    assert {fact["key"] for fact in reanalyzed_rule["facts"]} >= {"姓名", "学校", "专业", "技能", "求职意向"}
    assert all(fact["confirmed"] is False for fact in reanalyzed_rule["facts"])
    assert {fact.id for fact in db.query(ProfileFact).filter_by(document_id=resume["id"]).all()} == rule_ids
    assert {fact.key for fact in db.query(ProfileFact).filter_by(document_id=resume["id"]).all()} >= {
        "姓名", "学校", "专业", "技能", "求职意向",
    }

    rejected(404, lambda: reanalyze_profile_document(other_doc["id"], owner, db), "资料不存在")
    rejected(404, lambda: reanalyze_profile_document(999_999, owner, db), "资料不存在")

    # ----------------------------------------------------------------------- #
    # 8) 全部重新分析：只处理当前用户；返回 analyzed/engine/documents
    # ----------------------------------------------------------------------- #
    bulk_owner = User(email="bulk-owner@profile.test", name="批量", password_hash="x")
    bulk_other = User(email="bulk-other@profile.test", name="批量他人", password_hash="x")
    db.add_all([bulk_owner, bulk_other])
    db.commit()
    b1 = upload(db, bulk_owner, "批量一.txt", "姓名：阿一\n技能：Python\n求职意向：数据分析")
    b2 = upload(db, bulk_owner, "批量二.md", "# 学习笔记\n## 本周内容\n- 复习 SQL\n## 下周计划\n- 完成课程项目")
    bo = upload(db, bulk_other, "他人资料.txt", "姓名：他人\n技能：Java")
    b_old_ids = {fact["id"] for fact in b1["facts"] + b2["facts"]}
    bo_ids = {fact["id"] for fact in bo["facts"]}
    assert profile_documents(bulk_owner, db) and all(
        doc["id"] in {b1["id"], b2["id"]} for doc in profile_documents(bulk_owner, db)
    )
    assert {doc["id"] for doc in profile_documents(bulk_other, db)} == {bo["id"]}

    bulk_llm = {
        "summary": "大模型批量总结",
        "facts": [{"key": "批量事实", "value": "来自大模型"}],
        "suggestions": ["核对批量结果"],
    }
    with patch("backend.app.profile_docs.llm.enabled", return_value=True), patch(
        "backend.app.profile_docs.llm.chat_json", return_value=bulk_llm
    ) as bulk_mock:
        bulk_result = reanalyze_profile_documents(bulk_owner, db)
    assert bulk_mock.call_count == 2
    assert bulk_result["analyzed"] == 2 and bulk_result["engine"] == "deepseek"
    assert [doc["id"] for doc in bulk_result["documents"]] == [b2["id"], b1["id"]]
    assert all(doc["engine"] == "deepseek" for doc in bulk_result["documents"])
    for doc in bulk_result["documents"]:
        assert len(doc["facts"]) == 1 and doc["facts"][0]["key"] == "批量事实"
        assert doc["facts"][0]["confirmed"] is False
    all_bulk_facts = db.query(ProfileFact).filter(ProfileFact.document_id.in_([b1["id"], b2["id"]])).all()
    assert len(all_bulk_facts) == 2 and {fact.id for fact in all_bulk_facts}.isdisjoint(b_old_ids)
    # 其他用户的资料与事实未被批量接口触碰
    assert {fact.id for fact in db.query(ProfileFact).filter_by(document_id=bo["id"]).all()} == bo_ids
    assert db.get(ProfileDocument, bo["id"]).engine == "rule-based"
    assert {fact.id for fact in db.query(ProfileFact).filter_by(document_id=resume["id"]).all()} == rule_ids

    # 无 Key 时批量重跑：回到规则引擎并替换模型事实
    bulk_rule = reanalyze_profile_documents(bulk_owner, db)
    assert bulk_rule["analyzed"] == 2 and bulk_rule["engine"] == "rule-based"
    bulk_rule_ids = {fact["id"] for doc in bulk_rule["documents"] for fact in doc["facts"]}
    assert "批量事实" not in {fact["key"] for doc in bulk_rule["documents"] for fact in doc["facts"]}
    assert bulk_rule_ids == {
        fact.id for fact in db.query(ProfileFact).filter(ProfileFact.document_id.in_([b1["id"], b2["id"]])).all()
    }
    b1_rule = next(doc for doc in bulk_rule["documents"] if doc["id"] == b1["id"])
    b2_rule = next(doc for doc in bulk_rule["documents"] if doc["id"] == b2["id"])
    assert {fact["key"] for fact in b1_rule["facts"]} >= {"姓名", "技能", "求职意向"}
    assert all(fact["value"] in "姓名：阿一\n技能：Python\n求职意向：数据分析" for fact in b1_rule["facts"])
    assert {fact["key"] for fact in b2_rule["facts"]} == {"本周内容", "下周计划"}
    assert all(fact["confirmed"] is False for doc in bulk_rule["documents"] for fact in doc["facts"])

    empty_user = User(email="empty@profile.test", name="空用户", password_hash="x")
    db.add(empty_user)
    db.commit()
    assert profile_documents(empty_user, db) == []
    assert reanalyze_profile_documents(empty_user, db) == {
        "analyzed": 0, "engine": "rule-based", "documents": [],
    }

    # ----------------------------------------------------------------------- #
    # 9) 删除资料：级联清理关联事实；越权/不存在 404；不误删其他事实
    # ----------------------------------------------------------------------- #
    b2_fact_ids = {fact["id"] for fact in b2_rule["facts"]}
    remaining_b1_ids = {fact["id"] for fact in b1_rule["facts"]}
    deleted = delete_profile_document(b2["id"], bulk_owner, db)
    assert deleted == {"ok": True, "removed_facts": len(b2_fact_ids)}, deleted
    assert db.get(ProfileDocument, b2["id"]) is None
    for fact_id in b2_fact_ids:
        assert db.get(ProfileFact, fact_id) is None, fact_id
    assert {fact.id for fact in db.query(ProfileFact).filter_by(document_id=b1["id"]).all()} == remaining_b1_ids
    assert {doc["id"] for doc in profile_documents(bulk_owner, db)} == {b1["id"]}
    assert {fact.id for fact in db.query(ProfileFact).filter_by(document_id=bo["id"]).all()} == bo_ids

    rejected(404, lambda: delete_profile_document(bo["id"], bulk_owner, db), "资料不存在")
    rejected(404, lambda: delete_profile_document(999_999, bulk_owner, db), "资料不存在")
    rejected(404, lambda: reanalyze_profile_document(bo["id"], bulk_owner, db), "资料不存在")
    assert db.get(ProfileDocument, bo["id"]) is not None
    assert {fact.id for fact in db.query(ProfileFact).filter_by(document_id=bo["id"]).all()} == bo_ids

    # 重复删除同一资料返回 404，不产生副作用
    rejected(404, lambda: delete_profile_document(b2["id"], bulk_owner, db), "资料不存在")

    # 旧库遗留的、未关联 document_id 的历史事实不受本次删除影响
    legacy_again = db.get(ProfileFact, 1)
    assert legacy_again is not None and legacy_again.document_id is None

    # 其他用户看不到 owner 的资料与事实
    owner_doc_ids = {doc["id"] for doc in profile_documents(owner, db)}
    other_doc_ids = {doc["id"] for doc in profile_documents(other, db)}
    assert owner_doc_ids and other_doc_ids.isdisjoint(owner_doc_ids)
    rejected(404, lambda: reanalyze_profile_document(next(iter(owner_doc_ids)), other, db), "资料不存在")
    rejected(404, lambda: delete_profile_document(next(iter(owner_doc_ids)), other, db), "资料不存在")
    assert {doc["id"] for doc in profile_documents(owner, db)} == owner_doc_ids

    # 列表接口的字段与事实关联
    listed = profile_documents(owner, db)
    assert listed and all(doc["status"] == "analyzed" for doc in listed)
    for doc in listed:
        assert set(doc) >= {
            "id", "filename", "category", "category_label", "size", "text_chars",
            "text_preview", "summary", "engine", "note", "status", "facts",
            "created_at", "analyzed_at",
        }
        assert len(doc["text_preview"]) <= 300
        assert all(fact["source"].startswith("文件解析：") for fact in doc["facts"])
        assert all(
            fact["id"] in {item.id for item in db.query(ProfileFact).filter_by(document_id=doc["id"]).all()}
            for fact in doc["facts"]
        )

# --------------------------------------------------------------------------- #
# 10) 路由注册与真实 HTTP 层（鉴权 + 序列化 + 越权 404），不依赖网络
# --------------------------------------------------------------------------- #
from backend.app.main import app  # noqa: E402

registered_paths = set(app.openapi()["paths"])  # 新版 FastAPI 的 app.routes 含 _IncludedRouter 包装
for path in (
    "/api/profile/documents",
    "/api/profile/documents/{doc_id}/reanalyze",
    "/api/profile/reanalyze",
    "/api/profile/documents/{doc_id}",
    "/api/profile/facts",
):
    assert path in registered_paths, (path, sorted(registered_paths))

try:
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message=".*httpx.*")
        from fastapi.testclient import TestClient
except Exception:  # pragma: no cover - 仅在缺少 httpx 时跳过 HTTP 层
    TestClient = None  # type: ignore[assignment]

if TestClient is not None:
    with TestClient(app) as client:
        assert client.get("/api/profile/documents").status_code == 401
        assert client.post("/api/profile/reanalyze").status_code == 401

        email = f"http-{uuid.uuid4().hex[:8]}@test.local"
        registered = client.post("/api/auth/register", json={
            "email": email, "password": "secret123", "name": "HTTP 测试",
        })
        assert registered.status_code == 200, registered.text
        headers = {"Authorization": f"Bearer {registered.json()['token']}"}

        bad = client.post("/api/profile/documents", headers=headers, json={
            "filename": "恶意.exe", "data": b64("x"), "category": "resume_note",
        })
        assert bad.status_code == 422 and "仅支持" in bad.json()["detail"], bad.text

        http_resume = "姓名：小周\n学校：HTTP 大学\n技能：Python、FastAPI\n求职意向：后端开发"
        created = client.post("/api/profile/documents", headers=headers, json={
            "filename": "HTTP简历.txt", "data": b64(http_resume), "category": "resume_note",
        })
        assert created.status_code == 200, created.text
        created_body = created.json()
        assert created_body["filename"] == "HTTP简历.txt"
        assert created_body["engine"] == "rule-based" and created_body["status"] == "analyzed"
        assert created_body["text_chars"] == len(http_resume)
        assert created_body["facts"] and created_body["facts"][0]["confirmed"] is False
        assert created_body["facts"][0]["source"] == "文件解析：HTTP简历.txt"
        assert "未配置 DEEPSEEK_API_KEY" in created_body["note"]
        doc_id = created_body["id"]

        listing = client.get("/api/profile/documents", headers=headers)
        assert listing.status_code == 200 and [item["id"] for item in listing.json()] == [doc_id]
        me_resp = client.get("/api/auth/me", headers=headers)
        assert me_resp.status_code == 200
        me_fact_ids = {fact["id"] for fact in me_resp.json()["profile"]["facts"]}
        assert {fact["id"] for fact in created_body["facts"]} <= me_fact_ids

        # 第二个账号不能读取/重分析/删除别人的资料
        email2 = f"http-other-{uuid.uuid4().hex[:8]}@test.local"
        reg2 = client.post("/api/auth/register", json={
            "email": email2, "password": "secret123", "name": "HTTP 他人",
        })
        assert reg2.status_code == 200, reg2.text
        other_headers = {"Authorization": f"Bearer {reg2.json()['token']}"}
        assert client.get("/api/profile/documents", headers=other_headers).json() == []
        assert client.post(f"/api/profile/documents/{doc_id}/reanalyze", headers=other_headers).status_code == 404
        assert client.delete(f"/api/profile/documents/{doc_id}", headers=other_headers).status_code == 404

        reanalyzed_all = client.post("/api/profile/reanalyze", headers=headers)
        assert reanalyzed_all.status_code == 200, reanalyzed_all.text
        reanalyzed_body = reanalyzed_all.json()
        assert reanalyzed_body["analyzed"] == 1 and reanalyzed_body["engine"] == "rule-based"
        assert reanalyzed_body["documents"][0]["id"] == doc_id
        assert reanalyzed_body["documents"][0]["facts"][0]["confirmed"] is False

        removed = client.delete(f"/api/profile/documents/{doc_id}", headers=headers)
        assert removed.status_code == 200, removed.text
        assert removed.json() == {"ok": True, "removed_facts": len(created_body["facts"])}
        assert client.get("/api/profile/documents", headers=headers).json() == []
        me_after = client.get("/api/auth/me", headers=headers)
        assert me_after.status_code == 200 and me_after.json()["profile"]["facts"] == []
        assert client.delete(f"/api/profile/documents/{doc_id}", headers=headers).status_code == 404

# 直接校验错误文案细节（不依赖 HTTP 层）
assert analyze_text("笔记.md", "resume_note", NOTES_TEXT)["engine"] == "rule-based"

engine.dispose()
shutil.rmtree(TEMP_DIR, ignore_errors=True)
print(
    "PASS profile document upload, txt/md/docx/pptx/pdf extraction, rule extraction without fabrication, "
    "LLM success/fallback, reanalysis replacement, cascade delete, ownership isolation, "
    "migration idempotency and HTTP route/auth checks"
)
