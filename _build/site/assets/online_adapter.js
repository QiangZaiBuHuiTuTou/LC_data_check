/*
 * LC_data_check 在线 CSV 适配器（纯数据映射，不含网络请求）。
 *
 * 使用方式（由发布用的平台引导脚本完成查询）：
 *   1. 逐页读取六张在线表，得到 rowsByTable：
 *      { lc_meta: [...], lc_modules: [...], lc_categories: [...],
 *        lc_paths: [...], lc_cells_a: [...], lc_cells_b: [...] }
 *   2. const data = window.LCOnlineAdapter.reconstruct(rowsByTable);
 *   3. window.APP_DATA = data;
 *   4. 再加载 assets/app.js。
 *
 * 查询必须：按表常量字面量调用平台 SDK；每张表按游标翻完；不要假定某条
 * 记录包含所有列（平台会省略空值键）；缺键/null/undefined 按空字符串处理。
 */
(function (root) {
  'use strict';

  function text(value) {
    return value === null || value === undefined ? '' : String(value);
  }

  function int(value, fallback) {
    if (value === null || value === undefined || value === '') return fallback || 0;
    var parsed = Number.parseInt(String(value), 10);
    return Number.isFinite(parsed) ? parsed : (fallback || 0);
  }

  function json(value, fallback) {
    try {
      return JSON.parse(text(value) || JSON.stringify(fallback));
    } catch (error) {
      return fallback;
    }
  }

  function byNumeric(rows, key) {
    return rows.slice().sort(function (a, b) {
      return int(a[key], 0) - int(b[key], 0);
    });
  }

  function reconstruct(input) {
    var tables = input || {};
    var names = ['lc_meta', 'lc_modules', 'lc_categories', 'lc_paths', 'lc_cells_a', 'lc_cells_b'];
    names.forEach(function (name) {
      if (!Array.isArray(tables[name])) throw new Error('在线 CSV 缺少表数据：' + name);
    });

    var metaMap = {};
    tables.lc_meta.forEach(function (row) { metaMap[text(row.key)] = text(row.value); });
    var moduleOrder = json(metaMap.module_order_json, []);
    var moduleRows = byNumeric(tables.lc_modules, 'module_order');
    var categoriesByModule = {};
    tables.lc_categories.forEach(function (row) {
      var id = text(row.module_id);
      (categoriesByModule[id] = categoriesByModule[id] || []).push(row);
    });
    var pathsByModule = {};
    tables.lc_paths.forEach(function (row) {
      var id = text(row.module_id);
      (pathsByModule[id] = pathsByModule[id] || []).push(row);
    });
    var cellsByPath = {};
    tables.lc_cells_a.concat(tables.lc_cells_b).forEach(function (row) {
      var key = text(row.module_id) + '\u0000' + text(row.row);
      (cellsByPath[key] = cellsByPath[key] || []).push(row);
    });

    var modules = moduleRows.map(function (moduleRow) {
      var id = text(moduleRow.module_id);
      var rows = byNumeric(pathsByModule[id] || [], 'ordinal').map(function (pathRow) {
        var rowNumber = int(pathRow.row, 0);
        var cells = cellsByPath[id + '\u0000' + String(rowNumber)] || [];
        var width = 0;
        cells.forEach(function (cell) {
          if (text(cell.record_kind) === 'header') width = Math.max(width, int(cell.column_index, 0) + 1);
        });
        var headers = new Array(width);
        for (var i = 0; i < width; i += 1) headers[i] = '';
        var bodyMap = {};
        cells.forEach(function (cell) {
          var column = int(cell.column_index, 0);
          var kind = text(cell.record_kind);
          if (kind === 'header') {
            headers[column] = text(cell.cell_value);
          } else if (kind === 'body') {
            var bodyOrder = int(cell.record_order, 0);
            if (!bodyMap[bodyOrder]) bodyMap[bodyOrder] = [];
            while (bodyMap[bodyOrder].length <= column) bodyMap[bodyOrder].push('');
            bodyMap[bodyOrder][column] = text(cell.cell_value);
          }
        });
        var body = Object.keys(bodyMap).map(Number).sort(function (a, b) { return a - b; }).map(function (order) {
          var values = bodyMap[order];
          while (values.length < width) values.push('');
          return values;
        });
        var tableKey = text(pathRow.table_name);
        var serialText = text(pathRow.serial);
        return {
          tableObject: {
            canonical: tableKey,
            actual: tableKey,
            headers: headers,
            rows: body
          },
          row: {
            row: rowNumber,
            serial: serialText === '' ? null : serialText,
            path: text(pathRow.path),
            sourcePath: text(pathRow.source_path),
            secondaryPath: text(pathRow.secondary_path),
            secondaryUsable: text(pathRow.secondary_usable) === 'true',
            pathSource: text(pathRow.path_source),
            pathCategory: text(pathRow.path_category),
            table: tableKey,
            screenshots: {
              A: text(pathRow.screenshot_a) || null,
              B: text(pathRow.screenshot_b) || null
            },
            evidence: {
              bbiDimension: text(pathRow.bbi_dimension),
              platformDimension: text(pathRow.platform_dimension),
              remark: text(pathRow.remark)
            },
            rollback: {
              bbi: text(pathRow.bbi_rollback),
              platform: text(pathRow.platform_rollback)
            },
            stats: json(pathRow.stats_json, {}),
            merged: json(pathRow.merged_json, []),
            valid: true,
            primary: true
          }
        };
      });
      var moduleTables = {};
      var outRows = rows.map(function (entry) {
        moduleTables[entry.row.table] = entry.tableObject;
        return entry.row;
      });
      var pathGroups = byNumeric(categoriesByModule[id] || [], 'category_order').map(function (category) {
        var name = text(category.category_name);
        return {
          name: name,
          count: outRows.filter(function (row) { return row.pathCategory === name; }).length
        };
      });
      return {
        id: id,
        title: text(moduleRow.title),
        shortTitle: text(moduleRow.short_title),
        business: text(moduleRow.business),
        businessName: text(moduleRow.business_name),
        labels: json(moduleRow.labels_json, {}),
        rows: outRows,
        pathGroups: pathGroups,
        tables: moduleTables
      };
    });

    return {
      meta: {
        schemaVersion: metaMap.schema_version || '',
        generatedAt: metaMap.generated_at || '',
        sourceRoot: metaMap.source_root || '',
        moduleOrder: moduleOrder,
        moduleCount: modules.length,
        displayedPathRows: modules.reduce(function (sum, module) { return sum + module.rows.length; }, 0)
      },
      modules: modules
    };
  }

  root.LCOnlineAdapter = { reconstruct: reconstruct };
})(typeof window !== 'undefined' ? window : globalThis);
