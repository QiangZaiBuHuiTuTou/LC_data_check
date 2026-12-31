// Regression for P19: reject stale/missing category or subtable references before rendering.
// Run with Node 18+: node _build/test_consistency_guard.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataCode = fs.readFileSync(path.join(ROOT, 'assets', 'data.js'), 'utf8');
const appCode = fs.readFileSync(path.join(ROOT, 'assets', 'app.js'), 'utf8');
const dataSandbox = { window: {} };
vm.runInNewContext(dataCode, dataSandbox);
const sourceData = dataSandbox.window.APP_DATA;
if (!sourceData || !Array.isArray(sourceData.modules)) throw new Error('Could not load assets/data.js');

function firstDisplayed(module) {
  const row = (module.rows || []).find((item) => item.valid && item.primary);
  if (!row) throw new Error('No displayed row for ' + module.id);
  return row;
}

function boot(data) {
  const app = { innerHTML: '' };
  const document = {
    title: '',
    body: { dataset: { page: 'index' } },
    getElementById(id) { return id === 'app' ? app : null; },
  };
  const window = { APP_DATA: data, location: { search: '', replace() {} } };
  vm.runInNewContext(appCode, { window, document, URLSearchParams, console });
  return { html: app.innerHTML, title: document.title };
}

let checks = 0;
function check(condition, message) {
  checks += 1;
  if (!condition) throw new Error(message);
}

// Positive control: ensure the fixture is the actual module used by this page.
const baseline = structuredClone(sourceData);
const sample = baseline.modules.find((item) => (item.rows || []).some((row) => row.valid && row.primary));
check(Boolean(sample), 'fixture must have at least one displayed row');

// Case 1: category rename without updating lc_paths/equivalent runtime rows.
const badCategory = structuredClone(sourceData);
const badCategoryTarget = badCategory.modules.find((item) => (item.rows || []).some((row) => row.valid && row.primary));
const row1 = firstDisplayed(badCategoryTarget);
row1.pathCategory = '__missing_category_for_test__';
const out1 = boot(badCategory);
check(out1.title === '数据校验未通过 · 数据对照', 'bad category should set the guard title');
check(out1.html.includes('role="alert"') && out1.html.includes('路径分类不在 lc_categories 中：__missing_category_for_test__'),
  'bad category should show a visible P19 error card');
check(out1.html.includes('模块 ' + badCategoryTarget.id + '，row_id=' + row1.row), 'bad category card should identify module and row');
check(!out1.html.includes('数据对比展示'), 'bad category must not fall through to the normal page render');

// Case 2: a subtable is missing from the runtime export.
const badTable = structuredClone(sourceData);
const badTableTarget = badTable.modules.find((item) => (item.rows || []).some((row) => row.valid && row.primary));
const row2 = firstDisplayed(badTableTarget);
const tableName = row2.table;
delete badTableTarget.tables[tableName];
const out2 = boot(badTable);
check(out2.title === '数据校验未通过 · 数据对照', 'missing subtable should set the guard title');
check(out2.html.includes('路径引用的子表数据不存在：' + tableName),
  'missing subtable should show a visible guard error card');
check(out2.html.includes('模块 ' + badTableTarget.id + '，row_id=' + row2.row), 'missing subtable card should identify module and row');

console.log(JSON.stringify({ fixtureModules: baseline.modules.length, guardCases: 2, checks, title: out1.title }));
console.log('CONSISTENCY_GUARD_OK: invalid category and missing subtable are rejected before render.');
