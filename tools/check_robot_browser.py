"""Browser integration check with isolated storage; requires Chrome and Playwright."""
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    with tempfile.TemporaryDirectory(prefix="robot-browser-qa-", ignore_cleanup_errors=True) as directory:
        with socket.socket() as connection:
            connection.bind(("127.0.0.1", 0))
            port = connection.getsockname()[1]
        environment = {**os.environ, "EV3_DATA_DIR": str(Path(directory) / "data"),
                       "EV3_SESSION_SECRET": "robot-browser-isolated-qa-secret",
                       "PYTHONPATH": os.pathsep.join([str(Path(sys.prefix) / "Lib/site-packages"), str(ROOT)]),
                       "QA_BASE": f"http://127.0.0.1:{port}", "QA_OUTPUT": str(ROOT / "output")}
        (ROOT / "output").mkdir(exist_ok=True)
        # Use base Python directly on Windows to own the server, not a launcher child.
        process = subprocess.Popen([sys._base_executable, "-m", "ev3_control_web", "--port", str(port)],
                                   cwd=ROOT, env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(100):
                try:
                    urllib.request.urlopen(environment["QA_BASE"] + "/api/health", timeout=1).close()
                    break
                except OSError:
                    time.sleep(0.1)
            subprocess.run(["node", str(ROOT / "tools/check_robot_browser.mjs")], cwd=ROOT, env=environment,
                           check=True, timeout=120)
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


if __name__ == "__main__":
    main()
