"""Serve a trusted checkout's frontend during an explicitly opted-in desktop session."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re

_MEDIA = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
}
_WEB_PATH = re.compile(r"(?:assets/)?[A-Za-z0-9_-][A-Za-z0-9_.-]*")
_BODY_END = re.compile(rb"</body\s*>", re.IGNORECASE)


class DevWeb:
    def __init__(self, checkout: str):
        root = Path(checkout)
        if not root.is_absolute():
            raise ValueError("本地开发仓库须为绝对路径")
        root = root.resolve()
        self.root = root / "web"
        if (not (root / ".git").exists() or not (root / "alice" / "__main__.py").is_file()
                or self.root.is_symlink() or not (self.root / "index.html").is_file()):
            raise ValueError("本地开发路径不是 Alice 源码仓库")

    def asset(self, name: str) -> tuple[Path, str] | None:
        if not _WEB_PATH.fullmatch(name):
            return None
        path = self.root / name
        media = _MEDIA.get(path.suffix.lower())
        if not media:
            return None
        return path, media

    def safe_file(self, path: Path) -> bool:
        return not (self.root.is_symlink() or path.parent.is_symlink() or path.is_symlink()) and path.is_file()

    def revision(self) -> str:
        # Compare inode as well as timestamp to notice editor atomic saves.
        if not self.safe_file(self.root / "index.html"):
            raise FileNotFoundError("开发首页尚未就绪")
        digest = hashlib.sha256()
        for directory in (self.root, self.root / "assets"):
            if directory.is_symlink():
                continue
            try:
                entries = sorted(directory.iterdir())
            except FileNotFoundError:
                continue
            for entry in entries:
                name = entry.relative_to(self.root).as_posix()
                if self.asset(name) is None:
                    continue
                try:
                    if not self.safe_file(entry):
                        continue
                    stat = entry.stat()
                except FileNotFoundError:
                    continue
                digest.update(f"{name}\0{stat.st_ino}\0{stat.st_mtime_ns}\0{stat.st_size}\n".encode())
        return digest.hexdigest()

    @staticmethod
    def inject(page: bytes, revision: str) -> bytes:
        script = (f'<script defer src="/__alice_dev__/reload.js" '
                  f'data-revision="{revision}"></script>').encode("ascii")
        closing = _BODY_END.search(page)
        return page + script if closing is None else page[:closing.start()] + script + page[closing.start():]
