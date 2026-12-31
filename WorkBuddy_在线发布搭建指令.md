# LC_data_check v2.0 · WorkBuddy 在线发布与维护工作流

> 适用对象：下一次获得 WorkBuddy 在线表格、文件上传和轻量发布工具的 Agent。  
> 本地基线：2026-12-31，三模块、66 个展示路径、13,942 条单元格长表记录。  
> **当前状态**：本目录已完成本地数据、静态站、六张待导入 CSV、在线还原适配器、校验工具和本说明；**尚未创建真实在线表，也没有本轮的真实发布链接**。不要编造表 ID、链接或“已发布/已验收”的结论。

本文件是本目录唯一有效的在线发布入口。不要套用交付物外层针对旧版单模块（44 条路径、5 张表）的旧打包说明或旧 ZIP。

## 0. 本次修改标注

本次修改只发生在 `LC_data_check/` 内；原始 Excel、交付物外的《调试问题记录.md》和旧发布 ZIP 均未改动。对应的 20 条历史调试问题处理情况如下。

| 调试项 | 本次落实方式 | 仍需在线完成/注意 |
|---|---|---|
| P01 统计口径 | README/设计说明固定写清：66 条展示路径；326 个表头格 + 13,616 个正文单元格 = 13,942 条长表记录；源码基线由 `validate_deliverable.py` 校验。 | 不得再称“13,942 条源数据”。 |
| P02 Python 依赖 | README 保留环境要求及本次验证命令；所有新增脚本只依赖 Python 标准库，构建/浏览器链不增加 npm 依赖。 | 执行前确认当前 Python 能导入 `openpyxl`、`PIL`、`lxml`；缺依赖就换环境，不要直接安装到来源不明的解释器。 |
| P03 拆表同步 | `export_online_csv.py` 同时导出六张表；`online_adapter.js` 合并 `lc_cells_a + lc_cells_b`；`rebuild_from_online_csv.py` 独立验回；静态/浏览器/适配器测试同步。 | 在线建表必须六张全建，不能漏 `lc_cells_b`。 |
| P04 占位符替换 | 新方案不再依赖“每张表必须有一个文本占位符”。`LCOnlineAdapter` 只依赖数据；WorkBuddy 自己写数据库引导脚本时只替换真实存在的表 ID 常量，逐项确认没有未替换占位符。 | 不要把空表（如无 B 图字段）当成缺占位符报错。 |
| P05 校验脚本缺陷 | `validate_deliverable.py`、`validate_exported_csv.py` 已按当前数据实际边界校验；在线读回比较按 0 起始数据逐字段比。 | 任何自写校验不得沿用旧版 `maxRow - 1` 的差一错误。 |
| P06 本地双击 | 根目录 `index.html` 与 `_build/site/index.html` 使用本地内嵌 `data.js`，不靠 `fetch(CSV)`，可 `file://` 打开。 | `_build/site` 是静态基线；线上页面必须改用六张在线表，不能上传后仍显示 `data.js` 静态快照。 |
| P07 体积风险 | `_build/site` 独立文件版共 77 个文件、不含源 Excel，总大小约 22.3 MiB；保留 71 张原 PNG。 | 若平台要求单 HTML，内联截图会明显变大；先测上传，被拒再考虑无损 WebP 等方案，不先降质。 |
| P08 平滑滚动 | 浏览器回归包含锚点/返回滚动；新增验证若写固定毫秒等待，须改为轮询到布局稳定。 | 不将固定 sleep 作为跨设备通过依据。 |
| P09 错误态选择器 | 页面错误卡片以 `#app [role="alert"]` 及空路径的结果判断，不依赖旧版 `[role=alert] p`。 | 用整个错误容器文本断言，避免 DOM 细节变化误报。 |
| P10 本机资源 | 本轮只用临时无头浏览器配置，未启动常驻预览服务。 | 下次验收结束停止自起服务、清理临时 Edge profile；不得用用户日常浏览器 profile。 |
| P11 单表 10,000 行 | 13,942 行固定拆为 `lc_cells_a.csv` 10,000 行 + `lc_cells_b.csv` 3,942 行；超过容量时导出器直接报错，不截断。 | 导入时逐表确认行数；a/b 都不能少，不可只导第一张。 |
| P12 CSV trim | 新增 `validate_exported_csv.py` 严格逐字段读回比对。当前导出值的首尾含空白样本：`lc_paths` 2 个字段、`lc_cells_a` 3 格、`lc_cells_b` 0 格。 | 每次 CSV 导入后用平台官方读回/导出能力取回六张 CSV 跑比较；发现 trim 就用平台记录更新接口逐条写回原值，再读回，不得静默接受。 |
| P13 SDK lint | 新增适配器、发布步骤和 schema 收集要求；静态 HTML 不再把 71 张图全部 base64 内嵌在一个文件。 | 给 lint 传 `--schema-file`（六张表实际字段并集，先全设 `type: text` 与平台要求核对）。若页面含内联大段资源，先复制清空图片数据再 lint；在线完整页仍必须实跑。 |
| P14 表 ID 字面量 | 适配器不绑定任何 ID；本说明要求每个数据库查询使用顶层常量字面量、每表独立 runner。 | 不要用 `window.LC_TABLE_IDS[name]` 或运行时拼表 ID 作为查询参数。 |
| P15 HTML 数据绑定标注 | 页面模板必须包含 `data-sp-bindable="database"` + `data-sp-database-id="<真实ID>"`，并让原始 HTML 中可扫描到。 | 不能只把属性藏在 JS 字符串里；按实际 lint 输出修正，元信息表与第二分片可无独立标注。 |
| P16 查询省略空键 | `online_adapter.js` 对缺键/null/undefined 统一视为空串并支持 `lc_paths` 缺 `screenshot_b` 等情况；`test_online_adapter.mjs` 已专门构造“删除所有空值键”的数据回归。 | 自写引导脚本也禁止按首行或前几行字段判断列；要做全行键并集，但若整列全空且平台不返回该键，以已知 schema 为准。 |
| P17 覆盖后必须重新发布 | 发布步骤改为“导入/覆盖 HTML → 再执行发布/上线动作 → 验证新版本”，两者分开。 | 只上传不重新发布等于旧页面；更新 CSV 则不应重新上传/重发布 HTML。 |
| P18 iframe、上下文和首屏慢 | 验收要求真实浏览器打开公开链接、附到实际 iframe、真实轮询等待；首页/详情均需截图。 | 不要用 `curl` 或 dump-dom 看不到正文就判定失败；加载慢时不要抢拍加载态。 |
| P19 热更新一致性 | `assets/app.js` 启动时执行 `validateRuntimeData()`；路径分类不在 `lc_categories` 中或子表缺失时拒绝渲染并显示错误卡片，不默默显示旧数据。 | 改分类名时同步改 `lc_paths.path_category`；下架分类要确认没有路径仍引用。 |
| P20 收尾与小问题 | README、设计说明、测试记录和六表数量统一到 v2.0；旧入口说明只读。 | 线上验收后保存实际链接、平台表标识、截图与控制台证据；清理临时文件/服务，不把临时地址写入基线。 |

