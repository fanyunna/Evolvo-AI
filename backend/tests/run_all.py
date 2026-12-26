"""Run the offline suite from the project root with python -m backend.tests.run_all."""
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import uvicorn

TESTS = Path(__file__).resolve().parent
HTTP_MODULES = ("test_api", "test_borrowed_features", "test_homeworks",
                "test_new_features", "test_task_categories")


def run_module(name):
    try:
        process = subprocess.run(
            [sys.executable, "-m", f"backend.tests.{name}"], cwd=TESTS.parents[1],
            capture_output=True, encoding="utf-8", errors="replace", timeout=150,
        )
    except subprocess.TimeoutExpired:
        print(f"TIMEOUT {name}", flush=True)
        return False
    if process.returncode:
        print(f"FAIL {name}\n{process.stdout}\n{process.stderr}", flush=True)
        return False
    print(f"PASS {name}", flush=True)
    return True


def run_http_tests():
    # Import after selecting the temporary database. Never refresh a developer's database.
    from backend.app import main, seed

    try:
        seed.run()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            os.environ["BASE"] = f"http://127.0.0.1:{sock.getsockname()[1]}"
            server = uvicorn.Server(uvicorn.Config(main.app, log_level="warning", access_log=False, ws="none"))
            thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
            thread.start()
            try:
                timeout = time.monotonic() + 15
                while not server.started:
                    if not thread.is_alive() or time.monotonic() > timeout:
                        raise RuntimeError("本地测试服务启动失败")
                    time.sleep(0.05)
                return [run_module(name) for name in HTTP_MODULES]
            finally:
                server.should_exit = True
                thread.join(10)
    finally:
        main.engine.dispose()


def main():
    with tempfile.TemporaryDirectory() as tmp:
        os.environ.update(EVOLVE_DB=str(Path(tmp) / "tests.db"), DEEPSEEK_API_KEY="", PYTHONUTF8="1",
                          NO_PROXY="localhost,127.0.0.1", no_proxy="localhost,127.0.0.1")
        modules = sorted(p.stem for p in TESTS.glob("test_*.py") if p.stem not in HTTP_MODULES)
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(run_module, modules))
        results.extend(run_http_tests())
    print(f"{sum(results)}/{len(results)} 个测试模块通过")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
