#!/usr/bin/env python
"""一键启动：后端 API + 托管已构建的前端。

    python run.py

首次运行若缺少依赖：
    python -m pip install -r backend/requirements.txt
"""

from __future__ import annotations

import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent
os.chdir(ROOT)

# 端口唯一来源：环境变量 EVOLVE_PORT，默认 8001（避开常被占用的 8000）
PORT = os.getenv("EVOLVE_PORT", "8001")

database = os.getenv("EVOLVE_DB", str(ROOT / "backend" / "evolve.db"))
if database != ":memory:" and not pathlib.Path(database).exists():
    print("未发现数据库，正在初始化演示数据…")
    subprocess.run([sys.executable, "-m", "backend.app.seed"], check=True)

dist = ROOT / "frontend" / "dist" / "index.html"
if not dist.exists():
    print("提示：未找到前端构建产物，仅 API 可用。")
    print("      如需完整界面，请执行： cd frontend && npm install && npm run build")
else:
    print(f"前端已就绪，启动后访问 http://127.0.0.1:{PORT}")
print(f"接口文档：http://127.0.0.1:{PORT}/docs")
print("演示账号：demo@evolve.ai / 123456\n")

subprocess.run(
    [sys.executable, "-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", PORT]
)
