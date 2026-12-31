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

  const modules = Array.isArray(DATA.modules) ? DATA.modules : [];
  const legacyParams = new URLSearchParams(window.location.search);
  if (document.body.dataset.page === 'detail') {
    const legacyModule = legacyParams.get('module') || 'operation';
    const legacyRow = Number(legacyParams.get('row')) || 0;
    window.location.replace('index.html#/detail/' + encodeURIComponent(legacyModule) + '/' + legacyRow);
    return;
  }

  const runtimeIssues = validateRuntimeData();
  if (runtimeIssues.length > 0) {
    if (app) {
      app.innerHTML = '<div class="notfound-card card" role="alert"><h1>数据校验未通过</h1>' +
        '<p>' + esc(runtimeIssues[0]) + '</p>' +
        '<p>请同步修改在线表或重新导出数据后刷新本页；页面拒绝显示不一致的数据。</p></div>';
    }
    document.title = '数据校验未通过 · 数据对照';
    return;
  }

  let pageKind = 'index';
  let detailModule = null;
  let detailRowData = null;
  let savedListScroll = null;
  let searchOutsideBound = false;
  const lightbox = { moduleId: null, rowNumber: null, slot: null, zoom: 1, drag: null };

  const globalEntries = [];
  modules.forEach((module) => {
    moduleRows(module).forEach((row) => {
      globalEntries.push({ module: module, row: row });
    });
  });
  const entryByKey = new Map(globalEntries.map((entry) => [entryKey(entry.module, entry.row), entry]));

  function moduleRows(module) {
    return (module.rows || []).filter((row) => row.valid && row.primary);
  }

  function entryKey(module, row) {
    return module.id + ':' + row.row;
  }

  function detailRoute(module, row) {
    return '#/detail/' + encodeURIComponent(module.id) + '/' + encodeURIComponent(row.row);
  }

  function detailHref(module, row) {
    return detailRoute(module, row);
  }

  function indexHref(hash) {
    return hash ? '#' + hash : '#business';
  }

  function pathAnchorId(module, row) {
    return 'path-' + module.id + '-' + row.row;
  }

  function tableAnchorId(module, row) {
    return 'table-' + module.id + '-' + row.row;
  }

  function detailSectionId(module, row, slug) {
    return 'row-' + module.id + '-' + row.row + '-' + slug;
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

  function validateRuntimeData() {
    const issues = [];
    modules.forEach((module) => {
      const groupNames = new Set((module.pathGroups || []).map((group) => group.name));
      moduleRows(module).forEach((row) => {
        if (!groupNames.has(row.pathCategory)) {
          issues.push('路径分类不在 lc_categories 中：' + (row.pathCategory || '（空）') +
            '（模块 ' + module.id + '，row_id=' + row.row + '）');
        }
        if (!module.tables || !Object.prototype.hasOwnProperty.call(module.tables, row.table)) {
          issues.push('路径引用的子表数据不存在：' + (row.table || '（空）') +
            '（模块 ' + module.id + '，row_id=' + row.row + '）');
        }
      });
    });
    return issues;
  }

  function hasText(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function emptyValueHtml() {
    return '<span class="empty-value">未填写</span>';
  }

  function fieldCountHtml(row) {
    const value = row.stats ? row.stats.fieldCount : null;
    return value === null || value === undefined
      ? '<span class="path-field-empty">未填写</span>'
      : '<b>' + esc(value) + '</b>';
  }

  /* -----------------------------------------------------------------------
     Business entry
     ----------------------------------------------------------------------- */

  function renderBusiness() {
    const cards = [
      { key: 'qianchuan', name: '千川', icon: 'megaphone' },
      { key: 'doudian', name: '抖店', icon: 'shop' },
      { key: 'compass', name: '抖音罗盘', icon: 'compass' },
    ];

    const cardsHtml = cards.map((card) => {
      const activeModules = modules.filter((module) => module.business === card.key);
      const active = activeModules.length > 0;
      const status = active
        ? '<span class="sector-status"><span class="sector-status-dot"></span>当前可浏览</span>'
        : '';
      const jumps = active
        ? '<div class="biz-jumps" aria-label="' + esc(card.name) + '板块入口">' +
            activeModules.map((module) => {
              return '<a class="biz-jump" href="#' + esc(module.id) + '"><span>' + esc(module.shortTitle || module.title) + '</span>' + icon('arrowRight', 15) + '</a>';
            }).join('') +
          '</div>'
        : '';
      return '<article class="sector-card biz-card' + (active ? ' is-active biz-' + card.key : '') + '">' +
        '<div class="sector-top"><span class="sector-icon">' + icon(card.icon, 22) + '</span>' + status + '</div>' +
        '<h3>' + card.name + '</h3>' + jumps +
      '</article>';
    }).join('');

    return '<section class="business-section" id="business" aria-labelledby="business-title">' +
      '<div class="domain-heading business-heading"><h1 id="business-title">业务板块</h1></div>' +
      '<div class="sector-grid business-grid">' + cardsHtml + '</div>' +
    '</section>';
  }

  /* -----------------------------------------------------------------------
     Index sections
     ----------------------------------------------------------------------- */

  function renderCategoryGroup(module, group) {
    const rows = moduleRows(module).filter((row) => row.pathCategory === group.name);
    if (rows.length === 0) return '';

    const entries = rows.map((row) => renderPathLink(module, row)).join('');
    const label = module.title + ' · ' + group.name;

    return '<section class="category-block" aria-label="' + esc(label) + '路径分类">' +
      '<div class="category-head">' +
        '<h3>' + esc(group.name) + '</h3>' +
        '<span class="category-count"><b>' + rows.length + '</b> 条路径</span>' +
      '</div>' +
      '<div class="path-links">' + entries + '</div>' +
    '</section>';
  }

  function renderPathLink(module, row) {
    const anchor = pathAnchorId(module, row);
    return '<a class="path-link" id="' + esc(anchor) + '" data-path-link="' + esc(entryKey(module, row)) + '" href="' + detailHref(module, row) + '" aria-label="查看路径详情：' + esc(module.title + '，' + row.path) + '">' +
      '<span class="path-link-icon">' + icon('table', 18) + '</span>' +
      '<span class="path-link-name">' + esc(row.path) + '</span>' +
      '<span class="path-link-field">字段数 ' + fieldCountHtml(row) + '</span>' +
    '</a>';
  }

  function renderModule(module) {
    const rows = moduleRows(module);
    const directory = (module.pathGroups || [])
      .map((group) => renderCategoryGroup(module, group))
      .filter(Boolean)
      .join('');
    const body = rows.length > 0
      ? '<div class="category-index" aria-label="' + esc(module.title) + '路径分类">' + directory + '</div>'
      : '<div class="strategy-placeholder">暂无数据</div>';

    return '<section class="domain-section module-domain ' + esc(module.id) + '-domain" id="' + esc(module.id) + '" aria-labelledby="' + esc(module.id) + '-title" data-module-section="' + esc(module.id) + '">' +
      '<div class="domain-heading"><h2 id="' + esc(module.id) + '-title">' + esc(module.title) + '</h2></div>' +
      body +
    '</section>';
  }

  function renderEmptyDomain(id, title) {
    return '<section class="domain-section empty-domain" id="' + esc(id) + '" aria-labelledby="' + esc(id) + '-title">' +
      '<div class="domain-heading"><h2 id="' + esc(id) + '-title">' + title + '</h2><span class="inline-empty">暂无数据</span></div>' +
    '</section>';
  }

  function renderDirectoryControls() {
    return '<div class="directory-controls">' + renderPathSearch() + renderCategoryNav() + '</div>';
  }

  /* -----------------------------------------------------------------------
     Detail content
     ----------------------------------------------------------------------- */

  function compareValue(value) {
    return hasText(value) ? esc(value) : emptyValueHtml();
  }

  function compareCol(label, source, value) {
    return '<div class="compare-col">' +
      '<div class="compare-label"><span>' + esc(label) + '</span><span class="source-pill">' + esc(source) + '</span></div>' +
      '<div class="compare-value"><span class="compare-value-text">' + compareValue(value) + '</span></div>' +
    '</div>';
  }

  function shotCard(module, row, slot) {
    const url = row.screenshots ? row.screenshots[slot] : null;
    if (!url) return '';
    const label = slot === 'A' ? '截图 A' : '截图 B';
    const tag = slot === 'A' ? 'A' : 'B';
    const pageName = module.business === 'doudian' ? '抖店页面' : '平台页面';

    return '<figure class="shot-card">' +
      '<div class="shot-head"><span class="shot-tag">' + tag + '</span><figcaption>' + label + ' · ' + pageName + '</figcaption><span class="shot-head-hint">点击放大</span></div>' +
      '<button class="shot-open" type="button" data-action="lightbox" data-shot-module="' + esc(module.id) + '" data-shot-row="' + row.row + '" data-shot-slot="' + tag + '" aria-label="放大查看 ' + esc(module.title + '，' + row.path) + ' 的' + label + '">' +
        '<div class="shot-image-wrap"><img src="' + esc(url) + '" alt="' + esc(row.path + ' ' + label) + '" loading="lazy" decoding="async"></div>' +
        '<span class="shot-zoom">' + icon('zoom', 14) + '放大查看</span>' +
      '</button>' +
    '</figure>';
  }

  function detailSection(module, row, number, slug, title, subtitle, body, extraHtml) {
    const id = detailSectionId(module, row, slug);
    const hasExtra = Boolean(extraHtml);
    const extra = hasExtra ? '<div class="section-head-extra">' + extraHtml + '</div>' : '';
    return '<section class="detail-section card" id="' + esc(id) + '" aria-labelledby="' + esc(id) + '-title">' +
      '<div class="section-head-inner' + (hasExtra ? ' has-head-extra' : '') + '">' +
        '<span class="section-number" aria-hidden="true">' + number + '</span>' +
        '<div class="section-heading-copy"><h2 id="' + esc(id) + '-title">' + title + '</h2>' +
          (subtitle ? '<p>' + subtitle + '</p>' : '') +
        '</div>' + extra +
      '</div>' + body +
    '</section>';
  }

  function inlineTableHtml(module, row) {
    const tables = module.tables || {};
    const table = tables[row.table];
    const wrapperId = tableAnchorId(module, row);
    if (!table) {
      return '<div class="inline-table-missing" id="' + esc(wrapperId) + '">源表未提供对应子表</div>';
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

    return '<div class="inline-table-wrap" id="' + esc(wrapperId) + '">' +
      '<div class="table-scroll" tabindex="0" role="region" aria-label="' + esc(row.table) + ' 子表数据，可滚动查看">' +
        '<table class="data-table">' +
          '<caption class="sr-only">' + esc(row.table) + ' 的原始子表内容，共 ' + rows.length + ' 行、' + headers.length + ' 列</caption>' +
          '<thead><tr>' + headCells + '</tr></thead>' +
          '<tbody>' + bodyRows + '</tbody>' +
        '</table>' +
      '</div>' +
    '</div>';
  }

  function renderPathEntry(module, row) {
    const evidence = row.evidence || {};
    const rollback = row.rollback || {};
    const labels = module.labels || {};
    const anchor = pathAnchorId(module, row);
    const availableSlots = ['A', 'B'].filter((slot) => Boolean(row.screenshots && row.screenshots[slot]));
    let evidenceBody;
    if (availableSlots.length > 0) {
      evidenceBody = '<div class="evidence-grid' + (availableSlots.length === 1 ? ' is-single' : '') + '" data-equal-height-row>' +
        availableSlots.map((slot) => shotCard(module, row, slot)).join('') +
      '</div>';
    } else {
      evidenceBody = '<div class="shot-none-note">' + icon('image', 22) + '<span>源表未提供该路径的截图</span></div>';
    }

    const compareBody = '<div class="compare compare-3" data-equal-height-row>' +
      compareCol(labels.bbiDimension || 'BBI采集维度', 'BBI采集口径', evidence.bbiDimension) +
      compareCol(labels.platformDimension || '平台采集维度', labels.platformSource || '来源于源表', evidence.platformDimension) +
      compareCol(labels.remark || '备注', '主表备注', evidence.remark) +
    '</div>';

    const rollbackBody = '<div class="compare compare-2" data-equal-height-row>' +
      compareCol(labels.bbiRollback || 'BBI当前回滚周期', '数仓真实数据', rollback.bbi) +
      compareCol(labels.platformRollback || '平台当前回滚周期', labels.platformRollbackSource || '源表字段解释', rollback.platform) +
    '</div>';

    const tableNameHtml = '<a class="table-link table-name-link table-head-link" href="#' + esc(tableAnchorId(module, row)) + '" data-table-key="' + esc(entryKey(module, row)) + '">' +
      '<code>' + esc(row.table) + '</code>' +
    '</a>';

    const evidenceSubtitle = availableSlots.length === 0
      ? '主表该行没有嵌入截图字段；这里仅保留一条说明，不显示无图字段占位卡。'
      : '仅展示源表实际嵌入的截图字段。两张都有时并排显示，只有一张时居中显示；点击截图可放大、缩放并拖动查看。';

    return '<article class="path-entry" id="' + esc(anchor) + '" data-detail-key="' + esc(entryKey(module, row)) + '" data-module-entry="' + esc(module.id) + '" data-row-entry="' + row.row + '" aria-labelledby="' + esc(anchor) + '-title">' +
      '<header class="path-entry-head">' +
        '<span class="path-entry-icon">' + icon('table', 18) + '</span>' +
        '<h4 class="path-entry-name" id="' + esc(anchor) + '-title">' + esc(row.path) + '</h4>' +
        '<span class="path-entry-field">字段数 ' + fieldCountHtml(row) + '</span>' +
      '</header>' +
      '<div class="detail-sections">' +
        detailSection(module, row, '01', 'evidence', '截图证据区', evidenceSubtitle, evidenceBody) +
        detailSection(module, row, '02', 'caliber', '口径对照区', labels.compareSubtitle || '三列对照，保留源表换行。', compareBody) +
        detailSection(module, row, '03', 'rollback', '回滚周期区', labels.rollbackSubtitle || '数仓侧当前回滚周期与平台当前回滚周期并列展示，不混用口径。', rollbackBody) +
        detailSection(module, row, '04', 'objects', labels.tableTitle || '表名', '', inlineTableHtml(module, row), tableNameHtml) +
      '</div>' +
    '</article>';
  }

  /* -----------------------------------------------------------------------
     Search and navigation
     ----------------------------------------------------------------------- */

  function renderPathSearch() {
    return '<div class="path-search" data-path-search role="search" aria-label="跨模块路径搜索">' +
      '<div class="path-search-box">' +
        '<span class="path-search-icon">' + icon('search', 18) + '</span>' +
        '<label class="sr-only" for="path-search-input">搜索全部展示的有效路径</label>' +
        '<input class="path-search-input" id="path-search-input" type="search" placeholder="搜索全部板块路径" autocomplete="off" autocapitalize="off" spellcheck="false" aria-controls="path-search-results" aria-describedby="path-search-hint" aria-expanded="false">' +
      '</div>' +
      '<p class="path-search-hint" id="path-search-hint">跨板块原样匹配 · 区分大小写和空格</p>' +
      '<div class="path-search-results" id="path-search-results" hidden></div>' +
    '</div>';
  }

  function renderCategoryNav() {
    let categoryIndex = 0;
    let categoryCount = 0;
    const navModules = [];
    const groupsHtml = modules.map((module) => {
      const items = (module.pathGroups || [])
        .map((group) => ({
          group: group,
          rows: moduleRows(module).filter((row) => row.pathCategory === group.name),
        }))
        .filter((item) => item.rows.length > 0);
      if (items.length === 0) return '';
      navModules.push(module);
      categoryCount += items.length;

      const links = items.map((item) => {
        categoryIndex += 1;
        const first = item.rows[0];
        const label = item.group.name;
        return '<li>' +
          '<a class="category-nav-link" href="' + indexHref(pathAnchorId(module, first)) + '" data-category-nav-link="' + esc(module.id + ':' + label) + '" title="跳转到「' + esc(module.title + ' · ' + label) + '」的第一条路径" aria-label="' + esc(module.title + '，' + label) + '，' + item.rows.length + ' 条路径，跳到第一条">' +
            '<span class="category-nav-number" aria-hidden="true">' + String(categoryIndex).padStart(2, '0') + '</span>' +
            '<span class="category-nav-name">' + esc(label) + '</span>' +
            '<span class="category-nav-count" aria-hidden="true">' + item.rows.length + '</span>' +
          '</a>' +
        '</li>';
      }).join('');

      return '<li class="category-nav-group">' +
        '<div class="category-nav-module"><span class="category-nav-module-name">' + esc(module.title) + '</span><span class="category-nav-module-count">' + moduleRows(module).length + '</span></div>' +
        '<ol class="category-nav-sublist">' + links + '</ol>' +
      '</li>';
    }).filter(Boolean).join('');

    return '<nav class="category-nav multi-module-category-nav" data-category-nav aria-label="全部模块的路径分类导航">' +
      '<div class="category-nav-head">' +
        '<span class="category-nav-kicker">路径板块</span>' +
        '<span class="category-nav-total">' + navModules.length + ' 个板块 · ' + categoryCount + ' 个分类</span>' +
      '</div>' +
      '<ol class="category-nav-list">' + groupsHtml + '</ol>' +
    '</nav>';
  }

  function renderFootnote() {
    return '<p class="detail-footnote"><span class="footnote-icon">' + icon('info', 15) + '</span><span>本页呈现各模块主表代表记录的原值。有效路径优先采用符合路径形态的二级路径，否则回退路径；同一有效路径只展示一个代表记录及对应子表。截图只展示源表实际嵌入的字段；空白口径、周期、统计与表名显示为“未填写”，不按 0 或推测值处理。</span></p>';
  }

  /* -----------------------------------------------------------------------
     Pages
     ----------------------------------------------------------------------- */

  function renderDetailPage() {
    const validRow = Boolean(detailModule && detailRowData);
    const moduleTitle = detailModule ? detailModule.title : '路径详情';
    const backHash = validRow
      ? pathAnchorId(detailModule, detailRowData)
      : (detailModule ? detailModule.id : 'business');
    const backLabel = detailModule ? '返回' + detailModule.title + '总览' : '返回首页';
    const backLink = '<a class="detail-back-link" href="' + indexHref(backHash) + '">' + icon('arrowRight', 15) + '<span>' + esc(backLabel) + '</span></a>';
    const detail = validRow
      ? '<div class="detail-page-main">' +
          '<div class="detail-page-bar">' + backLink + '</div>' +
          renderPathEntry(detailModule, detailRowData) +
        '</div>'
      : '<div class="detail-page-main detail-page-missing">' +
          '<div class="notfound-card card"><h1>未找到该路径</h1><p>请从路径总览选择一条有效路径查看详情。</p>' + backLink + '</div>' +
        '</div>';
    const sectionId = detailModule ? ' id="' + esc(detailModule.id) + '"' : '';

    return '<div class="single-page-shell detail-page-shell">' +
      '<section class="domain-section detail-domain' + (detailModule ? ' ' + esc(detailModule.id) + '-domain' : '') + '"' + sectionId + ' aria-labelledby="active-module-title">' +
        '<div class="domain-heading"><h2 id="active-module-title">' + esc(moduleTitle) + '</h2></div>' +
        renderPathSearch() +
        renderCategoryNav() +
        detail +
      '</section>' +
      renderFootnote() +
    '</div>';
  }

  function renderPage() {
    if (pageKind === 'detail') return renderDetailPage();

    let content = renderBusiness();
    if (modules.length > 0) {
      content += renderDirectoryControls();
      content += modules.map(renderModule).join('');
    }
    if (!modules.some((module) => module.business === 'qianchuan')) {
      content += renderEmptyDomain('qianchuan', '千川');
    }
    return '<div class="single-page-shell">' + content + '</div>';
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

    function resultHtml(entry, query) {
      const row = entry.row;
      const index = row.path.indexOf(query);
      const before = esc(row.path.slice(0, index));
      const match = esc(row.path.slice(index, index + query.length));
      const after = esc(row.path.slice(index + query.length));
      const scope = entry.module.shortTitle || entry.module.title;
      return '<button class="path-search-result" type="button" data-search-module="' + esc(entry.module.id) + '" data-search-row="' + row.row + '">' +
        '<span class="path-search-result-scope">' + esc(scope) + '</span>' +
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

      const matches = globalEntries.filter((entry) => entry.row.path.includes(query));
      const list = matches.length === 0
        ? '<div class="path-search-empty">未找到包含该内容的路径</div>'
        : '<div class="path-search-list">' + matches.map((entry) => resultHtml(entry, query)).join('') + '</div>';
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

    function selectResult(moduleId, rowNumber) {
      const entry = entryByKey.get(moduleId + ':' + Number(rowNumber));
      if (!entry) return;
      input.value = '';
      results.innerHTML = '';
      closeResults();
      if (pageKind === 'detail' && detailModule && detailRowData && entry.module.id === detailModule.id && entry.row.row === detailRowData.row) {
        const target = document.getElementById(pathAnchorId(entry.module, entry.row));
        if (target) target.scrollIntoView({ block: 'start' });
        return;
      }
      window.location.hash = detailRoute(entry.module, entry.row);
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
      if (result) selectResult(result.dataset.searchModule, result.dataset.searchRow);
    });

    if (!searchOutsideBound) {
      document.addEventListener('click', function (event) {
        const liveRoot = app.querySelector('[data-path-search]');
        if (!liveRoot) return;
        const liveResults = liveRoot.querySelector('.path-search-results');
        const liveInput = liveRoot.querySelector('.path-search-input');
        if (!liveResults || !liveInput || liveResults.hidden) return;
        if (event.target instanceof Node && !liveRoot.contains(event.target)) {
          liveResults.hidden = true;
          liveInput.setAttribute('aria-expanded', 'false');
        }
      });
      searchOutsideBound = true;
    }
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

  function openLightbox(moduleId, rowNumber, slot) {
    const module = modules.find((item) => item.id === moduleId);
    const row = module ? moduleRows(module).find((item) => item.row === Number(rowNumber)) : null;
    const url = row && row.screenshots ? row.screenshots[slot] : null;
    if (!module || !row || !url) return;

    lightbox.moduleId = module.id;
    lightbox.rowNumber = row.row;
    lightbox.slot = slot;
    lightbox.zoom = 1;
    lightbox.drag = null;

    lightboxImg.src = url;
    lightboxImg.alt = row.path + ' ' + (slot === 'A' ? '截图 A' : '截图 B');
    document.getElementById('lightbox-title').textContent = row.path;
    document.getElementById('lightbox-caption').textContent = module.title + ' · 截图 ' + slot + ' · 平台原始页面，可放大查看细节';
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
        openLightbox(target.dataset.shotModule, target.dataset.shotRow, target.dataset.shotSlot);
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
      lightbox.moduleId = null;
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

  let heightFrame = 0;
  let heightGrids = [];
  let heightWidths = new WeakMap();
  let heightObserver = null;
  let heightEventsBound = false;

  function syncEqualHeightRows() {
    heightGrids.forEach((grid) => {
      const cards = Array.from(grid.children).filter((child) => child instanceof HTMLElement);
      cards.forEach((card) => card.style.removeProperty('min-height'));

      const rows = [];
      cards.forEach((card) => {
        const top = card.getBoundingClientRect().top;
        const row = rows.find((item) => Math.abs(item.top - top) <= 1);
        if (row) row.cards.push(card);
        else rows.push({ top: top, cards: [card] });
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
    if (heightFrame) return;
    heightFrame = window.requestAnimationFrame(function () {
      heightFrame = 0;
      syncEqualHeightRows();
    });
  }

  function bindEqualHeightRows() {
    heightGrids = Array.from(app.querySelectorAll('[data-equal-height-row]'));
    heightWidths = new WeakMap();
    heightGrids.forEach((grid) => heightWidths.set(grid, grid.getBoundingClientRect().width));
    if (heightObserver) {
      heightObserver.disconnect();
      heightObserver = null;
    }
    if (!heightEventsBound) {
      window.addEventListener('resize', scheduleHeightSync, { passive: true });
      window.addEventListener('load', scheduleHeightSync);
      app.addEventListener('load', scheduleHeightSync, true);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleHeightSync);
      heightEventsBound = true;
    }
    if (heightGrids.length === 0) return;
    if ('ResizeObserver' in window) {
      heightObserver = new ResizeObserver(function (entries) {
        let widthChanged = false;
        entries.forEach((entry) => {
          const previous = heightWidths.get(entry.target);
          const width = entry.contentRect.width;
          if (previous === undefined || Math.abs(previous - width) > 0.5) {
            heightWidths.set(entry.target, width);
            widthChanged = true;
          }
        });
        if (widthChanged) scheduleHeightSync();
      });
      heightGrids.forEach((grid) => heightObserver.observe(grid));
    }
    scheduleHeightSync();
  }

  /* -----------------------------------------------------------------------
     Boot
     ----------------------------------------------------------------------- */

  function scrollToInitialHash() {
    if (!window.location.hash || window.location.hash.indexOf('#/') === 0) return;
    let target = null;
    try {
      target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
    } catch (error) {
      target = null;
    }
    if (target) target.scrollIntoView({ block: 'start' });
  }

  function parseDetailHash() {
    const match = /^#\/detail\/([^/]+)\/(\d+)$/.exec(window.location.hash);
    if (!match) return null;
    let requestedId = '';
    try { requestedId = decodeURIComponent(match[1]); } catch (error) { requestedId = ''; }
    const module = modules.find((item) => item.id === requestedId) || null;
    const row = module ? moduleRows(module).find((item) => item.row === Number(match[2])) : null;
    return { module: module, row: row || null };
  }

  function scrollToCurrentHash() {
    if (!window.location.hash || window.location.hash.indexOf('#/') === 0) return;
    let target = null;
    try { target = document.getElementById(decodeURIComponent(window.location.hash.slice(1))); } catch (error) { target = null; }
    if (target) target.scrollIntoView({ block: 'start' });
  }

  function renderRoute(options) {
    const hash = window.location.hash;
    const wantsDetail = hash.indexOf('#/detail/') === 0;
    const nextKind = wantsDetail ? 'detail' : 'index';
    const parsed = wantsDetail ? parseDetailHash() : null;
    const fromIndexToDetail = nextKind === 'detail' && pageKind === 'index' && options && options.rememberScroll;
    if (fromIndexToDetail) savedListScroll = { x: window.scrollX, y: window.scrollY };

    pageKind = nextKind;
    detailModule = parsed && parsed.module ? parsed.module : null;
    detailRowData = parsed && parsed.row ? parsed.row : null;
    document.body.dataset.page = pageKind;

    try {
      app.innerHTML = renderPage();
    } catch (error) {
      app.innerHTML = '<div class="notfound-card card"><h1>页面渲染失败</h1><p>请重新生成原型数据后再试。</p></div>';
      throw error;
    }
    if (pageKind === 'detail') {
      document.title = (detailRowData ? detailRowData.path : '未找到路径') + ' · ' + (detailModule ? detailModule.title : '路径详情') + ' · 数据对照';
    } else {
      document.title = '数据对照 · 抖音罗盘 / 抖店';
    }
    bindPathSearch();
    bindEqualHeightRows();

    window.requestAnimationFrame(function () {
      if (pageKind === 'detail') {
        window.scrollTo(0, 0);
        return;
      }
      if (savedListScroll && !hash) {
        window.scrollTo(savedListScroll.x, savedListScroll.y);
        savedListScroll = null;
        return;
      }
      savedListScroll = null;
      scrollToCurrentHash();
    });
  }

  bindLightbox();
  renderRoute({ rememberScroll: false });
  window.addEventListener('hashchange', function () { renderRoute({ rememberScroll: true }); });
  window.addEventListener('load', function () {
    if (pageKind === 'index') scrollToCurrentHash();
    scheduleHeightSync();
  });
})();
