import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const buildDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(buildDir);

const source = fs.readFileSync(path.join(root, 'assets', 'data.js'), 'utf8');
const original = JSON.parse(source.replace(/^\s*window\.APP_DATA\s*=\s*/, '').replace(/;\s*$/, ''));
const adapterSource = fs.readFileSync(path.join(root, 'assets', 'online_adapter.js'), 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(adapterSource, sandbox);
const tables = JSON.parse(fs.readFileSync(path.join(buildDir, 'online_csv', 'tables.json'), 'utf8'));
const actual = sandbox.window.LCOnlineAdapter.reconstruct(tables);
// 模拟平台查询省略空值键（P16）：不能依赖每行都出现 screenshot_b、remark 等键。
const sparse = {};
for (const [name, rows] of Object.entries(tables)) {
  sparse[name] = rows.map((row) => Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== '' && value !== null && value !== undefined),
  ));
}
const fromSparse = sandbox.window.LCOnlineAdapter.reconstruct(sparse);

function projection(input) {
  return {
    schemaVersion: input.meta.schemaVersion,
    generatedAt: input.meta.generatedAt,
    moduleOrder: input.meta.moduleOrder,
    modules: input.modules.map((module) => {
      const rows = module.rows.filter((row) => row.valid && row.primary);
      return {
        id: module.id,
        title: module.title,
        shortTitle: module.shortTitle,
        business: module.business,
        businessName: module.businessName,
        labels: module.labels,
        rows: rows.map((row) => ({
          row: row.row,
          serial: row.serial,
          path: row.path,
          sourcePath: row.sourcePath,
          secondaryPath: row.secondaryPath,
          secondaryUsable: row.secondaryUsable,
          pathSource: row.pathSource,
          pathCategory: row.pathCategory,
          table: row.table,
          screenshots: { A: row.screenshots?.A ?? null, B: row.screenshots?.B ?? null },
          evidence: {
            bbiDimension: row.evidence?.bbiDimension ?? '',
            platformDimension: row.evidence?.platformDimension ?? '',
            remark: row.evidence?.remark ?? '',
          },
          rollback: {
            bbi: row.rollback?.bbi ?? '',
            platform: row.rollback?.platform ?? '',
          },
          stats: row.stats ?? {},
          merged: row.merged ?? [],
        })),
        pathGroups: module.pathGroups.map((group) => ({
          name: group.name,
          count: rows.filter((row) => row.pathCategory === group.name).length,
        })),
        tables: Object.fromEntries(rows.map((row) => [row.table, {
          headers: module.tables[row.table].headers,
          rows: module.tables[row.table].rows,
        }])),
      };
    }),
  };
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

const left = JSON.stringify(stable(projection(original)));
const right = JSON.stringify(stable(projection(actual)));
if (left !== right) {
  throw new Error('JS 在线适配器还原结果与 assets/data.js 不一致');
}
if (JSON.stringify(stable(projection(fromSparse))) !== left) {
  throw new Error('省略空值键的在线查询结果无法还原出等价数据');
}
console.log(JSON.stringify({
  modules: actual.modules.length,
  paths: actual.modules.reduce((sum, module) => sum + module.rows.length, 0),
  tables: actual.modules.reduce((sum, module) => sum + Object.keys(module.tables).length, 0),
  omittedEmptyKeys: 'ok',
  roundtrip: 'ok',
}));
console.log('JS_ADAPTER_OK');