## 1. 输入、产物与唯一数据口径

根目录是 `LC_data_check/`，以下命令均在根目录执行（本机在 DSH 中验证时可用捆绑 Python/Node，其他环境用能导入 `openpyxl/PIL` 的 Python 3.10+ 与 Node 22+）。

| 输入 | 说明 |
|---|---|
| `源数据/数据对比展示页面/<业务>/<模块>/` | 只读的三模块主工作簿、子表名顺序清单、主工作簿内嵌截图。不要修改或回写源 Excel。 |
| `assets/data.js` | 当前已构建的 v2.0 快照，供本地离线原型和导出器使用。 |
| `assets/app.js`、`styles.css`、`online_adapter.js`、`index.html` | 展示层与纯数据适配层；无在线凭据、无真实表 ID。 |

关键产物：

| 产物 | 生产脚本 | 用途 |
|---|---|---|
| `assets/data.js`、`assets/screenshots/`、`映射校验/映射校验报告.md` | `python _build/build_prototype.py` | 从源 Excel 重建本地数据与截图；不改源文件。 |
| `_build/site/` | `python _build/build_site.py` | 可上传的静态文件基线（`index.html`、`detail.html`、`assets/` 与 71 张实际引用的 PNG）；当前 77 文件。 |
| `_build/online_csv/lc_*.csv` + `manifest.json` | `python _build/export_online_csv.py --check` | 六张待导在线 CSV 与计数；`manifest.json` 不导入。 |
| 在线六张表 | WorkBuddy 平台工具，见第 3 节 | 页面运行时的唯一数据源。本目录没有它们的真实 ID。 |
| 线上页面 | WorkBuddy 轻量发布，见第 5 节 | 固定链接的只读展示；本轮未发布。 |

