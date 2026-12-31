# LC_data_check 数据对照工作台 v2.0

> 更新日期：2026-12-31。当前为**三模块静态离线原型**，可直接双击根目录的 `index.html` 使用；它本身不是线上发布链接。线上固定链接、六张 WorkBuddy 在线 CSV 的建表与验收，以同目录的《WorkBuddy_在线发布搭建指令.md》为准；目录外旧版单模块打包说明与旧 ZIP 不再作为入口。

## 1. 本轮修订（v2.0）

本轮把原来只面向“抖音罗盘·经营 44 条”的页面改成按源目录自动发现模块的多板块版本，同时落实上一轮线上调试中确认的规则。

| 修订点 | 实际改动 | 对应调试问题 |
|---|---|---|
| R01 数据源改为三模块 | 从 `源数据/数据对比展示页面/` 发现并构建抖音罗盘·策略、抖音罗盘·经营、抖店。默认源不再写死为单一经营目录。 | 后续板块新增；页面不再依赖经营单模块快照 |
| R02 补齐并校验子表名清单 | 策略清单 9 行、抖店清单 13 行的“文件子表名”已按主工作簿真实非主表顺序填写；构建只读取清单，不回写源文件。经营同时有空白版和已填写版，取已填写版。 | 子表映射、表名核对 |
| R03 记录与分类加模块维度 | `data.js` 升级到 `schemaVersion: 2.0`；三个模块各自保存路径、分类、统计与表格，`row` 只在模块内唯一。 | 多模块编辑时避免同名 ID 串行 |
| R04 详情截图按实际字段显示 | 无截图的字段不生成卡片、不占位；只有一张时居中；A/B 都有时并排。原来“固定两张卡片 + 暂无截图占位”的规则作废。 | 截图证据区与验收规则更新 |
| R05 统计空值与有效 0 | 无统计值的模块或记录保持 `null`，页面字段数显示“未填写”；有效 `0` 保留为 0。导出在线 CSV 时空值留空，仅在约定列还原为 `null`。 | P12 导入保真、空值不能与 0 混用 |
| R06 大表分片 | 页面表格单元格记录共 **13,942** 行，超过单张在线表 10,000 行实测上限，发布时拆为 `lc_cells_a`（10,000）和 `lc_cells_b`（3,942）。 | P11 单表 10,000 行限制 |
| R07 在线发布适配规范 | 新说明书要求导出六个 CSV、保留复合主键、读回核对 trim/空键、分片并集、重新发布与只读验收。 | P11–P20，尤其是 P12、P16、P17、P18、P19 |
| R08 界面模块化 | 首页业务卡、业务分组、模块列表、跨模块搜索、模块内分类筛选、单页详情与灯箱均按模块数据渲染；未知新模块可进入通用列表，新顶级业务若要专门卡片/配色仍需补前端映射。 | 后续按目录扩板块，不写死经营 |
| R09 在线发布配套落地 | 新增六张 CSV 导出器、严格读回比较器、纯数据在线还原适配器、静态上传站生成器、发布工作流说明和回归测试。`app.js` 补上分类/子表一致性拒绝渲染保护。线上真实建表与发布仍留待有 WorkBuddy 工具时执行。 | 修复旧文档“声称有配套、目录里没有”的缺口；对应本轮调试记录 P01–P20 |

详细证据和每行映射见 `映射校验/映射校验报告.md`。

## 2. 当前基线

以根目录 `assets/data.js`（由构建脚本生成）为准：

| 项目 | 策略 | 经营 | 抖店 | 合计 |
|---|---:|---:|---:|---:|
| 主表原始记录 | 9 | 45 | 13 | 67 |
| 有效记录 | 9 | 45 | 13 | 67 |
| 页面展示路径 | 9 | 44 | 13 | **66** |
| 被抑制的共用路径 | 0 | 1 | 0 | 1 |
| 分类总数 / 非空展示 | 3 / 3 | 13 / 9 | 3 / 3 | 23 / 15 |
| 页面实际引用的表 | 9 | 44 | 13 | **66** |
| 表头单元格 | 36 | 226 | 64 | **326** |
| 正文行 | 282 | 1,891 | 437 | **2,610** |
| 正文数据单元格（含空值） | 1,128 | 10,238 | 2,250 | **13,616** |
| 表头 + 正文的长表单元格记录 | 1,164 | 10,464 | 2,314 | **13,942** |
| 截图引用位置（A+B） | 8 | 55 | 14 | **77** |
| 去重后的实际截图文件 | 8 | 51 | 12 | **71** |

