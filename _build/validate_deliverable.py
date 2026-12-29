#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Independent read-only checks for the prototype payload and its evidence files."""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from pathlib import Path

import openpyxl

OUT_DIR = Path(__file__).resolve().parents[1]
SOURCE = OUT_DIR / "源数据" / "抖音罗盘" / "经营"
MAIN_FILE = "抖音电商罗盘-全店成交分析_退款分析_商品卡_商品_直播_达人_短视频-字段清单.xlsx"
ORDER_FILE = "子表名顺序名单.xlsx"
FILLED_ORDER_FILE = "子表名顺序名单_含文件子表名.xlsx"
def raw_text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    return str(value).replace("\r\n", "\n").replace("\r", "\n")


def is_blank(value) -> bool:
    return value is None or (isinstance(value, str) and value.strip() == "")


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


def path_category(path: str) -> str:
    segments = [part.strip() for part in path.split("-")]
    for prefix in (("抖音", "电商罗盘"), ("抖音罗盘",)):
        if tuple(segments[: len(prefix)]) == prefix:
            segments = segments[len(prefix) :]
            break
    if segments and segments[0] == "经营":
        segments = segments[1:]
    category = segments[0] if segments and segments[0] else "未分类"
    # Confirmed display-only merge: the 商品列表 path belongs to the 商品 group.
    return {"商品列表": "商品"}.get(category, category)


