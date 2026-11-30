const { getZip } = require('../workbook');

// config.pivots: [{ sheet?, name?, rows: [field,...], cols: [field,...],
//                   values: [{field, agg?: 'sum'|'count'|'average'|'max'|'min'}],
//                   filters?: [field,...], minCount?: n }]
// Validates pivotTableDefinition XML inside the xlsx (exceljs does not expose pivots).

async function validate(ctx) {
  const list = ctx.config.pivots || [];
  if (!list.length) return;
  const zip = await getZip(ctx.buffer);
  const pivotFiles = Object.keys(zip.files).filter(n => /^xl\/pivotTables\/pivotTable\d+\.xml$/.test(n));

  // Also grab pivot cache definitions to resolve field names -> indices
  const cacheFiles = Object.keys(zip.files).filter(n => /^xl\/pivotCache\/pivotCacheDefinition\d+\.xml$/.test(n));
  const cacheFields = {}; // cacheDef file -> array of field names
  for (const cf of cacheFiles) {
    const xml = await zip.file(cf).async('string');
    cacheFields[cf] = [...xml.matchAll(/<cacheField\b[^>]*>\s*<sharedItems[\s\S]*?<\/sharedItems>\s*<extLst[\s\S]*?<\/extLst>|<cacheField\b[^>]*name="([^"]*)"/g)]
      .map(m => m[1]).filter(Boolean);
    // simpler: capture name attr on each cacheField
    cacheFields[cf] = [...xml.matchAll(/<cacheField\b[^>]*\bname="([^"]*)"/g)].map(m => m[1]);
  }

  const pivotXmls = [];
  for (const pf of pivotFiles) {
    pivotXmls.push({ file: pf, xml: await zip.file(pf).async('string') });
  }

  for (const p of list) {
    const label = `PivotTable "${p.name || '(any)'}"`;
    if (!pivotXmls.length) {
      ctx.push({ name: label, status: 'fail', expected: 'pivot table present', actual: 'no pivot tables found in workbook', message: 'No pivot table found' });
      continue;
    }

    // Find best matching pivot by sheet name (via workbook rels is complex; match by fields instead)
    let best = null, bestScore = -1;
    for (const pt of pivotXmls) {
      let score = 0;
      const fieldMatch = (fields, tag) => {
        const found = new Set();
        for (const m of pt.xml.matchAll(new RegExp(`<${tag}[^>]*\\bx="(\\d+)"`, 'g'))) found.add(+m[1]);
        // Also <pageField x=..>/<dataField name=..> handled separately
        return found;
      };
      // Collect indices used in rowFields/colFields/pageFields
      const usedIdx = new Set();
      for (const tag of ['rowField', 'colField', 'pageField', 'dataField']) {
        for (const m of pt.xml.matchAll(new RegExp(`<${tag}\\b[^>]*\\bx="(\\d+)"`, 'g'))) usedIdx.add(+m[1]);
      }
      // Determine cacheField names for this pivot: pivotTableDefinition has r:id -> cache; approximate by using union of all cache fields
      const allNames = Object.values(cacheFields).flat();
      const namesAt = idx => allNames[idx];

      const wantRows = (p.rows || []).map(r => r.toLowerCase());
      const wantCols = (p.cols || []).map(r => r.toLowerCase());
      const wantVals = (p.values || []).map(v => (v.field || '').toLowerCase());
      const wantFilters = (p.filters || []).map(r => r.toLowerCase());

      const gotRows = [...pt.xml.matchAll(/<rowField\b[^>]*\bx="(\d+)"/g)].map(m => namesAt(+m[1]) || `#${m[1]}`);
      const gotCols = [...pt.xml.matchAll(/<colField\b[^>]*\bx="(\d+)"/g)].map(m => namesAt(+m[1]) || `#${m[1]}`);
      const gotPage = [...pt.xml.matchAll(/<pageField\b[^>]*\bx="(\d+)"/g)].map(m => namesAt(+m[1]) || `#${m[1]}`);
      const gotData = [...pt.xml.matchAll(/<dataField\b[^>]*\bname="([^"]*)"/g)].map(m => m[1]);
      const gotDataAgg = [...pt.xml.matchAll(/<dataField\b[^>]*\bname="[^"]*"[^>]*\bsubtotal="([^"]*)"/g)].map(m => m[1]);

      const has = (want, got) => want.every(w => got.some(g => String(g).toLowerCase() === w));
      const overlap = (want, got) => want.filter(w => got.some(g => String(g).toLowerCase() === w)).length;

      score += has(wantRows, gotRows) ? 3 : overlap(wantRows, gotRows);
      score += has(wantCols, gotCols) ? 2 : overlap(wantCols, gotCols) * 0.5;
      score += wantVals.filter(w => gotData.some(g => g.toLowerCase().includes(w))).length * 2;
      score += wantFilters.filter(w => gotPage.some(g => String(g).toLowerCase() === w)).length;
      if (p.minCount && pivotXmls.length >= p.minCount) score += 0;

      // subtotal/agg check
      if (p.values && p.values.some(v => v.agg)) {
        const aggOk = p.values.every(v => {
          const idx = gotData.findIndex(g => g.toLowerCase().includes((v.field || '').toLowerCase()));
          if (idx === -1) return false;
          const agg = (v.agg || 'sum').toLowerCase();
          const actualAgg = (gotDataAgg[idx] || 'sum').toLowerCase();
          // excel stores 'sum','count','average','max','min'
          return actualAgg === agg || (agg === 'avg' && actualAgg === 'average');
        });
        if (aggOk) score += 2;
      }
      if (score > bestScore) { bestScore = score; best = { pt, gotRows, gotCols, gotPage, gotData, gotDataAgg }; }
    }

    const failures = [];
    const norm = s => String(s || '').toLowerCase();
    const containsAll = (want, got) => (want || []).every(w => got.some(g => norm(g).includes(norm(w)) || norm(w).includes(norm(g))));

    if (p.rows && p.rows.length && !containsAll(p.rows, best.gotRows))
      failures.push(`rows: expected [${p.rows}] got [${best.gotRows}]`);
    if (p.cols && p.cols.length && !containsAll(p.cols, best.gotCols))
      failures.push(`cols: expected [${p.cols}] got [${best.gotCols}]`);
    if (p.values && p.values.length) {
      for (const v of p.values) {
        const hit = best.gotData.some(g => norm(g).includes(norm(v.field)));
        if (!hit) failures.push(`value field "${v.field}" missing (got [${best.gotData}])`);
      }
      // agg validation
      for (const v of p.values) {
        if (!v.agg) continue;
        const idx = best.gotData.findIndex(g => norm(g).includes(norm(v.field)));
        if (idx === -1) continue;
        const actualAgg = (best.gotDataAgg[idx] || 'sum').toLowerCase();
        const want = v.agg.toLowerCase();
        const ok = actualAgg === want || (want === 'avg' && actualAgg === 'average');
        if (!ok) failures.push(`"${v.field}" agg expected ${v.agg}, got ${actualAgg}`);
      }
    }
    if (p.filters && p.filters.length && !containsAll(p.filters, best.gotPage))
      failures.push(`filters: expected [${p.filters}] got [${best.gotPage}]`);

    ctx.push({
      name: label,
      status: failures.length === 0 ? 'pass' : 'fail',
      expected: JSON.stringify({ rows: p.rows, cols: p.cols, values: p.values, filters: p.filters }),
      actual: `rows=[${best.gotRows}] cols=[${best.gotCols}] values=[${best.gotData}] filters=[${best.gotPage}]`,
      message: failures.length ? failures.join('; ') : undefined,
    });
  }
}

module.exports = validate;
