import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const PREVIEW = path.join(ROOT, '预览');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;
const INDEX_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const DETAIL_URL = pathToFileURL(path.join(ROOT, 'detail.html')).href;

fs.mkdirSync(PREVIEW, { recursive: true });
for (const file of fs.readdirSync(PREVIEW)) {
  if (file.endsWith('.png')) fs.unlinkSync(path.join(PREVIEW, file));
}

const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/data.js'), 'utf8'), sandbox);
const DATA = sandbox.window.APP_DATA;
const plain = (value) => JSON.parse(JSON.stringify(value));
const ROWS = DATA.rows.filter((row) => row.valid && row.primary);
const GROUPS = DATA.pathGroups;
const VISIBLE_GROUPS = GROUPS.filter((group) => ROWS.some((row) => row.pathCategory === group.name));
const EMPTY_GROUPS = GROUPS.filter((group) => !ROWS.some((row) => row.pathCategory === group.name));
const PATH_LINK_SCROLL_TOP = 96;
const ORDERED_ROWS = GROUPS.flatMap((group) => ROWS.filter((row) => row.pathCategory === group.name));
const NAV_ITEMS = GROUPS.map((group) => {
  const rows = ROWS.filter((row) => row.pathCategory === group.name);
  return {
    name: group.name,
    count: rows.length,
    target: rows.length ? '#path-' + rows[0].row : null,
    firstPath: rows.length ? rows[0].path : null,
  };
}).filter((item) => item.target);
const SECTION_TITLES = ['截图证据区', '口径对照区', '回滚周期区', '新版表名'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function hashText(text) {
  let hash = 2166136261 >>> 0;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16);
}

