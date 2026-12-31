#!/usr/bin/env python3
"""把 assets/data.js 导出为可导入 WorkBuddy 在线表格的六张归一化 CSV。

设计原则：
1. 只导出页面实际展示的路径（valid && primary），不导出源元数据与敏感字段；
2. lc_cells_a + lc_cells_b 合计覆盖每个表头格和正文格，空字符串也保留；
3. 单表不超过 10,000 条；当前 13,942 条固定拆为 10,000 + 3,942；
4. 输出必须是 UTF-8、无 BOM、行列顺序稳定，便于导入后逐字段读回核对。
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path
from typing import Any


SPLIT_AT = 10_000
CSV_NAMES = (
    "lc_meta.csv",
    "lc_modules.csv",
    "lc_categories.csv",
    "lc_paths.csv",
    "lc_cells_a.csv",
    "lc_cells_b.csv",
)


def resolve_root(value: str | None) -> Path:
    if value:
        return Path(value).resolve()
    return Path(__file__).resolve().parent.parent


def load_data(root: Path) -> dict[str, Any]:
    text = (root / "assets" / "data.js").read_text(encoding="utf-8")
    match = re.match(r"^\s*window\.APP_DATA\s*=\s*(\{.*\})\s*;?\s*$", text, re.S)
    if not match:
        raise SystemExit("无法解析 assets/data.js：文件应形如 window.APP_DATA = {...};")
    return json.loads(match.group(1))


def displayed_rows(module: dict[str, Any]) -> list[dict[str, Any]]:
    return [row for row in module.get("rows", []) if row.get("valid") and row.get("primary")]


def json_text(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def write_csv(path: Path, headers: list[str], rows: list[dict[str, Any]]) -> int:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=headers,
            extrasaction="raise",
            lineterminator="\n",
            quoting=csv.QUOTE_MINIMAL,
        )
        writer.writeheader()
        writer.writerows(rows)
    return len(rows)


def project(data: dict[str, Any]) -> dict[str, Any]:
    """六张 CSV 能无损还原的前端运行时字段（不含审计元数据）。"""
    modules: list[dict[str, Any]] = []
    for module in data.get("modules", []):
        rows: list[dict[str, Any]] = []
        tables: dict[str, dict[str, Any]] = {}
        for row in displayed_rows(module):
            rows.append(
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
                        "bbiDimension": (row.get("evidence") or {}).get("bbiDimension"),
                        "platformDimension": (row.get("evidence") or {}).get("platformDimension"),
                        "remark": (row.get("evidence") or {}).get("remark"),
                    },
                    "rollback": {
                        "bbi": (row.get("rollback") or {}).get("bbi"),
                        "platform": (row.get("rollback") or {}).get("platform"),
                    },
                    "stats": row.get("stats"),
                    "merged": row.get("merged") or [],
                    "valid": True,
                    "primary": True,
                }
            )
            table = (module.get("tables") or {})[row["table"]]
            tables[row["table"]] = {"headers": table["headers"], "rows": table["rows"]}
        labels = module.get("labels") or {}
        groups = []
        for group in module.get("pathGroups", []):
            name = group.get("name", "")
            groups.append(
                {
                    "name": name,
                    "count": sum(1 for row in rows if row["pathCategory"] == name),
                }
            )
        modules.append(
            {
                "id": module.get("id"),
                "title": module.get("title"),
                "shortTitle": module.get("shortTitle"),
                "business": module.get("business"),
                "businessName": module.get("businessName"),
                "labels": labels,
                "rows": rows,
                "pathGroups": groups,
                "tables": tables,
            }
        )
    return {
        "meta": {
            "schemaVersion": (data.get("meta") or {}).get("schemaVersion"),
            "generatedAt": (data.get("meta") or {}).get("generatedAt"),
            "moduleOrder": (data.get("meta") or {}).get("moduleOrder") or [m.get("id") for m in modules],
        },
        "modules": modules,
    }


def export(root: Path, out_dir: Path) -> dict[str, int]:
    data = load_data(root)
    out_dir.mkdir(parents=True, exist_ok=True)
    # 清理旧输出，避免上次的多余分片混入下一次导入。
    for old in out_dir.glob("lc_*.csv"):
        old.unlink()

    modules = data.get("modules", [])
    module_order = (data.get("meta") or {}).get("moduleOrder") or [m["id"] for m in modules]
    ordered_modules = sorted(
        modules,
        key=lambda m: module_order.index(m["id"]) if m["id"] in module_order else len(module_order),
    )

    meta_rows: list[dict[str, Any]] = []
    module_rows: list[dict[str, Any]] = []
    category_rows: list[dict[str, Any]] = []
    path_rows: list[dict[str, Any]] = []
    cell_records: list[dict[str, Any]] = []
    stats: Counter[str] = Counter()

    for module in ordered_modules:
        mid = module["id"]
        rows = displayed_rows(module)
        module_rows.append(
            {
                "module_id": mid,
                "module_order": module_order.index(mid) if mid in module_order else len(module_rows),
                "title": module.get("title", ""),
                "short_title": module.get("shortTitle", ""),
                "business": module.get("business", ""),
                "business_name": module.get("businessName", ""),
                "labels_json": json_text(module.get("labels") or {}),
            }
        )
        for order, group in enumerate(module.get("pathGroups") or []):
            name = group.get("name", "")
            category_rows.append(
                {
                    "module_id": mid,
                    "category_order": order,
                    "category_name": name,
                    "declared_count": group.get("count", 0),
                }
            )
        for ordinal, row in enumerate(rows):
            table_key = row["table"]
            table = module["tables"][table_key]
            headers = table.get("headers") or []
            body = table.get("rows") or []
            path_rows.append(
                {
                    "module_id": mid,
                    "row": row.get("row"),
                    "ordinal": ordinal,
                    "serial": "" if row.get("serial") is None else row.get("serial"),
                    "path": row.get("path", ""),
                    "source_path": row.get("sourcePath", ""),
                    "secondary_path": row.get("secondaryPath", ""),
                    "secondary_usable": "true" if row.get("secondaryUsable") else "false",
                    "path_source": row.get("pathSource", ""),
                    "path_category": row.get("pathCategory", ""),
                    "table_name": table_key,
                    "screenshot_a": (row.get("screenshots") or {}).get("A") or "",
                    "screenshot_b": (row.get("screenshots") or {}).get("B") or "",
                    "bbi_dimension": (row.get("evidence") or {}).get("bbiDimension", ""),
                    "platform_dimension": (row.get("evidence") or {}).get("platformDimension", ""),
                    "remark": (row.get("evidence") or {}).get("remark", ""),
                    "bbi_rollback": (row.get("rollback") or {}).get("bbi", ""),
                    "platform_rollback": (row.get("rollback") or {}).get("platform", ""),
                    "stats_json": json_text(row.get("stats") or {}),
                    "merged_json": json_text(row.get("merged") or []),
                }
            )
            for col, value in enumerate(headers):
                cell_records.append(
                    {
                        "module_id": mid,
                        "row": row.get("row"),
                        "record_kind": "header",
                        "record_order": 0,
                        "column_index": col,
                        "cell_value": "" if value is None else value,
                    }
                )
                stats["headers"] += 1
            for body_index, body_row in enumerate(body):
                if len(body_row) != len(headers):
                    raise SystemExit(
                        f"表格 {mid}/{row.get('row')}/{table_key} 第 {body_index + 1} 行列数与表头不一致："
                        f"{len(body_row)} != {len(headers)}"
                    )
                for col, value in enumerate(body_row):
                    cell_records.append(
                        {
                            "module_id": mid,
                            "row": row.get("row"),
                            "record_kind": "body",
                            "record_order": body_index,
                            "column_index": col,
                            "cell_value": "" if value is None else value,
                        }
                    )
                    stats["body_cells"] += 1

    if len(cell_records) > 2 * SPLIT_AT:
        raise SystemExit(
            f"当前长表记录已增至 {len(cell_records)}，超过两张在线表容量 {2 * SPLIT_AT}；"
            "请先扩展在线发布方案并同步修改说明书，脚本不会静默丢弃数据。"
        )
    cells_a = cell_records[:SPLIT_AT]
    cells_b = cell_records[SPLIT_AT:]
    total_paths = len(path_rows)
    meta_rows = [
        {"key": "schema_version", "value": (data.get("meta") or {}).get("schemaVersion", "")},
        {"key": "generated_at", "value": (data.get("meta") or {}).get("generatedAt", "")},
        {"key": "source_root", "value": (data.get("meta") or {}).get("sourceRoot", "")},
        {"key": "module_order_json", "value": json_text(module_order)},
        {"key": "displayed_path_count", "value": str(total_paths)},
        {"key": "published_table_count", "value": str(total_paths)},
        {"key": "published_cell_record_count", "value": str(len(cell_records))},
        {"key": "cells_split_at", "value": str(SPLIT_AT)},
        {"key": "cells_part_a_count", "value": str(len(cells_a))},
        {"key": "cells_part_b_count", "value": str(len(cells_b))},
    ]

    path_headers = [
        "module_id", "row", "ordinal", "serial", "path", "source_path", "secondary_path",
        "secondary_usable", "path_source", "path_category", "table_name", "screenshot_a",
        "screenshot_b", "bbi_dimension", "platform_dimension", "remark", "bbi_rollback",
        "platform_rollback", "stats_json", "merged_json",
    ]
    cell_headers = ["module_id", "row", "record_kind", "record_order", "column_index", "cell_value"]
    write_csv(out_dir / "lc_meta.csv", ["key", "value"], meta_rows)
    write_csv(out_dir / "lc_modules.csv", ["module_id", "module_order", "title", "short_title", "business", "business_name", "labels_json"], module_rows)
    write_csv(out_dir / "lc_categories.csv", ["module_id", "category_order", "category_name", "declared_count"], category_rows)
    write_csv(out_dir / "lc_paths.csv", path_headers, path_rows)
    write_csv(out_dir / "lc_cells_a.csv", cell_headers, cells_a)
    write_csv(out_dir / "lc_cells_b.csv", cell_headers, cells_b)
    # 仅作为本地自测的便利索引，不导入平台；平台仍只认六张 CSV。
    (out_dir / "tables.json").write_text(
        json.dumps(
            {
                "lc_meta": meta_rows,
                "lc_modules": module_rows,
                "lc_categories": category_rows,
                "lc_paths": path_rows,
                "lc_cells_a": cells_a,
                "lc_cells_b": cells_b,
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    summary = {
        "modules": len(module_rows),
        "categories": len(category_rows),
        "paths": total_paths,
        "headers": stats["headers"],
        "body_rows": sum(len((module["tables"][r["table"]].get("rows") or [])) for module in ordered_modules for r in displayed_rows(module)),
        "body_cells": stats["body_cells"],
        "cells_total": len(cell_records),
        "cells_a": len(cells_a),
        "cells_b": len(cells_b),
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", help="LC_data_check 根目录")
    parser.add_argument("--out", help="输出目录；默认 _build/online_csv")
    parser.add_argument("--check", action="store_true", help="导出后运行 CSV 还原回检")
    args = parser.parse_args()
    root = resolve_root(args.root)
    out_dir = Path(args.out).resolve() if args.out else root / "_build" / "online_csv"
    summary = export(root, out_dir)
    print(json.dumps(summary, ensure_ascii=False))
    print(f"EXPORT_OK {out_dir}")
    if args.check:
        from rebuild_from_online_csv import verify_roundtrip

        result = verify_roundtrip(root, out_dir)
        print(json.dumps(result, ensure_ascii=False))
        print("ROUNDTRIP_OK")


if __name__ == "__main__":
    main()
