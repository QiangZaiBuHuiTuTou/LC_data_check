#!/usr/bin/env python3
"""逐字段比较“本地导出 CSV”和“从在线表读回的 CSV”。

用于发现平台导入时裁掉首尾空白（P12）、丢行、截断、替换换行等导出事故。
默认要求六张表、全部列与全部值完全一致；平台若为每张表附系统列，可加
--allow-extra-columns 忽略额外列，但仍逐字段严格比较原有列。
"""

from __future__ import annotations

import argparse
import csv
from pathlib import Path


EXPECTED_NAMES = (
    "lc_meta.csv",
    "lc_modules.csv",
    "lc_categories.csv",
    "lc_paths.csv",
    "lc_cells_a.csv",
    "lc_cells_b.csv",
)


def load(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames is None:
            raise ValueError(f"缺少表头：{path}")
        return list(reader.fieldnames), list(reader)


def compare(expected_dir: Path, actual_dir: Path, allow_extra_columns: bool) -> list[str]:
    errors: list[str] = []
    for name in EXPECTED_NAMES:
        ep, ap = expected_dir / name, actual_dir / name
        if not ep.is_file():
            errors.append(f"{name}: 缺少本地基准 {ep}")
            continue
        if not ap.is_file():
            errors.append(f"{name}: 缺少读回文件 {ap}")
            continue
        ehead, erows = load(ep)
        ahead, arows = load(ap)
        missing = [column for column in ehead if column not in ahead]
        extra = [column for column in ahead if column not in ehead]
        if missing:
            errors.append(f"{name}: 读回缺列 {missing}")
            continue
        if extra and not allow_extra_columns:
            errors.append(f"{name}: 读回多出列 {extra}；如为平台系统列，可加 --allow-extra-columns")
            continue
        if len(erows) != len(arows):
            errors.append(f"{name}: 行数不一致 基准={len(erows)} 读回={len(arows)}")
            continue
        for index, (erow, arow) in enumerate(zip(erows, arows), 2):
            for column in ehead:
                expected, actual = erow.get(column, ""), arow.get(column, "")
                if expected != actual:
                    errors.append(
                        f"{name}:{index} {column}: 基准={expected!r} 读回={actual!r}"
                    )
                    if len(errors) >= 30:
                        errors.append("……其余差异从略；已停止比较")
                        return errors
        if not any(error.startswith(f"{name}:") for error in errors):
            print(f"OK {name}: rows={len(erows)} cols={len(ehead)}")
    return errors


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expected", default="_build/online_csv", help="本地导出目录")
    parser.add_argument("--actual", required=True, help="从在线表读回的六张 CSV 目录")
    parser.add_argument("--allow-extra-columns", action="store_true")
    args = parser.parse_args()
    errors = compare(Path(args.expected).resolve(), Path(args.actual).resolve(), args.allow_extra_columns)
    if errors:
        print("\n".join(errors))
        raise SystemExit(f"EXPORT_COMPARE_FAILED differences={len(errors)}")
    print("EXPORT_COMPARE_OK: all six CSV tables match byte-for-text field values.")


if __name__ == "__main__":
    main()
