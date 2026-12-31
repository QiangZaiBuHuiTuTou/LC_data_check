#!/usr/bin/env python3
"""从六张在线 CSV 还原 __APP_DATA__，用于离线预览或导出后回检。

它读取的是导出的 lc_*.csv，不访问网络、不包含任何在线表 ID，也不发布页面。
还原结果可以写到独立的预览目录，避免覆盖 assets/data.js。
"""

from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict
from pathlib import Path
from typing import Any


def resolve_root(value: str | None) -> Path:
    if value:
        return Path(value).resolve()
    return Path(__file__).resolve().parent.parent


def load_data(root: Path) -> dict[str, Any]:
    import re

    text = (root / "assets" / "data.js").read_text(encoding="utf-8")
    match = re.match(r"^\s*window\.APP_DATA\s*=\s*(\{.*\})\s*;?\s*$", text, re.S)
    if not match:
        raise SystemExit("无法解析 assets/data.js")
    return json.loads(match.group(1))


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def int_value(value: str | None, default: int = 0) -> int:
    return int(value) if value not in (None, "") else default


def reconstruct(csv_dir: Path) -> dict[str, Any]:
    meta_rows = read_csv(csv_dir / "lc_meta.csv")
    meta_map = {row["key"]: row["value"] for row in meta_rows}
    module_order = json.loads(meta_map.get("module_order_json") or "[]")
    module_rows = sorted(read_csv(csv_dir / "lc_modules.csv"), key=lambda r: int_value(r.get("module_order")))
    category_rows = read_csv(csv_dir / "lc_categories.csv")
    path_rows = read_csv(csv_dir / "lc_paths.csv")
    cells = read_csv(csv_dir / "lc_cells_a.csv") + read_csv(csv_dir / "lc_cells_b.csv")

    categories_by_module: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in category_rows:
        categories_by_module[row["module_id"]].append(row)
    paths_by_module: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in path_rows:
        paths_by_module[row["module_id"]].append(row)

    cell_groups: dict[tuple[str, int], list[dict[str, str]]] = defaultdict(list)
    seen_columns: dict[tuple[str, int], int] = {}
    for row in cells:
        key = (row["module_id"], int(row["row"]))
        cell_groups[key].append(row)
        if row["record_kind"] == "header":
            seen_columns[key] = max(seen_columns.get(key, 0), int(row["column_index"]) + 1)

    def as_text(value: str | None) -> str:
        return "" if value is None else value

    def bool_value(value: str | None) -> bool:
        return value == "true"

    modules: list[dict[str, Any]] = []
    for module_row in module_rows:
        mid = module_row["module_id"]
        labels = json.loads(module_row["labels_json"] or "{}")
        mod_paths = sorted(paths_by_module.get(mid, []), key=lambda r: int_value(r.get("ordinal")))
        rows: list[dict[str, Any]] = []
        tables: dict[str, dict[str, Any]] = {}
        for path_row in mod_paths:
            row_num = int(path_row["row"])
            group = cell_groups.get((mid, row_num), [])
            width = seen_columns.get((mid, row_num), 0)
            headers = [""] * width
            body_by_index: dict[int, list[str]] = defaultdict(list)
            for cell in group:
                col = int(cell["column_index"])
                value = as_text(cell.get("cell_value"))
                if cell["record_kind"] == "header":
                    if col >= len(headers):
                        headers.extend([""] * (col + 1 - len(headers)))
                    headers[col] = value
                elif cell["record_kind"] == "body":
                    order = int(cell["record_order"])
                    while len(body_by_index[order]) <= col:
                        body_by_index[order].append("")
                    body_by_index[order][col] = value
            body = [body_by_index[i] for i in sorted(body_by_index)]
            table_key = path_row["table_name"]
            if table_key in tables:
                raise ValueError(f"模块 {mid} 的展示路径重复引用同一张表：{table_key}")
            tables[table_key] = {
                "canonical": table_key,
                "actual": table_key,
                "headers": headers,
                "rows": body,
            }
            serial_text = as_text(path_row.get("serial"))
            rows.append(
                {
                    "row": row_num,
                    "serial": serial_text if serial_text != "" else None,
                    "path": as_text(path_row.get("path")),
                    "sourcePath": as_text(path_row.get("source_path")),
                    "secondaryPath": as_text(path_row.get("secondary_path")),
                    "secondaryUsable": bool_value(path_row.get("secondary_usable")),
                    "pathSource": as_text(path_row.get("path_source")),
                    "pathCategory": as_text(path_row.get("path_category")),
                    "table": table_key,
                    "screenshots": {
                        "A": as_text(path_row.get("screenshot_a")) or None,
                        "B": as_text(path_row.get("screenshot_b")) or None,
                    },
                    "evidence": {
                        "bbiDimension": as_text(path_row.get("bbi_dimension")),
                        "platformDimension": as_text(path_row.get("platform_dimension")),
                        "remark": as_text(path_row.get("remark")),
                    },
                    "rollback": {
                        "bbi": as_text(path_row.get("bbi_rollback")),
                        "platform": as_text(path_row.get("platform_rollback")),
                    },
                    "stats": json.loads(path_row.get("stats_json") or "{}"),
                    "merged": json.loads(path_row.get("merged_json") or "[]"),
                    "valid": True,
                    "primary": True,
                }
            )
        groups: list[dict[str, Any]] = []
        for category in sorted(categories_by_module.get(mid, []), key=lambda r: int_value(r.get("category_order"))):
            name = category["category_name"]
            groups.append(
                {
                    "name": name,
                    "count": sum(1 for row in rows if row["pathCategory"] == name),
                }
            )
        modules.append(
            {
                "id": mid,
                "title": module_row.get("title", ""),
                "shortTitle": module_row.get("short_title", ""),
                "business": module_row.get("business", ""),
                "businessName": module_row.get("business_name", ""),
                "labels": labels,
                "rows": rows,
                "pathGroups": groups,
                "tables": tables,
            }
        )

    meta = {
        "schemaVersion": meta_map.get("schema_version"),
        "generatedAt": meta_map.get("generated_at"),
        "sourceRoot": meta_map.get("source_root"),
        "moduleOrder": module_order,
        "modules": module_order,
        "moduleCount": len(modules),
        "displayedPathRows": sum(len(m["rows"]) for m in modules),
    }
    return {"meta": meta, "modules": modules, "sourceMeta": meta_map}


