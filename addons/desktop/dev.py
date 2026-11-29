"""Build/run the source desktop prototype; never imports Alice internals.

Run with --build to compile only. The default starts a real desktop instance
with its own OS user directory; it does not open the checkout's user directory.
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", action="store_true", help="只编译，不启动窗口或后端")
    parser.add_argument("--signer", action="store_true", help="只编译发布签名工具，不启动 Alice")
    parser.add_argument("--hot", action="store_true", help="检查本地改动，在桌面窗口点击更新后应用")
    parser.add_argument("--app", type=Path, help="配合 --hot 启动支持热更新的 macOS Alice.app")
    args = parser.parse_args()
    desktop = Path(__file__).resolve().parent
    checkout = desktop.parents[1]
    if args.hot and (args.build or args.signer):
        parser.error("--hot 用于启动桌面，不能与 --build 或 --signer 一起使用")
    if args.app and (not args.hot or sys.platform != "darwin"):
        parser.error("--app 只用于 macOS 上的 --hot")
    hot_args = ["--alice-dev-checkout", str(checkout)] if args.hot else []
    if args.app:
        app = args.app.resolve()
        if app.suffix != ".app" or not (app / "Contents" / "Info.plist").is_file():
            parser.error("--app 不是有效的 macOS 应用路径")
        return subprocess.call(["/usr/bin/open", "-n", "-a", str(app), "--args", *hot_args])
    env = os.environ.copy()
    cargo = shutil.which("cargo")
    native = desktop / ".toolchain" / "native" / "bin" / ("cargo.exe" if os.name == "nt" else "cargo")
    if cargo is None and native.is_file():
        cargo = str(native)
        env["CARGO_HOME"] = str(desktop / ".toolchain" / "cargo")
        env["PATH"] = str(native.parent) + os.pathsep + env.get("PATH", "")
    if cargo is None:
        local = Path("/private/tmp/alice-desktop-toolchain") if os.name != "nt" else Path(tempfile.gettempdir()) / "alice-desktop-toolchain"
        binary = local / "cargo" / "bin" / ("cargo.exe" if os.name == "nt" else "cargo")
        if not binary.is_file():
            parser.error("未找到 Rust/cargo，请先按 README 准备构建工具")
        cargo = str(binary)
        env["CARGO_HOME"] = str(local / "cargo")
        env["RUSTUP_HOME"] = str(local / "rustup")
        env["PATH"] = str(binary.parent) + os.pathsep + env.get("PATH", "")
    extra = []
    if args.signer:
        extra = ["--release", "--features", "release-tools", "--bin", "alice-update-signer"]
        env.setdefault("CARGO_PROFILE_RELEASE_STRIP", "none")
    command = [cargo, "build" if args.build or args.signer else "run", "--locked", *extra,
               "--manifest-path", str(desktop / "src-tauri/Cargo.toml")]
    if hot_args:
        command.extend(["--", *hot_args])
    return subprocess.call(command, env=env, cwd=desktop)


if __name__ == "__main__":
    raise SystemExit(main())
