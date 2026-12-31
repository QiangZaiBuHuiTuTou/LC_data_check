"""Independent v2.0 acceptance checks for the multi-module LC_data_check prototype.

Run from any working directory:
    python _build/validate_deliverable.py

The script reads the source workbooks and the packed front-end data separately.
It never writes to the source workbooks or to assets/data.js.
"""
from __future__ import annotations

import json
import csv
import re
import struct
import sys
import warnings
from collections import Counter
from datetime import datetime
from pathlib import Path

import openpyxl

warnings.filterwarnings("ignore", category=UserWarning)
ROOT = Path(__file__).resolve().parents[1]
DATA_JS = ROOT / "assets" / "data.js"
SOURCE_ROOT = ROOT / "源数据" / "数据对比展示页面"
EXPECTED_MODULES = ["strategy", "operation", "doudian"]
EXPECTED_IDS = {
    "strategy": ("抖音罗盘·策略", 9),
    "operation": ("抖音罗盘·经营", 45),
    "doudian": ("抖店", 13),
}
failures: list[str] = []
checks = 0


def check(condition: bool, message: str) -> None:
    global checks
    checks += 1
    if not condition:
        failures.append(message)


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


def extract_sheet(ws):
    all_rows = list(ws.iter_rows(values_only=True))
    right = 0
    for row_values in all_rows:
        for idx, value in enumerate(row_values, 1):
            if not is_blank(value):
                right = max(right, idx)
    if right == 0:
        return [], [], 0, 0
    last = 0
    for r_idx in range(len(all_rows), 0, -1):
        if any(not is_blank(value) for value in all_rows[r_idx - 1][:right]):
            last = r_idx
            break
    headers = [raw_text(value) for value in all_rows[0][:right]]
    rows = [[raw_text(value) for value in all_rows[r_idx][:right]] for r_idx in range(1, last)]
    return headers, rows, len(headers), len(rows)


def png_size(path: Path):
    data = path.read_bytes()
    if len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        return None
    return struct.unpack(">II", data[16:24])


