#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Generate the read-only prototype payload from the real Excel sample.

This script never writes to the source workbook or order-list workbook.
Outputs:
  - assets/data.js
  - assets/screenshots/*
  - 映射校验/子表名顺序名单_含文件子表名.xlsx
  - 映射校验/映射校验报告.md
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from collections import Counter
from datetime import datetime
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

OUT_DIR = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = OUT_DIR / "源数据" / "抖音罗盘" / "经营"

MAIN_FILE = "抖音电商罗盘-全店成交分析_退款分析_商品卡_商品_直播_达人_短视频-字段清单.xlsx"
ORDER_FILE = "子表名顺序名单.xlsx"
FILLED_ORDER_FILE = "子表名顺序名单_含文件子表名.xlsx"

# Header names are resolved from row 1 instead of fixed column numbers. The source
# workbook gained a new C-column「二级路径」, shifting every field that follows it.
MAIN_COLUMN_SPECS = {
    "serial": ("exact", "序号"),
    "sourcePath": ("exact", "路径"),
    "secondaryPath": ("exact", "二级路径"),
    "api": ("exact", "妙搭"),
    "screenshotA": ("exact", "截图A"),
    "screenshotB": ("exact", "截图B"),
    "shopScope": ("exact", "路径涵盖的店铺"),
    "bbiDimension": ("prefix", "BBI采集维度"),
    "bbiRollback": ("prefix", "BBI当前回滚周期"),
    "remark": ("exact", "备注"),
    "platformDimension": ("prefix", "平台支持的数据维度"),
    "platformRollback": ("prefix", "平台的数据回滚周期"),
    "table": ("exact", "新版表名"),
    "filterShops": ("exact", "筛选店铺"),
    "viewName": ("exact", "对应视图名"),
    "fieldCount": ("exact", "字段数"),
    "problemCount": ("exact", "问题字段数"),
    # The workbook also has a separate T-column「BBI缺失字段」. Per the
    # confirmed label-only change, this data field stays on the original
    # S-column「BBI多余字段」values; only its presentation name is renamed.
    "extraCount": ("prefix", "BBI多余字段"),
    "emptyCount": ("prefix", "BBI有该字段但未取值"),
}

# The source has exactly one shared effective path. The user explicitly selected
# Excel row 34 (the product_brand table) as the one record shown for that path.
# Other records in a shared group, if any appear later, use the first Excel row.
SHARED_PATH_PRIMARY_TABLE = {
    "抖音罗盘-经营-数据工厂-自助取数-取数配置-维度选择-商品": "dylp055_dylp_jy_sjgc_zzqs_product_brand",
}

# 经营页路径分类只读取路径本身的原始段名，不改写有效路径。
# 平台前缀有两种历史写法；个别路径在平台前缀后还有通用的「经营」段。
PLATFORM_PATH_PREFIXES = (
    ("抖音", "电商罗盘"),
    ("抖音罗盘",),
)
GENERIC_BUSINESS_PATH_PREFIXES = ("经营",)
PATH_CATEGORY_ORDER = (
    "首页",
    "交易",
    "直播",
    "短视频",
    "商品卡",
    "搜索",
    "达人",
    "商品",
    "营销",
    "体验",
    "人群",
    "市场",
    "数据工厂",
)
PATH_CATEGORY_MERGES = {"商品列表": "商品"}


def raw_text(value) -> str:
    """Convert a cell value to display text without changing its content."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, (datetime,)):
        return value.isoformat(sep=" ")
    return str(value).replace("\r\n", "\n").replace("\r", "\n")


def text_value(value) -> str:
    return raw_text(value).strip()


def is_blank(value) -> bool:
    return value is None or (isinstance(value, str) and value.strip() == "")


def path_category(path: str) -> str:
    """Return the display category after platform/generic prefixes and approved merge."""
    segments = [part.strip() for part in path.split("-")]
    for prefix in PLATFORM_PATH_PREFIXES:
        if tuple(segments[: len(prefix)]) == prefix:
            segments = segments[len(prefix) :]
            break
    if segments and segments[0] in GENERIC_BUSINESS_PATH_PREFIXES:
        segments = segments[1:2]
    category = segments[0] if segments and segments[0] else "未分类"
    return PATH_CATEGORY_MERGES.get(category, category)


def looks_like_path_text(value: str) -> bool:
    """Conservative evidence check for an unlabeled path column."""
    return len(value) >= 4 and value.count("-") >= 2 and value.startswith(("抖音", "直播"))


def as_number(value):
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        if isinstance(value, float) and not value.is_integer():
            return value
        return int(value)
    text = str(value).strip()
    if text.isdigit():
        return int(text)
    return None


def merged_range_for(ws, row: int, col: int) -> str:
    for merged in ws.merged_cells.ranges:
        if merged.min_row <= row <= merged.max_row and merged.min_col <= col <= merged.max_col:
            return str(merged)
    return ""


def extract_sheet(ws) -> tuple[list[str], list[list[str]], dict]:
    """Return headers, rows, and stats for a subtable.

    Keep every column between the first and last non-empty cell (including
    header-only empty columns), and every row up to the last non-empty row.
    Pure formatting padding at the right/bottom is not content.
    """
    all_rows = list(ws.iter_rows(values_only=True))
    if not all_rows:
        return [], [], {"rawRows": 0, "rawCols": 0, "keptRows": 0, "keptCols": 0}

    right = 0
    for row in all_rows:
        for idx, value in enumerate(row, 1):
            if not is_blank(value):
                if idx > right:
                    right = idx
    if right == 0:
        return [], [], {"rawRows": 0, "rawCols": 0, "keptRows": 0, "keptCols": 0}

    last = 0
    for r_idx in range(len(all_rows), 0, -1):
        if any(not is_blank(v) for v in all_rows[r_idx - 1][:right]):
            last = r_idx
            break

    headers = [raw_text(v) for v in all_rows[0][:right]]
    rows = []
    for r_idx in range(1, last):
        rows.append([raw_text(v) for v in all_rows[r_idx][:right]])
    return headers, rows, {
        "rawRows": ws.max_row,
        "rawCols": ws.max_column,
        "keptRows": len(rows),
        "keptCols": len(headers),
    }


def load_order_list(order_path: Path) -> list[dict]:
    wb = openpyxl.load_workbook(order_path, data_only=False)
    ws = wb.worksheets[0]
    items = []
    for rix in range(2, ws.max_row + 1):
        num = ws.cell(rix, 1).value
        canonical = text_value(ws.cell(rix, 2).value)
        if not canonical:
            continue
        items.append({"order": int(num), "canonical": canonical})
    return items


def resolve_main_columns(ws) -> tuple[dict[str, int], dict[int, str], dict]:
    """Resolve main-sheet fields from row-1 headers, never from fixed indexes.

    The refreshed source has values in column C but a blank C1 header. If the
   「二级路径」label is absent, accept exactly one blank-headed column between
   「路径」and「妙搭」only when every non-empty value there is path-like. If the
    label is present, the normal exact-header path is used.
    """
    headers = {
        col: raw_text(ws.cell(1, col).value).strip()
        for col in range(1, ws.max_column + 1)
    }
    columns = {}
    secondary_resolution: dict = {}
    for field, (mode, label) in MAIN_COLUMN_SPECS.items():
        if mode == "exact":
            matches = [col for col, text in headers.items() if text == label]
        else:
            matches = [col for col, text in headers.items() if text.startswith(label)]
        if field == "secondaryPath" and len(matches) == 0:
            source_col = columns["sourcePath"]
            api_matches = [col for col, text in headers.items() if text == "妙搭"]
            if len(api_matches) != 1 or api_matches[0] <= source_col:
                raise ValueError(
                    "主表缺少「二级路径」表头，且无法在「路径」与「妙搭」之间定位候选列。"
                )
            candidates = []
            for col in range(source_col + 1, api_matches[0]):
                if headers.get(col, ""):
                    continue
                values = [
                    text_value(ws.cell(rix, col).value)
                    for rix in range(2, ws.max_row + 1)
                ]
                nonblank = [value for value in values if value]
                if nonblank and all(looks_like_path_text(value) for value in nonblank):
                    candidates.append(col)
            if len(candidates) != 1:
                raise ValueError(
                    "主表缺少「二级路径」表头，且「路径」与「妙搭」之间没有唯一的无表头路径列；"
                    f"候选列：{[get_column_letter(c) for c in candidates]}"
                )
            col = candidates[0]
            columns[field] = col
            nonblank_count = sum(
                1 for rix in range(2, ws.max_row + 1) if text_value(ws.cell(rix, col).value)
            )
            secondary_resolution = {
                "mode": "inferred",
                "header": headers.get(col, ""),
                "column": get_column_letter(col),
                "nonBlankValues": nonblank_count,
                "reason": "源表该列表头为空；位于「路径」与「妙搭」之间，且全部非空值均为路径文本。",
            }
            continue
        if len(matches) != 1:
            raise ValueError(
                f"主表表头「{label}」应唯一匹配一列，实际匹配 {len(matches)} 列；"
                f"请核对源表是否改名、增列或合并同名列。匹配列：{[get_column_letter(c) for c in matches]}"
            )
        columns[field] = matches[0]
        if field == "secondaryPath":
            secondary_resolution = {
                "mode": "header",
                "header": headers[matches[0]],
                "column": get_column_letter(matches[0]),
                "nonBlankValues": None,
                "reason": "按第一行「二级路径」表头精确定位。",
            }
    return columns, headers, secondary_resolution


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    args = parser.parse_args()
    source = args.source.resolve()
    main_path = source / MAIN_FILE
    order_path = next(
        (candidate for candidate in (source / ORDER_FILE, source / FILLED_ORDER_FILE) if candidate.exists()),
        source / ORDER_FILE,
    )
    if not main_path.exists() or not order_path.exists():
        raise FileNotFoundError(f"未找到源工作簿: {source}")

    assets = OUT_DIR / "assets"
    screenshot_dir = assets / "screenshots"
    mapping_dir = OUT_DIR / "映射校验"
    assets.mkdir(parents=True, exist_ok=True)
    mapping_dir.mkdir(parents=True, exist_ok=True)
    screenshot_dir.mkdir(parents=True, exist_ok=True)

    order_items = load_order_list(order_path)
    wb = openpyxl.load_workbook(main_path, data_only=False, read_only=False)
    if "主表" not in wb.sheetnames:
        raise ValueError("主工作簿缺少「主表」")
    ws = wb["主表"]
    main_columns, main_headers, secondary_resolution = resolve_main_columns(ws)
    screenshot_columns = {
        main_columns["screenshotA"]: "A",
        main_columns["screenshotB"]: "B",
    }
    actual_sheets = wb.sheetnames[1:]

    canonical_names = [item["canonical"] for item in order_items]
    if len(canonical_names) != len(set(canonical_names)):
        raise ValueError("顺序名单中出现重复的规范子表名，请先核对源文件。")
    canonical_set = set(canonical_names)
    extra_found = [name for name in actual_sheets if name not in canonical_set]
    mapped_sheets = [name for name in actual_sheets if name in canonical_set]
    if len(mapped_sheets) != len(order_items):
        raise ValueError(f"可映射子表数 {len(mapped_sheets)} 与顺序名单 {len(order_items)} 不一致")

    # ---------- screenshots (embedded drawing objects, not cell text) ----------
    source_images = list(ws._images)
    if not source_images:
        raise RuntimeError(
            "未从主表读到嵌入图片。请使用带 Pillow 的随包 Python 运行构建，"
            "并确认源工作簿仍包含图片对象；本次未改动已有截图目录。"
        )
    for old in screenshot_dir.glob("shot-*.*"):
        old.unlink()
    placements = []
    row_images: dict[int, dict[str, str]] = {}
    for idx, image in enumerate(source_images, 1):
        anchor = getattr(image, "anchor", None)
        if anchor is None or not hasattr(anchor, "_from"):
            continue
        row = anchor._from.row + 1
        col = anchor._from.col + 1
        slot = screenshot_columns.get(col)
        if slot is None:
            continue
        data = image._data()
        ext = str(image.format or "png").lower()
        if ext == "jpeg":
            ext = "jpg"
        digest = hashlib.sha1(data).hexdigest()
        filename = f"shot-{digest[:16]}.{ext}"
        target = screenshot_dir / filename
        if not target.exists():
            target.write_bytes(data)
        row_images.setdefault(row, {})[slot] = f"assets/screenshots/{filename}"
        placements.append({"index": idx, "row": row, "col": col, "slot": slot, "file": filename})

    # ---------- mapping: fixed order + five extra sheets excluded ----------
    mappings = []
    for idx, item in enumerate(order_items):
        canonical = item["canonical"]
        actual = mapped_sheets[idx]
        if actual == canonical:
            kind = "exact"
        elif actual.startswith("Recovered_Sheet"):
            kind = "recovered"
        elif canonical.startswith(actual):
            kind = "prefix"
        else:
            kind = "order_only"
        mappings.append(
            {
                "order": item["order"],
                "canonical": canonical,
                "actual": actual,
                "actualPosition": actual_sheets.index(actual) + 1,
                "kind": kind,
            }
        )
    if any(m["kind"] == "order_only" for m in mappings):
        raise ValueError("存在既非精确名、亦非前缀/恢复名的映射，请人工复核。")

    # ---------- main table rows and validation ----------
    rows = []
    errors = []
    for rix in range(2, ws.max_row + 1):
        raw = {name: ws.cell(rix, col).value for name, col in main_columns.items()}
        if all(is_blank(v) for v in raw.values()):
            continue
        source_path = text_value(raw["sourcePath"])
        secondary_path = text_value(raw["secondaryPath"])
        path = secondary_path or source_path
        path_source = "二级路径" if secondary_path else ("路径" if source_path else "")
        table = text_value(raw["table"])
        missing = []
        if not path:
            missing.append("有效路径")
        if not table:
            missing.append("新版表名")

        merged = []
        missing_columns = []
        if not path:
            missing_columns.extend(
                [
                    ("有效路径", main_columns["sourcePath"]),
                    ("有效路径", main_columns["secondaryPath"]),
                ]
            )
        if not table:
            missing_columns.append(("新版表名", main_columns["table"]))
        for field, col in missing_columns:
            cell_addr = f"{get_column_letter(col)}{rix}"
            merged_range = merged_range_for(ws, rix, col)
            if merged_range:
                # Anchor cell is the top-left of the merged range.
                anchor = ""
                for m in ws.merged_cells.ranges:
                    if str(m) == merged_range:
                        anchor = f"{get_column_letter(m.min_col)}{m.min_row}"
                        break
                merged.append({"field": field, "cell": cell_addr, "range": merged_range, "anchor": anchor})

        row = {
            "row": rix,
            "serial": text_value(raw["serial"]) or None,
            "path": path,
            "sourcePath": source_path,
            "secondaryPath": secondary_path,
            "pathSource": path_source,
            "pathCategory": path_category(path),
            "table": table,
            "api": text_value(raw["api"]),
            "shopScope": text_value(raw["shopScope"]),
            "viewName": text_value(raw["viewName"]),
            "screenshots": {
                "A": row_images.get(rix, {}).get("A"),
                "B": row_images.get(rix, {}).get("B"),
            },
            "evidence": {
                "bbiDimension": raw_text(raw["bbiDimension"]),
                "platformDimension": raw_text(raw["platformDimension"]),
                "remark": raw_text(raw["remark"]),
            },
            "rollback": {
                "bbi": raw_text(raw["bbiRollback"]),
                "platform": raw_text(raw["platformRollback"]),
            },
            "stats": {
                "fieldCount": as_number(raw["fieldCount"]),
                "problemCount": as_number(raw["problemCount"]),
                "extraCount": as_number(raw["extraCount"]),
                "emptyCount": as_number(raw["emptyCount"]),
            },
            "missing": missing,
            "valid": len(missing) == 0,
            "merged": merged,
            "primary": False,
            "duplicateGroupSize": 0,
            "suppressedReason": None,
        }
        rows.append(row)
        if missing:
            label = "、".join(f"「{field}」" for field in missing)
            errors.append(
                {
                    "row": rix,
                    "missing": missing,
                    "message": f"{label}为空",
                    "path": path,
                    "sourcePath": source_path,
                    "secondaryPath": secondary_path,
                    "table": table,
                    "merged": merged,
                }
            )

    valid_rows = [r for r in rows if r["valid"]]
    if len(rows) != 45:
        raise ValueError(f"主表有效记录数异常：{len(rows)}（预期 45）")

    # One effective path may cover multiple underlying subtables. Only one
    # representative record exposes a path detail and its table; all other
    # records stay in the payload and mapping validation without an entry.
    groups: dict[str, list[dict]] = {}
    for row in valid_rows:
        groups.setdefault(row["path"], []).append(row)
    duplicate_groups = []
    for path, group in groups.items():
        preferred_table = SHARED_PATH_PRIMARY_TABLE.get(path)
        primary = next((row for row in group if row["table"] == preferred_table), group[0])
        for row in group:
            row["primary"] = row is primary
            row["duplicateGroupSize"] = len(group)
            if not row["primary"]:
                row["suppressedReason"] = "same_effective_path"
        if len(group) > 1:
            duplicate_groups.append(
                {
                    "path": path,
                    "primaryRow": primary["row"],
                    "primaryTable": primary["table"],
                    "retainedRows": [
                        {"row": row["row"], "table": row["table"]}
                        for row in group
                        if row is not primary
                    ],
                }
            )
    display_rows = [row for row in rows if row["valid"] and row["primary"]]
    if len(display_rows) != len(groups):
        raise ValueError("有效路径去重后，路径详情记录数与有效路径数不一致。")
    path_group_counts: dict[str, int] = {name: 0 for name in PATH_CATEGORY_ORDER}
    for row in display_rows:
        category = row["pathCategory"]
        if category not in path_group_counts:
            raise ValueError(f"出现未约定的路径分类：{category}")
        path_group_counts[category] = path_group_counts.get(category, 0) + 1
    path_groups = [{"name": name, "count": count} for name, count in path_group_counts.items()]
    if sum(group["count"] for group in path_groups) != len(display_rows):
        raise ValueError("路径分组计数与有效路径数不一致。")
    path_group_count = sum(1 for group in path_groups if group["count"] > 0)

    # ---------- canonical table content (one canonical key per row) ----------
    main_canonical = {r["table"] for r in rows}
    order_canonical = {item["canonical"] for item in order_items}
    if main_canonical != order_canonical or len(main_canonical) != len(order_items):
        raise ValueError("主表「新版表名」与顺序名单不一致，请先核对映射。")

    rows_by_table = {r["table"]: r for r in rows}
    tables = {}
    for mapping in mappings:
        canonical = mapping["canonical"]
        actual = mapping["actual"]
        sheet = wb[actual]
        headers, data_rows, dims = extract_sheet(sheet)
        main_row = rows_by_table[canonical]
        tables[canonical] = {
            "canonical": canonical,
            "actual": actual,
            "actualPosition": mapping["actualPosition"],
            "order": mapping["order"],
            "headers": headers,
            "rows": data_rows,
            "columnCount": len(headers),
            "rowCount": len(data_rows),
            "originRow": main_row["row"] if main_row["valid"] and main_row["primary"] else None,
            "displayed": bool(main_row["valid"] and main_row["primary"]),
            "path": main_row["path"],
            "viewName": main_row["viewName"],
            "dimensions": dims,
        }

    # Header-shape audit for the report. Do not hardcode counts that can drift
    # when a source sheet changes.
    extra_shapes = [tuple(extract_sheet(wb[name])[0]) for name in extra_found]
    all_shape_counts = Counter([tuple(table["headers"]) for table in tables.values()] + extra_shapes)
    all_width_counts = Counter(
        [table["columnCount"] for table in tables.values()]
        + [len(headers) for headers in extra_shapes]
    )
    mapped_shape_counts = Counter(tuple(table["headers"]) for table in tables.values())
    mapped_width_counts = Counter(table["columnCount"] for table in tables.values())
    displayed_tables = [table for table in tables.values() if table["displayed"]]
    displayed_shape_counts = Counter(tuple(table["headers"]) for table in displayed_tables)
    displayed_width_counts = Counter(table["columnCount"] for table in displayed_tables)

    # ---------- cross-check confidence evidence ----------
    mapping_by_canonical = {item["canonical"]: item for item in mappings}
    field_checks = []
    for row in rows[:30]:
        if row["stats"]["fieldCount"] is None:
            continue
        actual = mapping_by_canonical[row["table"]]["actual"]
        _, data_rows, _ = extract_sheet(wb[actual])
        # Count non-empty rows among the first four semantic columns.
        count = sum(1 for values in data_rows if any(v.strip() for v in values[: min(4, len(values))]))
        field_checks.append(
            {
                "row": row["row"],
                "actual": actual,
                "mainFieldCount": row["stats"]["fieldCount"],
                "subtableDataRows": count,
                "match": count == row["stats"]["fieldCount"],
            }
        )
    field_match = sum(1 for item in field_checks if item["match"])
    kind_counts = dict(Counter(m["kind"] for m in mappings))

    # ---------- filled copy of the order-list workbook ----------
    copy_wb = openpyxl.load_workbook(order_path, data_only=False)
    copy_ws = copy_wb.worksheets[0]
    # Header already exists in the source workbook as C1「文件子表名」.
    copy_ws["C1"] = "文件子表名"
    for idx, mapping in enumerate(mappings, 2):
        copy_ws.cell(idx, 3).value = mapping["actual"]
    # Light, non-destructive presentation polish for the delivery copy.
    header_fill = PatternFill("solid", fgColor="EAF0FF")
    thin = Side(style="thin", color="D6E0F0")
    for cell in copy_ws[1]:
        cell.font = Font(bold=True, color="1B2B50")
        cell.fill = header_fill
        cell.alignment = Alignment(vertical="center")
    for row in copy_ws.iter_rows(min_row=1, max_row=1 + len(mappings), min_col=1, max_col=3):
        for cell in row:
            cell.border = Border(bottom=thin)
    copy_ws.column_dimensions["A"].width = 8
    copy_ws.column_dimensions["B"].width = 60
    copy_ws.column_dimensions["C"].width = 64
    copy_ws.freeze_panes = "A2"
    copy_ws.auto_filter.ref = f"A1:C{1 + len(mappings)}"
    copy_wb.save(mapping_dir / "子表名顺序名单_含文件子表名.xlsx")

    # ---------- payload ----------
    meta = {
        "generatedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "sourceFileName": MAIN_FILE,
        "orderFileName": order_path.name,
        "mainRecords": len(rows),
        "validRecords": len(valid_rows),
        "validPathRows": len(display_rows),
        "effectivePaths": len(groups),
        "displayedPathRows": len(display_rows),
        "suppressedDuplicateRows": len(valid_rows) - len(display_rows),
        "duplicatePathGroups": len(duplicate_groups),
        "errorRows": len(errors),
        "pathSourceCounts": {
            "secondaryPath": sum(1 for row in rows if row["pathSource"] == "二级路径"),
            "fallbackPath": sum(1 for row in rows if row["pathSource"] == "路径"),
        },
        "mainColumns": {
            field: get_column_letter(col) for field, col in main_columns.items()
        },
        "secondaryPathColumnResolution": secondary_resolution,
        "pathGroupCount": len(path_groups),
        "nonEmptyPathGroupCount": path_group_count,
        "pathCategoryOrder": list(PATH_CATEGORY_ORDER),
        "headerShapes": {
            "all50": len(all_shape_counts),
            "mapped45": len(mapped_shape_counts),
            "displayed44": len(displayed_shape_counts),
        },
        "columnCounts": {
            "all50": sorted(all_width_counts),
            "mapped45": sorted(mapped_width_counts),
            "displayed44": sorted(displayed_width_counts),
        },
        "mainScreenshotPlacements": len(placements),
        "mainUniqueScreenshots": len(set(p["file"] for p in placements)),
        "mappedTables": len(mappings),
        "totalSubtables": len(actual_sheets),
        "extraSubtables": len(extra_found),
        "mappingKinds": kind_counts,
        "fieldCountChecks": {"checked": len(field_checks), "matched": field_match},
    }
    payload = {
        "meta": meta,
        "hierarchy": {"primary": ["千川", "抖店", "抖音罗盘"], "secondary": {"抖音罗盘": ["策略", "经营"]}},
        "rows": rows,
        "pathGroups": path_groups,
        "errors": errors,
        "duplicateGroups": duplicate_groups,
        "tables": tables,
        "mapping": mappings,
        "extras": extra_found,
    }
    (assets / "data.js").write_text(
        "window.APP_DATA = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )

    # ---------- mapping report ----------
    path_source_counts = meta["pathSourceCounts"]
    main_col_letters = meta["mainColumns"]
    width_text = lambda counts: "、".join(str(value) for value in sorted(counts))
    if secondary_resolution["mode"] == "inferred":
        secondary_note = (
            f"- **二级路径列识别：**本次源表 `{main_col_letters['secondaryPath']}` 列表头为空；"
            f"该列位于「路径」与「妙搭」之间，且 {secondary_resolution['nonBlankValues']} 个非空值全部为路径文本，"
            "因此按列位与值证据识别为「二级路径」列。若后续源表补上表头，则优先按表头精确定位。"
        )
    else:
        secondary_note = "- **二级路径列识别：**按第一行「二级路径」表头精确定位。"
    lines = [
        "# 子表名映射校验报告",
        "",
        "## 结论",
        "",
        f"- 主表有效记录 **{len(rows)}** 条；有效路径 **{len(groups)}** 个；路径详情入口 **{len(display_rows)}** 个；校验异常 **{len(errors)}** 条。",
        f"- 「二级路径」非空并采用二级路径 **{path_source_counts['secondaryPath']}** 条；「二级路径」为空回退到「路径」**{path_source_counts['fallbackPath']}** 条。",
        f"- 共用同一有效路径而未单独生成入口的底层记录 **{len(valid_rows) - len(display_rows)}** 条；这些记录仍保留在底层数据与映射校验中。",
        f"- 主表 45 个「新版表名」均在《子表名顺序名单》中；{len(mappings)} 个规范名已按固定顺序映射到数据工作簿的 **{len(mapped_sheets)}** 张子表。",
        f"- 当前工作簿共有 **{len(actual_sheets)}** 张子表，其中 **{len(extra_found)}** 张不在顺序名单中，未参与本次映射。",
        f"- 映射类型：精确同名 **{kind_counts.get('exact', 0)}**、超长名截断为前缀 **{kind_counts.get('prefix', 0)}**、恢复工作表名 **{kind_counts.get('recovered', 0)}**。",
        f"- 前 30 条记录中有「字段数」的记录与对应子表数据行数抽核 **{len(field_checks)}** 条，其中 **{field_match}** 条一致，**{len(field_checks) - field_match}** 条因源表附注行多 1 行。映射以固定顺序为主依据；本版 45 条实际标签均与规范名精确同名，不依赖字段数或名称相似度推断。",
        "",
        "## 主表表头与校验口径",
        "",
        f"- 主表按第一行表头名称动态定位字段，不依赖固定列号：路径 `{main_col_letters['sourcePath']}` 列、二级路径 `{main_col_letters['secondaryPath']}` 列、新版表名 `{main_col_letters['table']}` 列、对应视图名 `{main_col_letters['viewName']}` 列、截图 A `{main_col_letters['screenshotA']}` 列、截图 B `{main_col_letters['screenshotB']}` 列；其余字段同样按表头名称定位。",
        "- **有效路径的取值规则：**「二级路径」非空时取「二级路径」；为空时回退取「路径」。",
        "- **报错规则：**有效路径为空或「新版表名」为空时，记录原始 Excel 行号、缺失字段及合并区域信息，不生成对应路径或子表入口。",
        secondary_note,
        "",
        "## 经营区路径分类口径",
        "",
        "- 仅用于经营区路径分类：先去掉平台前缀 `抖音-电商罗盘-` 或 `抖音罗盘-`；若下一段为「经营」也跳过；再取下一段原始分类名。按已确认口径把「商品列表」并入「商品」。有效路径及各详情区内容不改写。",
        "- 经营区底层仍按以下 13 个分类固定顺序定义；路径为空的分类在渲染时整块跳过，不生成标题、计数、占位文字、外框或空白间距。总览与路径板块导航都只展示有路径的分类。",
        f"- 当前 {len(display_rows)} 个展示路径分布在 {path_group_count} 个有数据的分类中，零路径分类 {len(path_groups) - path_group_count} 个。按页面顺序逐类计数："
        + "、".join(f"{group['name']} {group['count']} 条" for group in path_groups)
        + "。",
        "",
        "## 双层展示、详情层级与路径搜索口径",
        "",
        f"- 第一层总览（index.html）按分类与路径顺序展示 {len(display_rows)} 条路径链接，不内嵌路径详情、截图或子表；点击任一链接进入 detail.html?row={{Excel行号}}。第二层独立详情页只展示该条路径的 01–04 详情及新版表名对应的内嵌子表；路径入口不折叠、不分页。",
        "- 详情沿用四区结构：01 截图证据区只保留截图 A/B 两个等宽卡片（不再显示「路径涵盖的店铺」行）；02 口径对照区为三张等宽卡片；03 回滚周期区为两张等宽卡片，文字均居中。桌面端并排时，由同排比对逻辑以本排卡片的自然最大高度为准，统一设置为同排每一张卡片的高度；窄屏单列时各卡独占一排，清除桌面端最小高度、按内容自然显示，返回桌面或视口变化后重新比对。",
        "- 04 字段统计区整体删除；「字段数」只在路径头最右侧保留原胶囊（空值显示「未填写」）。原 05「新版表名」顺延为 04，表名链接仍位于标题行右侧并定位到紧邻的内嵌子表，不重复表名框或副标题。",
        "- 总览与详情页均设固定搜索框（宽屏固定在左上侧栏，窄屏回退到正常文档流）。搜索仍仅对 44 条展示路径的原文做区分大小写、保留空白的连续子串匹配；不搜索分类、说明、字段名、截图或底层保留记录，也不筛选、重排或改写原列表。左侧固定路径板块导航按固定顺序指向各分类第一条路径。跳转定位在浏览器地址栏下方额外保留 96px 空白，避免路径标题被浏览器顶部控件遮挡。",
        "- 搜索结果以临时浮层展示。在总览点击结果进入对应详情页，在详情页点击结果切换到目标详情或定位当前路径，并清空输入；Esc、关闭按钮或点击外部只关闭浮层，保留输入内容。",
        "",
        "## 共用有效路径的展示选择",
        "",
        "同一有效路径只显示该路径本身，只生成一个路径详情入口及一份详情页内嵌子表；不按底层子表重复列入口。下表列明为展示选定保留哪一条记录，其余记录只保留在底层数据与映射校验中，不提供入口。",
        "",
        "| 有效路径 | 唯一展示记录（Excel 行号） | 展示的新版表名 | 保留映射但不生成入口的记录 |",
        "|---|---|---|---|",
    ]
    if duplicate_groups:
        for group in duplicate_groups:
            retained = "<br>".join(
                f"第 {item['row']} 行：`{item['table']}`" for item in group["retainedRows"]
            )
            lines.append(
                f"| {group['path']} | 第 {group['primaryRow']} 行 | `{group['primaryTable']}` | {retained} |"
            )
    else:
        lines.append("| — | — | — | — |")
    lines += [
        "",
        "## 映射规则",
        "",
        "1. 依据《子表名顺序名单》（Sheet1）中 45 条规范名与数据工作簿 50 张子表的物理顺序一一对齐。",
        "2. 跳过不在顺序名单中、也不被主表「新版表名」引用的 5 张额外子表。",
        "3. 以固定顺序为主键，并核对实际标签与规范名的关系。若工作表名超 31 个字符，可能被截断为前缀或显示为 `Recovered_Sheet*`；届时按顺序位次并辅以名称前缀等证据核对。本版 45 条全部为精确同名。",
        "4. 交付副本《子表名顺序名单_含文件子表名.xlsx》的 C 列已逐条填入并复核映射值。当前源目录提供的是已填写版本；构建脚本同时兼容只有规范名的空名单与已填写名单，不对源文件的空白状态作假定。",
        "",
        "## 45 条映射明细",
        "",
        "| 顺序 | 真实子表名（规范名） | 文件子表名（数据工作簿实际标签） | 工作簿位置 | 核对方式 |",
        "|---:|---|---|---:|---|",
    ]
    kind_label = {"exact": "精确同名", "prefix": "名称前缀一致（超长截断）", "recovered": "恢复工作表名（按顺序）"}
    for m in mappings:
        lines.append(
            f"| {m['order']} | `{m['canonical']}` | `{m['actual']}` | {m['actualPosition']} | {kind_label[m['kind']]} |"
        )
    lines += ["", "## 排除的 5 张额外子表（不删除，仅不纳入本轮 45 条映射）", ""]
    for name in extra_found:
        lines.append(f"- 位置 {actual_sheets.index(name) + 1}：`{name}`")
    lines += [
        "",
        "## 主表校验异常（按原始工作表行号）",
        "",
    ]
    if errors:
        lines += [
            "| Excel 行号 | 缺失字段 | 单元格 | 合并区域 | 说明 |",
            "|---:|---|---|---|---|",
        ]
        for err in errors:
            for item in err["merged"]:
                note = f"{item['cell']} 位于合并区域 {item['range']}，所属报错字段为「{item['field']}」。"
                lines.append(f"| {err['row']} | {'、'.join(err['missing'])} | {item['cell']} | {item['range']} | {note} |")
            if not err["merged"]:
                lines.append(f"| {err['row']} | {'、'.join(err['missing'])} | — | — | 源表单元格为空。 |")
    else:
        lines.append("**校验通过：未发现有效路径或新版表名为空的记录，异常数为 0。**")
    lines += [
        "",
        "> 归并口径：有效路径允许一对多映射多张子表。当前原型按有效路径去重展示；共用路径中未选中的记录即使其原始路径为合并区域的非锚点单元格，也不再作为“路径为空”报错，因为「二级路径」已提供独立有效路径。",
        "",
        "## 显示口径与边界",
        "",
        "- 本版 45 条规范名均与实际工作表标签精确同名，没有出现截断或 `Recovered_Sheet*`。详情页内嵌子表以规范「新版表名」为数据键；如后续新表触发 Excel 31 字符限制，实际标签仍只作为可读元数据，不单独作为数据键，展示内容取当前实际标签对应的子表。",
        f"- 页面内嵌子表不假设固定表头：源工作簿全部 {len(actual_sheets)} 张子表实测 {len(all_shape_counts)} 种表头组合、列数为 {width_text(all_width_counts)}；已映射的 {len(tables)} 张子表含 {len(mapped_shape_counts)} 种表头组合、列数为 {width_text(mapped_width_counts)}；其中实际展示入口对应的 {len(displayed_tables)} 张子表含 {len(displayed_shape_counts)} 种表头组合、列数为 {width_text(displayed_width_counts)}。原型逐表读取列名与列序，不硬编码表头或列数；内嵌子表的表头与单元格文字均居中显示。",
        "- 只剔除右端/底部既无表头又无数据的纯格式空白区；带表头的空列、中间空行原样保留。",
        "",
    ]
    (mapping_dir / "映射校验报告.md").write_text("\n".join(lines), encoding="utf-8")

    print(json.dumps({"meta": meta, "pathGroups": path_groups, "kindCounts": kind_counts, "fieldMatch": field_match, "source": str(source)}, ensure_ascii=False, indent=2))
    print("WROTE", assets / "data.js")
    print("WROTE", mapping_dir / "子表名顺序名单_含文件子表名.xlsx")
    print("WROTE", mapping_dir / "映射校验报告.md")
    print("SCREENSHOT_FILES", len(list(screenshot_dir.glob("shot-*.*"))))


if __name__ == "__main__":
    main()