当前期望值（以 `_build/online_csv/manifest.json` 为准）：

```json
{"modules":3,"categories":19,"paths":66,"headers":326,"body_rows":2610,"body_cells":13616,"cells_total":13942,"cells_a":10000,"cells_b":3942}
```

- 源主表 67 条，经营有 1 条重复代表被抑制；页面只展示 66 条有效且 primary 的路径。输入里可能有 `valid=false` 或 `primary=false` 的记录，导出器已过滤；在线表也只应含过滤后的 66 行 `lc_paths`。
- 13,942 是 **表头格 + 正文数据格** 的长表行数，不是源数据条数，更不是 66 张子表。正文行只有 2,610 行，正文单元格 13,616 个。
- 没有截图的路径不生成空卡片，页面不出现“暂无截图”占位块。字段数为空显示“未填写”；有效 `0` 保留为 0。

## 2. 本地生成与发布前自检

按顺序执行；如果只修改了截图/Excel/顺序清单，才需要重建 `data.js` 和截图，否则不要无意义重建而改变快照时间。

```powershell
# 可选：源数据或构建脚本变化后重建（只读源文件）
python _build/build_prototype.py

# 重新生成静态上传基线与六张 CSV
python _build/build_site.py
python _build/export_online_csv.py --check

# 离线静态/数据/基线检查
python _build/validate_deliverable.py

# 在线适配器回归：原数据等价 + 缺键回归
node _build/test_online_adapter.mjs

# P19 一致性保护回归：分类缺失/子表缺失均拒绝渲染
node _build/test_consistency_guard.mjs

# 本地真实浏览器回归（WorkBuddy 环境有 Edge/等价浏览器时）
node _build/cdp_test.mjs
```

`export_online_csv.py --check` 应输出六表清单、`rows verified`、`ROUNDTRIP_OK` 和 `EXPORT_OK: 6 tables`。`validate_deliverable.py` 应输出 `checks=… failures=0` 与 `VALIDATION_OK`；`test_consistency_guard.mjs` 应输出 `CONSISTENCY_GUARD_OK`。任何一步失败先停在本地排查，不要带病上传。

若只是将平台读回的 CSV 放回离线验证，可运行：

```powershell
python _build/validate_exported_csv.py --expected _build/online_csv --actual <读回CSV目录>
python _build/rebuild_from_online_csv.py --csv-dir <读回CSV目录> --out _build/online_roundtrip/data.js
```

严格比较成功是 `EXPORT_COMPARE_OK`；读回数据本身未被其他程序改写时，重建应恢复 3 模块 / 66 路径 / 66 表。

## 3. 创建六张 WorkBuddy 在线表

WorkBuddy 当前若具备数据库工具，先查看平台实际工具说明（创建表、批量导入 CSV、查询、更新记录、导出/读取内容），不要仅凭旧版工具名假设接口。每张表使用自己的实际表 ID，并在本地记录一个平台表名→ID 的映射（该映射仅存发布工作记录，**不要提交到静态 HTML 或本目录**）。

