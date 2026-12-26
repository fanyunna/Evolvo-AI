"""本地文件解析、词表预览与账号词书。"""
import base64
import csv
import io
import re
import zipfile
from pathlib import Path
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from .api import router, get_current_user
from .db import get_db
from .models import User, WordBook

def extract_words(text):
    return list(dict.fromkeys(word.lower().replace("’", "'") for word in
        re.findall(r"(?<![A-Za-z])[A-Za-z]+(?:['’-][A-Za-z]+)*(?![A-Za-z])", text)
        if 1 < len(word) <= 80))

class FileInput(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    data: str = Field(max_length=28000000)
    column: int = Field(default=0, ge=0, le=255)

def parse_file(payload):
    try:
        raw = base64.b64decode(payload.data, validate=True)
        if not raw or len(raw) > 20 * 1024 * 1024:
            raise ValueError()
    except Exception:
        raise HTTPException(422, "文件为空、损坏或超过20 MB")
    extension = Path(payload.filename).suffix.lower()
    rows = None
    try:
        if extension == ".pdf":
            from pypdf import PdfReader
            reader = PdfReader(io.BytesIO(raw))
            if reader.is_encrypted:
                raise HTTPException(422, "请先解密PDF后重新导入")
            if len(reader.pages) > 300:
                raise HTTPException(422, "每次最多导入300页PDF")
            text = "\n".join(page.extract_text() or "" for page in reader.pages)
        elif extension in (".csv", ".txt"):
            try:
                text = raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = raw.decode("gb18030")
            if extension == ".csv":
                try:
                    dialect = csv.Sniffer().sniff(text[:8192], delimiters=",;\t")
                except csv.Error:
                    dialect = csv.excel
                rows = list(csv.reader(io.StringIO(text), dialect))
        elif extension == ".xlsx":
            from openpyxl import load_workbook
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                if sum(info.file_size for info in archive.infolist()) > 80 * 1024 * 1024:
                    raise HTTPException(422, "Excel展开后过大，请拆分文件")
            workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
            rows = []
            try:
                for sheet in workbook:
                    for row in sheet.iter_rows(values_only=True):
                        rows.append(["" if value is None else str(value) for value in row[:256]])
                        if len(rows) > 50000:
                            raise HTTPException(422, "表格最多50000行")
            finally:
                workbook.close()
        elif extension == ".xls":
            import xlrd
            workbook = xlrd.open_workbook(file_contents=raw, on_demand=True)
            rows = []
            try:
                for sheet in workbook.sheets():
                    if len(rows) + sheet.nrows > 50000:
                        raise HTTPException(422, "表格最多50000行")
                    rows.extend([[str(value) for value in sheet.row_values(index)[:256]]
                                 for index in range(sheet.nrows)])
            finally:
                workbook.release_resources()
        else:
            raise HTTPException(422, "支持PDF、CSV、XLSX、XLS和TXT")
        translations = {}
        columns = []
        if rows is not None:
            if len(rows) > 50000:
                raise HTTPException(422, "表格最多50000行")
            width = min(256, max((len(row) for row in rows), default=0))
            columns = [{"index": index, "sample": next((row[index][:70] for row in rows if len(row) > index and row[index].strip()), "")}
                       for index in range(width)]
            if payload.column >= width:
                raise HTTPException(422, "所选单词列不存在")
            selected = [row[payload.column] for row in rows if len(row) > payload.column]
            # 表格按词条列导入，跳过常见英文列名，避免把释义整段提取成词。
            selected = [value for index, value in enumerate(selected)
                        if not (index == 0 and value.strip().lower() in ("word", "words", "vocabulary", "term"))]
            text = "\n".join(selected)
        if len(text) > 2000000:
            raise HTTPException(422, "提取内容过长，请拆分文件")
        words = extract_words(text)
        if rows is not None:
            word_set = set(words)
            for row in rows:
                if len(row) <= payload.column:
                    continue
                english = row[payload.column].strip().lower().replace("’", "'")
                chinese = next((value.strip() for index, value in enumerate(row)
                                if index != payload.column and re.search(r"[一-鿿]", value)), "")
                if english in word_set and chinese and english not in translations:
                    translations[english] = chinese[:1000]
        # 多列表格仍返回预览列，允许用户从释义、序号等非词条列切换至英文列。
        if not words and len(columns) < 2:
            hint = "扫描版 PDF 请先做文字识别，再导入文本版" if extension == ".pdf" else "请核对文件内容"
            raise HTTPException(422, "未识别到英文单词。" + hint)
        if len(words) > 20000:
            raise HTTPException(422, "每本最多20000个单词，请拆分文件")
        return {"words": words, "count": len(words), "columns": columns, "source": payload.filename, "translations": translations}
    except HTTPException:
        raise
    except ImportError:
        raise HTTPException(503, "缺少文件解析依赖，请更新后端依赖")
    except Exception:
        raise HTTPException(422, "文件解析失败，请检查是否损坏、加密或格式不匹配")

@router.post("/wordbooks/preview")
def preview(payload: FileInput, user: User = Depends(get_current_user)):
    return parse_file(payload)

class BookInput(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    words: list[str] = Field(min_length=1, max_length=20000)
    translations: dict[str, str] = Field(default_factory=dict)
    source: str = Field(default="", max_length=200)

@router.post("/wordbooks")
def create_book(payload: BookInput, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    words = list(dict.fromkeys(word.strip().lower() for word in payload.words if word.strip()))
    if not payload.name.strip() or not words:
        raise HTTPException(422, "请填写词书名称和有效单词")
    if any(not re.fullmatch(r"[a-z]+(?:['’-][a-z]+)*", word) or len(word) > 80 for word in words):
        raise HTTPException(422, "词表包含无效词条，请检查预览")
    book = WordBook(user_id=user.id, name=payload.name.strip(), words=words, source=payload.source, translations={word: payload.translations[word][:1000] for word in words if word in payload.translations})
    db.add(book)
    db.commit()
    db.refresh(book)
    return {"id": book.id, "name": book.name, "count": len(words)}

@router.get("/wordbooks")
def list_books(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return [{"id": book.id, "name": book.name, "count": len(book.words), "source": book.source, "translations": book.translations or {}}
            for book in db.scalars(select(WordBook).where(WordBook.user_id == user.id).order_by(WordBook.id.desc())).all()]

def owned_book(book_id, user, db):
    book = db.scalar(select(WordBook).where(WordBook.id == book_id, WordBook.user_id == user.id))
    if book is None:
        raise HTTPException(404, "词书不存在")
    return book

@router.get("/wordbooks/{book_id}")
def get_book(book_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    book = owned_book(book_id, user, db)
    return {"id": book.id, "name": book.name, "words": book.words, "source": book.source, "translations": book.translations or {}}

@router.delete("/wordbooks/{book_id}")
def delete_book(book_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    book = owned_book(book_id, user, db)
    from .models import WordProgress, WordSelection
    progress = db.get(WordProgress, book.id)
    if progress:
        db.delete(progress)
    selection = db.get(WordSelection, user.id)
    if selection and selection.book_id == book.id:
        db.delete(selection)
    db.delete(book)
    db.commit()
    return {"ok": True}



