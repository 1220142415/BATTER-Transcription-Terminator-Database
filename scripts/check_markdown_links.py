#!/usr/bin/env python3
"""Check local Markdown links in current maintainer documentation."""

from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

from validate_repo_layout import ROOT, tracked_files

LINK = re.compile(r"!?\[[^\]\n]+\]\((<[^>]+>|[^)]+)\)")


def markdown_files() -> list[Path]:
    # Match the files a checkout or proposed commit contains, including new docs.
    # Local receipts and copied third-party READMEs retain their historical links.
    return sorted(ROOT / name for name in tracked_files() if name.endswith(".md"))


def check_file(path: Path) -> list[str]:
    issues: list[str] = []
    in_fence = False
    for number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), start=1):
        if line.lstrip().startswith(("```", "~~~")):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        for match in LINK.finditer(line):
            target = match.group(1).strip().strip("<>").split(" ", 1)[0]
            parsed = urlsplit(target)
            if parsed.scheme or parsed.netloc or not parsed.path or parsed.path.startswith("/"):
                continue
            resolved = path.parent / unquote(parsed.path)
            if not resolved.exists():
                issues.append(f"{path.relative_to(ROOT)}:{number}: {target}")
    return issues


def main() -> int:
    issues = [issue for path in markdown_files() for issue in check_file(path)]
    if issues:
        print("Broken local Markdown links:\n" + "\n".join(issues))
        return 1
    print("PASS: local Markdown links")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