| 在线表 | 导入文件 | 数据行数（不含 CSV 表头） | 主键/唯一性 | 用途 |
|---|---|---:|---|---|
| `lc_meta` | `_build/online_csv/lc_meta.csv` | 10 | `key` | 版本、生成日期、模块顺序等元信息 |
| `lc_modules` | `_build/online_csv/lc_modules.csv` | 3 | `module_id` | 策略/经营/抖店三个模块及标签 |
| `lc_categories` | `_build/online_csv/lc_categories.csv` | 19 | `(module_id, category_order)`；名称在模块内也唯一 | 分类顺序（其中 4 个计数为 0，页面自动隐藏空分类） |
| `lc_paths` | `_build/online_csv/lc_paths.csv` | 66 | `(module_id, row)`；`ordinal` 为展示顺序 | 路径、截图路径、口径、回滚、`stats_json`、`merged_json` |
| `lc_cells_a` | `_build/online_csv/lc_cells_a.csv` | 10,000 | `(module_id, row, record_kind, record_order, column_index)` | 单元格长表第一片（按导出顺序） |
| `lc_cells_b` | `_build/online_csv/lc_cells_b.csv` | 3,942 | 同上 | 单元格长表第二片，必须与第一片合并 |

字段名、顺序、每个值（包括空字符串、换行、首尾空白）都以导出的 CSV 为准。列如下：

- `lc_meta(key,value)`；`lc_modules(module_id,module_order,title,short_title,business,business_name,labels_json)`；`lc_categories(module_id,category_order,category_name,declared_count)`。
- `lc_paths(module_id,row,ordinal,serial,path,source_path,secondary_path,secondary_usable,path_source,path_category,table_name,screenshot_a,screenshot_b,bbi_dimension,platform_dimension,remark,bbi_rollback,platform_rollback,stats_json,merged_json)`。
- `lc_cells_a` / `lc_cells_b` 同构：`module_id,row,record_kind,record_order,column_index,cell_value`。`record_kind=header` 表示表头格，`body` 表示正文格；即便 `cell_value` 是空字符串也必须保留一条。
- 不要导出源 Excel 绝对路径、API、店铺范围、源元数据或其他未列入 CSV 的字段。不要改 `lc_modules.labels_json`、`lc_paths.stats_json/merged_json` 的 JSON 结构。

若平台先要求 schema：为每个字段使用实际可用的文本类型（旧记录成功做法是全部 `type: text`），数值索引列由适配器 `parseInt` 处理。表建好后先把实际 schema 保存为 `_build/online_schema.json`，给后续 lint/校验使用。

## 4. 导入后读回、修复与校验（不得省略）

1. **逐表记录结果**：六张均导入成功后，记录平台返回的表 ID、行数与导入时间；若 `lc_cells_a` 超限被拒，停下来报告，不截断、不删格、不自行改成每行一条子表。
2. **读回全部六张表**：使用平台当前的“读取数据库内容/导出 CSV”能力，把平台中的六张表重新导出到一个新的临时目录（不要用本地导出目录冒充读回）。表头行读取时仍应含列名；查询 API 可能省略空键，所以读回核对用平台原始导出文件，不用 `db.query` 的稀疏对象。
3. **严格比较**：运行 `python _build/validate_exported_csv.py --expected _build/online_csv --actual <读回目录>`。它逐字段区分空串、空格、换行、`0`，任何差异都会列出。
4. **修复 trim/丢值**：平台 CSV 导入已知会裁掉文本两端空白。当前需要重点核对的实际含空白位置：`lc_paths.csv` 的 `remark`、`bbi_rollback` 相关记录，以及 `lc_cells_a.csv` 中 `cell_value` 的 3 个空白/换行样本（以脚本差异输出为准）。用平台记录更新能力按原始 CSV 值逐条写回；再次读回，直到 `EXPORT_COMPARE_OK`。**不要**把本地 CSV 改成 trim 后的值来迎合平台，也不要把页面展示无差异当成数据保真。
5. **验证业务计数**：用六张还原数据确认 3 模块、66 路径、66 张展示表、13,942 个 cell 记录（10,000 + 3,942），15 个非空分类；再进入页面发布。

## 5. 生成在线页面并上传

### 5.1 页面数据链

`_build/site` 里的 `assets/data.js` 是本地快照，线上不能继续用它。线上运行的页面骨架、样式、渲染逻辑仍取 `_build/site/assets/{styles.css,app.js,online_adapter.js}`，但用下面的顺序替换数据入口：

