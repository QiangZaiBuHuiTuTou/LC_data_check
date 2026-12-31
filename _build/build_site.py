#!/usr/bin/env python3
"""复制可公开上传的静态站点到 _build/site/（不复制源 Excel、脚本与审计材料）。

用法：
    python _build/build_site.py

产物可在任意静态服务器或 WorkBuddy 可上传文件夹的入口发布。它只包含页面、
已生成的数据快照和页面实际引用的截图，不包含真实在线表 ID 或发布链接。
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
from pathlib import Path


def load_used_screenshots(root: Path) -> set[str]:
    text = (root / "assets" / "data.js").read_text(encoding="utf-8")
    match = re.match(r"^\s*window\.APP_DATA\s*=\s*(\{.*\})\s*;?\s*$", text, re.S)
    if not match:
        raise SystemExit("无法解析 assets/data.js")
    data = json.loads(match.group(1))
    used: set[str] = set()
    for module in data.get("modules", []):
        for row in module.get("rows", []):
            if not (row.get("valid") and row.get("primary")):
                continue
            for value in (row.get("screenshots") or {}).values():
                if value:
                    used.add(Path(value).name)
    return used


def build_site(root: Path, out_dir: Path) -> dict[str, int | str]:
    if out_dir.exists():
        shutil.rmtree(out_dir)
    (out_dir / "assets" / "screenshots").mkdir(parents=True)
    for name in ("index.html", "detail.html"):
        shutil.copy2(root / name, out_dir / name)
    for name in ("online_adapter.js", "app.js", "styles.css", "data.js"):
        shutil.copy2(root / "assets" / name, out_dir / "assets" / name)
    used = load_used_screenshots(root)
    for name in sorted(used):
        source = root / "assets" / "screenshots" / name
        if not source.is_file():
            raise SystemExit(f"缺少被页面引用的截图：{source}")
        shutil.copy2(source, out_dir / "assets" / "screenshots" / name)
    files = sorted(p for p in out_dir.rglob("*") if p.is_file())
    return {
        "out_dir": str(out_dir),
        "files": len(files),
        "screenshots": len(used),
        "bytes": sum(p.stat().st_size for p in files),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", help="LC_data_check 根目录")
    parser.add_argument("--out", help="输出目录；默认 _build/site")
    args = parser.parse_args()
    root = Path(args.root).resolve() if args.root else Path(__file__).resolve().parent.parent
    out = Path(args.out).resolve() if args.out else root / "_build" / "site"
    print(json.dumps(build_site(root, out), ensure_ascii=False))
    print("SITE_OK")


if __name__ == "__main__":
    main()
