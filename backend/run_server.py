"""Standalone entrypoint used when packaging the Space backend (e.g. PyInstaller)."""

from __future__ import annotations

import uvicorn

from backend.config import ensure_data_dirs, get_settings
from backend.main import app


def main() -> None:
    cfg = ensure_data_dirs(get_settings())
    uvicorn.run(app, host=cfg.host, port=cfg.port, log_level="warning")


if __name__ == "__main__":
    main()