def main() -> int:
    text = DATA_JS.read_text(encoding="utf-8")
    check(text.startswith("window.APP_DATA = "), "assets/data.js 缺少 window.APP_DATA 前缀")
    body = text[len("window.APP_DATA = ") :].strip()
    check(body.endswith(";"), "assets/data.js 缺少末尾分号")
    data = json.loads(body.rstrip(";"))
    check(set(data) == {"meta", "modules"}, "data.js 顶层字段应仅为 meta/modules")
    meta = data["meta"]
    modules = data["modules"]
    check(meta["schemaVersion"] == "2.0", "meta.schemaVersion 必须为 2.0")
    check(meta["sourceRoot"] == "源数据/数据对比展示页面", "meta.sourceRoot 应为新的统一源数据目录")
    check(meta["moduleOrder"] == EXPECTED_MODULES, "meta.moduleOrder 顺序不正确")
    check([m["id"] for m in modules] == EXPECTED_MODULES, "modules 应包含 strategy / operation / doudian")
    check(meta["moduleCount"] == 3, "meta.moduleCount 应为 3")

    total_rows = total_valid = total_display = total_tables = total_subtables = 0
    all_referenced_shots: set[str] = set()

    for module in modules:
        mid = module["id"]
        mmeta = module["meta"]
        expected_title, expected_main = EXPECTED_IDS[mid]
        check(module["title"] == expected_title, f"{mid}: 标题不正确")
        check(mmeta["mainRecords"] == expected_main, f"{mid}: 主表记录数不是 {expected_main}")
        check(mmeta["displayedPathRows"] == sum(1 for r in module["rows"] if r["primary"]), f"{mid}: displayedPathRows 与展示行数不一致")
        check(mmeta["validRecords"] == sum(1 for r in module["rows"] if r["valid"]), f"{mid}: validRecords 与 valid 行数不一致")
        check(not module["errors"], f"{mid}: 仍有解析错误 {module['errors'][:2]}")
        check(len(module["rows"]) == mmeta["mainRecords"], f"{mid}: rows 数与主表记录数不一致")
        check(all(r["valid"] for r in module["rows"]), f"{mid}: 存在未通过字段映射的主表行")
        check([r["row"] for r in module["rows"]] == list(range(2, mmeta["mainRecords"] + 2)), f"{mid}: 主表行号不连续")

        primary_rows = [r for r in module["rows"] if r["primary"]]
        suppressed_rows = [r for r in module["rows"] if r["valid"] and not r["primary"]]
        check(len(primary_rows) == mmeta["displayedPathRows"], f"{mid}: primary 行数与 displayedPathRows 不一致")
        for row in suppressed_rows:
            check(row["valid"] and row["suppressedReason"], f"{mid}: 被抑制的第 {row['row']} 行不是有效重复路径")
            check(bool(row["duplicateGroupSize"]), f"{mid}: 被抑制的第 {row['row']} 行缺少重复组大小")
        check(mmeta["duplicatePathGroups"] == len(module["duplicateGroups"]), f"{mid}: duplicatePathGroups 计数不一致")
        for group in module["duplicateGroups"]:
            check(group["primaryRow"] in {r["row"] for r in primary_rows}, f"{mid}: 重复组代表行不是 primary")
            check(all(x["row"] in {r["row"] for r in suppressed_rows} for x in group["retainedRows"]), f"{mid}: 重复组中包含非抑制行")

        path_counts = Counter(r["pathCategory"] for r in primary_rows)
        for group in module["pathGroups"]:
            check(path_counts.get(group["name"], 0) == group["count"], f"{mid}: 分类 {group['name']} 的计数不一致")
        check(mmeta["pathGroupCount"] == len(module["pathGroups"]), f"{mid}: pathGroupCount 不一致")
        check(mmeta["nonEmptyPathGroupCount"] == sum(1 for g in module["pathGroups"] if g["count"]), f"{mid}: nonEmptyPathGroupCount 不一致")
        check(set(path_counts) <= {g["name"] for g in module["pathGroups"]}, f"{mid}: 行分类不在导航分组中")

        table_names = list(module["tables"])
        check(len(table_names) == mmeta["mappedTables"], f"{mid}: mappedTables 计数不一致")
        check(len(table_names) == len(set(table_names)), f"{mid}: 表名重复")
        check([entry["canonical"] for entry in module["mapping"]] == table_names, f"{mid}: mapping 与 tables 顺序不一致")
        for table_name in table_names:
            table = module["tables"][table_name]
            check(table["canonical"] == table_name and table["actual"] == table_name, f"{mid}: 表 {table_name} 的 canonical/actual 不一致")
            check(table["actual"] in module["tables"], f"{mid}: 表 {table_name} 的实际名未映射到 tables")
            check(table["columnCount"] == len(table["headers"]) and table["rowCount"] == len(table["rows"]), f"{mid}: 表 {table_name} 的尺寸汇总不一致")
            check(all(len(row) == table["columnCount"] for row in table["rows"]), f"{mid}: 表 {table_name} 的单元格行列数不齐")
            check(table["displayed"] == any(r["table"] == table_name and r["primary"] for r in module["rows"]), f"{mid}: 表 {table_name} 的 displayed 标记不正确")
        for row in module["rows"]:
            check(row["table"] in module["tables"], f"{mid}: 第 {row['row']} 行引用的子表 {row['table']} 不在 tables 中")
            if row["primary"]:
                check(row["table"] and module["tables"][row["table"]]["displayed"], f"{mid}: 第 {row['row']} 行子表未标记显示")

        # Source workbook checks, independent of the build process.
        source_path = SOURCE_ROOT / mmeta["sourceRelativePath"]
        check(source_path.is_file(), f"{mid}: 源文件不存在 {source_path}")
        if source_path.is_file():
            wb = openpyxl.load_workbook(source_path, data_only=False)
            try:
                real_names = wb.sheetnames
                main_name = real_names[0]
                check(mmeta["mainSheet"] == main_name, f"{mid}: mainSheet 应为 {main_name}")
                main_ws = wb[main_name]
                nonempty_main = sum(1 for row_values in main_ws.iter_rows(min_row=2, values_only=True) if any(not is_blank(v) for v in row_values))
                # The final combined title/remark row is not a path record. The build
                # records recognized data rows only, so count rows with a path/text table.
                check(mmeta["validRecords"] <= nonempty_main, f"{mid}: validRecords 超过主表非空行数")
                all_nonmain = real_names[1:]
                check(len(all_nonmain) == mmeta["totalSubtables"], f"{mid}: totalSubtables 与源工作簿不一致")
                mapped_names = set(table_names)
                extras = sorted(set(all_nonmain) - mapped_names)
                check(sorted(module["extras"]) == extras, f"{mid}: extras 与源工作簿未映射子表不一致")
                check(mmeta["extraSubtables"] == len(extras), f"{mid}: extraSubtables 计数不一致")
                check(len(all_nonmain) == len(table_names) + len(extras), f"{mid}: mapped+extra 未覆盖全部源子表")
                for ws in wb.worksheets[1:]:
                    if ws.title not in module["tables"]:
                        continue
                    headers, rows, cols, row_count = extract_sheet(ws)
                    table = module["tables"][ws.title]
                    check(table["headers"] == headers, f"{mid}: 表 {ws.title} 表头/空白列与源工作簿不一致")
                    check(table["rows"] == rows, f"{mid}: 表 {ws.title} 单元格内容或尾部空白裁剪与源工作簿不一致")
                    check(table["columnCount"] == cols and table["rowCount"] == row_count, f"{mid}: 表 {ws.title} 尺寸与源工作簿不一致")
                    check(table["dimensions"]["rawRows"] == ws.max_row and table["dimensions"]["rawCols"] == ws.max_column, f"{mid}: 表 {ws.title} 原始尺寸记录不一致")
            finally:
                wb.close()

            # Completed order checklist: C column must contain real non-main names,
            # in the same relative order as the actual workbook.
            order_path = source_path.parent / mmeta["orderFileName"]
            check(order_path.is_file(), f"{mid}: 顺序清单不存在 {order_path.name}")
            if order_path.is_file():
                owb = openpyxl.load_workbook(order_path, read_only=True, data_only=True)
                try:
                    ows = owb.worksheets[0]
                    orows = list(ows.iter_rows(values_only=True))
                    check(tuple(str(v).strip() if v is not None else "" for v in orows[0][:3]) == ("顺序", "真实子表名", "文件子表名"), f"{mid}: 顺序清单表头异常")
                    filled = [str(r[2]).strip() for r in orows[1:] if r and any(not is_blank(v) for v in r)]
                    check(len(filled) == len(orows) - 1, f"{mid}: 顺序清单存在空行或尾部缺失")
                    check(all(filled), f"{mid}: 顺序清单第三列仍有空白")
                    check(all(len(r) >= 3 and str(r[1]).strip() == str(r[2]).strip() for r in orows[1:] if r), f"{mid}: 清单真实子表名与文件子表名不一致")
                    expected_order = [name for name in real_names[1:] if name in set(filled)]
                    check(filled == expected_order, f"{mid}: 清单顺序与实际工作簿子表顺序不一致")
                    if mid in ("strategy", "doudian"):
                        check(len(filled) == len(real_names) - 1, f"{mid}: 清单应覆盖全部非主子表")
                finally:
                    owb.close()

        # Screenshot payload integrity and presence/absence counts.
        shot_counts = Counter()
        rows_with = rows_without = 0
        for row in module["rows"]:
            shots = row["screenshots"]
            check(set(shots) == {"A", "B"}, f"{mid}: 第 {row['row']} 行 screenshots 键不完整")
            for slot in ("A", "B"):
                rel = shots.get(slot)
                if rel:
                    shot_counts[slot] += 1
                    all_referenced_shots.add(rel)
                    check(rel.startswith("assets/screenshots/") and "/" not in rel.removeprefix("assets/screenshots/"), f"{mid}: 截图路径不在预期目录 {rel}")
                    shot_path = ROOT / rel
                    check(shot_path.is_file(), f"{mid}: 截图不存在 {rel}")
                    if shot_path.is_file():
                        dimensions = png_size(shot_path)
                        check(dimensions is not None and dimensions[0] >= 100 and dimensions[1] >= 100, f"{mid}: 截图不是有效的大尺寸 PNG {rel}")
            has_shot = any(shots.get(slot) for slot in ("A", "B"))
            if row["valid"]:
                rows_with += int(has_shot)
                rows_without += int(not has_shot)
        check(dict(shot_counts) == {k: v for k, v in mmeta["screenshotsBySlot"].items() if v}, f"{mid}: screenshotsBySlot 计数不一致")
        check(rows_with == mmeta["rowsWithScreenshots"] and rows_without == mmeta["rowsWithoutScreenshots"], f"{mid}: 有图/无图记录计数不一致")
        check(mmeta["mainScreenshotImagesUsed"] == sum(shot_counts.values()), f"{mid}: 使用截图数与实际引用数不一致")
        if mid == "strategy":
            check(dict(shot_counts) == {"A": 8} and rows_without == 1, "strategy 应为 A 图 8、B 图 0、无图 1")
        elif mid == "operation":
            check(dict(shot_counts) == {"A": 45, "B": 11} and rows_without == 0, "operation 应为 A 图 45、B 图 11、无图 0")
        elif mid == "doudian":
            check(dict(shot_counts) == {"A": 12, "B": 2} and rows_without == 1, "doudian 应为 A 图 12、B 图 2、无图 1")

        total_rows += len(module["rows"])
        total_valid += mmeta["validRecords"]
        total_display += sum(1 for r in module["rows"] if r["primary"])
        total_tables += len(table_names)
        total_subtables += len(all_nonmain) if source_path.is_file() else 0

    check(meta["mainRecords"] == total_rows == 67, f"meta.mainRecords 总计数错误: {total_rows}")
    check(meta["validRecords"] == total_valid == 67, f"meta.validRecords 总计数错误: {total_valid}")
    check(meta["displayedPathRows"] == total_display == 66, f"meta.displayedPathRows 总计数错误: {total_display}")
    check(meta["suppressedDuplicateRows"] == total_rows - total_display == 1, "meta.suppressedDuplicateRows 应为 1")
    check(meta["mappedTables"] == total_tables == 67, f"meta.mappedTables 总计数错误: {total_tables}")
    check(meta["totalSubtables"] == total_subtables == 72, f"meta.totalSubtables 总计数错误: {total_subtables}")
    check(meta["extraSubtables"] == total_subtables - total_tables == 5, "meta.extraSubtables 应为 5")
    check(len(all_referenced_shots) == 71, f"应引用 71 个去重截图，实际 {len(all_referenced_shots)}")
    actual_pngs = {str(p.relative_to(ROOT)).replace("\\", "/") for p in (ROOT / "assets" / "screenshots").glob("*.png")}
    check(actual_pngs == all_referenced_shots, "assets/screenshots 中存在未引用或缺失的 PNG")

    # No v1 single-module authority should remain in the browser code.
    app = (ROOT / "assets" / "app.js").read_text(encoding="utf-8")
    check("DATA.rows" not in app and "DATA.tables" not in app and "DATA.pathGroups" not in app, "app.js 仍引用旧版单模块 DATA 字段")
    check("is-missing" not in app and "暂无截图" not in app, "app.js 仍有旧版无截图占位卡")
    check("is-single" in app and "availableSlots.length === 1" in app, "app.js 未区分单图证据布局")
    check("detail.html?module=" not in app, "app.js 仍把详情链接指向旧版多页地址")
    check("return '#/detail/' + encodeURIComponent(module.id)" in app, "app.js 未生成单页 hash 详情路由")
    check("window.addEventListener('hashchange'" in app, "app.js 未监听 hash 路由切换")
    redirect = (ROOT / "detail.html").read_text(encoding="utf-8-sig")
    check("assets/app.js" not in redirect and "window.location.replace('index.html#/detail/'" in redirect, "detail.html 应为旧链接兼容跳转，而不是第二套应用页面")

    # Online publication support must be present, not only promised in prose.
    for relative in (
        "WorkBuddy_在线发布搭建指令.md",
        "_build/build_site.py",
        "_build/export_online_csv.py",
        "_build/rebuild_from_online_csv.py",
        "_build/validate_exported_csv.py",
        "_build/test_online_adapter.mjs",
        "_build/test_consistency_guard.mjs",
        "assets/online_adapter.js",
        "_build/online_csv/manifest.json",
    ):
        check((ROOT / relative).is_file(), f"在线发布配套文件缺失：{relative}")
    check("function validateRuntimeData" in app and "路径分类不在 lc_categories 中" in app,
          "app.js 缺少分类/子表一致性拒绝渲染保护（P19）")
    adapter = (ROOT / "assets" / "online_adapter.js").read_text(encoding="utf-8")
    check("LCOnlineAdapter" in adapter and "reconstruct" in adapter, "online_adapter.js 缺少公开还原接口")
    check("lc_cells_a" in adapter and "lc_cells_b" in adapter, "online_adapter.js 必须合并两个 cells 分片")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    design = (ROOT / "设计说明.md").read_text(encoding="utf-8")
    guide = (ROOT / "WorkBuddy_在线发布搭建指令.md").read_text(encoding="utf-8")
    check("WorkBuddy_在线发布搭建指令.md" in readme and "项目交付物旁" not in readme,
          "README 应指向同目录的在线发布搭建指令，而不是旧包旁说明")
    check("WorkBuddy_在线发布搭建指令.md" in design, "设计说明应引用同目录的在线发布搭建指令")
    for token in ("P01", "P11", "P12", "P14", "P15", "P16", "P17", "P19", "P20"):
        check(token in guide, f"搭建指令缺少调试项修复说明：{token}")
    check("#/business/<business>" not in design and "#/search/<encoded>" not in design,
          "设计说明仍描述不存在的旧路由")
    csv_dir = ROOT / "_build" / "online_csv"
    expected_rows = {
        "lc_meta.csv": 10, "lc_modules.csv": 3, "lc_categories.csv": 19,
        "lc_paths.csv": 66, "lc_cells_a.csv": 10000, "lc_cells_b.csv": 3942,
    }
    for name, expected in expected_rows.items():
        with (csv_dir / name).open("r", encoding="utf-8", newline="") as handle:
            actual = sum(1 for _ in csv.reader(handle)) - 1
        check(actual == expected, f"{name} 数据行数应为 {expected}，实际 {actual}")

    # A compact integrity fingerprint used in the handoff record.
    import hashlib

    print(f"ROOT={ROOT}")
    print(f"checks={checks} failures={len(failures)}")
    print("module_counts=" + json.dumps({m["id"]: {k: m["meta"][k] for k in ("mainRecords", "displayedPathRows", "mappedTables", "extraSubtables", "screenshotsBySlot", "rowsWithoutScreenshots")} for m in modules}, ensure_ascii=False))
    print(f"tables_verified={total_tables} subtables_seen={total_subtables} screenshots_unique={len(all_referenced_shots)}")
    print("data_sha256=" + hashlib.sha256(DATA_JS.read_bytes()).hexdigest())
    if failures:
        print("FAILURES:")
        for failure in failures:
            print(" - " + failure)
        return 1
    print("VALIDATION_OK: all three modules, source subtable snapshots, filled order checklists, screenshots and v2 browser structure passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
