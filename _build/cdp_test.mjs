import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const PREVIEW = path.join(ROOT, '预览');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;
const INDEX_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

fs.mkdirSync(PREVIEW, { recursive: true });
for (const file of fs.readdirSync(PREVIEW)) {
  if (file.endsWith('.png')) fs.unlinkSync(path.join(PREVIEW, file));
}

const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/data.js'), 'utf8'), sandbox);
const DATA = JSON.parse(JSON.stringify(sandbox.window.APP_DATA));
const MODULES = DATA.modules;
const MODULE_BY_ID = new Map(MODULES.map((module) => [module.id, module]));
const displayRows = (module) => module.rows.filter((row) => row.valid && row.primary);
const ALL_ROWS = MODULES.flatMap((module) => displayRows(module).map((row) => ({ module, row })));
const SHOTS = (row) => ['A', 'B'].filter((slot) => Boolean(row.screenshots?.[slot]));
const SUMMARY_LABEL = { strategy: '抖音罗盘·策略', operation: '抖音罗盘·经营', doudian: '抖店' };

let checks = 0;
function check(condition, message) {
  checks += 1;
  if (!condition) throw new Error('CHECK FAILED: ' + message);
}
function equal(actual, expected, message) {
  check(Object.is(actual, expected), message + ` (actual=${JSON.stringify(actual)}, expected=${JSON.stringify(expected)})`);
}

class CDP {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ws = null;
  }
  on(method, callback) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(callback);
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (event) => reject(new Error('WebSocket error ' + String(event?.message || ''))));
      this.ws.addEventListener('message', async (event) => {
        let text;
        const data = event.data;
        if (typeof data === 'string') text = data;
        else if (data instanceof ArrayBuffer) text = Buffer.from(data).toString('utf8');
        else if (typeof data.text === 'function') text = await data.text();
        else text = Buffer.from(data).toString('utf8');
        let message;
        try { message = JSON.parse(text); } catch { return; }
        if (message.id) {
          const pending = this.pending.get(message.id);
          if (!pending) return;
          this.pending.delete(message.id);
          if (message.error) pending.reject(new Error(message.error.message + ' ' + JSON.stringify(message.error.data || '')));
          else pending.resolve(message.result);
        } else if (message.method) {
          for (const callback of this.listeners.get(message.method) || []) callback(message.params);
        }
      });
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { if (this.ws) this.ws.close(); }
}

async function waitForDebugger() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find((target) => target.type === 'page');
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error('Edge DevTools endpoint did not become ready');
}

const profileDir = path.join(ROOT, '_build', 'edge-profile-' + Date.now());
fs.mkdirSync(profileDir, { recursive: true });
const edge = spawn(EDGE, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-features=msEdgeFirstRunExperience', '--disable-extensions', '--disable-background-networking',
  '--remote-debugging-port=' + PORT, '--remote-allow-origins=*', '--user-data-dir=' + profileDir,
  '--window-size=1440,1100', 'about:blank',
], { stdio: 'ignore', windowsHide: true });

let cdp = null;
const pageErrors = [];
const networkFailures = [];
const shotsWritten = [];
let viewport = { width: 1440, height: 1100, mobile: false };