function tableDigest(headers, rows) {
  const normalizedHeaders = headers.map((header) => String(header === null || header === undefined ? '' : header).trim().toLowerCase() === 'ordinal_position'
    ? String(header)
    : (String(header || '').trim() === '' ? '空表头' : String(header)));
  const serial = normalizedHeaders.join('\u001f') + '\u001d' + rows.map((row) => normalizedHeaders.map((_, index) => String(row[index] === undefined || row[index] === null ? '' : row[index])).join('\u001e')).join('\u001d');
  return hashText(serial);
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
      this.ws.addEventListener('error', (event) => reject(new Error('WebSocket error ' + String(event && event.message || ''))));
      this.ws.addEventListener('message', async (event) => {
        let text;
        const data = event.data;
        if (typeof data === 'string') text = data;
        else if (data instanceof ArrayBuffer) text = Buffer.from(data).toString('utf8');
        else if (typeof data.text === 'function') text = await data.text();
        else text = Buffer.from(data).toString('utf8');
        let message;
        try { message = JSON.parse(text); } catch (error) { return; }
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

  close() {
    if (this.ws) this.ws.close();
  }
}

async function waitForDebugger() {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find((target) => target.type === 'page');
        if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch (error) { /* retry */ }
    await sleep(200);
  }
  throw new Error('Edge DevTools endpoint did not become ready');
}

const profileDir = path.join(ROOT, '_build', 'edge-profile-' + Date.now());
fs.mkdirSync(profileDir, { recursive: true });
const edge = spawn(EDGE, [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-features=msEdgeFirstRunExperience',
  '--disable-extensions',
  '--disable-background-networking',
  '--remote-debugging-port=' + PORT,
  '--remote-allow-origins=*',
  '--user-data-dir=' + profileDir,
  '--window-size=1440,1100',
  'about:blank',
], { stdio: 'ignore', windowsHide: true });

const errors = [];
const networkFailures = [];
let cdp = null;
let checks = 0;

async function main() {
  const wsUrl = await waitForDebugger();
  cdp = new CDP(wsUrl);
  await cdp.connect();
  cdp.on('Runtime.exceptionThrown', (params) => {
    const details = params.exceptionDetails || {};
    errors.push('exception: ' + (details.exception && details.exception.description || details.text || 'unknown'));
  });
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') {
      errors.push('console.error: ' + (params.args || []).map((arg) => arg.value ?? arg.description ?? '').join(' '));
    }
  });
  cdp.on('Log.entryAdded', (params) => {
    if (params.entry && params.entry.level === 'error') errors.push('log.error: ' + (params.entry.text || '') + ' ' + (params.entry.url || ''));
  });
  cdp.on('Network.loadingFailed', (params) => {
    if (!params.canceled) networkFailures.push(params.errorText + ' ' + (params.requestId || ''));
  });
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');

  async function evaluate(expression) {
    const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) {
      throw new Error('Evaluation failed: ' + (result.exceptionDetails.text || '') + ' ' + JSON.stringify(result.exceptionDetails.exception || {}));
    }
    return result.result.value;
  }

  async function evaluateJSON(expression) {
    return JSON.parse(await evaluate('JSON.stringify(' + expression + ')'));
  }

  async function setViewport(width, height, mobile = false) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile, screenWidth: width, screenHeight: height,
    });
    await sleep(150);
  }

  async function shot(filename) {
    const result = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    fs.writeFileSync(path.join(PREVIEW, filename), Buffer.from(result.data, 'base64'));
  }

  async function immediateScroll(selector) {
    await evaluate(`(() => { document.documentElement.style.scrollBehavior = 'auto'; const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('Missing scroll target ${selector}'); el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -0); })()`);
    await sleep(220);
  }

  async function waitForScrollTarget(selector, tolerance = 8, expectedTop = 24) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const top = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? el.getBoundingClientRect().top : -99999; })()`);
      if (Math.abs(top - expectedTop) <= tolerance) return top;
      await sleep(100);
    }
    const top = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? el.getBoundingClientRect().top : -99999; })()`);
    throw new Error('Scroll target ' + selector + ' settled at top ' + top + ', expected about ' + expectedTop);
  }

  async function waitForIndex(timeout = 12000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      try {
        const ready = await evaluate(`(() => document.readyState === 'complete' && document.body && document.body.dataset.page === 'index' && document.querySelectorAll('.path-link').length === ${ROWS.length} && document.querySelectorAll('.path-entry').length === 0)()`);
        if (ready) return;
      } catch (error) { /* navigation in progress */ }
      await sleep(100);
    }
    throw new Error('Index layer did not become ready');
  }

  async function waitForDetail(rowNumber, timeout = 12000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      try {
        const ready = await evaluate(`(() => {
          const entry = document.querySelector('.path-entry');
          return document.readyState === 'complete' && document.body && document.body.dataset.page === 'detail' &&
            location.pathname.endsWith('/detail.html') && Number(new URLSearchParams(location.search).get('row')) === ${rowNumber} &&
            document.querySelectorAll('.path-entry').length === 1 && !!entry && Number(entry.dataset.detailFor) === ${rowNumber};
        })()`);
        if (ready) return;
      } catch (error) { /* navigation in progress */ }
      await sleep(100);
    }
    throw new Error('Detail layer did not become ready for row ' + rowNumber);
  }

  async function openIndex(hash = '') {
    await cdp.send('Page.navigate', { url: INDEX_URL + (hash ? '#' + hash : '') });
    await waitForIndex();
    await sleep(180);
  }

  async function openDetail(rowNumber) {
    await cdp.send('Page.navigate', { url: DETAIL_URL + '?row=' + rowNumber });
    await waitForDetail(rowNumber);
    await sleep(260);
  }

  async function loadCurrentImages() {
    return await evaluate(`(async () => {
      [...document.querySelectorAll('img[loading="lazy"]')].forEach((img) => { img.loading = 'eager'; });
      const pending = [...document.images].filter((img) => img.id !== 'lightbox-img' && !img.complete).map((img) => new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      }));
      await Promise.all(pending);
      await new Promise((resolve) => setTimeout(resolve, 160));
      const pageImages = [...document.images].filter((img) => img.id !== 'lightbox-img');
      return {
        count: pageImages.length,
        broken: pageImages.filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.alt || img.src),
      };
    })()`);
  }

  async function setSearchQuery(query) {
    await evaluate(`(() => {
      const input = document.querySelector('.path-search-input');
      input.focus();
      input.value = ${JSON.stringify(query)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(110);
  }

  async function searchSnapshot() {
    return await evaluateJSON(`(() => {
      const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
      const root = document.querySelector('.path-search');
      const input = root.querySelector('.path-search-input');
      const results = root.querySelector('.path-search-results');
      const ir = input.getBoundingClientRect();
      const rr = results.getBoundingClientRect();
      let hitInside = false;
      if (!results.hidden && rr.width > 0 && rr.height > 0) {
        const hit = document.elementFromPoint(Math.round(rr.left + rr.width / 2), Math.round(rr.top + Math.min(rr.height - 8, 32)));
        hitInside = !!(hit && results.contains(hit));
      }
      const blocks = document.querySelectorAll('.category-block, .category-empty');
      const links = [...document.querySelectorAll('.path-link')];
      const entries = [...document.querySelectorAll('.path-entry')];
      return {
        hidden: results.hidden,
        value: input.value,
        expanded: input.getAttribute('aria-expanded'),
        rows: [...results.querySelectorAll('.path-search-result')].map((el) => norm(el.textContent)),
        rowNumbers: [...results.querySelectorAll('.path-search-result')].map((el) => Number(el.dataset.searchRow)),
        emptyText: norm(results.querySelector('.path-search-empty')?.textContent || ''),
        countText: norm(results.querySelector('.path-search-head')?.textContent || ''),
        hasClose: !!results.querySelector('[data-search-close]'),
        position: results.hidden ? null : getComputedStyle(results).position,
        zIndex: results.hidden ? 0 : Number(getComputedStyle(results).zIndex),
        inputRect: { left: ir.left, right: ir.right, top: ir.top, bottom: ir.bottom, width: ir.width },
        resultsRect: results.hidden ? null : { left: rr.left, right: rr.right, top: rr.top, bottom: rr.bottom, width: rr.width, height: rr.height },
        hitInside,
        categoryTop: blocks.length ? Math.round(blocks[0].getBoundingClientRect().top) : null,
        categoryCount: blocks.length,
        emptyCount: document.querySelectorAll('.category-empty').length,
        linkCount: links.length,
        linksVisible: links.every((el) => el.getClientRects().length > 0),
        entryCount: entries.length,
        overflowY: results.hidden ? null : getComputedStyle(results).overflowY,
        scrollHeight: results.scrollHeight,
        clientHeight: results.clientHeight,
        inputFont: getComputedStyle(input).fontSize,
      };
    })()`);
  }

  async function controlSnapshot() {
    return await evaluateJSON(`(() => {
      const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
      const rect = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      };
      const root = document.querySelector('.path-search');
      const input = root.querySelector('.path-search-input');
      const hint = root.querySelector('.path-search-hint');
      const nav = document.querySelector('.category-nav');
      const main = document.querySelector('.single-page-app');
      const links = [...nav.querySelectorAll('.category-nav-link')];
      const navItems = links.map((link) => {
        const href = link.getAttribute('href');
        const target = href.startsWith('#') ? document.getElementById(href.slice(1)) : null;
        const block = target ? target.closest('.category-block') : null;
        return {
          name: link.dataset.categoryNavLink,
          href,
          count: Number(norm(link.querySelector('.category-nav-count').textContent)),
          targetIsFirst: !!(target && block && block.querySelector('.path-link') === target),
          targetPath: target ? norm(target.querySelector('.path-link-name').textContent) : '',
          top: Math.round(link.getBoundingClientRect().top),
        };
      });
      return {
        pageKind: document.body.dataset.page,
        vw: window.innerWidth,
        vh: window.innerHeight,
        scrollY: Math.round(window.scrollY),
        pageWidth: document.documentElement.scrollWidth,
        searchPosition: getComputedStyle(root).position,
        searchRect: rect(root),
        inputRect: rect(input),
        hintRect: rect(hint),
        hintText: norm(hint.textContent),
        placeholder: input.getAttribute('placeholder'),
        navPosition: getComputedStyle(nav).position,
        navRect: rect(nav),
        navOverflow: { scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight },
        navKicker: norm(nav.querySelector('.category-nav-kicker').textContent),
        navTotal: norm(nav.querySelector('.category-nav-total').textContent),
        navCount: links.length,
        navItems,
        navRowCount: new Set(navItems.map((item) => item.top)).size,
        mainRect: rect(main),
        firstCategoryTop: rect(document.querySelector('.category-block, .category-empty'))?.top ?? null,
      };
    })()`);
  }

  function expectedField(row) {
    return row.stats.fieldCount === null || row.stats.fieldCount === undefined ? '未填写' : String(row.stats.fieldCount);
  }

  async function inspectDetail(row) {
    return await evaluateJSON(`(() => {
      const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
      const entries = [...document.querySelectorAll('.path-entry')];
      const detail = entries[0];
      if (!detail) return { entryCount: 0 };
      const sections = [...detail.querySelectorAll(':scope > .detail-sections > .detail-section')];
      const objects = sections[3];
      const table = objects.querySelector('.inline-table-wrap table');
      const tableWrap = objects.querySelector('.table-scroll');
      const tableLink = objects.querySelector('.table-head-link');
      const tableHead = objects.querySelector('.section-head-inner');
      const tableTitle = objects.querySelector('h2');
      const centerY = (el) => { const rect = el.getBoundingClientRect(); return (rect.top + rect.bottom) / 2; };
      const centerCells = table ? [...table.querySelectorAll('thead th, tbody tr:first-child td, tbody tr:last-child td')] : [];
      return {
        entryCount: entries.length,
        pageKind: document.body.dataset.page,
        title: document.title,
        headings: [...document.querySelectorAll('.domain-heading h1, .domain-heading h2')].map((el) => norm(el.textContent)),
        categoryIndexCount: document.querySelectorAll('.category-index, .category-block, .category-empty').length,
        businessCount: document.querySelectorAll('#business, .business-section').length,
        strategyCount: document.querySelectorAll('#strategy, .strategy-section').length,
        pathLinksCount: document.querySelectorAll('.path-link').length,
        footerText: norm(document.querySelector('.detail-footnote').innerText),
        backHref: document.querySelector('.detail-back-link').getAttribute('href'),
        backText: norm(document.querySelector('.detail-back-link').textContent),
        row: Number(detail.dataset.detailFor),
        id: detail.id,
        entryTitle: norm(detail.querySelector('.path-entry-name').textContent),
        entryField: norm(detail.querySelector('.path-entry-field').textContent),
        headGap: Math.round(sections[0].getBoundingClientRect().top - detail.querySelector('.path-entry-head').getBoundingClientRect().bottom),
        titles: sections.map((section) => norm(section.querySelector('h2').textContent)),
        hasSubtitle04: !!sections[3].querySelector('p'),
        fieldStatSectionCount: detail.querySelectorAll('.field-stat, .field-stat-inline, [id$="-health"]').length,
        detailSectionCount: sections.length,
        shopScopeCount: sections[0].querySelectorAll('.shop-scope').length,
        hasShopWording: norm(sections[0].innerText).includes('路径涵盖的店铺'),
        shotCards: sections[0].querySelectorAll('.shot-card').length,
        shotAButtons: [...sections[0].querySelectorAll('.shot-open')].filter((el) => el.dataset.shotSlot === 'A' && el.dataset.action === 'lightbox').length,
        shotBButtons: [...sections[0].querySelectorAll('.shot-open')].filter((el) => el.dataset.shotSlot === 'B' && el.dataset.action === 'lightbox').length,
        compare02: [...sections[1].querySelectorAll('.compare-col')].map((col) => ({ label: norm(col.querySelector('.compare-label > span').textContent), source: norm(col.querySelector('.source-pill').textContent), value: col.querySelector('.compare-value').textContent })),
        compare03: [...sections[2].querySelectorAll('.compare-col')].map((col) => ({ label: norm(col.querySelector('.compare-label > span').textContent), source: norm(col.querySelector('.source-pill').textContent), value: col.querySelector('.compare-value').textContent })),
        tableLinkInHeader: !!(tableHead && tableLink && tableHead.contains(tableLink)),
        tableLinkCenterDelta: tableLink ? Math.abs(centerY(tableLink) - centerY(tableTitle)) : 999,
        tableLinkRightGap: tableLink ? Math.round(tableHead.getBoundingClientRect().right - tableLink.getBoundingClientRect().right) : 999,
        tableLinkHeight: tableLink ? Math.round(tableLink.getBoundingClientRect().height) : 999,
        tableLinkJustify: tableLink ? getComputedStyle(tableLink).justifyContent : '',
        objectCards: objects.querySelectorAll('.object-card').length,
        objectLabelCount: objects.querySelectorAll('.object-label').length,
        tableName: objects.querySelector('.table-name-link code').textContent,
        tableHref: objects.querySelector('.table-name-link').getAttribute('href'),
        tableTargetExists: !!document.getElementById(objects.querySelector('.table-name-link').getAttribute('href').slice(1)),
        hasViewNameText: norm(objects.innerText).includes('对应视图名'),
        hasTable: !!table,
        tableInThisDetail: table ? detail.contains(table) : false,
        tableWrapHeight: Math.round(tableWrap.getBoundingClientRect().height),
        tableOverflowY: tableWrap ? getComputedStyle(tableWrap).overflowY : '',
        headers: table ? [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim()) : [],
        rowCount: table ? table.querySelectorAll('tbody tr').length : 0,
        shotHeadCenter: getComputedStyle(sections[0].querySelector('.shot-head')).justifyContent === 'center',
        compareJustifyCenter: [...sections[1].querySelectorAll('.compare-label, .compare-value'), ...sections[2].querySelectorAll('.compare-label, .compare-value')].every((el) => {
          const style = getComputedStyle(el);
          return style.textAlign === 'center' && style.justifyContent === 'center';
        }),
        tableTextCentered: centerCells.length > 0 && centerCells.every((el) => {
          const style = getComputedStyle(el);
          return style.textAlign === 'center' && style.verticalAlign === 'middle';
        }),
        digest: table ? (() => {
          const text = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim()).join('\\u001f') + '\\u001d' + [...table.querySelectorAll('tbody tr')].map((tr) => [...tr.cells].map((td) => td.textContent).join('\\u001e')).join('\\u001d');
          let hash = 2166136261 >>> 0;
          for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619) >>> 0; }
          return hash.toString(16);
        })() : '',
        vw: window.innerWidth,
        pageWidth: document.documentElement.scrollWidth,
        entryRect: (() => { const r = detail.getBoundingClientRect(); return { left: r.left, right: r.right }; })(),
      };
    })()`);
  }

  function layoutSnapshotExpression(rowNumber) {
    return `(() => {
      const round = (value) => Math.round(value * 10) / 10;
      const rectInfo = (el) => { const r = el.getBoundingClientRect(); return { width: round(r.width), height: round(r.height), inlineMinHeight: el.style.minHeight }; };
      const detail = document.querySelector('.path-entry[data-detail-for="${rowNumber}"]');
      if (!detail) return null;
      const sections = [...detail.querySelectorAll(':scope > .detail-sections > .detail-section')];
      const evidence = sections[0].querySelector('.evidence-grid');
      const shots = [...evidence.querySelectorAll('.shot-card')].map((card) => {
        const info = rectInfo(card);
        return {
          missing: card.classList.contains('is-missing'),
          width: info.width,
          height: info.height,
          inlineMinHeight: info.inlineMinHeight,
          alignSelf: getComputedStyle(card).alignSelf,
        };
      });
      const columns = (grid) => [...grid.querySelectorAll('.compare-col')].map((col) => {
        const info = rectInfo(col);
        const value = col.querySelector('.compare-value');
        return { width: info.width, height: info.height, inlineMinHeight: info.inlineMinHeight, valueMinHeight: getComputedStyle(value).minHeight, valueAlignSelf: getComputedStyle(value).alignSelf };
      });
      return {
        row: Number(detail.dataset.detailFor),
        equalGridCount: detail.querySelectorAll('[data-equal-height-row]').length,
        shotAlign: getComputedStyle(evidence).alignItems,
        shots,
        compareAlign: getComputedStyle(sections[1].querySelector('.compare')).alignItems,
        compare03Align: getComputedStyle(sections[2].querySelector('.compare')).alignItems,
        compare02: columns(sections[1].querySelector('.compare')),
        compare03: columns(sections[2].querySelector('.compare')),
      };
    })()`;
  }

  function assertDesktopLayout(item) {
    assert.equal(item.equalGridCount, 3, 'each detail marks its three equal-height grids in row ' + item.row);
    assert.equal(item.shots.length, 2);
    assert.ok(Math.abs(item.shots[0].width - item.shots[1].width) <= 1, '01 screenshot cards share equal width in row ' + item.row);
    assert.equal(item.shotAlign, 'start', '01 screenshot row uses content-driven start alignment');
    assert.equal(item.shots[0].alignSelf, 'start');
    assert.equal(item.shots[1].alignSelf, 'start');
    for (const shot of item.shots) {
      assert.ok(shot.inlineMinHeight.endsWith('px') && parseFloat(shot.inlineMinHeight) > 0, '01 screenshot card receives a measured row height in row ' + item.row);
    }
    assert.ok(Math.abs(item.shots[0].height - item.shots[1].height) <= 0.2, '01 screenshot cards share the same row height in row ' + item.row);
    assert.equal(item.compareAlign, 'start', '02 compare row uses content-driven start alignment');
    assert.equal(item.compare03Align, 'start', '03 compare row uses content-driven start alignment');
    const groups = [['compare02', item.compare02], ['compare03', item.compare03]];
    for (const [name, cols] of groups) {
      assert.ok(Math.abs(cols[0].width - cols[cols.length - 1].width) <= 1, name + ' columns share equal width in row ' + item.row);
      for (const col of cols) {
        assert.ok(col.inlineMinHeight.endsWith('px') && parseFloat(col.inlineMinHeight) > 0, name + ' card receives a measured row height in row ' + item.row);
        assert.equal(col.valueMinHeight, '0px', name + ' value height has no fixed minimum');
        assert.equal(col.valueAlignSelf, 'auto');
      }
      assert.ok(Math.max(...cols.map((col) => col.height)) - Math.min(...cols.map((col) => col.height)) <= 0.2, name + ' cards share the same row height in row ' + item.row);
    }
  }

  await setViewport(1440, 1100, false);
  await openIndex();

  // 1) The first layer keeps the overview content and replaces heavy detail cards with links.
  assert.equal(await evaluate("document.querySelectorAll('.path-entry').length"), 0, 'overview does not render inline path details');
  assert.equal(await evaluate("document.querySelectorAll('.inline-table-wrap, .detail-sections, .shot-card').length"), 0, 'overview does not render detail sections or screenshots');
  assert.equal(await evaluate("document.querySelectorAll('a[href^=\"#/\"]').length"), 0, 'old SPA hash routes removed');
  assert.equal(await evaluate("!!document.querySelector('header.topbar, footer.site-footer, #health-drawer, #toast, #route-announcer')"), false, 'old chrome and overlays removed');

  const page = await evaluateJSON(`(() => {
    const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
    const clone = document.body.cloneNode(true);
    clone.querySelectorAll('table, script, dialog').forEach((el) => el.remove());
    return {
      pageKind: document.body.dataset.page,
      title: document.title,
      meta: document.querySelector('meta[name=description]')?.content,
      headings: [...document.querySelectorAll('.domain-heading h1, .domain-heading h2')].map((el) => norm(el.textContent)),
      bizLinks: [...document.querySelectorAll('.biz-jump')].map((el) => ({ text: norm(el.textContent), href: el.getAttribute('href') })),
      categories: [...document.querySelectorAll('.category-block, .category-empty')].map((el) => ({
        type: el.classList.contains('category-empty') ? 'empty' : 'links',
        name: norm(el.querySelector('h3').textContent),
        countText: norm(el.querySelector('.category-count')?.textContent || ''),
        links: [...el.querySelectorAll('.path-link')].map((link) => ({
          tag: link.tagName,
          text: norm(link.querySelector('.path-link-name').textContent),
          id: link.id,
          href: link.getAttribute('href'),
          field: norm(link.querySelector('.path-link-field').textContent),
          aria: link.getAttribute('aria-label'),
          parentMatches: link.parentElement.classList.contains('path-links') && link.closest('.category-block') === el,
        })),
      })),
      indexChildren: document.querySelector('.category-index')?.children.length ?? -1,
      emptyCategoryNodes: document.querySelectorAll('.category-empty').length,
      legacyAreaCount: document.querySelectorAll('.path-entry, .path-details, .path-detail, .detail-section, .shot-card, .inline-table-wrap').length,
      pageImages: [...document.images].filter((img) => img.id !== 'lightbox-img').length,
      uiText: norm(clone.innerText),
      strategyText: norm(document.querySelector('#strategy').innerText),
      emptyDomains: [...document.querySelectorAll('.empty-domain')].map((el) => ({ id: el.id, text: norm(el.innerText) })),
      pageHeight: document.documentElement.scrollHeight,
      pageWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    };
  })()`);

  assert.equal(page.pageKind, 'index');
  assert.equal(page.title, '抖音罗盘 · 数据对照');
  assert.ok(page.meta.includes('独立页面'));
  assert.deepEqual(page.headings, ['业务板块', '抖音罗盘·经营', '抖音罗盘·策略', '抖店', '千川']);
  assert.deepEqual(page.bizLinks, [{ text: '策略', href: '#strategy' }, { text: '经营', href: '#operation' }]);
  assert.equal(GROUPS.length, 13, 'the source data keeps all 13 configured categories');
  assert.equal(VISIBLE_GROUPS.length, 9, 'nine configured categories contain paths');
  assert.equal(EMPTY_GROUPS.length, 4, 'four configured categories have no paths');
  assert.equal(page.categories.length, VISIBLE_GROUPS.length, 'only categories with paths render a section');
  assert.equal(page.emptyCategoryNodes, 0, 'empty categories render no placeholder');
  assert.equal(page.indexChildren, VISIBLE_GROUPS.length, 'empty categories occupy no node or space in the category index');
  assert.deepEqual(page.categories.map((group) => group.name), plain(VISIBLE_GROUPS).map((group) => group.name), 'rendered categories keep their source order');
  assert.ok(page.categories.every((group) => group.type === 'links'), 'every rendered category has path links');
  assert.equal(page.legacyAreaCount, 0, 'first layer contains no inline detail area');
  assert.equal(page.pageImages, 0, 'first layer loads no screenshots');
  const allLinks = [];
  for (let index = 0; index < VISIBLE_GROUPS.length; index++) {
    const expected = VISIBLE_GROUPS[index];
    const actual = page.categories[index];
    assert.equal(actual.name, expected.name);
    assert.equal(actual.type, 'links');
    assert.equal(actual.countText.replace(/\s/g, ''), expected.count + '条路径');
    const expectedRows = ROWS.filter((row) => row.pathCategory === expected.name);
    assert.equal(actual.links.length, expectedRows.length);
    for (let i = 0; i < expectedRows.length; i++) {
      const row = expectedRows[i];
      const link = actual.links[i];
      assert.equal(link.tag, 'A');
      assert.equal(link.text, row.path);
      assert.equal(link.id, 'path-' + row.row);
      assert.equal(link.href, 'detail.html?row=' + row.row);
      assert.equal(link.field, '字段数 ' + expectedField(row));
      assert.equal(link.aria, '查看路径详情：' + row.path);
      assert.equal(link.parentMatches, true, 'each path link lives in its owning category');
      allLinks.push(link);
    }
  }
  assert.equal(allLinks.length, ROWS.length, 'all 44 visible paths become links');
  assert.equal(new Set(allLinks.map((link) => link.href)).size, ROWS.length, 'each path link owns a unique detail URL');
  checks += 6;
  assert.equal(page.strategyText, '抖音罗盘·策略 暂无数据');
  assert.deepEqual(page.emptyDomains, [
    { id: 'doudian', text: '抖店 暂无数据' },
    { id: 'qianchuan', text: '千川 暂无数据' },
  ]);
  for (const forbidden of ['对应视图名', '规范表名', '进入子表全量数据', '点击进入第四层', '主表原值', '问题字段数', 'BBI缺失字段', 'BBI有该字段但未取值', '映射校验', '路径总览', '样例快照', '字段统计区']) {
    assert.equal(page.uiText.includes(forbidden), false, 'old UI wording removed: ' + forbidden);
  }
  assert.ok(page.pageWidth <= page.viewportWidth + 1, 'desktop has no horizontal overflow');

  // 2) Business shortcut and the floating rail keep the accepted v0.9 behavior.
  await immediateScroll('#business');
  await evaluate(`document.querySelector('.biz-jump[href="#operation"]').click()`);
  await sleep(180);
  assert.equal(await evaluate('location.hash'), '#operation');
  await waitForScrollTarget('#operation', 6);
  checks++;

  const desktopControls = await controlSnapshot();
  assert.equal(desktopControls.searchPosition, 'fixed', 'desktop search is fixed to the viewport');
  assert.equal(desktopControls.navPosition, 'fixed', 'desktop category navigation is fixed to the viewport');
  assert.ok(desktopControls.searchRect.left >= 20, 'fixed search leaves a viewport edge');
  assert.ok(desktopControls.searchRect.right + 8 <= desktopControls.mainRect.left, 'fixed search is outside the main content column');
  assert.ok(desktopControls.navRect.right + 8 <= desktopControls.mainRect.left, 'fixed category navigation is outside the main content column');
  assert.ok(desktopControls.searchRect.bottom + 8 <= desktopControls.navRect.top, 'category navigation sits below the complete search control');
  assert.ok(desktopControls.navRect.top >= 0 && desktopControls.navRect.bottom <= desktopControls.vh - 20, 'desktop category navigation fits inside the viewport');
  assert.ok(desktopControls.navOverflow.scrollHeight <= desktopControls.navOverflow.clientHeight + 1, 'desktop category navigation is not clipped');
  assert.equal(desktopControls.navCount, NAV_ITEMS.length, 'only populated path categories are navigable');
  assert.deepEqual(
    desktopControls.navItems.map((item) => ({ name: item.name, href: item.href, count: item.count, targetPath: item.targetPath })),
    plain(NAV_ITEMS.map((item) => ({ name: item.name, href: item.target, count: item.count, targetPath: item.firstPath }))),
    'category navigation keeps source order and targets each category first path link',
  );
  assert.ok(desktopControls.navItems.every((item) => item.targetIsFirst), 'every navigation target is the first path link in its category');
  assert.equal(desktopControls.navRowCount, NAV_ITEMS.length, 'every category occupies its own row');
  assert.equal(desktopControls.navKicker, '路径板块');
  assert.equal(desktopControls.navTotal, NAV_ITEMS.length + ' 个板块');
  assert.equal(desktopControls.hintText, '原样匹配 · 区分大小写和空格');
  assert.ok(desktopControls.placeholder.includes('原样匹配'));
  assert.ok(desktopControls.hintRect.left >= desktopControls.searchRect.left && desktopControls.hintRect.right <= desktopControls.searchRect.right + 1);
  assert.ok(desktopControls.pageWidth <= desktopControls.vw + 1, 'desktop rail does not introduce horizontal overflow');
  checks += 3;

  const navTarget = NAV_ITEMS.find((item) => item.name === '直播');
  assert.ok(navTarget, '直播 navigation item exists');
  await evaluate(`document.querySelector('[data-category-nav-link="直播"]').click()`);
  await sleep(120);
  await waitForScrollTarget(navTarget.target, 2, PATH_LINK_SCROLL_TOP);
  await sleep(180);
  const navJump = await evaluateJSON(`(() => {
    const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
    const target = document.querySelector(${JSON.stringify(navTarget.target)});
    const targetRect = target.getBoundingClientRect();
    const searchRoot = document.querySelector('.path-search').getBoundingClientRect();
    const navRoot = document.querySelector('.category-nav').getBoundingClientRect();
    return {
      hash: location.hash,
      scrollY: Math.round(window.scrollY),
      top: targetRect.top,
      left: targetRect.left,
      tag: target.tagName,
      targetIsFirst: target.parentElement.querySelector('.path-link') === target,
      targetPath: norm(target.querySelector('.path-link-name').textContent),
      targetHref: target.getAttribute('href'),
      scrollMarginTop: Math.round(parseFloat(getComputedStyle(target).scrollMarginTop)),
      searchTop: searchRoot.top,
      navTop: navRoot.top,
    };
  })()`);
  assert.equal(navJump.hash, navTarget.target);
  assert.ok(navJump.scrollY > desktopControls.scrollY, 'clicking navigation scrolls the document');
  assert.equal(navJump.tag, 'A');
  assert.equal(navJump.targetIsFirst, true);
  assert.equal(navJump.targetPath, navTarget.firstPath);
  assert.equal(navJump.targetHref, 'detail.html?row=' + ROWS.find((row) => row.pathCategory === '直播').row);
  assert.equal(navJump.scrollMarginTop, PATH_LINK_SCROLL_TOP, 'path links reserve extra space above the jump target');
  assert.ok(Math.abs(navJump.top - PATH_LINK_SCROLL_TOP) <= 1, 'navigation leaves the first path below its normal top edge');
  assert.ok(Math.abs(navJump.searchTop - desktopControls.searchRect.top) <= 1, 'search stays fixed after navigation');
  assert.ok(Math.abs(navJump.navTop - desktopControls.navRect.top) <= 1, 'category navigation stays fixed after navigation');
  assert.ok(navJump.left >= desktopControls.mainRect.left, 'nav target remains in the unobstructed main column');
  checks += 5;
  await evaluate(`history.replaceState(null, '', location.pathname); document.documentElement.style.scrollBehavior = 'auto';`);
  await immediateScroll('#operation');

  // 3) The literal, visible-path-only search remains complete on the fixed index control.
  const firstRow = ROWS.find((row) => row.row === 2);
  assert.ok(firstRow, 'the primary preview row exists');
  const multiQuery = '全店成交分析';
  const multiExpected = ROWS.filter((row) => row.path.includes(multiQuery));
  const searchBaseline = await searchSnapshot();
  assert.equal(searchBaseline.hidden, true);
  assert.equal(searchBaseline.expanded, 'false');
  assert.equal(searchBaseline.value, '');
  assert.equal(searchBaseline.rows.length, 0);
  assert.equal(searchBaseline.hasClose, false);
  assert.equal(searchBaseline.categoryCount, VISIBLE_GROUPS.length);
  assert.equal(searchBaseline.emptyCount, 0);
  assert.equal(searchBaseline.linkCount, ROWS.length);
  assert.equal(searchBaseline.linksVisible, true);
  assert.equal(searchBaseline.entryCount, 0);
  assert.ok(searchBaseline.inputRect.top >= 0 && searchBaseline.inputRect.bottom <= desktopControls.vh, 'fixed search remains visible at the operation section');
  checks++;

  await setSearchQuery(multiQuery);
  const searchOpen = await searchSnapshot();
  assert.equal(searchOpen.hidden, false);
  assert.equal(searchOpen.expanded, 'true');
  assert.equal(searchOpen.value, multiQuery);
  assert.deepEqual(searchOpen.rows, plain(multiExpected.map((row) => row.path)));
  assert.deepEqual(searchOpen.rowNumbers, plain(multiExpected.map((row) => row.row)));
  assert.equal(searchOpen.emptyText, '');
  assert.equal(searchOpen.countText, '匹配路径 · ' + multiExpected.length + ' 条');
  assert.equal(searchOpen.hasClose, true);
  assert.equal(searchOpen.position, 'absolute');
  assert.ok(searchOpen.zIndex >= 40);
  assert.ok(searchOpen.resultsRect.left >= searchOpen.inputRect.right + 10 && searchOpen.resultsRect.left <= searchOpen.inputRect.right + 14, 'desktop results open just to the right of the fixed search');
  assert.ok(Math.abs(searchOpen.resultsRect.width - 360) <= 1, 'desktop results keep their readable overlay width');
  assert.ok(Math.abs(searchOpen.resultsRect.top - searchOpen.inputRect.top) <= 1, 'desktop results align with the top of the fixed search');
  assert.ok(searchOpen.resultsRect.left > desktopControls.navRect.right, 'results never cover the category navigation');
  assert.ok(searchOpen.resultsRect.right <= desktopControls.vw + 1, 'results stay inside the viewport');
  assert.ok(Math.abs(searchOpen.inputRect.top - desktopControls.searchRect.top) <= 1, 'opening results does not move the search box');
  assert.equal(searchOpen.hitInside, true, 'floating panel is the top hit-test target while open');
  assert.equal(searchOpen.categoryTop, searchBaseline.categoryTop, 'floating panel does not push the category index');
  assert.equal(searchOpen.categoryCount, VISIBLE_GROUPS.length);
  assert.equal(searchOpen.emptyCount, 0);
  assert.equal(searchOpen.linkCount, ROWS.length);
  assert.ok(['auto', 'scroll'].includes(searchOpen.overflowY));
  checks += 6;
  await shot('02-经营-路径搜索匹配.png');

  // Escape, close button, outside click, and clearing the input.
  const refundQuery = '全店退款分析';
  const refundExpected = ROWS.filter((row) => row.path.includes(refundQuery));
  assert.equal(refundExpected.length, 4);
  await setSearchQuery(refundQuery);
  let dropdownState = await searchSnapshot();
  assert.equal(dropdownState.hidden, false);
  assert.deepEqual(dropdownState.rows, plain(refundExpected.map((row) => row.path)));
  await evaluate(`document.querySelector('.path-search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  await sleep(60);
  dropdownState = await searchSnapshot();
  assert.equal(dropdownState.hidden, true);
  assert.equal(dropdownState.expanded, 'false');
  assert.equal(dropdownState.value, refundQuery);
  assert.equal(dropdownState.rows.length, 4);
  checks++;

  await evaluate(`document.querySelector('.path-search-input').click()`);
  await sleep(60);
  dropdownState = await searchSnapshot();
  assert.equal(dropdownState.hidden, false);
  await evaluate(`document.querySelector('[data-search-close]').click()`);
  await sleep(60);
  dropdownState = await searchSnapshot();
  assert.equal(dropdownState.hidden, true);
  assert.equal(dropdownState.value, refundQuery);
  checks++;

  await evaluate(`document.querySelector('.path-search-input').click()`);
  await sleep(60);
  assert.equal((await searchSnapshot()).hidden, false);
  await evaluate(`document.querySelector('.business-heading').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  await sleep(60);
  dropdownState = await searchSnapshot();
  assert.equal(dropdownState.hidden, true);
  assert.equal(dropdownState.value, refundQuery);
  checks++;

  await evaluate(`document.querySelector('.path-search-input').click()`);
  await sleep(60);
  await setSearchQuery('');
  dropdownState = await searchSnapshot();
  assert.equal(dropdownState.hidden, true);
  assert.equal(dropdownState.expanded, 'false');
  assert.equal(dropdownState.value, '');
  assert.equal(dropdownState.rows.length, 0);
  assert.equal(dropdownState.countText, '');
  checks++;

  const hiddenRows = DATA.rows.filter((row) => row.valid && !row.primary);
  assert.equal(hiddenRows.length, 1);
  const hiddenQuery = hiddenRows[0].path;
  const hiddenVisibleMatches = ROWS.filter((row) => row.path.includes(hiddenQuery));
  const hiddenAllMatches = DATA.rows.filter((row) => row.valid && row.path.includes(hiddenQuery));
  assert.equal(hiddenVisibleMatches.length, 1);
  assert.equal(hiddenAllMatches.length, 2);
  await setSearchQuery(hiddenQuery);
  const hiddenSearchState = await searchSnapshot();
  assert.equal(hiddenSearchState.hidden, false);
  assert.deepEqual(hiddenSearchState.rowNumbers, plain(hiddenVisibleMatches.map((row) => row.row)));
  assert.equal(hiddenSearchState.rows.length, 1);
  await setSearchQuery('');
  assert.equal((await searchSnapshot()).hidden, true);
  checks++;

  const slashRow = ROWS.find((row) => row.path.includes('/'));
  assert.ok(slashRow, 'a visible path with a slash exists');
  const fullwidthQuery = slashRow.path.replace('/', '／');
  const noMatchCases = [
    { query: fullwidthQuery, label: 'fullwidth slash is not folded to slash' },
    { query: '  ' + slashRow.path + '  ', label: 'leading/trailing whitespace is not trimmed' },
    { query: '   ', label: 'spaces-only query is not trimmed to empty' },
    { query: '截图证据区', label: 'section body text is not searched' },
  ];
  for (const item of noMatchCases) {
    assert.equal(ROWS.filter((row) => row.path.includes(item.query)).length, 0, item.label);
    await setSearchQuery(item.query);
    const state = await searchSnapshot();
    assert.equal(state.hidden, false, item.label);
    assert.equal(state.expanded, 'true', item.label);
    assert.equal(state.value, item.query, item.label);
    assert.equal(state.rows.length, 0, item.label);
    assert.equal(state.countText, '匹配路径 · 0 条', item.label);
    assert.equal(state.emptyText, '未找到包含该内容的路径', item.label);
    assert.equal(state.hasClose, true, item.label);
  }
  checks++;

  await setSearchQuery(slashRow.path);
  const slashState = await searchSnapshot();
  assert.equal(slashState.hidden, false);
  assert.deepEqual(slashState.rows, plain(ROWS.filter((row) => row.path.includes(slashRow.path)).map((row) => row.path)));
  assert.deepEqual(slashState.rowNumbers, plain(ROWS.filter((row) => row.path.includes(slashRow.path)).map((row) => row.row)));
  assert.ok(slashState.rowNumbers.includes(slashRow.row));
  assert.equal(slashState.emptyText, '');
  await setSearchQuery('');
  checks++;

  // 4) Choosing a search result opens the matching detail page, not an inline anchor.
  const searchTarget = ROWS.find((row) => row.row === 3);
  assert.ok(multiExpected.some((row) => row.row === searchTarget.row));
  await setSearchQuery(multiQuery);
  await evaluate(`document.querySelector('.path-search-result[data-search-row="3"]').click()`);
  await waitForDetail(searchTarget.row);
  await sleep(300);
  const afterSearch = await evaluateJSON(`(() => {
    const entry = document.querySelector('.path-entry');
    const input = document.querySelector('.path-search-input');
    const results = document.querySelector('.path-search-results');
    return {
      pathname: location.pathname,
      rowParam: new URLSearchParams(location.search).get('row'),
      pageKind: document.body.dataset.page,
      entryCount: document.querySelectorAll('.path-entry').length,
      entryRow: Number(entry.dataset.detailFor),
      entryTitle: entry.querySelector('.path-entry-name').textContent.trim(),
      inputValue: input.value,
      resultsHidden: results.hidden,
      expanded: input.getAttribute('aria-expanded'),
      entryCountOnPage: document.querySelectorAll('.path-entry').length,
      title: document.title,
      searchPos: getComputedStyle(document.querySelector('.path-search')).position,
      backHref: document.querySelector('.detail-back-link').getAttribute('href'),
    };
  })()`);
  assert.ok(afterSearch.pathname.endsWith('/detail.html'), 'result navigation reaches the new detail page');
  assert.equal(afterSearch.rowParam, String(searchTarget.row));
  assert.equal(afterSearch.pageKind, 'detail');
  assert.equal(afterSearch.entryCount, 1, 'detail page shows only the chosen path');
  assert.equal(afterSearch.entryRow, searchTarget.row);
  assert.equal(afterSearch.entryTitle, searchTarget.path);
  assert.equal(afterSearch.inputValue, '');
  assert.equal(afterSearch.resultsHidden, true);
  assert.equal(afterSearch.expanded, 'false');
  assert.equal(afterSearch.title, searchTarget.path + ' · 抖音罗盘·数据对照');
  assert.equal(afterSearch.searchPos, 'fixed');
  assert.equal(afterSearch.backHref, 'index.html#path-' + searchTarget.row);
  checks += 5;

  const detailControls = await controlSnapshot();
  assert.equal(detailControls.pageKind, 'detail');
  assert.equal(detailControls.searchPosition, 'fixed');
  assert.equal(detailControls.navPosition, 'fixed');
  assert.ok(detailControls.searchRect.right + 8 <= detailControls.mainRect.left);
  assert.ok(detailControls.navRect.right + 8 <= detailControls.mainRect.left);
  assert.ok(detailControls.searchRect.bottom + 8 <= detailControls.navRect.top);
  assert.ok(detailControls.navRect.top >= 0 && detailControls.navRect.bottom <= detailControls.vh - 20);
  assert.equal(detailControls.navCount, NAV_ITEMS.length);
  assert.equal(detailControls.navOverflow.scrollHeight <= detailControls.navOverflow.clientHeight + 1, true);
  assert.deepEqual(detailControls.navItems.map((item) => ({ name: item.name, href: item.href, count: item.count })), plain(NAV_ITEMS.map((item) => ({ name: item.name, href: 'index.html' + item.target, count: item.count }))), 'detail navigation returns to each category first path on the overview');
  assert.equal(detailControls.navRowCount, NAV_ITEMS.length);
  checks += 3;

  // Back link returns to the same path link on the overview.
  await evaluate(`document.querySelector('.detail-back-link').click()`);
  await waitForIndex();
  await waitForScrollTarget('#path-' + searchTarget.row, 8, PATH_LINK_SCROLL_TOP);
  await sleep(160);
  assert.equal(await evaluate('location.hash'), '#path-' + searchTarget.row);
  checks++;

  // A normal path-list click also opens a brand-new page.
  await immediateScroll('#operation');
  await evaluate(`document.querySelector('.path-link[data-path-link="${firstRow.row}"]').click()`);
  await waitForDetail(firstRow.row);
  await sleep(220);
  assert.equal(await evaluate("location.pathname.endsWith('/detail.html') && new URLSearchParams(location.search).get('row') === '2' && document.querySelectorAll('.path-entry').length === 1 && document.querySelector('.path-entry').dataset.detailFor === '2'"), true, 'clicking a path link opens its standalone detail page');
  checks++;

  // The floating category navigation on a detail page links back to the correct overview target.
  await evaluate(`document.querySelector('[data-category-nav-link="直播"]').click()`);
  await waitForIndex();
  await waitForScrollTarget(navTarget.target, 8, PATH_LINK_SCROLL_TOP);
  await sleep(160);
  assert.equal(await evaluate('location.hash'), navTarget.target);
  const navAfterDetail = await evaluateJSON(`(() => {
    const target = document.querySelector(${JSON.stringify(navTarget.target)});
    return { isFirst: target.parentElement.querySelector('.path-link') === target, path: target.querySelector('.path-link-name').textContent.trim(), tag: target.tagName, href: target.getAttribute('href') };
  })()`);
  assert.equal(navAfterDetail.tag, 'A');
  assert.equal(navAfterDetail.isFirst, true);
  assert.equal(navAfterDetail.path, navTarget.firstPath);
  checks += 2;

  // 5) Every path has a self-contained detail page with unchanged content and design.
  let verifiedImages = 0;
  for (const row of ORDERED_ROWS) {
    await openDetail(row.row);
    const imageInfo = await loadCurrentImages();
    const expectedImages = (row.screenshots.A ? 1 : 0) + (row.screenshots.B ? 1 : 0);
    assert.equal(imageInfo.count, expectedImages, 'detail page loads only its own screenshots at row ' + row.row);
    assert.deepEqual(imageInfo.broken, [], 'detail page images are not broken at row ' + row.row);
    verifiedImages += imageInfo.count;
    await sleep(120);

    const detail = await inspectDetail(row);
    const tableData = DATA.tables[row.table];
    assert.equal(detail.entryCount, 1, 'detail page has one entry at row ' + row.row);
    assert.equal(detail.pageKind, 'detail');
    assert.equal(detail.title, row.path + ' · 抖音罗盘·数据对照');
    assert.deepEqual(detail.headings, ['抖音罗盘·经营']);
    assert.equal(detail.categoryIndexCount, 0, 'detail page does not duplicate the category index');
    assert.equal(detail.businessCount, 0, 'detail page does not duplicate business blocks');
    assert.equal(detail.strategyCount, 0, 'detail page does not duplicate strategy placeholders');
    assert.equal(detail.pathLinksCount, 0, 'detail page has only the chosen path');
    assert.ok(detail.footerText.includes('本页只呈现主表代表记录的原值'));
    assert.equal(detail.backHref, 'index.html#path-' + row.row);
    assert.equal(detail.backText, '返回经营总览');
    assert.equal(detail.row, row.row);
    assert.equal(detail.id, 'path-' + row.row);
    assert.equal(detail.entryTitle, row.path);
    assert.equal(detail.entryField, '字段数 ' + expectedField(row));
    assert.ok(detail.headGap >= 0 && detail.headGap <= 32, 'path title and its details stay tightly attached, gap=' + detail.headGap);
    assert.deepEqual(detail.titles, SECTION_TITLES);
    assert.equal(detail.hasSubtitle04, false);
    assert.equal(detail.detailSectionCount, 4);
    assert.equal(detail.fieldStatSectionCount, 0);
    assert.equal(detail.shopScopeCount, 0);
    assert.equal(detail.hasShopWording, false);
    assert.equal(detail.shotCards, 2);
    assert.equal(detail.shotAButtons, row.screenshots.A ? 1 : 0);
    assert.equal(detail.shotBButtons, row.screenshots.B ? 1 : 0);
    assert.equal(detail.compare02.length, 3);
    assert.equal(detail.compare02[0].label, 'BBI采集维度');
    assert.equal(detail.compare02[0].source, '来源于 date_type');
    assert.equal(detail.compare02[0].value, row.evidence.bbiDimension || '源表未填写');
    assert.equal(detail.compare02[1].label, '平台支持的数据维度');
    assert.equal(detail.compare02[1].source, '来源于罗盘页面');
    assert.equal(detail.compare02[1].value, row.evidence.platformDimension || '源表未填写');
    assert.equal(detail.compare02[2].label, '备注');
    assert.equal(detail.compare02[2].source, '主表备注');
    assert.equal(detail.compare02[2].value, row.evidence.remark || '源表未填写');
    assert.equal(detail.compare03.length, 2);
    assert.equal(detail.compare03[0].label, 'BBI当前回滚周期');
    assert.equal(detail.compare03[0].source, '数仓真实数据');
    assert.equal(detail.compare03[0].value, row.rollback.bbi || '源表未填写');
    assert.equal(detail.compare03[1].label, '平台的数据回滚周期');
    assert.equal(detail.compare03[1].source, '罗盘页面字段解释');
    assert.equal(detail.compare03[1].value, row.rollback.platform || '源表未填写');
    assert.equal(detail.objectCards, 0);
    assert.equal(detail.objectLabelCount, 0);
    assert.equal(detail.tableLinkInHeader, true);
    assert.ok(detail.tableLinkCenterDelta <= 2.5, '04 table-name link stays on the title row, center delta=' + detail.tableLinkCenterDelta);
    assert.ok(detail.tableLinkRightGap >= -1 && detail.tableLinkRightGap <= 1, '04 table-name link sits at the far right, gap=' + detail.tableLinkRightGap);
    assert.ok(detail.tableLinkHeight <= 50, '04 table-name link stays compact, height=' + detail.tableLinkHeight);
    assert.equal(detail.tableLinkJustify, 'center');
    assert.equal(detail.tableName, row.table);
    assert.equal(detail.tableHref, '#table-' + row.row);
    assert.equal(detail.tableTargetExists, true);
    assert.equal(detail.hasViewNameText, false);
    assert.equal(detail.hasTable, true);
    assert.equal(detail.tableInThisDetail, true);
    assert.equal(detail.tableOverflowY, 'auto');
    assert.ok(detail.tableWrapHeight <= 520 && detail.tableWrapHeight >= 300, 'inline table fixed viewport height: ' + detail.tableWrapHeight);
    assert.equal(detail.shotHeadCenter, true);
    assert.equal(detail.compareJustifyCenter, true);
    assert.equal(detail.tableTextCentered, true);
    assert.equal(detail.rowCount, tableData.rows.length);
    assert.equal(detail.digest, tableDigest(tableData.headers, tableData.rows), 'inline table cell contents and headers match source at row ' + row.row);
    assert.ok(detail.pageWidth <= detail.vw + 1, 'detail page has no horizontal overflow at row ' + row.row);
    assert.ok(detail.entryRect.left >= 0 && detail.entryRect.right <= detail.vw + 1, 'detail entry stays inside the viewport at row ' + row.row);
    checks += 29;

    const layout = await evaluateJSON(layoutSnapshotExpression(row.row));
    assert.ok(layout, 'detail layout snapshot exists at row ' + row.row);
    assertDesktopLayout(layout);
    checks += 4;
  }
  assert.equal(verifiedImages, ROWS.reduce((total, row) => total + (row.screenshots.A ? 1 : 0) + (row.screenshots.B ? 1 : 0), 0), 'all screenshot placements are rendered across detail pages');
  assert.equal(verifiedImages, 55, '55 screenshots are rendered across the 44 detail pages');

  // 6) Detail interactions: table link and screenshot lightbox.
  await openDetail(firstRow.row);
  await immediateScroll('#path-' + firstRow.row);
  await waitForScrollTarget('#path-' + firstRow.row, 8, 24);
  await evaluate(`document.querySelector('.path-entry[data-detail-for="${firstRow.row}"] .table-name-link').click()`);
  await sleep(200);
  assert.equal(await evaluate('location.hash'), '#table-' + firstRow.row);
  const tableJumpTop = await evaluate(`document.querySelector('#table-${firstRow.row}').getBoundingClientRect().top`);
  assert.ok(tableJumpTop >= 24 && tableJumpTop <= 1100 - 300, 'detail page brings the inline table into the visible viewport, top=' + tableJumpTop);
  assert.equal(await evaluate(`document.querySelector('#table-${firstRow.row}').tagName`), 'DIV');
  assert.equal(await evaluate(`document.querySelector('#table-${firstRow.row}').closest('.detail-section').id`), `row-${firstRow.row}-objects`);
  assert.equal(await evaluate(`document.querySelector('#table-${firstRow.row}').closest('.path-entry').id`), 'path-' + firstRow.row);
  checks++;

  await immediateScroll('#path-' + firstRow.row);
  await waitForScrollTarget('#path-' + firstRow.row, 8, 24);
  await evaluate(`document.querySelector('.path-entry[data-detail-for="${firstRow.row}"] [data-shot-slot="A"][data-action="lightbox"]').click()`);
  await sleep(150);
  assert.equal(await evaluate(`document.querySelector('#lightbox').open`), true);
  assert.equal(await evaluate(`document.body.classList.contains('modal-open')`), true);
  assert.equal(await evaluate(`document.querySelector('#lightbox-title').textContent`), firstRow.path);
  assert.equal(await evaluate(`document.querySelector('#lightbox-img').getAttribute('src')`), firstRow.screenshots.A);
  await evaluate(`document.querySelector('[data-action="zoom-in"]').click()`);
  assert.equal(await evaluate(`document.querySelector('#zoom-label').textContent`), '150%');
  await evaluate(`document.querySelector('[data-action="zoom-out"]').click()`);
  assert.equal(await evaluate(`document.querySelector('#zoom-label').textContent`), '100%');
  await evaluate(`document.querySelector('[data-action="close-lightbox"]').click()`);
  await sleep(150);
  assert.equal(await evaluate(`document.querySelector('#lightbox').open`), false);
  assert.equal(await evaluate(`document.body.classList.contains('modal-open')`), false);
  checks++;

  // 7) Updated desktop previews.
  await openIndex();
  await immediateScroll('#business');
  await shot('01-首页-业务板块.png');
  await immediateScroll('#operation');
  await setSearchQuery(multiQuery);
  await shot('02-经营-路径搜索匹配.png');
  await setSearchQuery('');
  await immediateScroll('#operation');
  await shot('03-经营-路径列表.png');
  await openDetail(firstRow.row);
  await immediateScroll('#row-' + firstRow.row + '-evidence');
  await shot('04-路径详情-截图证据.png');
  await immediateScroll('#row-' + firstRow.row + '-caliber');
  await shot('05-路径详情-口径与回滚.png');
  await immediateScroll('#row-' + firstRow.row + '-objects');
  await shot('06-路径详情-新版表名与内嵌子表.png');
  await immediateScroll('#table-' + firstRow.row);
  await shot('07-内嵌子表滚动区.png');
  await evaluate(`document.querySelector('.path-entry[data-detail-for="${firstRow.row}"] [data-shot-slot="A"][data-action="lightbox"]').click()`);
  await sleep(380);
  await shot('08-截图放大查看.png');
  await evaluate(`document.querySelector('[data-action="close-lightbox"]').click()`);
  await sleep(150);
  await openIndex();
  await immediateScroll('#strategy');
  await shot('09-策略与空板块.png');

  // 8) Common laptop viewport: both floating controls still fit without covering content.
  await setViewport(1366, 768, false);
  await openIndex();
  await immediateScroll('#business');
  await sleep(200);
  const laptopControls = await controlSnapshot();
  assert.equal(laptopControls.searchPosition, 'fixed');
  assert.equal(laptopControls.navPosition, 'fixed');
  assert.ok(laptopControls.searchRect.bottom + 8 <= laptopControls.navRect.top, 'laptop rail leaves a gap between search and navigation');
  assert.ok(laptopControls.navRect.top >= 0 && laptopControls.navRect.bottom <= laptopControls.vh - 16, 'laptop navigation fits in the viewport');
  assert.ok(laptopControls.navOverflow.scrollHeight <= laptopControls.navOverflow.clientHeight + 1, 'laptop navigation is not clipped');
  assert.ok(laptopControls.mainRect.left >= laptopControls.navRect.right + 8, 'laptop main column clears the fixed rail');
  assert.ok(laptopControls.pageWidth <= laptopControls.vw + 1, 'laptop layout has no horizontal overflow');
  await setSearchQuery(multiQuery);
  const laptopSearch = await searchSnapshot();
  assert.equal(laptopSearch.position, 'absolute');
  assert.ok(laptopSearch.resultsRect.left > laptopControls.navRect.right, 'laptop search overlay does not cover the rail');
  assert.ok(laptopSearch.resultsRect.right <= laptopControls.vw + 1, 'laptop search overlay stays inside the viewport');
  assert.ok(laptopSearch.resultsRect.top >= 0 && laptopSearch.resultsRect.bottom <= laptopControls.vh, 'laptop search overlay fits vertically');
  assert.ok(Math.abs(laptopSearch.categoryTop - laptopControls.firstCategoryTop) <= 1, 'laptop search overlay does not push the category index');
  await setSearchQuery('');
  checks += 2;

  // 9) Mobile verification: overview links, then one standalone detail page.
  await setViewport(390, 844, true);
  await openIndex();
  await immediateScroll('#business');
  await sleep(350);
  const mobile = await evaluateJSON(`(() => {
    const vw = window.innerWidth;
    const rect = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), top: Math.round(r.top) }; };
    return {
      vw,
      pageWidth: document.documentElement.scrollWidth,
      h1Size: getComputedStyle(document.querySelector('.business-heading h1')).fontSize,
      bizCardHeights: [...document.querySelectorAll('.biz-card')].map((el) => Math.round(el.getBoundingClientRect().height)),
      searchRight: rect('.path-search-input'),
      categoryRight: rect('.category-block'),
      linkRight: rect('.path-link'),
      entryCount: document.querySelectorAll('.path-entry').length,
      linkCount: document.querySelectorAll('.path-link').length,
      equalCardCount: document.querySelectorAll('[data-equal-height-row] > *').length,
      appliedRowHeights: [...document.querySelectorAll('[data-equal-height-row] > *')].filter((el) => el.style.minHeight).length,
    };
  })()`);
  assert.ok(mobile.pageWidth <= mobile.vw + 1, 'mobile overview has no horizontal overflow: ' + mobile.pageWidth + ' vs ' + mobile.vw);
  for (const key of ['searchRight', 'categoryRight', 'linkRight']) {
    assert.ok(mobile[key] && mobile[key].right <= mobile.vw + 1, 'mobile ' + key + ' stays in viewport');
  }
  assert.equal(mobile.entryCount, 0, 'mobile overview also shows only path links');
  assert.equal(mobile.linkCount, ROWS.length);
  assert.equal(mobile.equalCardCount, 0, 'mobile overview has no hidden detail card rows');
  assert.equal(mobile.appliedRowHeights, 0);
  checks++;
  await shot('10-移动端-首页.png');
  await immediateScroll('#operation');
  await shot('11-移动端-路径列表.png');
  const mobileControls = await controlSnapshot();
  assert.equal(mobileControls.searchPosition, 'relative', 'narrow screens return search to normal flow');
  assert.equal(mobileControls.navPosition, 'static', 'narrow screens return category navigation to normal flow');
  assert.ok(mobileControls.searchRect.bottom + 8 <= mobileControls.navRect.top, 'mobile search sits above the in-flow category navigation');
  assert.ok(mobileControls.navRect.bottom + 8 <= mobileControls.firstCategoryTop, 'mobile category navigation sits above the category index without covering it');
  assert.ok(mobileControls.navRect.left >= -1 && mobileControls.navRect.right <= mobileControls.vw + 1, 'mobile category navigation stays inside the viewport');
  assert.equal(mobileControls.navCount, NAV_ITEMS.length);
  assert.equal(mobileControls.navRowCount, NAV_ITEMS.length, 'mobile navigation remains a readable row per category');
  assert.ok(mobileControls.navOverflow.scrollHeight <= mobileControls.navOverflow.clientHeight + 1, 'mobile navigation is not clipped');
  checks += 2;
  await setSearchQuery(multiQuery);
  const mobileSearch = await searchSnapshot();
  assert.equal(mobileSearch.hidden, false);
  assert.deepEqual(mobileSearch.rows, plain(multiExpected.map((row) => row.path)));
  assert.equal(mobileSearch.position, 'absolute');
  assert.equal(mobileSearch.hitInside, true);
  assert.equal(mobileSearch.inputFont, '16px');
  assert.ok(mobileSearch.resultsRect.left >= -1 && mobileSearch.resultsRect.right <= mobile.vw + 1, 'mobile search panel stays in viewport');
  assert.ok(mobileSearch.inputRect.left >= -1 && mobileSearch.inputRect.right <= mobile.vw + 1, 'mobile search input stays in viewport');
  assert.ok(await evaluate('document.documentElement.scrollWidth') <= mobile.vw + 1, 'mobile search open does not create horizontal overflow');
  checks++;
  await shot('12-移动端-路径搜索.png');
  await setSearchQuery('');

  await openDetail(firstRow.row);
  await loadCurrentImages();
  await sleep(180);
  const mobileDetail = await evaluateJSON(`(() => {
    const vw = window.innerWidth;
    const rect = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), top: Math.round(r.top) }; };
    return {
      vw,
      pageWidth: document.documentElement.scrollWidth,
      searchRect: rect('.path-search-input'),
      entryRight: rect('.path-entry'),
      entryHeadRight: rect('.path-entry-head'),
      sectionRight: rect('.detail-section'),
      tableRight: rect('#table-' + ${JSON.stringify(firstRow.row)}),
      backRect: rect('.detail-back-link'),
      equalCardCount: document.querySelectorAll('[data-equal-height-row] > *').length,
      appliedRowHeights: [...document.querySelectorAll('[data-equal-height-row] > *')].filter((el) => el.style.minHeight).length,
      entryCount: document.querySelectorAll('.path-entry').length,
      searchPosition: getComputedStyle(document.querySelector('.path-search')).position,
      navPosition: getComputedStyle(document.querySelector('.category-nav')).position,
    };
  })()`);
  assert.ok(mobileDetail.pageWidth <= mobileDetail.vw + 1, 'mobile detail has no horizontal overflow');
  for (const key of ['searchRect', 'entryRight', 'entryHeadRight', 'sectionRight', 'tableRight', 'backRect']) {
    assert.ok(mobileDetail[key] && mobileDetail[key].left >= -1 && mobileDetail[key].right <= mobileDetail.vw + 1, 'mobile detail ' + key + ' stays in viewport');
  }
  assert.equal(mobileDetail.equalCardCount, 7, 'the preview detail page renders its seven cards on mobile');
  assert.equal(mobileDetail.appliedRowHeights, 0, 'mobile single-column cards clear the desktop row min-height');
  assert.equal(mobileDetail.entryCount, 1);
  assert.equal(mobileDetail.searchPosition, 'relative');
  assert.equal(mobileDetail.navPosition, 'static');
  checks += 3;
  await immediateScroll('#row-' + firstRow.row + '-evidence');
  await shot('13-移动端-路径详情.png');
  await immediateScroll('#row-' + firstRow.row + '-objects');
  await sleep(150);
  const mobileCompact = await evaluateJSON(`(() => {
    const detail = document.querySelector('#path-${firstRow.row}');
    const sections = [...detail.querySelectorAll(':scope > .detail-sections > .detail-section')];
    const objects = sections[3];
    const link = objects.querySelector('.table-head-link');
    const centerY = (el) => { const rect = el.getBoundingClientRect(); return (rect.top + rect.bottom) / 2; };
    const info = (el) => { const rect = el.getBoundingClientRect(); return { left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width), height: Math.round(rect.height) }; };
    return {
      vw: window.innerWidth,
      pageWidth: document.documentElement.scrollWidth,
      detail: info(detail.querySelector('.detail-sections')),
      objects: info(objects),
      link: info(link),
      linkTitleDelta: Math.abs(centerY(link) - centerY(objects.querySelector('h2'))),
      objectCards: objects.querySelectorAll('.object-card').length,
      titles: sections.map((section) => section.querySelector('h2').textContent.trim()),
      linkCenter: getComputedStyle(link).justifyContent === 'center' && link.querySelector('code').textContent.trim() === ${JSON.stringify(firstRow.table)},
      fieldStatCount: detail.querySelectorAll('.field-stat, .field-stat-inline, [id$="-health"]').length,
    };
  })()`);
  assert.ok(mobileCompact.pageWidth <= mobileCompact.vw + 1, 'mobile compact detail has no horizontal overflow');
  for (const key of ['objects', 'link']) {
    assert.ok(mobileCompact[key].left >= -1 && mobileCompact[key].right <= mobileCompact.vw + 1, 'mobile 04 ' + key + ' stays inside the viewport');
  }
  assert.ok(mobileCompact.linkTitleDelta <= 3, 'mobile 04 table link stays on the title row');
  assert.ok(mobileCompact.link.height <= 70, 'mobile 04 table link remains compact');
  assert.equal(mobileCompact.objectCards, 0);
  assert.equal(mobileCompact.fieldStatCount, 0);
  assert.equal(mobileCompact.linkCenter, true);
  assert.deepEqual(mobileCompact.titles, SECTION_TITLES);
  checks += 4;
  await shot('15-移动端-新版表名与内嵌子表.png');
  await immediateScroll('#table-' + firstRow.row);
  await shot('14-移动端-内嵌子表.png');

  await setViewport(1440, 1100, false);
  await openDetail(firstRow.row);
  await loadCurrentImages();
  await sleep(250);
  const restoredRows = await evaluateJSON(`(() => {
    const grids = [...document.querySelectorAll('[data-equal-height-row]')];
    let unequalRows = 0;
    let missingMinHeight = 0;
    for (const grid of grids) {
      const rows = new Map();
      for (const card of grid.children) {
        const top = Math.round(card.getBoundingClientRect().top);
        if (!rows.has(top)) rows.set(top, []);
        rows.get(top).push(card);
      }
      for (const cards of rows.values()) {
        if (cards.length < 2) continue;
        const heights = cards.map((card) => card.getBoundingClientRect().height);
        if (Math.max(...heights) - Math.min(...heights) > 0.2) unequalRows++;
        if (cards.some((card) => !card.style.minHeight)) missingMinHeight++;
      }
    }
    return { gridCount: grids.length, unequalRows, missingMinHeight };
  })()`);
  assert.equal(restoredRows.gridCount, 3, 'the standalone detail page has its three desktop equal-height grids');
  assert.equal(restoredRows.unequalRows, 0, 'all desktop row cards are equal-height after returning from mobile');
  assert.equal(restoredRows.missingMinHeight, 0, 'desktop row min-heights are recalculated after returning from mobile');

  assert.deepEqual(errors, [], 'no browser console or runtime errors');
  assert.deepEqual(networkFailures, [], 'no network request failures');
  console.log(JSON.stringify({
    ok: true,
    checks,
    rows: ROWS.length,
    groups: VISIBLE_GROUPS.length,
    configuredGroups: GROUPS.length,
    pathScrollMargin: PATH_LINK_SCROLL_TOP,
    pathLinks: allLinks.length,
    screenshots: verifiedImages,
    detailsVerified: ORDERED_ROWS.length,
    previewFiles: fs.readdirSync(PREVIEW).filter((file) => file.endsWith('.png')).length,
  }, null, 2));
}

try {
  await main();
} catch (error) {
  console.error(error && error.stack || error);
  if (errors.length) console.error('Browser errors:', errors);
  if (networkFailures.length) console.error('Network failures:', networkFailures);
  process.exitCode = 1;
} finally {
  if (cdp) cdp.close();
  try { edge.kill(); } catch (error) { /* noop */ }
  await sleep(400);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (error) { /* noop */ }
}