```text
页面骨架 + 样式
  → 加载 online_adapter.js（定义 window.LCOnlineAdapter.reconstruct）
  → 平台数据库引导脚本：串行翻页查六张表，得到 rowsByTable
  → window.APP_DATA = LCOnlineAdapter.reconstruct(rowsByTable)
  → 最后加载 app.js（它读取唯一数据入口 window.APP_DATA）
```

顺序必须如此。若先加载 `app.js`，`window.APP_DATA` 尚未赋值，会直接显示“数据未加载”；若仍加载站点里的 `data.js`，会显示本地静态旧数据，均不合格。`online_adapter.js` 已带 UMD 式 `window.LCOnlineAdapter`，不访问网络，不做查询。

### 5.2 引导脚本必须遵守的规则

- **表 ID 字面量**：顶层定义六个字符串常量，实际值由 WorkBuddy 平台返回后填入；不要提交占位符，不要用数组/对象动态键作为 `databaseId`。每张表一个独立 runner，例如：

  ```js
  var LC_DB_META = "<实际字面量>";
  var LC_DB_MODULES = "<实际字面量>";
  var LC_DB_CATEGORIES = "<实际字面量>";
  var LC_DB_PATHS = "<实际字面量>";
  var LC_DB_CELLS_A = "<实际字面量>";
  var LC_DB_CELLS_B = "<实际字面量>";
  ```

  并用平台当前 SDK 的实际方法（旧版记录为 `db.query({databaseId: LC_DB_META, pageSize: 200, startCursor: cursor})`）逐页查；每个 runner 必须只引用自己的常量。
- **翻页完整**：每张表从空 cursor 开始，读一页后按实际响应的 `hasMore`/`nextCursor`（以当前 SDK 为准）继续；前一页完成再请求下一页，不 `Promise.all`、不并发、不凭记录数猜测已读完、不 `try/catch` 后给空数据或旧数据续命。旧上限记录是 200 条/页、20 QPS。
- **缺空键**：平台查询结果会省略空值键。`online_adapter.js` 的 `text()` 把缺键/null/undefined 当空串；WorkBuddy 自写引导脚本若需要列校验，必须对全量记录求键并集，并对照已知 schema；不要因首批行没有 `screenshot_b` 判缺列，也不要用 `Object.keys(rows[0])` 决定列。
- **失败可见**：六张任一查询失败或超时，停止重建并显示 `role="alert"` 错误卡片（例如“在线数据加载失败：<表名> <原因>”），不启用本地 `data.js` 兜底、不展示空页假成功。加载期间先显示“正在加载在线数据…”的可见状态，防止把加载慢误认坏页。
- **只读**：引导脚本只调用查询/读取接口，绝不 `insert/update/delete`，不在线上打开任何编辑入口。
- **数据绑定标注**：原始 HTML 中对触发数据库读取/渲染的容器写 `data-sp-bindable="database" data-sp-database-id="<对应真实ID>"`；若模板由脚本生成，直接把属性写进静态 HTML 的字符串字面量，不仅放在 JS 变量/字典里。按平台 `lint_database_sdk_usage` 的当前规则逐项修，不到“文档没提”就忽略。

引导脚本可以写成独立 `assets/online_boot.js` 内联或同目录加载；`index.html` 中 `app.js` 的 `<script>` 必须排在引导完成后。动态加载方案可用：

```text
await queryAll(...) → rebuild → 创建 <script src="assets/app.js"> → 等待 onload
```

若 `app.js` 是内联脚本，它必须在重建完成后才执行；不能只把 `<script src=data.js>` 删掉却保持 app.js 先执行。`detail.html` 只是旧链接转发壳，线上入口以 `index.html` 为准。

### 5.3 截图处理

- 首选：把 `_build/site/assets/screenshots/` 的 71 张 PNG 随静态目录一起上传；`lc_paths.screenshot_a` / `screenshot_b` 存的是 `assets/screenshots/shot-*.png` 相对路径，此时不用重写数据。
- 若平台只支持上传一个 HTML 文件，不得留下相对本地文件路径。把 `lc_paths` 中每个非空截图路径替换成平台静态资源 URL，或在引导层把该图转成 data URL 后再交给渲染。只有实际有截图的位置才处理；空字符串保持空。
- 保留原始 PNG 保真，71 张图片不是每条路径都有 B 图。若因单页体积被拒，再评估无损 WebP/降采样等备选并重新验收清晰度；不要静默省略截图。