async function main() {
  const wsUrl = await waitForDebugger();
  cdp = new CDP(wsUrl);
  await cdp.connect();
  cdp.on('Runtime.exceptionThrown', (params) => {
    const details = params.exceptionDetails || {};
    pageErrors.push('exception: ' + (details.exception?.description || details.text || 'unknown'));
  });
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') pageErrors.push('console.error: ' + (params.args || []).map((arg) => arg.value ?? arg.description ?? '').join(' '));
  });
  cdp.on('Log.entryAdded', (params) => {
    if (params.entry?.level === 'error') pageErrors.push('log.error: ' + (params.entry.text || '') + ' ' + (params.entry.url || ''));
  });
  cdp.on('Network.loadingFailed', (params) => {
    if (!params.canceled && params.errorText !== 'net::ERR_ABORTED') networkFailures.push(params.errorText + ' ' + (params.requestId || ''));
  });
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });

  async function evaluate(expression) {
    const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) {
      throw new Error('Evaluation failed: ' + (result.exceptionDetails.text || '') + ' ' + JSON.stringify(result.exceptionDetails.exception || {}));
    }
    return result.result.value;
  }
  async function evaluateJSON(expression) {
    const value = await evaluate('JSON.stringify(' + expression + ')');
    return JSON.parse(value);
  }
  async function waitJS(expression, label, timeout = 15000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      try {
        if (await evaluate('Boolean(' + expression + ')')) return;
      } catch { /* navigation context is being replaced */ }
      await sleep(100);
    }
    throw new Error('Timed out waiting for ' + label);
  }
  async function setViewport(width, height, mobile = false) {
    viewport = { width, height, mobile };
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile, screenWidth: width, screenHeight: height,
    });
    await sleep(200);
  }
  async function settle() {
    try {
      await evaluate('(document.fonts ? document.fonts.ready.then(() => true) : true)');
    } catch { /* ignore if navigating */ }
    await evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    await sleep(120);
  }
  async function shot(name) {
    const result = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    const file = path.join(PREVIEW, name);
    fs.writeFileSync(file, Buffer.from(result.data, 'base64'));
    shotsWritten.push(name);
  }
  async function waitImages() {
    await evaluate(`Promise.all(Array.from(document.images).filter((img) => img.getClientRects().length > 0).map((img) => img.complete ? Promise.resolve() : new Promise((resolve) => { img.addEventListener('load', resolve, { once: true }); img.addEventListener('error', resolve, { once: true }); setTimeout(resolve, 8000); }))).then(() => true)`);
    await settle();
  }
  async function scrollToSelector(selector, offset = 26) {
    await evaluate(`(() => { document.documentElement.style.scrollBehavior = 'auto'; const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('Missing scroll target ' + ${JSON.stringify(selector)}); const top = el.getBoundingClientRect().top + window.scrollY - ${offset}; window.scrollTo(0, Math.max(0, top)); return true; })()`);
    await sleep(250);
    await waitImages();
  }
  async function waitIndex(expectQuery = false) {
    await waitJS(`document.readyState === 'complete' && document.body?.dataset.page === 'index' && document.querySelectorAll('.path-link').length === 66 && document.querySelectorAll('[data-module-section]').length === 3`, 'three-module index');
    await settle();
  }
  async function openIndex() {
    await cdp.send('Page.navigate', { url: INDEX_URL });
    await waitIndex();
  }
  async function waitDetail(moduleId, rowNumber) {
    await waitJS(`document.readyState === 'complete' && document.body?.dataset.page === 'detail' && document.querySelector('.path-entry')?.dataset.moduleEntry === ${JSON.stringify(moduleId)} && document.querySelector('.path-entry')?.dataset.rowEntry === ${JSON.stringify(String(rowNumber))} && window.location.pathname.endsWith('/index.html') && window.location.hash === '#/detail/${moduleId}/${rowNumber}'`, `detail ${moduleId}:${rowNumber}`);
    await settle();
  }
  async function openDetail(moduleId, rowNumber) {
    await cdp.send('Page.navigate', { url: INDEX_URL + '#/detail/' + encodeURIComponent(moduleId) + '/' + rowNumber });
    await waitDetail(moduleId, rowNumber);
  }
  async function detailSnapshot(moduleId, rowNumber) {
    return evaluateJSON(`(() => {
      const entry = document.querySelector('.path-entry');
      const grid = entry.querySelector('.evidence-grid');
      const cards = Array.from(entry.querySelectorAll('.shot-card'));
      const headings = Array.from(entry.querySelectorAll('.section-heading-copy h2')).map((el) => el.textContent.trim());
      const tables = Array.from(entry.querySelectorAll('.inline-table-wrap table.data-table'));
      const table = tables[0];
      const headerRow = table?.tHead?.rows?.[0];
      const bodyRows = table ? Array.from(table.tBodies[0]?.rows || []) : [];
      const cols = headerRow ? headerRow.children.length : 0;
      return {
        moduleEntry: entry.dataset.moduleEntry,
        rowEntry: Number(entry.dataset.rowEntry),
        path: entry.querySelector('.path-entry-name')?.textContent.trim(),
        fieldText: entry.querySelector('.path-entry-field')?.textContent.trim(),
        headings,
        cards: cards.map((card) => ({ top: card.getBoundingClientRect().top, width: card.getBoundingClientRect().width })),
        gridClass: grid ? grid.className : null,
        gridWidth: grid ? grid.getBoundingClientRect().width : 0,
        gridLeft: grid ? grid.getBoundingClientRect().left : 0,
        gridRight: grid ? grid.getBoundingClientRect().right : 0,
        gridDisplay: grid ? getComputedStyle(grid).display : null,
        shotButtons: entry.querySelectorAll('.shot-open').length,
        cardImages: cards.map((card) => { const img = card.querySelector('img'); return { complete: img?.complete, naturalWidth: img?.naturalWidth || 0, src: img?.getAttribute('src') || '' }; }),
        noneNote: entry.querySelector('.shot-none-note')?.textContent.trim() || null,
        missingCards: entry.querySelectorAll('.shot-card.is-missing, .shot-empty, [data-shot-empty]').length,
        placeholderCards: entry.querySelectorAll('.shot-empty, .shot-card.is-missing').length,
        missingInline: !!entry.querySelector('.inline-table-missing'),
        tableCount: tables.length,
        headerCount: cols,
        dataRowCount: bodyRows.length,
        tableCellsAligned: !!table && bodyRows.every((tr) => tr.children.length === cols),
        tableHeaders: headerRow ? Array.from(headerRow.children).map((cell) => cell.textContent.replace(/\\s+/g, ' ').trim()) : [],
        tableName: entry.querySelector('.table-name-link')?.textContent.trim() || '',
        searchCount: document.querySelectorAll('[data-path-search]').length,
        navCount: document.querySelectorAll('.category-nav-link').length,
        backLink: entry.parentElement.querySelector('.detail-back-link')?.getAttribute('href') || '',
        sectionColumns: tables.length,
        documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        bodyOverflow: document.body.scrollWidth - document.documentElement.clientWidth,
      };
    })()`);
  }

  // ---------- Desktop: index across all three modules ----------
  await setViewport(1440, 1100, false);
  await openIndex();
  const indexSnapshot = await evaluateJSON(`(() => {
    const sections = Array.from(document.querySelectorAll('[data-module-section]'));
    const navLinks = Array.from(document.querySelectorAll('.category-nav-link'));
    return {
      title: document.title,
      schemaVersion: window.APP_DATA.meta.schemaVersion,
      moduleIds: sections.map((section) => section.id),
      counts: Object.fromEntries(sections.map((section) => [section.id, section.querySelectorAll('.path-link').length])),
      navGroups: document.querySelectorAll('.category-nav-group').length,
      navLinks: navLinks.length,
      navAllTargetsResolve: navLinks.every((a) => Boolean(document.getElementById(decodeURIComponent(a.hash.slice(1))))),
      navNumbers: Array.from(document.querySelectorAll('.category-nav-number')).map((el) => el.textContent.trim()),
      businessCards: document.querySelectorAll('.business-grid .biz-card').length,
      activeBusinessCards: document.querySelectorAll('.business-grid .biz-card.is-active').length,
      bizJumps: Array.from(document.querySelectorAll('.biz-jump')).map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href'), exists: Boolean(document.querySelector(a.getAttribute('href'))) })),
      pathIds: Array.from(document.querySelectorAll('.path-link')).map((a) => a.id),
      pathHrefs: Array.from(document.querySelectorAll('.path-link')).slice(0, 3).map((a) => a.getAttribute('href')),
      placeholderCards: document.querySelectorAll('.shot-empty, .shot-card.is-missing').length,
      strategyPlaceholder: document.querySelectorAll('.strategy-placeholder').length,
      emptyDomains: Array.from(document.querySelectorAll('.empty-domain')).map((el) => el.id),
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      searchPosition: getComputedStyle(document.querySelector('.path-search')).position,
      navPosition: getComputedStyle(document.querySelector('.category-nav')).position,
      mainTop: document.querySelector('.business-section').getBoundingClientRect().top,
      navScrollable: document.querySelector('.category-nav').scrollHeight > document.querySelector('.category-nav').clientHeight,
    };
  })()`);
  equal(indexSnapshot.schemaVersion, '2.0', 'index loads v2 schema');
  check(indexSnapshot.title.includes('抖音罗盘') && indexSnapshot.title.includes('抖店'), 'index title names both platforms');
  equal(JSON.stringify(indexSnapshot.moduleIds), JSON.stringify(['strategy', 'operation', 'doudian']), 'three module sections in order');
  equal(indexSnapshot.counts.strategy, 9, 'strategy path count');
  equal(indexSnapshot.counts.operation, 44, 'operation path count');
  equal(indexSnapshot.counts.doudian, 13, 'doudian path count');
  equal(indexSnapshot.navGroups, 3, 'category nav has three module groups');
  equal(indexSnapshot.navLinks, 15, 'category nav has 15 visible categories');
  check(indexSnapshot.navAllTargetsResolve, 'every category nav target resolves');
  equal(indexSnapshot.navNumbers.join(','), Array.from({ length: 15 }, (_, index) => String(index + 1).padStart(2, '0')).join(','), 'category nav numbering runs 01–15 across modules');
  equal(indexSnapshot.businessCards, 3, 'business area keeps three sector cards');
  equal(indexSnapshot.activeBusinessCards, 2, 'compass and doudian sector cards are active');
  equal(indexSnapshot.bizJumps.length, 3, 'three active module jump links');
  check(indexSnapshot.bizJumps.every((item) => item.exists), 'all module jump targets exist');
  equal(new Set(indexSnapshot.pathIds).size, 66, 'path link IDs are unique');
  check(indexSnapshot.pathHrefs.every((href) => /^#\/detail\/(strategy|operation|doudian)\/\d+$/.test(href)), 'path links carry module and row in same-page hash routes');
  equal(indexSnapshot.placeholderCards, 0, 'index contains no empty shot placeholder cards');
  equal(indexSnapshot.strategyPlaceholder, 0, 'no active module is rendered as an empty placeholder');
  equal(JSON.stringify(indexSnapshot.emptyDomains), JSON.stringify(['qianchuan']), 'the intentionally absent Qianchuan board remains the only empty board');
  check(indexSnapshot.pageOverflow <= 1, 'desktop index has no horizontal overflow');
  equal(indexSnapshot.searchPosition, 'fixed', 'desktop search is in the fixed rail');
  equal(indexSnapshot.navPosition, 'fixed', 'desktop category nav is in the fixed rail');
  check(indexSnapshot.mainTop < 160, 'desktop business section starts near the page top');
  await waitImages();
  await shot('01-首页-业务板块.png');

  // ---------- Cross-module search ----------
  const searchQuery = '商品';
  const expectedHits = ALL_ROWS.filter(({ row }) => row.path.includes(searchQuery));
  const expectedByModule = Object.fromEntries(MODULES.map((module) => [module.id, expectedHits.filter((item) => item.module.id === module.id).length]));
  await evaluate(`(() => { const input = document.querySelector('#path-search-input'); input.focus(); input.value = ${JSON.stringify(searchQuery)}; input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await settle();
  const searchSnapshot = await evaluateJSON(`(() => ({
    hidden: document.querySelector('#path-search-results').hidden,
    total: document.querySelectorAll('.path-search-result').length,
    scopes: Array.from(document.querySelectorAll('.path-search-result')).map((el) => el.dataset.searchModule),
    countText: document.querySelector('.path-search-count')?.textContent.replace(/\\s+/g, ' ').trim(),
    firstMarks: Array.from(document.querySelectorAll('.path-search-mark')).map((el) => el.textContent),
    resultsRect: (() => { const r = document.querySelector('#path-search-results').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })(),
    viewport: { width: innerWidth, height: innerHeight },
  }))()`);
  equal(searchSnapshot.hidden, false, 'search results open for nonempty query');
  equal(searchSnapshot.total, expectedHits.length, 'search finds exact substring matches across all displayed rows');
  check(expectedByModule.strategy > 0 && expectedByModule.operation > 0, 'search covers strategy and operation modules');
  for (const moduleId of ['strategy', 'operation', 'doudian']) equal(searchSnapshot.scopes.filter((id) => id === moduleId).length, expectedByModule[moduleId], 'search result count for ' + moduleId);
  check(searchSnapshot.firstMarks.every((text) => text === searchQuery), 'every result highlights the exact query');
  check(searchSnapshot.resultsRect.left >= 0 && searchSnapshot.resultsRect.right <= searchSnapshot.viewport.width + 1, 'desktop search results fit the viewport');
  await shot('02-跨模块搜索-商品.png');

  // Clicking a strategy result opens the strategy detail, not the old operation-only detail.
  const strategyHit = expectedHits.find(({ module }) => module.id === 'strategy');
  await evaluate(`(() => { window.__spaMarker = 'kept'; return true; })()`);
  await evaluate(`document.querySelector('.path-search-result[data-search-module="strategy"][data-search-row="${strategyHit.row.row}"]').click()`);
  await waitDetail('strategy', strategyHit.row.row);
  check((await evaluate('window.location.hash')).startsWith('#/detail/strategy/'), 'search result keeps the module in the hash route');
  equal(await evaluate('window.__spaMarker'), 'kept', 'opening a path detail does not reload the single-page document');

  // No-match feedback remains available without affecting navigation.
  await openIndex();
  await evaluate(`(() => { const input = document.querySelector('#path-search-input'); input.value = '不存在的路径关键字-90731'; input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await settle();
  equal(await evaluate("document.querySelector('.path-search-empty')?.textContent.trim()"), '未找到包含该内容的路径', 'no-match search shows the empty state');
  await evaluate("document.querySelector('[data-search-close]').click()");
  equal(await evaluate("document.querySelector('#path-search-results').hidden"), true, 'search close button collapses results');

  // ---------- Desktop module list screenshots ----------
  await openIndex();
  await scrollToSelector('#strategy', 28);
  await shot('03-策略-路径列表.png');
  await scrollToSelector('#operation', 28);
  await shot('04-经营-路径列表.png');
  await scrollToSelector('#doudian', 28);
  await shot('05-抖店-路径列表.png');

  // ---------- Single-shot layout: strategy row 2 ----------
  const strategySingle = MODULE_BY_ID.get('strategy').rows.find((row) => row.row === 2 && row.primary);
  await openDetail('strategy', 2);
  await waitImages();
  let snap = await detailSnapshot('strategy', 2);
  equal(snap.path, strategySingle.path, 'strategy row 2 title');
  equal(snap.gridClass, 'evidence-grid is-single', 'strategy single-shot uses single layout class');
  equal(snap.cards.length, 1, 'strategy single-shot renders exactly one card');
  equal(snap.shotButtons, 1, 'strategy single-shot renders one zoom trigger');
  check(snap.cardImages.every((img) => img.complete && img.naturalWidth > 100), 'strategy single-shot image loads');
  equal(snap.missingCards, 0, 'no missing screenshot placeholder is rendered');
  const halfGrid = (snap.gridWidth - 14) / 2;
  check(Math.abs(snap.cards[0].width - halfGrid) <= 2, `desktop single shot is as wide as one card in a two-card row (card=${snap.cards[0].width}, expected≈${halfGrid})`);
  const desktopSingleShotWidth = snap.cards[0].width;
  const cardCenter = await evaluateJSON(`(() => { const grid = document.querySelector('.evidence-grid'); const card = grid.querySelector('.shot-card'); const g = grid.getBoundingClientRect(); const c = card.getBoundingClientRect(); return { delta: Math.abs((c.left + c.right) / 2 - (g.left + g.right) / 2), cardCenter: (c.left + c.right) / 2, gridCenter: (g.left + g.right) / 2 }; })()`);
  check(cardCenter.delta <= 1.5, 'desktop single shot is horizontally centered in the evidence area');
  await shot('06-策略-路径详情-单图.png');
  await scrollToSelector('#row-strategy-2-objects', 22);
  await shot('07-策略-内嵌子表.png');
  await scrollToSelector('#row-strategy-2-evidence', 22);
  await evaluate("document.querySelector('#row-strategy-2-evidence .shot-open').click()");
  await waitJS("document.querySelector('#lightbox')?.open && document.querySelector('#lightbox-img')?.complete && document.querySelector('#lightbox-img')?.naturalWidth > 100", 'strategy lightbox image');
  await sleep(200);
  await shot('08-截图放大查看.png');
  await evaluate("document.getElementById('lightbox').close(); new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  equal(await evaluate("document.querySelector('#lightbox').open"), false, 'lightbox closes cleanly');

  // Returning from a detail route restores the matching path on the same document.
  await evaluate("(() => { window.__spaBackMarker = 'kept'; document.querySelector('.detail-back-link').click(); return true; })()");
  await waitJS("document.body?.dataset.page === 'index' && document.querySelectorAll('.path-link').length === 66 && window.location.hash === '#path-strategy-2'", 'same-page return link');
  await settle();
  equal(await evaluate('window.__spaBackMarker'), 'kept', 'return link does not reload the single-page document');
  const backPosition = await evaluateJSON(`(() => { const el = document.getElementById('path-strategy-2'); const r = el.getBoundingClientRect(); return { top: r.top, scrollY: window.scrollY }; })()`);
  check(backPosition.scrollY > 100 && backPosition.top >= 0 && backPosition.top <= 180, `return link restores the strategy path location (top=${backPosition.top}, scrollY=${backPosition.scrollY})`);

  // ---------- No-shot layout: strategy row 10 ----------
  const strategyNone = MODULE_BY_ID.get('strategy').rows.find((row) => row.row === 10 && row.primary);
  await openDetail('strategy', 10);
  await settle();
  snap = await detailSnapshot('strategy', 10);
  equal(snap.cards.length, 0, 'no-shot detail renders zero screenshot cards');
  equal(snap.gridClass, null, 'no-shot detail does not render an evidence grid');
  equal(snap.noneNote, '源表未提供该路径的截图', 'no-shot detail shows one explanatory note');
  equal(snap.shotButtons, 0, 'no-shot detail has no zoom trigger');
  equal(snap.missingCards, 0, 'no-shot detail has no missing placeholder card');
  check(snap.documentOverflow <= 1, 'no-shot detail has no horizontal overflow');
  await shot('09-策略-无图说明.png');

  // ---------- Two-shot desktop side-by-side layouts ----------
  for (const [moduleId, rowNumber, filename] of [['operation', 13, '10-经营-双图证据.png'], ['doudian', 3, '11-抖店-双图证据.png']]) {
    const row = MODULE_BY_ID.get(moduleId).rows.find((item) => item.row === rowNumber && item.primary);
    await openDetail(moduleId, rowNumber);
    await waitImages();
    snap = await detailSnapshot(moduleId, rowNumber);
    equal(snap.path, row.path, `${moduleId} row ${rowNumber} title`);
    equal(snap.gridClass, 'evidence-grid', `${moduleId} two-shot uses the normal grid`);
    equal(snap.cards.length, 2, `${moduleId} two-shot renders both cards`);
    equal(snap.shotButtons, 2, `${moduleId} two-shot has two zoom triggers`);
    equal(snap.missingCards, 0, `${moduleId} two-shot has no missing placeholder`);
    check(Math.abs(snap.cards[0].top - snap.cards[1].top) <= 1.5, `${moduleId} two-shot cards are on one row`);
    check(Math.abs(snap.cards[0].width - snap.cards[1].width) <= 1.5, `${moduleId} two-shot cards are equal width`);
    check(snap.cards.every((card) => card.width > 180), `${moduleId} two-shot cards have usable width`);
    check(snap.cardImages.every((img) => img.complete && img.naturalWidth > 100), `${moduleId} two-shot images load`);
    await shot(filename);
  }

  // ---------- Doudian no-shot screenshot ----------
  const doudianNone = MODULE_BY_ID.get('doudian').rows.find((row) => row.row === 7 && row.primary);
  await openDetail('doudian', 7);
  await settle();
  snap = await detailSnapshot('doudian', 7);
  equal(snap.cards.length, 0, 'doudian no-shot row renders zero cards');
  equal(snap.gridClass, null, 'doudian no-shot row has no grid');
  equal(snap.noneNote, '源表未提供该路径的截图', 'doudian no-shot note');
  equal(snap.shotButtons, 0, 'doudian no-shot row has no zoom control');
  await shot('12-抖店-无图说明.png');

  // ---------- Exhaustive detail audit: all 66 displayed paths ----------
  let detailVerified = 0;
  for (const { module, row } of ALL_ROWS) {
    const mid = module.id;
    await openDetail(mid, row.row);
    snap = await detailSnapshot(mid, row.row);
    const expectedHeadings = ['截图证据区', '口径对照区', '回滚周期区', module.labels.tableTitle || '表名'];
    const expectedShots = SHOTS(row);
    const table = module.tables[row.table];
    try {
      equal(snap.moduleEntry, mid, `${mid}:${row.row} module`);
      equal(snap.rowEntry, row.row, `${mid}:${row.row} row`);
      equal(snap.path, row.path, `${mid}:${row.row} path`);
      equal(JSON.stringify(snap.headings), JSON.stringify(expectedHeadings), `${mid}:${row.row} exact headings`);
      equal(snap.cards.length, expectedShots.length, `${mid}:${row.row} screenshot card count`);
      equal(snap.shotButtons, expectedShots.length, `${mid}:${row.row} zoom trigger count`);
      equal(snap.placeholderCards, 0, `${mid}:${row.row} placeholder count`);
      equal(snap.missingCards, 0, `${mid}:${row.row} missing-card count`);
      if (expectedShots.length === 0) {
        equal(snap.gridClass, null, `${mid}:${row.row} grid absent`);
        equal(snap.noneNote, '源表未提供该路径的截图', `${mid}:${row.row} note`);
      } else if (expectedShots.length === 1) {
        equal(snap.gridClass, 'evidence-grid is-single', `${mid}:${row.row} single grid`);
        equal(snap.noneNote, null, `${mid}:${row.row} no note`);
      } else {
        equal(snap.gridClass, 'evidence-grid', `${mid}:${row.row} double grid`);
        equal(snap.noneNote, null, `${mid}:${row.row} no note`);
        check(Math.abs(snap.cards[0].top - snap.cards[1].top) <= 1.5, `${mid}:${row.row} double cards align`);
      }
      equal(snap.tableCount, 1, `${mid}:${row.row} one inline table`);
      equal(snap.missingInline, false, `${mid}:${row.row} inline table present`);
      equal(snap.headerCount, table.headers.length, `${mid}:${row.row} inline table headers`);
      equal(snap.dataRowCount, table.rows.length, `${mid}:${row.row} inline table rows`);
      check(snap.tableCellsAligned, `${mid}:${row.row} inline table cells align`);
      equal(snap.tableName, table.canonical, `${mid}:${row.row} table name`);
      equal(snap.searchCount, 1, `${mid}:${row.row} search widget`);
      equal(snap.navCount, 15, `${mid}:${row.row} category nav links`);
    equal(snap.backLink, '#path-' + mid + '-' + row.row, `${mid}:${row.row} return anchor`);
      check(snap.documentOverflow <= 1, `${mid}:${row.row} no horizontal document overflow (${snap.documentOverflow}px)`);
      detailVerified += 1;
    } catch (error) {
      error.message = `${mid}:${row.row} ${row.path} :: ${error.message}`;
      throw error;
    }
  }
  equal(detailVerified, 66, 'every displayed path audited in a real browser');

  // ---------- Mobile layout checks ----------
  await setViewport(390, 844, true);
  await openIndex();
  const mobileIndex = await evaluateJSON(`(() => ({
    width: innerWidth, height: innerHeight,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    navPosition: getComputedStyle(document.querySelector('.category-nav')).position,
    searchPosition: getComputedStyle(document.querySelector('.path-search')).position,
    pathLinks: document.querySelectorAll('.path-link').length,
    navTargetsResolve: Array.from(document.querySelectorAll('.category-nav-link')).every((a) => Boolean(document.getElementById(decodeURIComponent(a.hash.slice(1))))),
    searchWidth: document.querySelector('.path-search').getBoundingClientRect().width,
    cardWidths: Array.from(document.querySelectorAll('.business-grid .biz-card')).map((el) => el.getBoundingClientRect().width),
  }))()`);
  equal(mobileIndex.width, 390, 'mobile viewport applied');
  check(mobileIndex.overflow <= 1, `mobile index has no horizontal overflow (${mobileIndex.overflow}px)`);
  equal(mobileIndex.navPosition, 'static', 'mobile category nav returns to document flow');
  equal(mobileIndex.navPosition !== 'fixed' && mobileIndex.searchPosition !== 'fixed', true, 'mobile search/nav are not fixed rails');
  equal(mobileIndex.pathLinks, 66, 'mobile index keeps all 66 links');
  check(mobileIndex.navTargetsResolve, 'mobile nav targets resolve');
  check(mobileIndex.searchWidth <= 390, 'mobile search fits screen');
  await waitImages();
  await shot('13-移动端-首页.png');

  await evaluate(`(() => { const input = document.querySelector('#path-search-input'); input.focus(); input.value = '商品'; input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await settle();
  const mobileSearch = await evaluateJSON(`(() => { const r = document.querySelector('#path-search-results').getBoundingClientRect(); return { total: document.querySelectorAll('.path-search-result').length, left: r.left, right: r.right, viewport: innerWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
  equal(mobileSearch.total, expectedHits.length, 'mobile search finds all cross-module hits');
  check(mobileSearch.left >= -1 && mobileSearch.right <= mobileSearch.viewport + 1, 'mobile search dropdown fits the viewport');
  check(mobileSearch.overflow <= 1, 'mobile search causes no horizontal overflow');
  await shot('14-移动端-跨模块搜索.png');

  await openDetail('strategy', 2);
  await waitImages();
  snap = await detailSnapshot('strategy', 2);
  equal(snap.gridClass, 'evidence-grid is-single', 'mobile single-shot grid class');
  equal(snap.cards.length, 1, 'mobile single-shot card count');
  check(snap.cards[0].width >= snap.gridWidth - 2, `mobile single shot spans the evidence area (${snap.cards[0].width}/${snap.gridWidth})`);
  check(snap.documentOverflow <= 1, 'mobile single-shot detail has no horizontal overflow');
  await shot('15-移动端-策略-单图证据.png');

  await openDetail('strategy', 10);
  await settle();
  snap = await detailSnapshot('strategy', 10);
  equal(snap.gridClass, null, 'mobile no-shot grid absent');
  equal(snap.cards.length, 0, 'mobile no-shot card count');
  equal(snap.noneNote, '源表未提供该路径的截图', 'mobile no-shot note');
  check(snap.documentOverflow <= 1, 'mobile no-shot detail has no horizontal overflow');
  await shot('16-移动端-策略-无图说明.png');

  // ---------- Browser health ----------
  equal(pageErrors.length, 0, 'no console, runtime or resource errors: ' + pageErrors.join(' | '));
  equal(networkFailures.length, 0, 'no failed network requests: ' + networkFailures.join(' | '));
  equal(shotsWritten.length, 16, 'all planned preview screenshots written');

  console.log(JSON.stringify({
    browser: 'Microsoft Edge headless via CDP',
    checks,
    detailsAudited: detailVerified,
    modules: { strategy: 9, operation: 44, doudian: 13 },
    search: { query: searchQuery, total: expectedHits.length, strategy: expectedByModule.strategy, operation: expectedByModule.operation, doudian: expectedByModule.doudian },
    desktop: { singleShotCardWidth: desktopSingleShotWidth },
    previews: shotsWritten,
    pageErrors: pageErrors.length,
    networkFailures: networkFailures.length,
  }, null, 2));
  console.log('CDP_VALIDATION_OK: desktop, mobile, search, all 66 detail pages, 15 category links, single/double/no-shot layouts, lightbox and preview screenshots passed.');
}

try {
  await main();
} catch (error) {
  console.error(error.stack || error);
  if (pageErrors.length) console.error('PAGE_ERRORS=' + JSON.stringify(pageErrors));
  if (networkFailures.length) console.error('NETWORK_FAILURES=' + JSON.stringify(networkFailures));
  process.exitCode = 1;
} finally {
  if (cdp) cdp.close();
  edge.kill();
  await sleep(400);
  try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch { /* profile cleanup is best-effort */ }
}
