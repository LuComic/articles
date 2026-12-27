#!/usr/bin/env python3
"""Scheduled loop runner for services/news-pipeline in Docker."""
from __future__ import annotations

import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOURCES_FILE = ROOT / "finding-sources/public_sector_sources.json"
URLS_FILE = ROOT / "extracting-urls/news_urls.json"
SHARED_DIR = Path(os.environ.get("PIPELINE_SHARED_DIR", "/data/pipeline"))

URLS_INTERVAL_SEC = int(os.environ.get("PIPELINE_URLS_INTERVAL_SEC", "900"))
SOURCES_INTERVAL_SEC = int(os.environ.get("PIPELINE_SOURCES_INTERVAL_SEC", "604800"))

_stopping = False


def _handle_signal(signum: int, _frame: object) -> None:
    global _stopping
    print(f"[pipeline] received signal {signum}, stopping...", flush=True)
    _stopping = True


def _export_outputs() -> None:
    SHARED_DIR.mkdir(parents=True, exist_ok=True)
    if SOURCES_FILE.exists():
        shutil.copy2(SOURCES_FILE, SHARED_DIR / "public_sector_sources.json")
    if URLS_FILE.exists():
        shutil.copy2(URLS_FILE, SHARED_DIR / "news_urls.json")


def _run_cmd(args: list[str]) -> bool:
    print(f"[pipeline] running: {' '.join(args)}", flush=True)
    result = subprocess.run(args, cwd=ROOT)
    if result.returncode != 0:
        print(f"[pipeline] command exited with code {result.returncode}", file=sys.stderr, flush=True)
        return False
    return True


def main() -> int:
    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    last_sources_run = 0.0
    if SOURCES_FILE.exists():
        last_sources_run = SOURCES_FILE.stat().st_mtime
        _export_outputs()

    while not _stopping:
        now = time.time()
        if not SOURCES_FILE.exists() or (now - last_sources_run) >= SOURCES_INTERVAL_SEC:
            if _run_cmd([sys.executable, "run_pipeline.py", "--sources-only"]):
                last_sources_run = time.time()
                _export_outputs()

        if _stopping:
            break

        if _run_cmd([sys.executable, "run_pipeline.py", "--skip-source-finding"]):
            _export_outputs()

        deadline = time.time() + URLS_INTERVAL_SEC
        while not _stopping and time.time() < deadline:
            time.sleep(min(5.0, max(0.0, deadline - time.time())))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
