"""Standalone entrypoint used when packaging the Space backend (e.g. PyInstaller)."""

from __future__ import annotations

import os
import sys

import uvicorn

from backend.config import ensure_data_dirs, get_settings
from backend.main import app


def main() -> None:
    # PyInstaller --noconsole sets stdout/stderr to None, which crashes uvicorn's default formatter.
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")

    cfg = ensure_data_dirs(get_settings())
    uvicorn.run(app, host=cfg.host, port=cfg.port, log_config=None)


if __name__ == "__main__":
    main()
