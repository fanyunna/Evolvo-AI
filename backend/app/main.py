from __future__ import annotations

import pathlib

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .api import router
from . import course_study
from . import course_notes  # register multimodal course notes routes
from . import cram  # register cram review (extract key points) routes
from . import word_study
from . import wordbooks
from . import revision
from . import learning  # register course learning routes
from . import profile_docs  # register AI profile document upload/analysis routes
from .db import Base, engine, migrate
from . import llm
from . import models  # noqa: F401  确保模型在 create_all 前完成注册

Base.metadata.create_all(bind=engine)
migrate()

app = FastAPI(
    title="Evolve AI API",
    version="1.0.0",
    description="面向大学生的 AI 个人成长助手 —— 后端接口。AI 能力当前为规则引擎实现。",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)


@app.get("/api/health", tags=["运维"])
def health():
    return {"status": "ok", "engine": llm.ENGINE_NAME if llm.enabled() else "rule-based"}


# --- 生产模式下直接托管前端构建产物 ----------------------------------------- #
DIST = pathlib.Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"

if DIST.exists():
    app.mount("/assets", StaticFiles(directory=str(DIST / "assets")), name="assets")

    NO_CACHE = {"Cache-Control": "no-cache, no-store, must-revalidate", "Pragma": "no-cache"}

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            return JSONResponse({"detail": "接口不存在，请检查服务版本"}, status_code=404)
        # 只托管构建产物，不允许穿越到 dist 之外
        target = (DIST / full_path).resolve()
        if full_path and target.is_file() and DIST.resolve() in target.parents:
            return FileResponse(target, headers=NO_CACHE)
        index = DIST / "index.html"
        if index.exists():
            # index.html 绝不缓存：否则发版后用户刷新还是旧页面
            return FileResponse(index, headers=NO_CACHE)
        return JSONResponse({"detail": "前端尚未构建"}, status_code=404)





