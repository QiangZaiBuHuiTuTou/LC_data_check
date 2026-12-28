/* global window, document */
(function () {
  'use strict';

  const DATA = window.APP_DATA;
  const app = document.getElementById('app');
  const lightboxDialog = document.getElementById('lightbox');
  const lightboxImg = document.getElementById('lightbox-img');
  const lightboxStage = document.getElementById('lightbox-stage');
  const zoomLabel = document.getElementById('zoom-label');

  if (!DATA) {
    if (app) {
      app.innerHTML = '<div class="notfound-card card"><h1>数据未加载</h1><p>没有找到 assets/data.js，请确认原型文件完整。</p></div>';
    }
    return;
  }

  const pathRows = DATA.rows.filter((row) => row.valid && row.primary);
  const byRow = new Map(DATA.rows.map((row) => [row.row, row]));
  const tables = DATA.tables || {};
  const groups = DATA.pathGroups || [];
  const lightbox = { rowNumber: null, slot: null, zoom: 1, drag: null };
  const pageKind = document.body.dataset.page === 'detail' ? 'detail' : 'index';
  const detailRow = pageKind === 'detail' ? Number(new URLSearchParams(window.location.search).get('row')) : null;

  function detailHref(rowNumber) {
    return 'detail.html?row=' + encodeURIComponent(rowNumber);
  }

  function indexHref(hash) {
    const suffix = hash ? '#' + hash : '';
    return pageKind === 'detail' ? 'index.html' + suffix : (suffix || 'index.html');
  }

  /* -----------------------------------------------------------------------
     Icons
     ----------------------------------------------------------------------- */

  const ICONS = {
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>',
    table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.4" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 9.5h17M9.5 9.5v10" stroke="currentColor" stroke-width="1.8"/>',
    compass: '<circle cx="12" cy="12" r="8.8" stroke="currentColor" stroke-width="1.8"/><path d="m15.7 8.3-2.1 5.3-5.3 2.1 2.1-5.3 5.3-2.1Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    shop: '<path d="M4.2 9.2 5.8 4.5h12.4l1.6 4.7M4.2 9.2h15.6M5.2 9.2V19.5h13.6V9.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.3 19.5v-5h5.4v5" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    megaphone: '<path d="M4 10v4a1.5 1.5 0 0 0 1.5 1.5H8l5.5 3.3V5.2L8 8.5H5.5A1.5 1.5 0 0 0 4 10Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M17 9.2a4 4 0 0 1 0 5.6M19.5 6.8a7.2 7.2 0 0 1 0 10.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    close: '<path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    search: '<circle cx="10.8" cy="10.8" r="6.2" stroke="currentColor" stroke-width="1.8"/><path d="m15.5 15.5 4.3 4.3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    zoom: '<circle cx="10.8" cy="10.8" r="6.2" stroke="currentColor" stroke-width="1.8"/><path d="m15.5 15.5 4.3 4.3M8.3 10.8h5M10.8 8.3v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.6" stroke="currentColor" stroke-width="1.8"/><circle cx="8.6" cy="9.5" r="1.5" stroke="currentColor" stroke-width="1.6"/><path d="m4.3 17 4.8-4.4 3.4 3 2.7-2.4 4.5 4.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    info: '<circle cx="12" cy="12" r="8.8" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="7.9" r="1.05" fill="currentColor"/>',
  };

  function icon(name, size = 18, extraClass = '') {
    return '<svg class="icon ' + extraClass + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">' + (ICONS[name] || '') + '</svg>';
  }

  /* -----------------------------------------------------------------------
     Text helpers
     ----------------------------------------------------------------------- */

  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  }

  function hasText(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function emptyValueHtml() {
    return '<span class="empty-value">源表未填写</span>';
  }

  /* -----------------------------------------------------------------------
     01 · Business entry
     ----------------------------------------------------------------------- */

  function renderBusiness() {
    return '<section class="business-section" id="business" aria-labelledby="business-title">' +
      '<div class="domain-heading business-heading"><h1 id="business-title">业务板块</h1></div>' +
      '<div class="sector-grid business-grid">' +
        '<article class="sector-card biz-card">' +
          '<div class="sector-top"><span class="sector-icon">' + icon('megaphone', 22) + '</span></div>' +
          '<h3>千川</h3>' +
        '</article>' +
        '<article class="sector-card biz-card">' +
          '<div class="sector-top"><span class="sector-icon">' + icon('shop', 22) + '</span></div>' +
          '<h3>抖店</h3>' +
        '</article>' +
        '<article class="sector-card biz-card is-active biz-compass">' +
          '<div class="sector-top">' +
            '<span class="sector-icon">' + icon('compass', 22) + '</span>' +
            '<span class="sector-status"><span class="sector-status-dot"></span>当前可浏览</span>' +
          '</div>' +
          '<h3>抖音罗盘</h3>' +
          '<div class="biz-jumps" aria-label="抖音罗盘板块入口">' +
            '<a class="biz-jump" href="#strategy"><span>策略</span>' + icon('arrowRight', 15) + '</a>' +
            '<a class="biz-jump" href="#operation"><span>经营</span>' + icon('arrowRight', 15) + '</a>' +
          '</div>' +
        '</article>' +
      '</div>' +
    '</section>';
  }

  /* -----------------------------------------------------------------------
     02 · 抖音罗盘 · 经营
     ----------------------------------------------------------------------- */

  function renderCategoryGroup(group) {
    const rows = pathRows.filter((row) => row.pathCategory === group.name);
    if (rows.length === 0) return '';

    const entries = rows.map(renderPathLink).join('');

    return '<section class="category-block" aria-label="' + esc(group.name) + '路径分类">' +
      '<div class="category-head">' +
        '<h3>' + esc(group.name) + '</h3>' +
        '<span class="category-count"><b>' + rows.length + '</b> 条路径</span>' +
      '</div>' +
      '<div class="path-links">' + entries + '</div>' +
    '</section>';
  }

  function renderPathLink(row) {
    const stats = row.stats || {};
    const fieldCount = stats.fieldCount;
    const fieldValue = fieldCount === null || fieldCount === undefined
      ? '<span class="path-field-empty">未填写</span>'
      : '<b>' + esc(fieldCount) + '</b>';

    return '<a class="path-link" id="path-' + row.row + '" data-path-link="' + row.row + '" href="' + detailHref(row.row) + '" aria-label="查看路径详情：' + esc(row.path) + '">' +
      '<span class="path-link-icon">' + icon('table', 18) + '</span>' +
      '<span class="path-link-name">' + esc(row.path) + '</span>' +
      '<span class="path-link-field">字段数 ' + fieldValue + '</span>' +
    '</a>';
  }

  function compareValue(value) {
    return hasText(value) ? esc(value) : emptyValueHtml();
  }

  function compareCol(label, source, value) {
    return '<div class="compare-col">' +
      '<div class="compare-label"><span>' + label + '</span><span class="source-pill">' + source + '</span></div>' +
      '<div class="compare-value"><span class="compare-value-text">' + compareValue(value) + '</span></div>' +
    '</div>';
  }

  function shotCard(row, slot) {
    const url = row.screenshots ? row.screenshots[slot] : null;
    const label = slot === 'A' ? '截图 A' : '截图 B';
    const tag = slot === 'A' ? 'A' : 'B';

    if (!url) {
      return '<figure class="shot-card is-missing">' +
        '<div class="shot-head"><span class="shot-tag">' + tag + '</span><figcaption>' + label + '</figcaption><span class="shot-head-hint">源表未提供</span></div>' +
        '<div class="shot-empty">' + icon('image', 30) + '<strong>暂无' + label + '</strong><span>主表该行未嵌入 ' + tag + ' 列图片</span></div>' +
      '</figure>';
    }

    return '<figure class="shot-card">' +
      '<div class="shot-head"><span class="shot-tag">' + tag + '</span><figcaption>' + label + ' · 平台页面</figcaption><span class="shot-head-hint">点击放大</span></div>' +
      '<button class="shot-open" type="button" data-action="lightbox" data-shot-row="' + row.row + '" data-shot-slot="' + tag + '" aria-label="放大查看 ' + esc(row.path) + ' 的' + label + '">' +
        '<div class="shot-image-wrap"><img src="' + esc(url) + '" alt="' + esc(row.path) + ' ' + label + '" loading="lazy" decoding="async"></div>' +
        '<span class="shot-zoom">' + icon('zoom', 14) + '放大查看</span>' +
      '</button>' +
    '</figure>';
  }

  function detailSection(row, number, slug, title, subtitle, body, extraHtml) {
    const id = 'row-' + row.row + '-' + slug;
    const hasExtra = Boolean(extraHtml);
    const extra = hasExtra ? '<div class="section-head-extra">' + extraHtml + '</div>' : '';
    return '<section class="detail-section card" id="' + id + '" aria-labelledby="' + id + '-title">' +
      '<div class="section-head-inner' + (hasExtra ? ' has-head-extra' : '') + '">' +
        '<span class="section-number" aria-hidden="true">' + number + '</span>' +
        '<div class="section-heading-copy"><h2 id="' + id + '-title">' + title + '</h2>' +
          (subtitle ? '<p>' + subtitle + '</p>' : '') +
        '</div>' +
        extra +
      '</div>' +
      body +
    '</section>';
  }

  function inlineTableHtml(row) {
    const table = tables[row.table];
    if (!table) {
      return '<div class="inline-table-missing" id="table-' + row.row + '">源表未提供对应子表</div>';
    }

    const headers = Array.isArray(table.headers) ? table.headers : [];
    const rows = Array.isArray(table.rows) ? table.rows : [];
    const headCells = headers.map((header, colIndex) => {
      const isOrdinal = String(header).trim().toLowerCase() === 'ordinal_position';
      const blank = !hasText(header);
      return '<th scope="col" class="' + (isOrdinal ? 'is-ordinal ' : '') + (blank ? 'is-blank-head' : '') + '">' +
        (blank ? '<span class="sr-only">空表头</span>' : esc(header)) +
      '</th>';
    }).join('');

    let bodyRows;
    if (rows.length === 0) {
      bodyRows = '<tr><td class="empty-table" colspan="' + Math.max(headers.length, 1) + '">该子表没有数据行</td></tr>';
    } else {
      bodyRows = rows.map((cells) => {
        const tds = headers.map((header, colIndex) => {
          const ordinal = String(header).trim().toLowerCase() === 'ordinal_position';
          const value = cells[colIndex] === undefined ? '' : cells[colIndex];
          return '<td class="' + (ordinal ? 'is-ordinal ' : '') + (value === '' ? 'is-blank' : '') + '">' + esc(value) + '</td>';
        }).join('');
        return '<tr>' + tds + '</tr>';
      }).join('');
    }

    return '<div class="inline-table-wrap" id="table-' + row.row + '">' +
      '<div class="table-scroll" tabindex="0" role="region" aria-label="' + esc(row.table) + ' 子表数据，可滚动查看">' +
        '<table class="data-table">' +
          '<caption class="sr-only">' + esc(row.table) + ' 的原始子表内容，共 ' + rows.length + ' 行、' + headers.length + ' 列</caption>' +
          '<thead><tr>' + headCells + '</tr></thead>' +
          '<tbody>' + bodyRows + '</tbody>' +
        '</table>' +
      '</div>' +
    '</div>';
  }

  function renderPathEntry(row) {
    const evidence = row.evidence || {};
    const rollback = row.rollback || {};
    const stats = row.stats || {};
    const fieldCount = stats.fieldCount;
    const fieldValue = fieldCount === null || fieldCount === undefined
      ? '<span class="path-field-empty">未填写</span>'
      : '<b>' + esc(fieldCount) + '</b>';

    const evidenceBody = '<div class="evidence-grid" data-equal-height-row>' + shotCard(row, 'A') + shotCard(row, 'B') + '</div>';

    const compareBody = '<div class="compare compare-3" data-equal-height-row>' +
      compareCol('BBI采集维度', '来源于 date_type', evidence.bbiDimension) +
      compareCol('平台支持的数据维度', '来源于罗盘页面', evidence.platformDimension) +
      compareCol('备注', '主表备注', evidence.remark) +
    '</div>';

    const rollbackBody = '<div class="compare compare-2" data-equal-height-row>' +
      compareCol('BBI当前回滚周期', '数仓真实数据', rollback.bbi) +
      compareCol('平台的数据回滚周期', '罗盘页面字段解释', rollback.platform) +
    '</div>';

    const tableNameHtml = '<a class="table-link table-name-link table-head-link" href="#table-' + row.row + '" data-table-row="' + row.row + '">' +
      '<code>' + esc(row.table) + '</code>' +
    '</a>';

    return '<article class="path-entry" id="path-' + row.row + '" data-detail-for="' + row.row + '" aria-labelledby="path-' + row.row + '-title">' +
      '<header class="path-entry-head">' +
        '<span class="path-entry-icon">' + icon('table', 18) + '</span>' +
        '<h4 class="path-entry-name" id="path-' + row.row + '-title">' + esc(row.path) + '</h4>' +
        '<span class="path-entry-field">字段数 ' + fieldValue + '</span>' +
      '</header>' +
      '<div class="detail-sections">' +
        detailSection(row, '01', 'evidence', '截图证据区', '先看平台原始页面。截图来自主表嵌入的图片对象；点击任意截图可放大、缩放并拖动查看。', evidenceBody) +
        detailSection(row, '02', 'caliber', '口径对照区', '三列对照 BBI 采集维度、平台支持的数据维度与备注，保留源表换行。', compareBody) +
        detailSection(row, '03', 'rollback', '回滚周期区', '数仓侧当前回滚周期与罗盘页面字段解释并列展示，不混用口径。', rollbackBody) +
        detailSection(row, '04', 'objects', '新版表名', '', inlineTableHtml(row), tableNameHtml) +
      '</div>' +
    '</article>';
  }

  function renderPathSearch() {
    return '<div class="path-search" data-path-search role="search" aria-label="经营路径搜索">' +
      '<div class="path-search-box">' +
        '<span class="path-search-icon">' + icon('search', 18) + '</span>' +
        '<label class="sr-only" for="path-search-input">搜索当前展示的有效路径</label>' +
        '<input class="path-search-input" id="path-search-input" type="search" placeholder="搜索路径（原样匹配）" autocomplete="off" autocapitalize="off" spellcheck="false" aria-controls="path-search-results" aria-describedby="path-search-hint" aria-expanded="false">' +
      '</div>' +
      '<p class="path-search-hint" id="path-search-hint">原样匹配 · 区分大小写和空格</p>' +
      '<div class="path-search-results" id="path-search-results" hidden></div>' +
    '</div>';
  }

  function renderCategoryNav() {
    const items = groups
      .map((group) => ({
        group: group,
        rows: pathRows.filter((row) => row.pathCategory === group.name),
      }))
      .filter((item) => item.rows.length > 0);

    const links = items.map((item, index) => {
      const first = item.rows[0];
      const label = item.group.name;
      return '<li>' +
        '<a class="category-nav-link" href="' + indexHref('path-' + first.row) + '" data-category-nav-link="' + esc(label) + '" title="跳转到「' + esc(label) + '」的第一条路径" aria-label="' + esc(label) + '，' + item.rows.length + ' 条路径，跳到第一条">' +
          '<span class="category-nav-number" aria-hidden="true">' + String(index + 1).padStart(2, '0') + '</span>' +
          '<span class="category-nav-name">' + esc(label) + '</span>' +
          '<span class="category-nav-count" aria-hidden="true">' + item.rows.length + '</span>' +
        '</a>' +
      '</li>';
    }).join('');

    return '<nav class="category-nav" data-category-nav aria-label="第三级路径板块导航">' +
      '<div class="category-nav-head">' +
        '<span class="category-nav-kicker">路径板块</span>' +
        '<span class="category-nav-total">' + items.length + ' 个板块</span>' +
      '</div>' +
      '<ol class="category-nav-list">' + links + '</ol>' +
    '</nav>';
  }

  function renderOperation() {
    const directory = groups.map(renderCategoryGroup).filter(Boolean).join('');

    return '<section class="domain-section operation-domain" id="operation" aria-labelledby="operation-title">' +
      '<div class="domain-heading"><h2 id="operation-title">抖音罗盘·经营</h2></div>' +
      renderPathSearch() +
      renderCategoryNav() +
      '<div class="category-index" aria-label="经营路径分类">' + directory + '</div>' +
    '</section>';
  }

  /* -----------------------------------------------------------------------
     03 · Other domains in the same single page
     ----------------------------------------------------------------------- */

  function renderStrategy() {
    return '<section class="domain-section strategy-domain" id="strategy" aria-labelledby="strategy-title">' +
      '<div class="domain-heading"><h2 id="strategy-title">抖音罗盘·策略</h2></div>' +
      '<div class="strategy-placeholder">暂无数据</div>' +
    '</section>';
  }

  function renderEmptyDomain(id, title) {
    return '<section class="domain-section empty-domain" id="' + id + '" aria-labelledby="' + id + '-title">' +
      '<div class="domain-heading"><h2 id="' + id + '-title">' + title + '</h2><span class="inline-empty">暂无数据</span></div>' +
    '</section>';
  }

  function renderFootnote() {
    return '<p class="detail-footnote"><span class="footnote-icon">' + icon('info', 15) + '</span><span>本页只呈现主表代表记录的原值。空白口径、周期、统计与表名均显示为“未填写”，不按 0 或推测值处理；有效路径按「二级路径」优先、为空回退「路径」取值，同一有效路径只展示一个代表记录及对应子表。</span></p>';
  }

  function renderDetailPage() {
    const row = byRow.get(detailRow);
    const validRow = row && row.valid && row.primary;
    const backHref = indexHref(validRow ? 'path-' + row.row : 'operation');
    const backLink = '<a class="detail-back-link" href="' + backHref + '">' + icon('arrowRight', 15) + '<span>返回经营总览</span></a>';
    const detail = validRow
      ? '<div class="detail-page-main">' +
          '<div class="detail-page-bar">' + backLink + '</div>' +
          renderPathEntry(row) +
        '</div>'
      : '<div class="detail-page-main detail-page-missing">' +
          '<div class="notfound-card card"><h1>未找到该路径</h1><p>请从经营总览选择一条路径查看详情。</p>' + backLink + '</div>' +
        '</div>';

    return '<div class="single-page-shell detail-page-shell">' +
      '<section class="domain-section operation-domain detail-domain" id="operation" aria-labelledby="operation-title">' +
        '<div class="domain-heading"><h2 id="operation-title">抖音罗盘·经营</h2></div>' +
        renderPathSearch() +
        renderCategoryNav() +
        detail +
      '</section>' +
      renderFootnote() +
    '</div>';
  }

  function renderPage() {
    if (pageKind === 'detail') return renderDetailPage();

    return '<div class="single-page-shell">' +
      renderBusiness() +
      renderOperation() +
      renderStrategy() +
      renderEmptyDomain('doudian', '抖店') +
      renderEmptyDomain('qianchuan', '千川') +
    '</div>' +
    renderFootnote();
  }

  /* -----------------------------------------------------------------------
     Path search
     ----------------------------------------------------------------------- */

  function bindPathSearch() {
    const root = app.querySelector('[data-path-search]');
    if (!root) return;
    const input = root.querySelector('.path-search-input');
    const results = root.querySelector('.path-search-results');

    function closeResults() {
      results.hidden = true;
      input.setAttribute('aria-expanded', 'false');
    }

    function resultHtml(row, query) {
      const index = row.path.indexOf(query);
      const before = esc(row.path.slice(0, index));
      const match = esc(row.path.slice(index, index + query.length));
      const after = esc(row.path.slice(index + query.length));
      return '<button class="path-search-result" type="button" data-search-row="' + row.row + '">' +
        '<span class="path-search-result-text">' + before + '<mark class="path-search-mark">' + match + '</mark>' + after + '</span>' +
        icon('arrowRight', 14, 'path-search-result-arrow') +
      '</button>';
    }

    function renderResults() {
      const query = input.value;
      if (query.length === 0) {
        results.innerHTML = '';
        closeResults();
        return;
      }

      const matches = pathRows.filter((row) => row.path.includes(query));
      const list = matches.length === 0
        ? '<div class="path-search-empty">未找到包含该内容的路径</div>'
        : '<div class="path-search-list">' + matches.map((row) => resultHtml(row, query)).join('') + '</div>';
      results.innerHTML = '<div class="path-search-head">' +
          '<span class="path-search-count" aria-live="polite">匹配路径 · <b>' + matches.length + '</b> 条</span>' +
          '<button class="path-search-close" type="button" data-search-close aria-label="关闭搜索结果">' + icon('close', 14) + '</button>' +
        '</div>' + list;
      results.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    }

    function openIfQuery() {
      if (input.value.length > 0) renderResults();
    }

    function selectResult(rowNumber) {
      const row = byRow.get(Number(rowNumber));
      if (!row) return;
      input.value = '';
      results.innerHTML = '';
      closeResults();
      if (pageKind === 'detail' && row.row === detailRow) {
        const target = document.getElementById('path-' + row.row);
        if (target) target.scrollIntoView({ block: 'start' });
        return;
      }
      window.location.href = detailHref(row.row);
    }

    input.addEventListener('input', renderResults);
    input.addEventListener('search', renderResults);
    input.addEventListener('focus', openIfQuery);
    input.addEventListener('click', openIfQuery);

    root.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape' || results.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      closeResults();
    });

    results.addEventListener('click', function (event) {
      const host = event.target instanceof Element ? event.target : null;
      if (!host) return;
      if (host.closest('[data-search-close]')) {
        closeResults();
        return;
      }
      const result = host.closest('[data-search-row]');
      if (result) selectResult(result.dataset.searchRow);
    });

    document.addEventListener('click', function (event) {
      if (results.hidden) return;
      if (event.target instanceof Node && !root.contains(event.target)) closeResults();
    });
  }

  /* -----------------------------------------------------------------------
     Lightbox
     ----------------------------------------------------------------------- */

  function applyZoom() {
    const isFit = lightbox.zoom <= 1.0001;
    lightboxStage.classList.toggle('is-zoomed', !isFit);
    if (isFit) {
      lightboxImg.style.width = 'auto';
      lightboxImg.style.maxWidth = '100%';
      lightboxImg.style.maxHeight = 'calc(100vh - 158px)';
    } else {
      lightboxImg.style.width = Math.round(lightbox.zoom * 100) + '%';
      lightboxImg.style.maxWidth = 'none';
      lightboxImg.style.maxHeight = 'none';
    }
    zoomLabel.textContent = Math.round(lightbox.zoom * 100) + '%';
  }

  function syncModalState() {
    document.body.classList.toggle('modal-open', lightboxDialog.open);
  }

  function openLightbox(rowNumber, slot) {
    const row = byRow.get(Number(rowNumber));
    const url = row && row.screenshots ? row.screenshots[slot] : null;
    if (!row || !url) return;

    lightbox.rowNumber = row.row;
    lightbox.slot = slot;
    lightbox.zoom = 1;
    lightbox.drag = null;

    lightboxImg.src = url;
    lightboxImg.alt = row.path + ' ' + (slot === 'A' ? '截图 A' : '截图 B');
    document.getElementById('lightbox-title').textContent = row.path;
    document.getElementById('lightbox-caption').textContent = '截图 ' + slot + ' · 平台原始页面，可放大查看细节';
    applyZoom();

    if (!lightboxDialog.open) lightboxDialog.showModal();
    syncModalState();
    lightboxStage.scrollLeft = 0;
    lightboxStage.scrollTop = 0;
  }

  function changeZoom(delta) {
    if (!lightboxDialog.open) return;
    lightbox.zoom = Math.min(4, Math.max(1, Math.round((lightbox.zoom + delta) * 100) / 100));
    applyZoom();
  }

  function resetZoom() {
    lightbox.zoom = 1;
    applyZoom();
    lightboxStage.scrollLeft = 0;
    lightboxStage.scrollTop = 0;
  }

  function bindLightbox() {
    lightboxImg.draggable = false;

    lightboxStage.addEventListener('pointerdown', function (event) {
      if (lightbox.zoom <= 1.0001 || event.button !== 0) return;
      lightbox.drag = {
        x: event.clientX,
        y: event.clientY,
        left: lightboxStage.scrollLeft,
        top: lightboxStage.scrollTop,
      };
      lightboxStage.classList.add('is-dragging');
      if (lightboxStage.setPointerCapture) {
        try { lightboxStage.setPointerCapture(event.pointerId); } catch (error) { /* noop */ }
      }
      event.preventDefault();
    });

    lightboxStage.addEventListener('pointermove', function (event) {
      if (!lightbox.drag) return;
      lightboxStage.scrollLeft = lightbox.drag.left - (event.clientX - lightbox.drag.x);
      lightboxStage.scrollTop = lightbox.drag.top - (event.clientY - lightbox.drag.y);
    });

    function endDrag(event) {
      if (!lightbox.drag) return;
      lightbox.drag = null;
      lightboxStage.classList.remove('is-dragging');
      if (lightboxStage.hasPointerCapture) {
        try {
          if (lightboxStage.hasPointerCapture(event.pointerId)) lightboxStage.releasePointerCapture(event.pointerId);
        } catch (error) { /* noop */ }
      }
    }

    lightboxStage.addEventListener('pointerup', endDrag);
    lightboxStage.addEventListener('pointercancel', endDrag);

    lightboxStage.addEventListener('wheel', function (event) {
      if (!event.ctrlKey) return;
      event.preventDefault();
      changeZoom(event.deltaY < 0 ? 0.25 : -0.25);
    }, { passive: false });

    document.addEventListener('click', function (event) {
      const host = event.target instanceof Element ? event.target : null;
      if (!host) return;
      const target = host.closest('[data-action]');
      if (!target) return;
      const action = target.dataset.action;

      if (action === 'lightbox') {
        openLightbox(target.dataset.shotRow, target.dataset.shotSlot);
      } else if (action === 'zoom-in') {
        changeZoom(0.5);
      } else if (action === 'zoom-out') {
        changeZoom(-0.5);
      } else if (action === 'zoom-reset') {
        resetZoom();
      } else if (action === 'close-lightbox') {
        lightboxDialog.close();
      }
    });

    lightboxDialog.addEventListener('click', function (event) {
      if (event.target === lightboxDialog) lightboxDialog.close();
    });

    lightboxDialog.addEventListener('close', function () {
      lightboxImg.removeAttribute('src');
      lightbox.rowNumber = null;
      lightbox.slot = null;
      lightbox.zoom = 1;
      lightbox.drag = null;
      lightboxStage.classList.remove('is-zoomed', 'is-dragging');
      syncModalState();
    });
  }

  /* -----------------------------------------------------------------------
     Equal-height cards in the same row
     ----------------------------------------------------------------------- */

  function bindEqualHeightRows() {
    const grids = Array.from(app.querySelectorAll('[data-equal-height-row]'));
    if (grids.length === 0) return;

    let frame = 0;
    const knownWidths = new WeakMap();
    grids.forEach((grid) => knownWidths.set(grid, grid.getBoundingClientRect().width));

    function syncEqualHeightRows() {
      grids.forEach((grid) => {
        const cards = Array.from(grid.children).filter((child) => child instanceof HTMLElement);
        cards.forEach((card) => card.style.removeProperty('min-height'));

        const rows = [];
        cards.forEach((card) => {
          const top = card.getBoundingClientRect().top;
          const row = rows.find((item) => Math.abs(item.top - top) <= 1);
          if (row) row.cards.push(card);
          else rows.push({ top, cards: [card] });
        });

        rows.forEach((row) => {
          if (row.cards.length < 2) return;
          const maxHeight = Math.max(...row.cards.map((card) => card.getBoundingClientRect().height));
          const targetHeight = Math.ceil(maxHeight) + 'px';
          row.cards.forEach((card) => { card.style.minHeight = targetHeight; });
        });
      });
    }

    function scheduleHeightSync() {
      if (frame) return;
      frame = window.requestAnimationFrame(function () {
        frame = 0;
        syncEqualHeightRows();
      });
    }

    scheduleHeightSync();
    window.addEventListener('resize', scheduleHeightSync, { passive: true });
    window.addEventListener('load', scheduleHeightSync);
    app.addEventListener('load', scheduleHeightSync, true);

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(scheduleHeightSync);
    }

    if ('ResizeObserver' in window) {
      const observer = new ResizeObserver(function (entries) {
        let widthChanged = false;
        entries.forEach((entry) => {
          const previous = knownWidths.get(entry.target);
          const width = entry.contentRect.width;
          if (previous === undefined || Math.abs(previous - width) > 0.5) {
            knownWidths.set(entry.target, width);
            widthChanged = true;
          }
        });
        if (widthChanged) scheduleHeightSync();
      });
      grids.forEach((grid) => observer.observe(grid));
    }
  }

  /* -----------------------------------------------------------------------
     Boot
     ----------------------------------------------------------------------- */

  function scrollToInitialHash() {
    if (!window.location.hash) return;
    let target = null;
    try {
      target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
    } catch (error) {
      target = null;
    }
    if (target) target.scrollIntoView({ block: 'start' });
  }

  try {
    app.innerHTML = renderPage();
  } catch (error) {
    app.innerHTML = '<div class="notfound-card card"><h1>页面渲染失败</h1><p>请重新生成原型数据后再试。</p></div>';
    throw error;
  }
  if (pageKind === 'detail') {
    const current = byRow.get(detailRow);
    document.title = (current && current.valid && current.primary ? current.path : '未找到路径') + ' · 抖音罗盘·数据对照';
  }
  bindLightbox();
  bindPathSearch();
  bindEqualHeightRows();
  window.addEventListener('load', scrollToInitialHash);
})();