def main() -> None:
    raw = (OUT_DIR / "assets" / "data.js").read_text(encoding="utf-8").strip()
    prefix = "window.APP_DATA = "
    assert raw.startswith(prefix) and raw.endswith(";"), "unexpected data.js envelope"
    data = json.loads(raw[len(prefix):-1])
    meta = data["meta"]
    rows = data["rows"]
    valid_rows = [row for row in rows if row["valid"]]
    display_rows = [row for row in valid_rows if row["primary"]]
    retained_rows = [row for row in valid_rows if not row["primary"]]

    # 1) Main-table validation and routing rules.
    assert len(rows) == 45 and len(valid_rows) == 45
    assert data["errors"] == [] and meta["errorRows"] == 0
    assert len(display_rows) == 44 and len(retained_rows) == 1
    assert len({row["path"] for row in valid_rows}) == 44
    assert len({row["path"] for row in display_rows}) == 44
    assert all(row["valid"] and row["path"] and row["table"] for row in rows)
    assert all(row["path"] == (row["secondaryPath"] or row["sourcePath"]) for row in rows)
    assert all(row["pathSource"] == ("二级路径" if row["secondaryPath"] else "路径") for row in rows)
    assert len({row["table"] for row in rows}) == 45
    assert set(data["tables"]) == {row["table"] for row in rows}
    assert len(data["tables"]) == 45
    assert meta["mainRecords"] == 45 and meta["validRecords"] == 45
    assert meta["validPathRows"] == 44 and meta["effectivePaths"] == 44
    assert meta["displayedPathRows"] == 44 and meta["suppressedDuplicateRows"] == 1
    assert meta["pathSourceCounts"] == {"secondaryPath": 20, "fallbackPath": 25}
    assert meta["mappedTables"] == 45 and meta["totalSubtables"] == 50 and meta["extraSubtables"] == 5
    shared_path = "抖音罗盘-经营-数据工厂-自助取数-取数配置-维度选择-商品"
    shared = [row for row in rows if row["path"] == shared_path]
    assert [(row["row"], row["table"], row["primary"]) for row in shared] == [
        (33, "dylp086_dylp_jy_sjgc_zzqs_sp", False),
        (34, "dylp055_dylp_jy_sjgc_zzqs_product_brand", True),
    ]
    assert all(row["duplicateGroupSize"] == 2 for row in shared)
    assert retained_rows[0]["row"] == 33 and retained_rows[0]["suppressedReason"] == "same_effective_path"
    assert data["duplicateGroups"] == [{
        "path": shared_path,
        "primaryRow": 34,
        "primaryTable": "dylp055_dylp_jy_sjgc_zzqs_product_brand",
        "retainedRows": [{"row": 33, "table": "dylp086_dylp_jy_sjgc_zzqs_sp"}],
    }]
    assert {row["table"] for row in display_rows} == {name for name, table in data["tables"].items() if table["displayed"]}

    # Effective paths are grouped only for display; the raw path text remains unchanged.
    category_counts = {}
    for row in display_rows:
        expected_category = path_category(row["path"])
        assert row["pathCategory"] == expected_category
        category_counts[expected_category] = category_counts.get(expected_category, 0) + 1
    expected_groups = [
        {"name": "首页", "count": 1},
        {"name": "交易", "count": 15},
        {"name": "直播", "count": 14},
        {"name": "短视频", "count": 2},
        {"name": "商品卡", "count": 3},
        {"name": "搜索", "count": 0},
        {"name": "达人", "count": 1},
        {"name": "商品", "count": 5},
        {"name": "营销", "count": 0},
        {"name": "体验", "count": 0},
        {"name": "人群", "count": 0},
        {"name": "市场", "count": 1},
        {"name": "数据工厂", "count": 2},
    ]
    assert category_counts == {group["name"]: group["count"] for group in expected_groups if group["count"] > 0}
    assert data["pathGroups"] == expected_groups
    assert [group["name"] for group in data["pathGroups"] if group["count"] == 0] == ["搜索", "营销", "体验", "人群"]
    assert meta["pathGroupCount"] == 13
    assert sum(1 for group in data["pathGroups"] if group["count"] > 0) == 9
    assert sum(group["count"] for group in data["pathGroups"]) == len(display_rows)

    # 2) Every mapped sheet: fixed-order physical alignment + exact cell-text snapshot.
    wb = openpyxl.load_workbook(SOURCE / MAIN_FILE, data_only=False)
    main_ws = wb["主表"]
    main_headers = {raw_text(cell.value): cell.column for cell in main_ws[1] if raw_text(cell.value)}
    assert all(label in main_headers for label in ("路径", "妙搭", "新版表名"))
    assert [main_headers[label] for label in ("路径", "妙搭", "新版表名")] == [2, 4, 13]
    # The refreshed source has 20 path values in C but C1's header is blank.
    # Independently discover C from position and value evidence rather than trusting payload meta.
    assert raw_text(main_ws.cell(1, 3).value).strip() == ""
    c_values = [raw_text(main_ws.cell(row, 3).value).strip() for row in range(2, main_ws.max_row + 1)]
    c_nonblank = [value for value in c_values if value]
    assert len(c_nonblank) == 20
    assert all(len(value) >= 4 and value.count("-") >= 2 and value.startswith(("抖音", "直播")) for value in c_nonblank)
    assert meta["secondaryPathColumnResolution"]["mode"] == "inferred"
    assert meta["secondaryPathColumnResolution"]["column"] == "C"
    assert meta["secondaryPathColumnResolution"]["nonBlankValues"] == 20
    source_records = []
    for row_number in range(2, main_ws.max_row + 1):
        values = [main_ws.cell(row_number, col).value for col in range(1, main_ws.max_column + 1)]
        if all(is_blank(value) for value in values):
            continue
        source_path = raw_text(main_ws.cell(row_number, main_headers["路径"]).value).strip()
        secondary_path = raw_text(main_ws.cell(row_number, 3).value).strip()
        source_records.append((
            row_number,
            source_path,
            secondary_path,
            secondary_path or source_path,
            raw_text(main_ws.cell(row_number, main_headers["新版表名"]).value).strip(),
        ))
    assert len(source_records) == 45
    assert [
        (row["row"], row["sourcePath"], row["secondaryPath"], row["path"], row["table"])
        for row in rows
    ] == source_records, "payload path resolution differs from source workbook"
    assert meta["mainColumns"]["secondaryPath"] == "C"
    # The third field-stat display name was renamed to「BBI缺失字段」, but the
    # confirmed data source is still the original S-column「BBI多余字段」.
    # The workbook separately has a T-column named「BBI缺失字段」; never swap it in.
    assert raw_text(main_ws["S1"].value).strip().startswith("BBI多余字段")
    assert raw_text(main_ws["T1"].value).strip().startswith("BBI缺失字段")
    assert meta["mainColumns"]["extraCount"] == "S"
    stat_columns = {"fieldCount": "P", "problemCount": "Q", "extraCount": "S", "emptyCount": "U"}
    for row in rows:
        source_stats = {
            field: as_number(main_ws[f"{column}{row['row']}"].value)
            for field, column in stat_columns.items()
        }
        assert row["stats"] == source_stats, (
            f"row {row['row']} field-stat snapshot differs from source P/Q/S/U"
        )
    order_path = next(
        (candidate for candidate in (SOURCE / ORDER_FILE, SOURCE / FILLED_ORDER_FILE) if candidate.exists()),
        SOURCE / ORDER_FILE,
    )
    assert order_path.exists(), "source order list not found"
    order_wb = openpyxl.load_workbook(order_path, data_only=False)
    original_order = order_wb.worksheets[0]
    source_order = [raw_text(original_order.cell(row, 2).value).strip() for row in range(2, original_order.max_row + 1)]
    source_order = [value for value in source_order if value]
    assert len(source_order) == 45 and len(set(source_order)) == 45
    canonical_set = set(source_order)
    actual_sheets = wb.sheetnames[1:]
    mapped_sheets = [name for name in actual_sheets if name in canonical_set]
    extra_sheets = [name for name in actual_sheets if name not in canonical_set]
    mappings = data["mapping"]
    assert len(mappings) == 45 and len(mapped_sheets) == 45
    assert len(extra_sheets) == 5 and data["extras"] == extra_sheets

    total_cells = 0
    total_components = set()
    header_shapes = set()
    for mapping, actual in zip(mappings, mapped_sheets):
        assert mapping["actual"] == actual
        table = data["tables"][mapping["canonical"]]
        assert table["actual"] == actual and table["canonical"] == mapping["canonical"]
        source_row = next(row for row in rows if row["table"] == mapping["canonical"])
        should_display = bool(source_row["valid"] and source_row["primary"])
        assert table["displayed"] is should_display
        assert table["originRow"] == (source_row["row"] if should_display else None)
        assert table["columnCount"] == len(table["headers"]) and table["rowCount"] == len(table["rows"])
        assert all(len(cells) == table["columnCount"] for cells in table["rows"])
        assert table["columnCount"] == len(table["headers"])
        header_shapes.add((table["columnCount"], tuple(table["headers"])))

        ws = wb[actual]
        assert not ws.merged_cells.ranges, f"unexpected merged cells in {actual}"
        source_cells = [cell for row in ws.iter_rows() for cell in row if cell.value is not None]
        assert not any(cell.data_type == "f" or (isinstance(cell.value, str) and cell.value.startswith("=")) for cell in source_cells), f"unexpected formula in {actual}"
        # Pure formatting/whitespace padding at the far right or bottom is not content.
        nonblank_cells = [cell for cell in source_cells if not is_blank(cell.value)]
        max_col = max(cell.column for cell in nonblank_cells)
        max_row = max(cell.row for cell in nonblank_cells)
        expected_headers = [raw_text(ws.cell(1, col).value) for col in range(1, max_col + 1)]
        expected_rows = [[raw_text(ws.cell(row, col).value) for col in range(1, max_col + 1)] for row in range(2, max_row + 1)]
        assert table["headers"] == expected_headers, f"header mismatch in {actual}"
        assert table["rows"] == expected_rows, f"row/cell mismatch in {actual}"
        total_cells += table["rowCount"] * table["columnCount"]
        total_components.add((table["rowCount"], table["columnCount"]))

    assert len(header_shapes) == 7, f"expected 7 distinct header shapes, got {len(header_shapes)}"
    assert {shape[0] for shape in header_shapes} == {4, 5, 6, 8}
    displayed_tables = [table for table in data["tables"].values() if table["displayed"]]
    assert len(displayed_tables) == 44
    assert len({tuple(table["headers"]) for table in displayed_tables}) == 7
    assert {table["columnCount"] for table in displayed_tables} == {4, 5, 6, 8}

    # 2b) The delivered entry has two layers: a path overview and one detail page per path.
    index_html = (OUT_DIR / "index.html").read_text(encoding="utf-8")
    detail_html = (OUT_DIR / "detail.html").read_text(encoding="utf-8")
    app_js = (OUT_DIR / "assets" / "app.js").read_text(encoding="utf-8")
    styles_css = (OUT_DIR / "assets" / "styles.css").read_text(encoding="utf-8")
    for page_file in (index_html, detail_html):
        assert '<main id="app" class="app single-page-app' in page_file and 'tabindex="-1"></main>' in page_file
        assert '<dialog id="lightbox"' in page_file
        assert '<script src="assets/data.js"></script>' in page_file
        assert '<script src="assets/app.js"></script>' in page_file
    assert '<body data-page="index">' in index_html
    assert '<body data-page="detail">' in detail_html
    for label in ("业务板块", "抖音罗盘·经营", "抖音罗盘·策略", "抖店", "千川"):
        assert label in app_js
    for label in ("截图证据区", "口径对照区", "回滚周期区", "新版表名"):
        assert label in app_js, f"single-page UI label missing: {label}"
    for retired_copy in ("对应视图名", "规范表名", "进入子表全量数据", "点击进入第四层", "主表原值", "问题字段数", "BBI缺失字段", "BBI有该字段但未取值", "表对应详细内容", "全部数字来自主表统计列", "该路径的字段总数", "路径涵盖的店铺", "字段统计区", "field-stat-inline", "field-hint", "object-card"):
        assert retired_copy not in app_js, f"retired UI copy still present: {retired_copy}"
    assert "class=\"inline-table-wrap\" id=\"table-' + row.row" in app_js
    assert "data-action=\"lightbox\"" in app_js
    for search_token in (
        "data-path-search",
        "id=\"path-search-results\"",
        "row.path.includes(query)",
        "input.value = ''",
        "scrollIntoView({ block: 'start' })",
    ):
        assert search_token in app_js, f"path-search implementation missing: {search_token}"
    assert ".path-search-results" in styles_css
    assert ".inline-table-wrap" in styles_css and ".path-detail .table-scroll" in styles_css
    for compact_token in ("table-head-link", "section-head-extra", "compare-value-text"):
        assert compact_token in app_js or compact_token in styles_css, f"v0.8 compact detail style missing: {compact_token}"
    assert "field-stat-inline" not in styles_css
    for row_height_token in ("data-equal-height-row", "bindEqualHeightRows", "syncEqualHeightRows", "card.style.minHeight"):
        assert row_height_token in app_js, f"v0.8 equal-height row logic missing: {row_height_token}"
    for navigation_token in ("renderCategoryNav", "data-category-nav", "data-category-nav-link"):
        assert navigation_token in app_js, f"v0.9 category navigation logic missing: {navigation_token}"
    for layer_token in (
        "renderPathLink(row)",
        "class=\"path-link\" id=\"path-' + row.row",
        "href=\"' + detailHref(row.row) + '\"",
        "renderDetailPage()",
        "detail.html?row=",
        "window.location.href = detailHref(row.row)",
        "detailHref(rowNumber)",
        "indexHref('path-' + first.row)",
        "class=\"path-links\"",
        "class=\"detail-back-link\"",
    ):
        assert layer_token in app_js, f"v1.0 two-layer implementation missing: {layer_token}"
    assert "href=\"#path-" not in app_js
    assert ".detail-page-main" in styles_css and ".detail-back-link" in styles_css
    for empty_category_token in (
        "if (rows.length === 0) return '';",
        "groups.map(renderCategoryGroup).filter(Boolean).join('')",
    ):
        assert empty_category_token in app_js, f"empty-category skip logic missing: {empty_category_token}"
    assert "category-empty" not in app_js and "category-empty" not in styles_css, "empty categories must not render a placeholder"
    path_link_rule = re.search(r"(?m)^\.path-link \{\s*scroll-margin-top:\s*(\d+)px;\s*\}", styles_css)
    assert path_link_rule and path_link_rule.group(1) == "96", "path links must keep the confirmed jump offset below browser chrome"
    for rail_style in (".category-nav", ".path-search-hint", "--rail-width: 232px", "--rail-offset", "position: fixed", "left: calc(100% + 12px)"):
        assert rail_style in styles_css, f"v0.9 floating control style missing: {rail_style}"
    assert "scrollIntoView({ block: 'start' })" in app_js

    preview_files = {path.name for path in (OUT_DIR / "预览").glob("*.png")}
    assert len(preview_files) == 15, f"expected 15 final preview images, got {len(preview_files)}"
    for preview_name in (
        "03-经营-路径列表.png",
        "04-路径详情-截图证据.png",
        "05-路径详情-口径与回滚.png",
        "06-路径详情-新版表名与内嵌子表.png",
        "11-移动端-路径列表.png",
        "15-移动端-新版表名与内嵌子表.png",
    ):
        assert preview_name in preview_files, f"missing v0.8 preview: {preview_name}"

    # 3) Every screenshot reference exists, with the expected placement/dedup count.
    unique_shots = set()
    placements = 0
    for row in rows:
        for slot in ("A", "B"):
            relative = row["screenshots"][slot]
            if relative:
                placements += 1
                unique_shots.add(relative)
                assert (OUT_DIR / relative).is_file(), f"missing screenshot {relative}"
    assert placements == 56 and len(unique_shots) == 51
    assert len(list((OUT_DIR / "assets" / "screenshots").glob("shot-*"))) == 51
    assert all((OUT_DIR / shot).stat().st_size > 0 for shot in unique_shots)

    # 4) Mapping workbook copy contains the complete filled "文件子表名" column.
    copy_wb = openpyxl.load_workbook(OUT_DIR / "映射校验" / "子表名顺序名单_含文件子表名.xlsx", data_only=False)
    copy_ws = copy_wb.worksheets[0]
    assert copy_ws["C1"].value == "文件子表名"
    copied = [copy_ws.cell(row, 3).value for row in range(2, 2 + len(mappings))]
    assert copied == [item["actual"] for item in mappings]
    assert [copy_ws.cell(row, 2).value for row in range(2, 2 + len(mappings))] == [item["canonical"] for item in mappings]
    assert all(copy_ws.cell(row, 3).value for row in range(2, 47))

    source_labels = [raw_text(original_order.cell(row, 3).value).strip() for row in range(2, 47)]
    if any(source_labels):
        assert raw_text(original_order.cell(1, 3).value).strip() == "文件子表名"
        assert source_labels == [item["actual"] for item in mappings], "source filled order list differs from mapping"

    source_hash = hashlib.sha256((SOURCE / MAIN_FILE).read_bytes()).hexdigest()
    print("VALIDATION PASSED")
    print(json.dumps({
        "source_sha256": source_hash,
        "source_order_list": order_path.name,
        "main_rows": len(rows),
        "valid_records": len(valid_rows),
        "effective_paths": meta["validPathRows"],
        "displayed_path_rows": len(display_rows),
        "suppressed_duplicate_rows": [(row["row"], row["table"]) for row in retained_rows],
        "error_rows": [],
        "path_source_counts": meta["pathSourceCounts"],
        "field_stats_source_columns": stat_columns,
        "mapped_sheets": len(mappings),
        "displayed_tables": len(displayed_tables),
        "extra_sheets": len(extra_sheets),
        "path_groups": data["pathGroups"],
        "exact_cell_text_comparison": True,
        "total_data_cells": total_cells,
        "distinct_header_shapes": len(header_shapes),
        "column_counts": sorted({shape[0] for shape in header_shapes}),
        "distinct_row_col_sizes": len(total_components),
        "screenshot_placements": placements,
        "unique_screenshots": len(unique_shots),
        "mapping_copy_rows": len(copied),
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
