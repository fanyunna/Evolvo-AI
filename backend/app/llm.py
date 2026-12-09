"""大模型客户端：DeepSeek，OpenAI 兼容协议，零新增依赖。

配置方式（任选其一）：
  1. 在 backend/.env 中写一行：DEEPSEEK_API_KEY=你的密钥
  2. 设置系统环境变量 DEEPSEEK_API_KEY

申请地址：https://platform.deepseek.com （注册后创建 API Key，支持微信/手机号登录）

可选配置：
  DEEPSEEK_MODEL     模型 ID，默认 deepseek-v4-flash
                     其它可选：deepseek-v4-pro；旧的 deepseek-chat / deepseek-reasoner
                     官方已标注 2026-07 弃用，仅在你账号仍可用时填写。
  DEEPSEEK_BASE_URL  接口地址，默认 https://api.deepseek.com
  DEEPSEEK_TIMEOUT   超时秒数，默认 12

设计原则：本模块只负责「发出请求并解析文本」，不依赖数据库、不依赖业务结构。
任何异常都向上抛出，由 ai_engine 捕获后降级到规则引擎。
"""

from __future__ import annotations

import json
import os
import pathlib
import urllib.error
import urllib.request

ENGINE_NAME = "deepseek"
LLM_NOTE = "实时模式：以下结论由 DeepSeek 大模型生成，失败时自动降级到本地规则引擎。"
LLM_UNAVAILABLE_NOTE = "演示模式：未配置 DEEPSEEK_API_KEY 或调用失败，已自动降级到本地规则引擎。"

_ENV_PATH = pathlib.Path(__file__).resolve().parent.parent / ".env"


def _load_dotenv() -> None:
    """用标准库读取 backend/.env，避免引入 python-dotenv 依赖。"""
    if not _ENV_PATH.exists():
        return
    try:
        for raw in _ENV_PATH.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key, value = key.strip(), value.strip().strip('"').strip("'")
            if key and value and key not in os.environ:
                os.environ[key] = value
    except OSError:
        pass


_load_dotenv()

API_KEY = os.getenv("DEEPSEEK_API_KEY", "").strip()
MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-v4-flash").strip()
BASE_URL = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com").rstrip("/")
TIMEOUT = float(os.getenv("DEEPSEEK_TIMEOUT", "12"))


def enabled() -> bool:
    """是否具备调用大模型的前提条件。"""
    return bool(API_KEY)


def chat(messages: list[dict], *, json_mode: bool = False, max_tokens: int = 1400) -> str:
    """调用 chat/completions，返回模型输出的纯文本。

    json_mode 下会请求让模型输出 JSON；若服务端不支持 response_format
    （返回 400），自动去掉该参数重试一次，保证兼容性。
    其它失败抛出原始异常（网络错误、HTTP 错误、字段缺失等），由调用方降级。
    """
    if not enabled():
        raise RuntimeError("DEEPSEEK_API_KEY 未配置")

    payload: dict = {
        "model": MODEL,
        "messages": messages,
        "temperature": 0.3,
        "max_tokens": max_tokens,
        # 关闭思考模式：本项目要的是结构化短输出，思考模式会挤占 token、拖慢响应，
        # 且在 max_tokens 较小时会把正文额度耗尽导致 content 为空。
        "thinking": {"type": "disabled"},
    }
    if json_mode:
        payload["response_format"] = {"type": "json_object"}

    def _post() -> str:
        req = urllib.request.Request(
            f"{BASE_URL}/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {API_KEY}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        return body["choices"][0]["message"]["content"]

    try:
        return _post()
    except urllib.error.HTTPError as e:
        # 兼容处理：部分模型不接受某些可选参数，逐个去掉后重试
        if e.code == 400:
            for optional in ("response_format", "thinking", "temperature"):
                if optional in payload:
                    payload.pop(optional)
                    try:
                        return _post()
                    except urllib.error.HTTPError as e2:
                        if e2.code != 400:
                            raise
                        e = e2
        raise


def chat_json(system: str, user: str, max_tokens: int = 1400) -> dict:
    """要求模型输出 JSON 对象，并做基础容错解析。"""
    text = chat(
        [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        json_mode=True,
        max_tokens=max_tokens,
    )
    cleaned = text.strip()
    if cleaned.startswith("```"):
        parts = cleaned.split("```")
        if len(parts) >= 2:
            cleaned = parts[1]
            if cleaned.lstrip().lower().startswith("json"):
                cleaned = cleaned.lstrip()[4:]
    data = json.loads(cleaned)
    if not isinstance(data, dict):
        raise ValueError("模型输出不是 JSON 对象")
    return data


def status() -> dict:
    """给前端展示的当前引擎配置状态（不泄露密钥）。"""
    return {
        "engine": ENGINE_NAME if enabled() else "rule-based",
        "model": MODEL if enabled() else None,
        "configured": enabled(),
    }