def write_data_js(data: dict[str, Any], output: Path) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    text = "window.APP_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
    output.write_text(text, encoding="utf-8")


def comparable(data: dict[str, Any]) -> dict[str, Any]:
    """仅比较当前导出契约携带的运行时字段。"""
    modules = []
    for module in data.get("modules", []):
        rows = [
            row
            for row in module.get("rows", [])
            if row.get("valid", True) and row.get("primary", True)
        ]
        tables = {}
        for row in rows:
            table = module["tables"][row["table"]]
            tables[row["table"]] = {"headers": table["headers"], "rows": table["rows"]}
        groups = []
        for group in module.get("pathGroups", []):
            name = group.get("name", "")
            groups.append(
                {"name": name, "count": sum(1 for row in rows if row["pathCategory"] == name)}
            )
        modules.append(
            {
                "id": module.get("id"),
                "title": module.get("title"),
                "shortTitle": module.get("shortTitle"),
                "business": module.get("business"),
                "businessName": module.get("businessName"),
                "labels": module.get("labels") or {},
                "rows": [
                    {
                        "row": row.get("row"),
                        "serial": row.get("serial"),
                        "path": row.get("path"),
                        "sourcePath": row.get("sourcePath"),
                        "secondaryPath": row.get("secondaryPath"),
                        "secondaryUsable": row.get("secondaryUsable"),
                        "pathSource": row.get("pathSource"),
                        "pathCategory": row.get("pathCategory"),
                        "table": row.get("table"),
                        "screenshots": {
                            "A": (row.get("screenshots") or {}).get("A"),
                            "B": (row.get("screenshots") or {}).get("B"),
                        },
                        "evidence": {
                            "bbiDimension": (row.get("evidence") or {}).get("bbiDimension", ""),
                            "platformDimension": (row.get("evidence") or {}).get("platformDimension", ""),
                            "remark": (row.get("evidence") or {}).get("remark", ""),
                        },
                        "rollback": {
                            "bbi": (row.get("rollback") or {}).get("bbi", ""),
                            "platform": (row.get("rollback") or {}).get("platform", ""),
                        },
                        "stats": row.get("stats") or {},
                        "merged": row.get("merged") or [],
                    }
                    for row in rows
                ],
                "pathGroups": groups,
                "tables": tables,
            }
        )
    return {
        "meta": {
            "schemaVersion": (data.get("meta") or {}).get("schemaVersion"),
            "generatedAt": (data.get("meta") or {}).get("generatedAt"),
            "moduleOrder": (data.get("meta") or {}).get("moduleOrder"),
        },
        "modules": modules,
    }


def verify_roundtrip(root: Path, csv_dir: Path) -> dict[str, Any]:
    expected = comparable(load_data(root))
    actual = comparable(reconstruct(csv_dir))
    if expected != actual:
        for index, (left, right) in enumerate(zip(expected["modules"], actual["modules"])):
            if left != right:
                raise SystemExit(f"ROUNDTRIP mismatch in module[{index}] {left.get('id')}")
        raise SystemExit("ROUNDTRIP mismatch in top-level metadata")
    return {
        "modules": len(actual["modules"]),
        "paths": sum(len(m["rows"]) for m in actual["modules"]),
        "tables": sum(len(m["tables"]) for m in actual["modules"]),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", help="LC_data_check 根目录")
    parser.add_argument("--csv-dir", help="六张 CSV 所在目录；默认 _build/online_csv")
    parser.add_argument("--out", help="还原后的 data.js 输出路径；默认 _build/online_roundtrip/data.js")
    parser.add_argument("--verify", action="store_true", help="仅与当前 data.js 比对，不写文件")
    args = parser.parse_args()
    root = resolve_root(args.root)
    csv_dir = Path(args.csv_dir).resolve() if args.csv_dir else root / "_build" / "online_csv"
    out = Path(args.out).resolve() if args.out else root / "_build" / "online_roundtrip" / "data.js"
    result = verify_roundtrip(root, csv_dir)
    print(json.dumps(result, ensure_ascii=False))
    if not args.verify:
        data = reconstruct(csv_dir)
        data.pop("sourceMeta", None)
        write_data_js(data, out)
        print(f"WROTE {out}")


if __name__ == "__main__":
    main()