补充口径：

- `data.js` 的 `module.tables` 共有 67 项，其中经营有一张来自被抑制重复行的表 `dylp086_dylp_jy_sjgc_zzqs_sp`。它不参与页面展示，**也不要导出到在线 `lc_cells_a/b`**；发布用单元格基线是 66 张展示表的 **13,942** 行。
- 长表记录 = 每张表的表头格 + 正文数据格，每个格子无论是否为空都占一条；不是把“表头+正文”当一条。正文行 2,610 行 ≠ 单元格记录 13,942 行。
- 截图实际位置：策略 A 8、B 0，经营 A 44、B 11，抖店 A 12、B 2。完全无截图路径 2 条（策略 1 条、抖店 1 条）；只有 A 图的路径 51 条。
- 经营有 30 条路径带数值统计，抖店 11 条，策略 0 条；其余空值不可填成 0。

## 3. 页面结构与操作

- 首页：业务切换（抖音罗盘三模块入口、抖店、千川占位）、模块列表、各模块的分类导航、路径卡片、全模块搜索。
- 详情：`#/detail/<module-id>/<row-id>`（具体格式以 `app.js` 为准），同一详情页结构包含“截图证据区、口径对照、回滚周期、数仓表名/新版表名”和内嵌表格；返回保留原位置。
- 搜索：按原始 `path` 做区分大小写的子串匹配，附命中片段高亮；详情与列表均复用同一数据对象。
- 截图：`A` 为截图字段 A，`B` 为截图字段 B。只给实际有截图的槽位生成卡片；双图并排、单图居中；无图字段完全不显示。灯箱保留打开、缩放 1–4 倍、拖动、重置和关闭。
- 响应式：桌面三栏业务卡、窄屏堆叠；导航横向滚动；具体样式见 `assets/styles.css`。

## 4. 目录说明

```text
LC_data_check/
├─ index.html / detail.html         单页入口（本地打开 index.html）
├─ assets/
│  ├─ app.js                        数据读取、渲染、路由、搜索、灯箱
│  ├─ styles.css                    全部样式
│  ├─ data.js                       生成的 v2.0 全量只读数据
│  └─ screenshots/                  当前构建用到的 71 张 PNG
├─ _build/
│  ├─ build_prototype.py            数据发现与构建
│  ├─ build_site.py                 生成可上传的 _build/site 静态文件基线
│  ├─ export_online_csv.py          导出六张在线 CSV 并回检
│  ├─ rebuild_from_online_csv.py    从六张 CSV 还原运行时数据
│  ├─ validate_exported_csv.py      在线读回 CSV 的逐字段严格比较
│  ├─ test_online_adapter.mjs       在线适配器还原与缺键回归
│  ├─ test_consistency_guard.mjs    P19 一致性拒绝渲染回归
│  ├─ validate_deliverable.py       静态/数据/基线检查
│  └─ cdp_test.mjs                  Edge 真实浏览器交互测试
├─ 源数据/数据对比展示页面/         三模块原始主工作簿、顺序清单、截图
├─ 映射校验/映射校验报告.md         子表名回填、映射方式和未纳入范围
├─ 预览/                            16 张桌面/移动验收截图
├─ README.md                        本文件
├─ 设计说明.md                      页面设计、数据与验证说明
└─ WorkBuddy_在线发布搭建指令.md    唯一下一次在线发布/维护工作流入口
```

源目录中的每个模块通常包含：一个含多张子表的主工作簿、该模块的顺序清单 `.xlsx`、主工作簿内嵌截图。顺序清单第一张是说明，第二张保留“顺序 / 真实子表名 / 文件子表名”列；`build_prototype.py` 只有在 C 列全部按主工作簿非主表顺序填写后才会采用该模块。新模块放在 `源数据/数据对比展示页面/` 下的对应子目录即可被发现。

## 5. 重建设备要求与命令

要求 Python 3.10+ 与 `openpyxl`；浏览器测试另需 Node.js 及可用的 Microsoft Edge。以下命令均在 `LC_data_check` 根目录执行。

