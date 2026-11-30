"""Track unapplied Python source revisions for a desktop development session."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path

class BackendWatch:
    def __init__(self, root: Path):
        self.root = root
        self.loaded = self.snapshot()

    def snapshot(self) -> dict[Path, tuple[int, int, int]]:
        files = {}
        for directory, dirs, names in os.walk(self.root):
            here = Path(directory)
            dirs[:] = [name for name in dirs if not name.startswith((".", "__"))]
            for name in names:
                path = here / name
                if path.suffix != ".py" or name.startswith(".") or path.is_symlink():
                    continue
                stat = path.stat()
                files[path] = (stat.st_ino, stat.st_mtime_ns, stat.st_size)
        return files

    def _revision(self, files) -> str | None:
        if not files or files == self.loaded:
            return None
        digest = hashlib.sha256()
        for path, identity in sorted(files.items()):
            digest.update(os.fsencode(path.relative_to(self.root)))
            digest.update(f"\0{identity}\n".encode("ascii"))
        return digest.hexdigest()

    def revision(self) -> str | None:
        return self._revision(self.snapshot())

    def verify(self, revision: str) -> bool:
        """Validate exactly the revision selected by the desktop user."""
        files = self.snapshot()
        if self._revision(files) != revision:
            return False
        for path, identity in files.items():
            if self.loaded.get(path) != identity:
                compile(path.read_bytes(), str(path), "exec")
        return self.snapshot() == files