### 5.4 构建与上传

1. 在 `_build/site` 基础上复制出线上临时目录（例如 `_build/online_site`，最终是否保留由发布 WorkBuddy 决定），按 5.1–5.3 改写 HTML/引导脚本，并按实际表 ID 填入常量与绑定属性。
2. 用平台 lint（带 `--schema-file _build/online_schema.json`）检查原始 HTML/脚本。旧记录里 24MB 单页 lint 很慢，可在**同源副本**中仅清空内联截图大字符串后再 lint，生产文件仍完整保留；记录 lint 版本、命令、输出与清理范围。若当前 HTML 外置截图已足够小，可直接 lint 完整文件。
3. 使用 WorkBuddy 当前文件上传/导入能力上传线上目录（或平台要求的单个 HTML 与图片资源）。上传前确认没有把源 Excel、`_build/*.py`、在线表 ID 清单、临时 profile、本地绝对路径带入公开目录。
4. 按平台惯用入口完成轻量发布：`分享 → 发布 → 发布为网站`。旧记录中的 `import_html.py index.html --node-block-id …` 和 `publish_page.py --node-id …` 只是当时工具名的线索，以当前工具说明为准；**导入不等于上线**，导入/覆盖后必须另执行一次发布/上线动作。
5. 发布后人工/脚本都要使用**实际公开链接**验证，不能把本地 `file://`、预览服务地址或 `_build/site` 路径当线上链接。

## 6. 上线验收与发布后维护

### 6.1 验收清单（全部用真实公开链接）

- [ ] 匿名/未登录浏览器或新会话能打开实际链接；实际页面资源来自发布版本，不引用本机路径。
- [ ] 首页显示三个模块、66 条展示路径、15 个可见分类（`lc_categories` 另有 4 个空分类不显示）、顶部概览数字正确。
- [ ] 三模块各抽查路径：策略/经营的“抖音罗盘”语义与抖店的“数仓表名”标签正确，滚动/搜索/返回不丢位置。
- [ ] 逐个（至少自动化遍历）检查 66 条详情路由与 66 张内嵌表：表头、正文行数、列数、空单元格与源一致；13,942 个 cell 记录无截断。
- [ ] 截图：71 个不同 PNG、78 个槽位（A+B）；有 B 的路径判为双图/并排，仅 A 的居中，2 条全无图的路径没有“暂无截图”空卡；灯箱打开、缩放、拖动、Esc 正常。
- [ ] 390×844 移动视口无页面级横向溢出；超宽表格只在自身容器横向滚动。
- [ ] 全流程无 console.error、无未处理异常、无 404/网络错误；首屏在真实网络下等待完成并记录耗时（历史参考 37–43 秒，不用虚拟时间或抢拍加载态）。
- [ ] 只用浏览器阅读器/设备测试无法在页面插入/编辑/删除数据；页面未暴露写接口。
- [ ] 发布范围、匿名可读性和撤销入口已记录；不要把组织内可见误报为公开可访问。

### 6.2 两种更新必须分开实测

**A. 只更新在线 CSV（不换 HTML/截图/结构）**

1. 在 WorkBuddy 数据库/表格中修改一个用于验证的非关键文本字段，例如 `lc_paths` 某条的 `remark`；不要改源文件或本地 `data.js`。
2. 不改动上传的 HTML、不重新发布页面，打开同一公开链接刷新（如平台有缓存，等待或再开新上下文）。
3. 确认详情/列表显示新文本；确认链接未变；检查没有旧值残留。
4. 如要恢复，写回原值并读回核对。若页面因分类/表引用不一致而显示错误卡片，这是有意的一致性保护：同步再改关联字段，或恢复原值，不要把错误卡片藏掉。
5. 任何直接写在线表后的数据要重新读回/对比，保证不是 UI 假刷新。

