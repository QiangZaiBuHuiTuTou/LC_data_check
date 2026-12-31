#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the read-only prototype from all modules under 数据对比展示页面.

The builder only reads source workbooks. It never rewrites a source workbook
or an order-list workbook. Each module folder must contain one main workbook
and at least one filled 子表名顺序清单 workbook (three columns: 顺序 / 真实子表名 / 文件子表名).

Outputs:
  - assets/data.js (schemaVersion 2: window.APP_DATA.modules[])
  - assets/screenshots/* (embedded images used by the three modules)
  - 映射校验/映射校验报告.md
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import warnings
from collections import Counter
from datetime import datetime
from pathlib import Path

import openpyxl
from openpyxl.utils import get_column_letter

warnings.filterwarnings("ignore", message="Title is more than 31 characters.*")

OUT_DIR = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = OUT_DIR / "源数据" / "数据对比展示页面"
ORDER_HEADERS = ("顺序", "真实子表名", "文件子表名")
PLATFORM_PREFIX_TOKENS = {
    "抖音", "电商罗盘", "抖音电商罗盘", "抖音罗盘", "抖音电商", "抖店",
}

KNOWN_MODULES = {
    "strategy": {
        "id": "strategy",
        "folderName": "策略",
        "title": "抖音罗盘·策略",
        "shortTitle": "策略",
        "business": "compass",
        "businessName": "抖音罗盘",
        "order": 10,
        "labels": {
            "platformDimension": "平台采集维度",
            "platformRollback": "平台当前回滚周期",
            "platformSource": "来源于罗盘页面",
            "platformRollbackSource": "罗盘页面字段解释",
            "tableTitle": "新版表名",
            "compareSubtitle": "三列对照 BBI 采集维度、平台采集维度与备注，保留源表换行。",
            "rollbackSubtitle": "数仓侧当前回滚周期与平台当前回滚周期并列展示，不混用口径。",
        },
    },
    "operation": {
        "id": "operation",
        "folderName": "经营",
        "title": "抖音罗盘·经营",
        "shortTitle": "经营",
        "business": "compass",
        "businessName": "抖音罗盘",
        "order": 20,
        "labels": {
            "platformDimension": "平台支持的数据维度",
            "platformRollback": "平台的数据回滚周期",
            "platformSource": "来源于罗盘页面",
            "platformRollbackSource": "罗盘页面字段解释",
            "tableTitle": "新版表名",
            "compareSubtitle": "三列对照 BBI 采集维度、平台支持的数据维度与备注，保留源表换行。",
            "rollbackSubtitle": "数仓侧当前回滚周期与罗盘页面字段解释并列展示，不混用口径。",
        },
    },
    "doudian": {
        "id": "doudian",
        "folderName": "抖店",
        "title": "抖店",
        "shortTitle": "抖店",
        "business": "doudian",
        "businessName": "抖店",
        "order": 30,
        "labels": {
            "platformDimension": "抖店采集维度",
            "platformRollback": "抖店回滚周期",
            "platformSource": "来源于抖店页面",
            "platformRollbackSource": "抖店页面字段解释",
            "tableTitle": "数仓表名",
            "compareSubtitle": "三列对照 BBI 采集维度、抖店采集维度与备注，保留源表换行。",
            "rollbackSubtitle": "数仓侧当前回滚周期与抖店页面字段解释并列展示，不混用口径。",
        },
    },
}

# 经营页沿用已确认的 13 个分类顺序（零条目的分类也保留在数据中，由页面隐藏）。
OPERATION_CATEGORY_ORDER = (
    "首页", "交易", "直播", "短视频", "商品卡", "搜索", "达人", "商品",
    "营销", "体验", "人群", "市场", "数据工厂",
)
CATEGORY_MERGES = {"商品列表": "商品"}

# 仅经营模块有已确认的共用路径代表记录。其他模块如有共用路径，默认取首行。
SHARED_PATH_PRIMARY_TABLE = {
    "operation": {
        "抖音罗盘-经营-数据工厂-自助取数-取数配置-维度选择-商品": "dylp055_dylp_jy_sjgc_zzqs_product_brand",
    },
}

CORE_COLUMN_SPECS = {
    "serial": [("exact", "序号")],
    "sourcePath": [("exact", "路径")],
    "secondaryPath": [("exact", "二级路径")],
    "screenshotA": [("exact", "截图A")],
    "screenshotB": [("exact", "截图B")],
    "bbiDimension": [("prefix", "BBI采集维度")],
    "bbiRollback": [("prefix", "BBI当前回滚周期")],
    "remark": [("exact", "备注")],
    "table": [("exact", "新版表名"), ("exact", "数仓表名")],
}
OPTIONAL_COLUMN_SPECS = {
    "api": [("exact", "妙搭")],
    "viewName": [("exact", "对应视图名")],
    "shopScope": [("exact", "路径涵盖的店铺")],
    "filterShops": [("exact", "筛选店铺")],
    "fieldCount": [("exact", "字段数"), ("exact", "当前字段数")],
    "problemCount": [("exact", "问题字段数")],
    "diffCount": [("prefix", "BBI和罗盘取值不一致"), ("prefix", "BBI和抖店取值不一致")],
    "extraCount": [("prefix", "BBI多余字段")],
    "missingCount": [("prefix", "BBI缺失字段")],
    "emptyCount": [("prefix", "BBI有该字段但未取值")],
}


def raw_text(value) -> str:
    """Convert a cell value to display text without trimming or altering its content."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    return str(value).replace("\r\n", "\n").replace("\r", "\n")


def text_value(value) -> str:
    return raw_text(value).strip()


def is_blank(value) -> bool:
    return value is None or (isinstance(value, str) and value.strip() == "")


def looks_like_path_text(value: str) -> bool:
    return len(value) >= 4 and value.count("-") >= 2 and value.startswith(("抖音", "直播"))


def as_number(value):
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        if isinstance(value, float) and not value.is_integer():
            return value
        return int(value)
    text = str(value).strip()
    if re.fullmatch(r"-?\d+", text):
        return int(text)
    try:
        parsed = float(text)
    except ValueError:
        return None
    return int(parsed) if parsed.is_integer() else parsed


def merged_range_for(ws, row: int, col: int) -> str:
    for merged in ws.merged_cells.ranges:
        if merged.min_row <= row <= merged.max_row and merged.min_col <= col <= merged.max_col:
            return str(merged)
    return ""


def extract_sheet(ws) -> tuple[list[str], list[list[str]], dict]:
    """Snapshot a subtable without inventing columns or rows.

    Keep every column between the first and last non-empty cell (including
    header-only empty columns), and every row up to the last non-empty row.
    """
    all_rows = list(ws.iter_rows(values_only=True))
    if not all_rows:
        return [], [], {"rawRows": 0, "rawCols": 0, "keptRows": 0, "keptCols": 0}
    right = 0
    for row in all_rows:
        for idx, value in enumerate(row, 1):
            if not is_blank(value):
                right = max(right, idx)
    if right == 0:
        return [], [], {"rawRows": 0, "rawCols": 0, "keptRows": 0, "keptCols": 0}
    last = 0
    for r_idx in range(len(all_rows), 0, -1):
        if any(not is_blank(value) for value in all_rows[r_idx - 1][:right]):
            last = r_idx
            break
    headers = [raw_text(value) for value in all_rows[0][:right]]
    rows = [[raw_text(value) for value in all_rows[r_idx][:right]] for r_idx in range(1, last)]
    return headers, rows, {
        "rawRows": ws.max_row,
        "rawCols": ws.max_column,
        "keptRows": len(rows),
        "keptCols": len(headers),
    }


def inspect_order_book(path: Path) -> dict | None:
    """Return an order-list candidate, or None when the workbook is not an order list."""
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        ws = wb.worksheets[0]
        first = next(ws.iter_rows(min_row=1, max_row=1, values_only=True), ())
        if tuple(text_value(value) for value in first[:3]) != ORDER_HEADERS:
            return None
        items = []
        for row_number, values in enumerate(ws.iter_rows(min_row=2, values_only=True), 2):
            if not values:
                continue
            order_raw = values[0] if len(values) > 0 else None
            canonical = text_value(values[1]) if len(values) > 1 else ""
            filled = text_value(values[2]) if len(values) > 2 else ""
            if not canonical:
                continue
            if isinstance(order_raw, bool):
                order = None
            else:
                try:
                    order = int(order_raw)
                except (TypeError, ValueError):
                    order = None
            items.append({"sheetRow": row_number, "order": order, "canonical": canonical, "filled": filled})
        return {"path": path, "items": items}
    finally:
        wb.close()


def discover_sources(source_root: Path) -> list[dict]:
    """Discover modules by their containing folders, independent of spreadsheet names."""
    if not source_root.exists():
        raise FileNotFoundError(f"未找到源目录: {source_root}")
    by_folder: dict[Path, list[Path]] = {}
    for path in sorted(source_root.rglob("*.xlsx")):
        if path.name.startswith("~$"):
            continue
        by_folder.setdefault(path.parent, []).append(path)

    modules = []
    for folder, files in sorted(by_folder.items(), key=lambda item: item[0].as_posix()):
        main_candidates = []
        order_candidates = []
        for path in files:
            candidate = inspect_order_book(path)
            if candidate is not None:
                order_candidates.append(candidate)
            else:
                wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
                try:
                    sheet_names = list(wb.sheetnames)
                    count = len(sheet_names)
                finally:
                    wb.close()
                if count > 1:
                    main_candidates.append((path, count))
        if not main_candidates:
            continue
        if len(main_candidates) > 1:
            max_count = max(count for _, count in main_candidates)
            top = [path for path, count in main_candidates if count == max_count]
            if len(top) != 1:
                raise ValueError(f"目录 {folder} 中存在多个主工作簿，无法唯一识别：{[p.name for p in top]}")
            main_path = top[0]
        else:
            main_path = main_candidates[0][0]
        folder_name = folder.name
        known_id = next((key for key, cfg in KNOWN_MODULES.items() if cfg["folderName"] == folder_name), None)
        if known_id:
            cfg = KNOWN_MODULES[known_id]
        else:
            relative = folder.relative_to(source_root).as_posix()
            digest = hashlib.sha1(relative.encode("utf-8")).hexdigest()[:8]
            title_business = next(
                (name for name in ("抖音罗盘", "抖店", "千川") if name in folder.parts),
                folder.parent.name if folder.parent != source_root else "其他",
            )
            cfg = {
                "id": "module-" + digest,
                "folderName": folder_name,
                "title": f"{title_business}·{folder_name}" if title_business != folder_name else folder_name,
                "shortTitle": folder_name,
                "business": "compass" if "罗盘" in title_business else ("doudian" if "抖店" in title_business else "other"),
                "businessName": title_business,
                "order": 100,
                "labels": {
                    "platformDimension": f"{folder_name}采集维度",
                    "platformRollback": f"{folder_name}回滚周期",
                    "platformSource": f"来源于{folder_name}页面",
                    "platformRollbackSource": f"{folder_name}页面字段解释",
                    "tableTitle": "新版表名",
                    "compareSubtitle": f"三列对照 BBI 采集维度、{folder_name}采集维度与备注，保留源表换行。",
                    "rollbackSubtitle": f"数仓侧当前回滚周期与{folder_name}页面字段解释并列展示，不混用口径。",
                },
            }
        modules.append({
            "config": cfg,
            "folder": folder,
            "mainPath": main_path,
            "orderCandidates": order_candidates,
            "relativeFolder": folder.relative_to(source_root).as_posix(),
        })
    if not modules:
        raise FileNotFoundError(f"在 {source_root} 下未找到任何可构建的模块工作簿。")
    modules.sort(key=lambda item: (item["config"]["order"], item["relativeFolder"]))
    return modules


def select_order_and_mapping(module: dict) -> tuple[dict, list[dict], list[str]]:
    """Validate filled lists against actual subtable names; return order + mapping + extras."""
    main_path = module["mainPath"]
    wb = openpyxl.load_workbook(main_path, read_only=True, data_only=True)
    try:
        all_sheets = list(wb.sheetnames)
    finally:
        wb.close()
    main_sheet = all_sheets[0]
    actual_sheets = all_sheets[1:]
    failures = []
    valid = []
    for candidate in module["orderCandidates"]:
        items = candidate["items"]
        canonicals = [item["canonical"] for item in items]
        if len(canonicals) != len(set(canonicals)):
            failures.append((candidate["path"].name, "名单存在重复的真实子表名"))
            continue
        canonical_set = set(canonicals)
        ordered_actual = [name for name in actual_sheets if name in canonical_set]
        if ordered_actual != canonicals:
            failures.append((candidate["path"].name, "名单顺序与工作簿实际子表顺序不一致"))
            continue
        if any(not item["order"] for item in items) or [item["order"] for item in items] != list(range(1, len(items) + 1)):
            failures.append((candidate["path"].name, "顺序列不是从 1 开始的连续序号"))
            continue
        if any(not item["filled"] for item in items):
            failures.append((candidate["path"].name, "文件子表名列仍为空"))
            continue
        if [item["filled"] for item in items] != ordered_actual:
            failures.append((candidate["path"].name, "文件子表名与工作簿实际标签不一致"))
            continue
        valid.append(candidate)
    if not valid:
        detail = "；".join(f"{name}: {reason}" for name, reason in failures) or "目录内没有顺序名单"
        raise ValueError(f"模块 {module['config']['title']} 没有已填好且可核验的顺序名单（{detail}）")
    # 若同时存在已填写版与空名单，只会留下已填写的候选。
    valid.sort(key=lambda c: ("含文件子表名" not in c["path"].name, c["path"].name))
    chosen = valid[0]
    canonical_set = {item["canonical"] for item in chosen["items"]}
    mappings = []
    for item in chosen["items"]:
        canonical = item["canonical"]
        actual = item["filled"]
        if actual == canonical:
            kind = "exact"
        elif actual.startswith("Recovered_Sheet"):
            kind = "recovered"
        elif canonical.startswith(actual):
            kind = "prefix"
        else:
            raise ValueError(f"顺序名单映射异常：{canonical} -> {actual}")
        mappings.append({
            "order": item["order"],
            "canonical": canonical,
            "actual": actual,
            "actualPosition": actual_sheets.index(actual) + 1,
            "workbookPosition": all_sheets.index(actual) + 1,
            "kind": kind,
        })
    extras = [name for name in actual_sheets if name not in canonical_set]
    module["mainSheet"] = main_sheet
    module["actualSheets"] = actual_sheets
    return chosen, mappings, extras


def find_matches(headers: dict[int, str], specs: list[tuple[str, str]]) -> list[int]:
    for mode, label in specs:
        if mode == "exact":
            matches = [col for col, text in headers.items() if text == label]
        else:
            matches = [col for col, text in headers.items() if text.startswith(label)]
        if matches:
            return matches
    return []


def resolve_columns(ws, cfg: dict) -> tuple[dict[str, int | None], dict[int, str], dict]:
    """Resolve all known fields from row-1 headers and value-independent positional fallbacks."""
    headers = {col: raw_text(ws.cell(1, col).value).strip() for col in range(1, ws.max_column + 1)}
    columns: dict[str, int | None] = {}
    resolution: dict = {"secondaryPath": None}

    for field, specs in CORE_COLUMN_SPECS.items():
        if field in ("secondaryPath", "screenshotB"):
            continue
        matches = find_matches(headers, specs)
        if len(matches) == 0 and field == "table":
            # Future modules may name their canonical table column simply 表名.
            matches = [col for col, text in headers.items() if text in ("表名", "目标表名", "落库表名")]
        if len(matches) != 1:
            raise ValueError(
                f"{cfg['title']} 主表表头「{specs[0][1]}」应唯一匹配一列，实际匹配 {len(matches)} 列："
                f"{[get_column_letter(c) for c in matches]}"
            )
        columns[field] = matches[0]

    # platformDimension / platformRollback: use configured labels, then generic platform wording.
    module_short = cfg["shortTitle"]
    platform_specs = [
        ("prefix", cfg["labels"]["platformDimension"]),
        ("prefix", "平台支持的数据维度"),
        ("prefix", "平台采集维度"),
        ("prefix", f"{module_short}采集维度"),
        ("prefix", "平台的数据维度"),
        ("prefix", "数据平台采集维度"),
    ]
    rollback_specs = [
        ("prefix", cfg["labels"]["platformRollback"]),
        ("prefix", "平台的数据回滚周期"),
        ("prefix", "平台当前回滚周期"),
        ("prefix", f"{module_short}回滚周期"),
        ("prefix", "平台数据回滚周期"),
    ]
    for field, specs in (("platformDimension", platform_specs), ("platformRollback", rollback_specs)):
        matches = find_matches(headers, specs)
        if len(matches) != 1:
            raise ValueError(
                f"{cfg['title']} 主表找不到唯一的 {field} 列（尝试标签：{[label for _, label in specs]}）；"
                f"实际第一行表头：{[f'{get_column_letter(c)}={v}' for c, v in headers.items() if v]}"
            )
        columns[field] = matches[0]

    # Secondary path: explicit header first, otherwise exactly one blank-headed column
    # between 路径 and the next recognised column (妙搭 / 截图A / 截图B in current files).
    secondary_matches = find_matches(headers, [("exact", "二级路径")])
    if len(secondary_matches) == 1:
        columns["secondaryPath"] = secondary_matches[0]
        resolution["secondaryPath"] = {
            "mode": "header", "header": headers[secondary_matches[0]],
            "column": get_column_letter(secondary_matches[0]), "nonBlankValues": None,
            "reason": "按第一行「二级路径」表头精确定位。",
        }
    elif len(secondary_matches) > 1:
        raise ValueError(f"{cfg['title']} 主表出现多个「二级路径」表头")
    else:
        source_col = columns["sourcePath"]
        later = [columns.get(key) for key in ("api", "screenshotA", "screenshotB")]
        later = [col for col in later if col and col > source_col]
        end_col = min(later) if later else ws.max_column + 1
        candidates = [col for col in range(source_col + 1, end_col) if not headers.get(col, "")]
        if len(candidates) != 1:
            raise ValueError(
                f"{cfg['title']} 主表缺少「二级路径」表头，且「路径」后的空白表头候选不唯一："
                f"{[get_column_letter(c) for c in candidates]}"
            )
        col = candidates[0]
        columns["secondaryPath"] = col
        nonblank_count = sum(1 for rix in range(2, ws.max_row + 1) if text_value(ws.cell(rix, col).value))
        resolution["secondaryPath"] = {
            "mode": "position_blank", "header": "",
            "column": get_column_letter(col), "nonBlankValues": nonblank_count,
            "reason": "源表该列表头为空；位于「路径」之后、下一有表头字段之前，按实际表头空白列唯一识别。",
        }

    # Screenshot B: explicit header, or a blank header immediately after screenshot A
    # (the refreshed 抖店 main sheet has its B-column header blank).
    screenshot_b_matches = find_matches(headers, [("exact", "截图B")])
    if len(screenshot_b_matches) == 1:
        columns["screenshotB"] = screenshot_b_matches[0]
    elif len(screenshot_b_matches) > 1:
        raise ValueError(f"{cfg['title']} 主表出现多个「截图B」表头")
    else:
        candidate = columns["screenshotA"] + 1
        if candidate <= ws.max_column and not headers.get(candidate, ""):
            columns["screenshotB"] = candidate
            resolution["screenshotB"] = {
                "mode": "position_blank", "column": get_column_letter(candidate),
                "reason": "源表截图B列表头为空；紧邻截图A列之后，按位置识别。",
            }
        else:
            columns["screenshotB"] = None
            resolution["screenshotB"] = {
                "mode": "absent", "column": None,
                "reason": "源表没有截图B列，按无截图B字段处理。",
            }

    for field, specs in OPTIONAL_COLUMN_SPECS.items():
        matches = find_matches(headers, specs)
        if field == "diffCount" and not matches:
            matches = [col for col, text in headers.items() if "取值不一致" in text]
        columns[field] = matches[0] if len(matches) == 1 else None

    # Labels are the UI-facing names; keep actual source header in resolution metadata.
    resolution["headers"] = {field: headers.get(col, "") if col else "" for field, col in columns.items() if col}
    return columns, headers, resolution


def classify_path(path: str, cfg: dict) -> str:
    parts = [part.strip() for part in path.split("-")]
    tokens = set(PLATFORM_PREFIX_TOKENS)
    tokens.update({cfg["folderName"], cfg["shortTitle"], cfg["businessName"]})
    # 抖音-电商罗盘-经营-... / 抖音罗盘-策略-... / 抖音-抖店-... / 抖音罗盘-精选联盟-...
    while parts and parts[0] in tokens:
        parts.pop(0)
    category = parts[0] if parts and parts[0] else "未分类"
    return CATEGORY_MERGES.get(category, category)


def make_module_meta(module: dict, rows: list[dict], errors: list[dict], groups: dict,
                     display_rows: list[dict], path_groups: list[dict], mappings: list[dict],
                     extras: list[str], source_images_count: int, placements: list[dict],
                     images_used: list[dict]) -> dict:
    actual_sheets = module["actualSheets"]
    screenshot_used = sum(1 for row in rows if row["screenshots"].get("A") or row["screenshots"].get("B"))
    screenshots_slots = {
        "A": sum(1 for row in rows if row["screenshots"].get("A")),
        "B": sum(1 for row in rows if row["screenshots"].get("B")),
    }
    return {
        "sourceFileName": module["mainPath"].name,
        "sourceRelativePath": module["relativeFolder"] + "/" + module["mainPath"].name,
        "orderFileName": module["orderPath"].name,
        "mainSheet": module["mainSheet"],
        "mainRecords": len(rows),
        "validRecords": sum(1 for row in rows if row["valid"]),
        "validPathRows": len(display_rows),
        "effectivePaths": len(groups),
        "displayedPathRows": len(display_rows),
        "suppressedDuplicateRows": sum(1 for row in rows if row["valid"]) - len(display_rows),
        "duplicatePathGroups": sum(1 for group in groups.values() if len(group) > 1),
        "errorRows": len(errors),
        "pathSourceCounts": {
            "secondaryPath": sum(1 for row in rows if row["pathSource"] == "二级路径"),
            "fallbackPath": sum(1 for row in rows if row["pathSource"] == "路径"),
        },
        "pathGroupCount": len(path_groups),
        "nonEmptyPathGroupCount": sum(1 for group in path_groups if group["count"] > 0),
        "mappedTables": len(mappings),
        "totalSubtables": len(actual_sheets),
        "extraSubtables": len(extras),
        "mappingKinds": dict(Counter(item["kind"] for item in mappings)),
        "mainColumns": {field: get_column_letter(col) for field, col in module["columns"].items() if col},
        "columnResolution": module["resolution"],
        "mainScreenshotPlacements": len(placements),
        "mainScreenshotImagesRead": source_images_count,
        "mainScreenshotImagesUsed": len(images_used),
        "ignoredImagePlacements": source_images_count - len(placements),
        "screenshotsBySlot": screenshots_slots,
        "rowsWithScreenshots": screenshot_used,
        "rowsWithoutScreenshots": len(rows) - screenshot_used,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="从数据对比展示页面全部模块构建只读原型")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    args = parser.parse_args()
    source_root = args.source.resolve()
    assets = OUT_DIR / "assets"
    screenshot_dir = assets / "screenshots"
    mapping_dir = OUT_DIR / "映射校验"
    assets.mkdir(parents=True, exist_ok=True)
    mapping_dir.mkdir(parents=True, exist_ok=True)
    screenshot_dir.mkdir(parents=True, exist_ok=True)
    # A fresh derivation: remove only generated screenshot files, never source assets.
    for old in screenshot_dir.glob("shot-*.*"):
        old.unlink()

    modules = []
    all_mappings = []
    total_extra = 0
    for discovered in discover_sources(source_root):
        cfg = discovered["config"]
        order_path, mappings, extras = select_order_and_mapping(discovered)
        discovered["orderPath"] = order_path["path"]
        wb = openpyxl.load_workbook(discovered["mainPath"], data_only=False, read_only=False)
        main_ws = wb[discovered["mainSheet"]]
        actual_sheets = discovered["actualSheets"]
        columns, headers, resolution = resolve_columns(main_ws, cfg)
        discovered["columns"] = columns
        discovered["resolution"] = resolution
        screenshot_columns = {
            columns["screenshotA"]: "A",
            columns["screenshotB"]: "B" if columns["screenshotB"] else None,
        }

        # ---------- embedded screenshots ----------
        source_images = list(main_ws._images)
        placements = []
        images_used = []
        row_images: dict[int, dict[str, str]] = {}
        for idx, image in enumerate(source_images, 1):
            anchor = getattr(image, "anchor", None)
            if anchor is None or not hasattr(anchor, "_from"):
                continue
            row_number = anchor._from.row + 1
            col_number = anchor._from.col + 1
            slot = screenshot_columns.get(col_number)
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
            row_images.setdefault(row_number, {})[slot] = f"assets/screenshots/{filename}"
            placement = {"index": idx, "row": row_number, "col": col_number, "slot": slot, "file": filename}
            placements.append(placement)
            images_used.append(placement)

        # ---------- main rows ----------
        rows = []
        errors = []
        for rix in range(2, main_ws.max_row + 1):
            raw = {name: (main_ws.cell(rix, col).value if col else None) for name, col in columns.items()}
            if all(is_blank(value) for value in raw.values()):
                continue
            source_path = text_value(raw["sourcePath"])
            secondary_path = text_value(raw["secondaryPath"]) if columns["secondaryPath"] else ""
            secondary_usable = bool(secondary_path) and looks_like_path_text(secondary_path)
            path_value = secondary_path if secondary_usable else source_path
            path_source = "二级路径" if secondary_usable else ("路径" if source_path else "")
            table = text_value(raw["table"])
            missing = []
            if not path_value:
                missing.append("有效路径")
            if not table:
                missing.append("新版表名")
            merged = []
            if not path_value:
                for label, col in (("有效路径", columns["sourcePath"]), ("有效路径", columns["secondaryPath"])):
                    if not col:
                        continue
                    cell_addr = f"{get_column_letter(col)}{rix}"
                    merged_range = merged_range_for(main_ws, rix, col)
                    if merged_range:
                        anchor_addr = ""
                        for m in main_ws.merged_cells.ranges:
                            if str(m) == merged_range:
                                anchor_addr = f"{get_column_letter(m.min_col)}{m.min_row}"
                                break
                        merged.append({"field": label, "cell": cell_addr, "range": merged_range, "anchor": anchor_addr})
            if not table:
                cell_addr = f"{get_column_letter(columns['table'])}{rix}"
                merged_range = merged_range_for(main_ws, rix, columns["table"])
                if merged_range:
                    merged.append({"field": "新版表名", "cell": cell_addr, "range": merged_range, "anchor": ""})

            def text_field(name: str) -> str:
                return text_value(raw.get(name))

            row = {
                "row": rix,
                "serial": text_field("serial") or None,
                "path": path_value,
                "sourcePath": source_path,
                "secondaryPath": secondary_path,
                "secondaryUsable": secondary_usable,
                "pathSource": path_source,
                "pathCategory": classify_path(path_value, cfg) if path_value else "未分类",
                "table": table,
                "api": text_field("api"),
                "shopScope": text_field("shopScope"),
                "viewName": text_field("viewName"),
                "filterShops": text_field("filterShops"),
                "screenshots": {
                    "A": row_images.get(rix, {}).get("A"),
                    "B": row_images.get(rix, {}).get("B"),
                },
                "evidence": {
                    "bbiDimension": raw_text(raw.get("bbiDimension")),
                    "platformDimension": raw_text(raw.get("platformDimension")),
                    "remark": raw_text(raw.get("remark")),
                },
                "rollback": {
                    "bbi": raw_text(raw.get("bbiRollback")),
                    "platform": raw_text(raw.get("platformRollback")),
                },
                "stats": {
                    "fieldCount": as_number(raw.get("fieldCount")),
                    "problemCount": as_number(raw.get("problemCount")),
                    "diffCount": as_number(raw.get("diffCount")),
                    "extraCount": as_number(raw.get("extraCount")),
                    "missingCount": as_number(raw.get("missingCount")),
                    "emptyCount": as_number(raw.get("emptyCount")),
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
                label_text = "、".join(f"「{item}」" for item in missing)
                errors.append({
                    "row": rix, "missing": missing, "message": f"{label_text}为空",
                    "path": path_value, "sourcePath": source_path, "secondaryPath": secondary_path,
                    "table": table, "merged": merged,
                })

        valid_rows = [row for row in rows if row["valid"]]
        groups: dict[str, list[dict]] = {}
        for row in valid_rows:
            groups.setdefault(row["path"], []).append(row)
        duplicate_groups = []
        preferred_map = SHARED_PATH_PRIMARY_TABLE.get(cfg["id"], {})
        for path_value, group in groups.items():
            preferred = preferred_map.get(path_value)
            primary = next((row for row in group if row["table"] == preferred), group[0])
            for row in group:
                row["primary"] = row is primary
                row["duplicateGroupSize"] = len(group)
                if not row["primary"]:
                    row["suppressedReason"] = "same_effective_path"
            if len(group) > 1:
                duplicate_groups.append({
                    "path": path_value,
                    "primaryRow": primary["row"],
                    "primaryTable": primary["table"],
                    "retainedRows": [
                        {"row": row["row"], "table": row["table"]}
                        for row in group if row is not primary
                    ],
                })
        display_rows = [row for row in rows if row["valid"] and row["primary"]]

        path_group_order: list[str]
        if cfg["id"] == "operation":
            path_group_order = list(OPERATION_CATEGORY_ORDER)
            unknown_cats = sorted({row["pathCategory"] for row in display_rows} - set(path_group_order))
            path_group_order.extend(unknown_cats)
        else:
            path_group_order = []
            for row in display_rows:
                if row["pathCategory"] not in path_group_order:
                    path_group_order.append(row["pathCategory"])
        counts = Counter(row["pathCategory"] for row in display_rows)
        path_groups = [{"name": name, "count": counts.get(name, 0)} for name in path_group_order]
        if sum(group["count"] for group in path_groups) != len(display_rows):
            raise ValueError(f"{cfg['title']} 路径分类计数与展示路径数不一致")

        # ---------- canonical table content ----------
        canonical_set = {item["canonical"] for item in mappings}
        main_table_set = {row["table"] for row in rows if row["table"]}
        if main_table_set != canonical_set:
            raise ValueError(
                f"{cfg['title']} 主表表名集合与已填写顺序名单不一致："
                f"仅主表有 {sorted(main_table_set - canonical_set)}，仅名单有 {sorted(canonical_set - main_table_set)}"
            )
        rows_by_table: dict[str, dict] = {}
        for row in rows:
            if row["table"] and row["table"] not in rows_by_table:
                rows_by_table[row["table"]] = row
        tables = {}
        for mapping in mappings:
            canonical = mapping["canonical"]
            actual = mapping["actual"]
            headers_sub, data_rows, dims = extract_sheet(wb[actual])
            main_row = rows_by_table[canonical]
            tables[canonical] = {
                "canonical": canonical,
                "actual": actual,
                "actualPosition": mapping["actualPosition"],
                "workbookPosition": mapping["workbookPosition"],
                "order": mapping["order"],
                "headers": headers_sub,
                "rows": data_rows,
                "columnCount": len(headers_sub),
                "rowCount": len(data_rows),
                "originRow": main_row["row"] if main_row["valid"] and main_row["primary"] else None,
                "displayed": bool(main_row["valid"] and main_row["primary"]),
                "path": main_row["path"],
                "viewName": main_row["viewName"],
                "dimensions": dims,
            }
        wb.close()

        module_meta = make_module_meta(
            discovered, rows, errors, groups, display_rows, path_groups, mappings, extras,
            len(source_images), placements, images_used,
        )
        labels = {
            "bbiDimension": "BBI采集维度", "bbiRollback": "BBI当前回滚周期", "remark": "备注",
            **cfg["labels"],
        }
        module_payload = {
            "id": cfg["id"],
            "title": cfg["title"],
            "shortTitle": cfg["shortTitle"],
            "business": cfg["business"],
            "businessName": cfg["businessName"],
            "labels": labels,
            "meta": module_meta,
            "rows": rows,
            "pathGroups": path_groups,
            "errors": errors,
            "duplicateGroups": duplicate_groups,
            "tables": tables,
            "mapping": mappings,
            "extras": extras,
        }
        modules.append(module_payload)
        all_mappings.append(module_payload)
        total_extra += len(extras)
        print(json.dumps({
            "module": cfg["title"], "main": discovered["mainPath"].name, "order": discovered["orderPath"].name,
            "rows": len(rows), "displayed": len(display_rows), "groups": path_groups,
            "mappedTables": len(mappings), "extra": len(extras), "imagesRead": len(source_images),
            "imagesUsed": len(placements),
        }, ensure_ascii=False))

    if not modules:
        raise ValueError("没有生成任何模块数据")
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    meta = {
        "schemaVersion": "2.0",
        "generatedAt": now,
        "sourceRoot": "源数据/数据对比展示页面",
        "moduleCount": len(modules),
        "moduleOrder": [module["id"] for module in modules],
        "mainRecords": sum(module["meta"]["mainRecords"] for module in modules),
        "validRecords": sum(module["meta"]["validRecords"] for module in modules),
        "displayedPathRows": sum(module["meta"]["displayedPathRows"] for module in modules),
        "suppressedDuplicateRows": sum(module["meta"]["suppressedDuplicateRows"] for module in modules),
        "mappedTables": sum(module["meta"]["mappedTables"] for module in modules),
        "totalSubtables": sum(module["meta"]["totalSubtables"] for module in modules),
        "extraSubtables": total_extra,
        "moduleMeta": {module["id"]: module["meta"] for module in modules},
    }
    payload = {"meta": meta, "modules": modules}
    (assets / "data.js").write_text(
        "window.APP_DATA = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )

    # ---------- mapping report (generated from the same run as the payload) ----------
    lines = [
        "# 子表名映射校验报告",
        "",
        f"- 生成时间：{now}",
        f"- 当前共接入 **{len(modules)}** 个模块：{'、'.join(module['title'] for module in modules)}。",
        f"- 合计有效记录 **{meta['validRecords']}** 条，页面展示路径 **{meta['displayedPathRows']}** 条；有效路径为空的异常 **{sum(len(module['errors']) for module in modules)}** 条。",
        f"- 合计映射子表 **{meta['mappedTables']}** 张，工作簿实际子表 **{meta['totalSubtables']}** 张；未纳入名单且不参与页面内容的额外子表 **{total_extra}** 张。",
        "- 顺序名单只在源文件中填写「文件子表名」列；构建脚本只读取，不回写源工作簿。策略与抖店的清单在本次修改前 C 列为空，本次已按各自主工作簿实际的非主表顺序回填。经营目录同时存在空白版和已填写版，本版选用已填写版。",
        "",
    ]
    for module in modules:
        m = module["meta"]
        lines += [
            f"## {module['title']}（{module['id']}）",
            "",
            f"- 主工作簿：`{m['sourceRelativePath']}`；主表：`{m['mainSheet']}`；使用顺序文件：`{m['orderFileName']}`。",
            f"- 主表记录 {m['mainRecords']} 条，有效 {m['validRecords']} 条，页面展示 {m['displayedPathRows']} 条；有效路径使用二级路径 {m['pathSourceCounts']['secondaryPath']} 条、回退路径 {m['pathSourceCounts']['fallbackPath']} 条；共用路径仅保留代表入口 {m['suppressedDuplicateRows']} 条，异常 {m['errorRows']} 条。",
            f"- 映射 {m['mappedTables']} 张子表，实际子表 {m['totalSubtables']} 张，额外子表 {m['extraSubtables']} 张；映射类型 {m['mappingKinds']}。",
            f"- 有效路径解析：只有二级路径非空且符合路径文本形态（以「抖音」或「直播」开头并含至少两个 `-`）才采用；`未找到` 等说明文字回退使用「路径」列。",
            f"- 分类顺序及计数：" + "、".join(f"{group['name']} {group['count']} 条" for group in module["pathGroups"]) + "。",
            f"- 内嵌截图：读取 {m['mainScreenshotImagesRead']} 个；按主表截图 A/B 列实际锚点采用 {m['mainScreenshotImagesUsed']} 个，忽略不在有效截图列的锚点 {m['ignoredImagePlacements']} 个；A 列有图 {m['screenshotsBySlot']['A']} 条、B 列有图 {m['screenshotsBySlot']['B']} 条；完全无截图的记录 {m['rowsWithoutScreenshots']} 条。",
            f"- 表头定位：`{json.dumps(m['mainColumns'], ensure_ascii=False)}`；二级路径识别：{m['columnResolution'].get('secondaryPath', {}).get('reason', '')}；截图 B 识别：{m['columnResolution'].get('screenshotB', {}).get('reason', '')}。",
        ]
        if module["duplicateGroups"]:
            for group in module["duplicateGroups"]:
                retained_text = "，".join(f"行 {item['row']} `{item['table']}`" for item in group["retainedRows"])
                lines.append(f"- 共用路径「{group['path']}」：展示行 {group['primaryRow']}（`{group['primaryTable']}`），保留不展示入口 {retained_text}。")
        if module["extras"]:
            lines.append(f"- 未纳入映射的额外子表（不删除）：" + "、".join(f"`{name}`" for name in module["extras"]))
        lines += ["", "| 顺序 | 真实子表名 | 文件子表名（实际标签） | 实际子表位置 | 核对方式 |", "|---:|---|---|---:|---|"]
        kind_label = {"exact": "精确同名", "prefix": "名称前缀一致", "recovered": "恢复工作表名（按顺序）"}
        for item in module["mapping"]:
            lines.append(f"| {item['order']} | `{item['canonical']}` | `{item['actual']}` | {item['actualPosition']} | {kind_label[item['kind']]} |")
        lines.append("")
    lines += [
        "## 页面截图规则",
        "",
        "- 每条路径详情只在「01 截图证据区」渲染实际存在截图的字段；某一字段无图时不生成卡片、不占位。",
        "- 两个字段都有截图时并排显示；只有一个字段有截图时单独居中显示。",
        "",
        "## 未纳入页面的范围",
        "",
        "- 主表内没有有效路径或没有表名的记录只在数据中保留为错误记录，不生成路径入口。",
        "- 顺序名单之外的额外子表不进入页面，也不会被删除。",
        "",
    ]
    (mapping_dir / "映射校验报告.md").write_text("\n".join(lines), encoding="utf-8")
    # Remove the single-module generated workbook from the earlier build; it is now stale.
    stale_copy = mapping_dir / "子表名顺序名单_含文件子表名.xlsx"
    if stale_copy.exists():
        stale_copy.unlink()

    print("TOTAL", json.dumps({
        "modules": len(modules), "validRecords": meta["validRecords"], "displayedPathRows": meta["displayedPathRows"],
        "mappedTables": meta["mappedTables"], "totalSubtables": meta["totalSubtables"], "extraSubtables": total_extra,
    }, ensure_ascii=False))
    print("WROTE", assets / "data.js")
    print("WROTE", mapping_dir / "映射校验报告.md")
    print("SCREENSHOT_FILES", len(list(screenshot_dir.glob("shot-*.*"))))


if __name__ == "__main__":
    main()
