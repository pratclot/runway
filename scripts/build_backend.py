#!/usr/bin/env python3
"""Build the standalone Runway backend sidecar binary using PyInstaller."""

from __future__ import annotations

import argparse
import platform
import subprocess
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
BIN_DIR = ROOT_DIR / "src-tauri" / "binaries"


def detect_target_triple() -> str:
    system = platform.system()
    machine = platform.machine().lower()
    if system == "Linux":
        if machine in ("x86_64", "amd64"):
            return "x86_64-unknown-linux-gnu"
        if machine in ("aarch64", "arm64"):
            return "aarch64-unknown-linux-gnu"
    elif system == "Darwin":
        if machine in ("arm64", "aarch64"):
            return "aarch64-apple-darwin"
        if machine in ("x86_64", "amd64"):
            return "x86_64-apple-darwin"
    elif system == "Windows":
        if machine in ("x86_64", "amd64"):
            return "x86_64-pc-windows-msvc"
    raise RuntimeError(f"Unsupported host {system}:{machine}; pass --target <triple>")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build runway-backend sidecar binary")
    parser.add_argument("--target", default="", help="Rust target triple")
    args = parser.parse_args()

    target = args.target or detect_target_triple()
    BIN_DIR.mkdir(parents=True, exist_ok=True)

    work_dir = ROOT_DIR / "build" / "pyinstaller"
    work_dir.mkdir(parents=True, exist_ok=True)

    name = f"runway-backend-{target}"
    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--name",
        name,
        "--distpath",
        str(BIN_DIR),
        "--workpath",
        str(work_dir / "work"),
        "--specpath",
        str(work_dir),
        "--paths",
        str(ROOT_DIR),
        str(ROOT_DIR / "backend" / "run_server.py"),
    ]
    print(f"Building {name}...")
    subprocess.run(cmd, check=True, cwd=str(ROOT_DIR))


if __name__ == "__main__":
    main()