**B. 改 HTML/CSS/JS/截图/源结构**

1. 重新生成并校验本地站与导出 CSV（如结构变了需重新建表或按新基线迁移并重测 P11/P12/P16）。
2. 上传新 HTML/资源到同一发布节点（按平台支持的方式），然后**再执行一次发布/上线**。只上传不发布，外壳 iframe 仍指旧版本；这是历史 P17 实测行为。
3. 刷新公开链接，核对新版本静态资源地址或页面行为已变化；确认公开范围与数据表关联未被覆盖清空。旧版本链接/缓存不要当成功证据。

> 平台官方只承诺已观察到的“轻量发布 HTML/CSS 用固定链接、在线表格变更可被页面读取”能力；不承诺链接永久有效、自定义域名、Excel 定时自动发布或改版链接必然不变。实际链接、表 ID、权限、截图留在发布工作记录中，不写回本目录基线。

## 7. 验收证据与收尾

发布完成后至少保存：实际公开链接、平台发布节点标识、六张在线表标识与行数、schema/lint 输出、读回 CSV 比对输出、匿名首页与详情截图、移动视口截图、控制台/网络异常计数、热更新前后对照、HTML 覆盖重发对照、公开范围与撤销方法。结束前停止自起的本地服务器、关闭临时浏览器、删除临时 profile（不要删除原始数据或已发布文件）。

如果当前 WorkBuddy **没有**可用的在线数据库或发布工具：做到本目录离线基线、六张 CSV 与可交接说明为止；在交接里明确写“未建表、未发布、无真实链接”，不要用旧链接/旧表 ID 冒充本次结果。

## 8. 异常速查

| 现象 | 先检查 | 正确处理 |
|---|---|---|
| 页面提示“数据未加载” | `APP_DATA` 是否在 app.js 之前赋值 | 按 5.1 调脚本顺序；不要加回 `data.js` 掩盖错误。 |
| 线上只有“正在加载”很久 | 网络、平台 iframe、每页 cursor、是否重复/死循环 | 加可观测的分页日志与超时；真实等待到 66 条路径出现，不要并发乱翻或抢拍。 |
| 缺列 `screenshot_b` 等 | 是否用稀疏查询结果/首批行推断列 | 用 `online_adapter.js` 的空键处理；列校验取全行键并集并参照 schema。 |
| “路径分类不在 lc_categories 中” | 是否只改分类名未改路径 | 同步 `lc_paths.path_category`；不要放行错误数据。 |
| CSV 金额/编号格式变了 | 是否被平台当数字/日期解析 | 统一用文本列，重新导入并读回严格比较；保留前导 0、空串、0 与 `null` 的区别。 |
| CSV 导入后首尾空白消失 | P12 trim | 按原始值逐条更新并读回，直到逐字段 0 差异；不可修改本地基准。 |
| 单表导入被拒 `exceeds max 10000` | 是否多导了未分片 cells 或超过 10,000 的新数据 | 只允许按导出器当前分片导入六表；数据增长超过设计要改分片策略并重验，不截断。 |
| SDK lint 报 schema 空 / 表 ID 非字面量 / 绑定标注 | P13–P15 | 传实际 schema；每表常量字面量+runner；原始 HTML 内联 `data-sp-bindable`/`data-sp-database-id`。 |
| 上传 HTML 后链接内容没变 | 是否只上传未发布 | 执行平台发布/上线动作，再核对 iframe/静态版本与线上行为。 |
| 改数据后刷新没生效 | 是否改错表/字段、平台缓存、页面用了静态 `data.js` | 先确认线上是六表重建、读回正确，再处理缓存；不要用重新上传 HTML 假装热更新成功。 |
| 页面空白/报错但本地正常 | `window.APP_DATA` 空、在线行缺失、字段类型或图片 404 | 在真实 iframe 上下文读控制台与网络；先修数据和初始化，不切回本地快照。 |

更详细的本地设计、字段和基线见同目录 `README.md`、`设计说明.md`；历史现场记录只读保存于 `../调试问题记录.md`，其中的旧链接、旧表 ID 和旧 5 表命名不属于本次发布基线。