```powershell
# 1) 从当前三模块源数据重建 data.js、截图与映射校验报告
python _build/build_prototype.py

# 2) 静态、数据完整性与基线检查
python _build/validate_deliverable.py

# 3) 生成静态上传文件与六张在线 CSV，并验证在线适配器
python _build/build_site.py
python _build/export_online_csv.py --check
node _build/test_online_adapter.mjs
node _build/test_consistency_guard.mjs

# 4) 真实浏览器交互回归（本机 Edge；失败时按其报错处理权限/配置）
node _build/cdp_test.mjs

# 5) 平台 CSV 读回后逐字段比较（把 <读回目录> 换成平台导出的实际目录）
python _build/validate_exported_csv.py --expected _build/online_csv --actual <读回目录>
```

`build_prototype.py` 每次会按源数据重新生成 `assets/data.js`，重建 `assets/screenshots/shot-*.png`，并更新 `映射校验/映射校验报告.md`；不会改动源工作簿。默认读取 `源数据/数据对比展示页面`，也可用 `--source <目录>` 指定另一份同结构源。

## 6. 数据语义与字段约定（v2.0）

`assets/data.js` 赋给 `window.APP_DATA`，顶层为：

- `meta`：`schemaVersion`、`generatedAt`、`sourceRoot`、`moduleCount`、`moduleOrder`、`mainRecords`、`validRecords`、`displayedPathRows`、`suppressedDuplicateRows`、`mappedTables`、`totalSubtables`、`extraSubtables`、`moduleMeta`。
- `modules[]`：`id`、`title`、`shortTitle`、`business`、`businessName`、`labels`、`meta`、`rows`、`pathGroups`、`errors`、`duplicateGroups`、`tables`、`mapping`、`extras`。

路径行常用字段：`row`（模块内原行号）、`serial`、`path`、`pathCategory`、`table`、`screenshots {A,B}`、`evidence {bbiDimension,platformDimension,remark}`、`rollback {bbi,platform}`、`stats {fieldCount,problemCount,diffCount,extraCount,missingCount,emptyCount}`、`valid`、`primary`。页面展示条件为 `valid && primary`；`serial` 与 `stats.*` 的 `null` 表示源表为空，不得转成字符串 `"null"` 或数字 0。

表对象：`canonical`、`actual`、`actualPosition`、`order`、`headers[]`、`rows[][]`、`columnCount`、`rowCount` 及审计字段。还原表时第 0 行用 `headers`，后续按 `rows` 原顺序；每个空字符串格都必须保留。发布到在线表格时详见搭建指令的 `lc_cells_a/b` 规范。

## 7. 发布与更新注意事项

- 本目录内没有真实的已发布链接或在线表 ID；不能把本地文件路径当成链接。固定链接只能通过 WorkBuddy 官方“分享 → 发布 → 发布为网站”的轻量发布流程建立并验收。完整操作、异常处理与 P01–P20 对应关系见 `WorkBuddy_在线发布搭建指令.md`。
- 数据更新分两类：只改已绑定在线 CSV 中页面显示的文本字段，应能刷新同一链接生效；修改 HTML/CSS/JS、截图、源表结构或模块数量属于构建/页面改版，需重新构建 HTML 并单独验证，不能承诺旧链接一定不变。
- 新模块目录自动发现基于源目录结构；新的顶级业务若需要独立业务卡、文案或配色，仍要补 `app.js` / `styles.css` 的映射，不能假设零代码。
- 发布时特别处理：`lc_cells` 必须按 10,000 行上限分成 `lc_cells_a` 与 `lc_cells_b`；CSV 导入可能裁剪首尾空白，需读回核对；平台在线查询可能省略空键，需全量并集；覆盖 HTML 后通常还要执行平台发布动作，而只更新 CSV 不应要求重新发布——两者必须分别实测，见最新 WorkBuddy 搭建指令。
- 原《调试问题记录.md》是上一轮发布现场记录，只读保留；本文件“本轮修订”表和搭建指令中的 P 编号说明对应当前实现/约束，不改写历史记录。

## 8. 每次数据更新后的最小校验

1. 核对 `data.js` 的 `meta.moduleCount` 与各模块展示数、`映射校验/映射校验报告.md` 未报错；
2. 运行 `validate_deliverable.py` 确认数据、截图和静态基线通过；
3. 抽查新增/修改路径的列表、详情、搜索、单图/双图/无图显示与返回位置；
4. 若已发布到 WorkBuddy，按搭建指令第 6 节在**实际在线页面**再测在线表读取、只读、CSV 更新与链接不变，不能以本地通过代替线上验收。
5. 若只改了 CSV 或改了 HTML/截图，分别按搭建指令 6.2 的 A/B 路径测试；两者不能互相替代。
