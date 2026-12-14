"""文件词书回归，隔离数据库和内存文件。"""
import base64
import io
import os
import tempfile
from pathlib import Path
from fastapi import HTTPException
from openpyxl import Workbook
import fitz

temporary = tempfile.TemporaryDirectory()
os.environ["EVOLVE_DB"] = str(Path(temporary.name) / "books.db")
from backend.app.db import Base, engine, SessionLocal
from backend.app.models import User
from backend.app.wordbooks import FileInput, parse_file, BookInput, create_book, list_books, get_book, delete_book

def preview(name, content, column=0):
    return parse_file(FileInput(filename=name, data=base64.b64encode(content).decode(), column=column))

assert preview("bilingual.csv", "word,meaning\napple,苹果\nbanana,香蕉".encode())["translations"] == {"apple": "苹果", "banana": "香蕉"}
assert preview("words.csv", b"word,meaning\napple,a fruit\nbanana,yellow fruit\napple,repeat")["words"] == ["apple", "banana"]
assert preview("words.csv", b"name,word\n1,hello\n2,world", 1)["words"] == ["word", "hello", "world"] or preview("words.csv", b"name,word\n1,hello\n2,world", 1)["words"] == ["hello", "world"]
assert preview("words.txt", "apple 香蕉 banana".encode("gb18030"))["words"] == ["apple", "banana"]
workbook = Workbook()
workbook.active.append(["word", "meaning"])
workbook.active.append(["Hello", "a greeting"])
workbook.active.append(["world", "planet"])
buffer = io.BytesIO()
workbook.save(buffer)
assert preview("words.xlsx", buffer.getvalue())["words"] == ["hello", "world"]
document = fitz.open()
page = document.new_page()
page.insert_text((72, 72), "apple banana apple")
assert preview("words.pdf", document.tobytes())["words"] == ["apple", "banana"]
document.close()
try:
    preview("bad.pdf", b"invalid")
except HTTPException as error:
    assert error.status_code == 422
else:
    raise AssertionError("invalid PDF accepted")
Base.metadata.create_all(engine)
with SessionLocal() as db:
    owner = User(email="a@test", name="a", password_hash="test")
    other = User(email="b@test", name="b", password_hash="test")
    db.add_all([owner, other])
    db.commit()
    book = create_book(BookInput(name="词书", words=["Apple", "apple", "banana"]), owner, db)
    assert book["count"] == 2
    assert list_books(other, db) == []
    assert get_book(book["id"], owner, db)["words"] == ["apple", "banana"]
    try:
        get_book(book["id"], other, db)
    except HTTPException as error:
        assert error.status_code == 404
    else:
        raise AssertionError("ownership failed")
    delete_book(book["id"], owner, db)
    assert list_books(owner, db) == []
engine.dispose()
temporary.cleanup()
print("PASS CSV, encoding, Excel, PDF, malformed files, word normalization, account isolation, persistence and deletion")

