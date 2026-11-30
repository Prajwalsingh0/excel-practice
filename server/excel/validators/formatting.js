const { getSheet, inspectCell } = require('../workbook');

// config.formatting: [{ sheet, cell|range, bold?, italic?, size?, color?, fill?, numFmt?,
//                       hAlign?, border?, borderStyle?, conditionalFormatting?: {type, criteria?, value?} }]
function normColor(c) {
  if (!c) return null;
  const s = String(c).replace('#', '').toUpperCase();
  // exceljs argb is 8 chars (AARRGGBB); accept RGB or ARGB
  if (/^[0-9A-F]{8}$/.test(s)) return s.slice(2);
  if (/^[0-9A-F]{6}$/.test(s)) return s;
  return null;
}

async function validate(ctx) {
  const list = ctx.config.formatting || [];
  for (const f of list) {
    const ws = getSheet(ctx.wb, f.sheet);
    const label = `${f.sheet || '(first)'}!${f.cell || f.range}`;
    if (!ws) { ctx.push({ name: label, status: 'fail', expected: 'formatting', actual: null, message: 'Sheet not found' }); continue; }

    const cells = [];
    if (f.range) {
      const m = String(f.range).match(/([A-Z]+)(\d+):([A-Z]+)(\d+)/i);
      if (m) {
        const col2n = s => { let n = 0; for (const ch of s.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n; };
        const r1 = +m[2], r2 = +m[4], c1 = col2n(m[1]), c2 = col2n(m[3]);
        for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
          for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) cells.push(ws.getCell(r, c));
      }
    } else if (f.cell) {
      cells.push(ws.getCell(f.cell));
    }

    const failures = [];
    for (const cell of cells) {
      const info = inspectCell(cell);
      if (!info) continue;
      if (f.bold !== undefined && info.font.bold !== !!f.bold) failures.push(`${cell.address}: bold=${info.font.bold}`);
      if (f.italic !== undefined && !!(cell.font && cell.font.italic) !== !!f.italic) failures.push(`${cell.address}: italic`);
      if (f.size !== undefined && info.font.size !== f.size) failures.push(`${cell.address}: size=${info.font.size}`);
      if (f.color) {
        const exp = normColor(f.color), act = normColor(info.font.color);
        if (act !== exp) failures.push(`${cell.address}: color=${act || 'none'}`);
      }
      if (f.fill) {
        const exp = normColor(f.fill), act = normColor(info.fill);
        if (act !== exp) failures.push(`${cell.address}: fill=${act || 'none'}`);
      }
      if (f.numFmt) {
        const act = info.numFmt || '';
        if (f.numFmtMatch === 'regex' ? !new RegExp(f.numFmt, 'i').test(act) : act !== f.numFmt)
          failures.push(`${cell.address}: numFmt="${act}"`);
      }
      if (f.hAlign && info.alignment && info.alignment.horizontal !== f.hAlign)
        failures.push(`${cell.address}: hAlign=${info.alignment.horizontal}`);
      if (f.borderStyle) {
        const b = info.border || {};
        const sides = f.border ? (Array.isArray(f.border) ? f.border : [f.border]) : ['top', 'bottom', 'left', 'right'];
        for (const s of sides) if (!b[s]) failures.push(`${cell.address}: missing ${s} border`);
      }
    }

    ctx.push({
      name: `${label} formatting (${cells.length} cell(s))`,
      status: failures.length === 0 ? 'pass' : 'fail',
      expected: JSON.stringify(f).slice(0, 200),
      actual: failures.length ? failures.slice(0, 5).join('; ') + (failures.length > 5 ? ` (+${failures.length - 5} more)` : '') : 'matches',
      message: failures.length ? `${failures.length} formatting check(s) failed` : undefined,
    });
  }

  // Conditional formatting: use exceljs conditionalFormattings if available, else zip XML
  const cfs = ctx.config.conditionalFormatting || [];
  for (const cf of cfs) {
    const ws = getSheet(ctx.wb, cf.sheet);
    const label = `Conditional formatting on ${cf.sheet || '(first)'}!${cf.range || '*'}`;
    if (!ws) { ctx.push({ name: label, status: 'fail', expected: cf.type, actual: null, message: 'Sheet not found' }); continue; }

    let found = false, detail = '';
    // exceljs exposes ws.conditionalFormattings (array of {ref, rules})
    const cflist = ws.conditionalFormattings || [];
    for (const c of cflist) {
      const refMatch = !cf.range ||
        String(c.ref).replace(/\$/g, '').toUpperCase() === String(cf.range).replace(/\$/g, '').toUpperCase();
      for (const rule of (c.rules || [])) {
        const typeMatch = !cf.type || String(rule.type || '').toLowerCase() === String(cf.type).toLowerCase();
        if (refMatch && typeMatch) { found = true; detail = `rule type=${rule.type} ref=${c.ref}`; break; }
      }
      if (found) break;
    }
    if (!found) {
      // Fallback: inspect the sheet's own XML for conditionalFormatting blocks
      try {
        const { getZip, sheetXmlPath } = require('../workbook');
        const zip = await getZip(ctx.buffer);
        const path = await sheetXmlPath(zip, ws.name);
        if (path && zip.file(path)) {
          const xml = await zip.file(path).async('string');
          const cfBlocks = [...xml.matchAll(/<conditionalFormatting\b[^>]*>[\s\S]*?<\/conditionalFormatting>/g)].map(m => m[0]);
          const sqrefWant = cf.range ? cf.range.replace(/\$/g, '') : null;
          for (const block of cfBlocks) {
            const sqref = (block.match(/\bsqref="([^"]+)"/) || [])[1] || '';
            const refOk = !sqrefWant || sqref.replace(/\$/g, '').split(/\s+/).includes(sqrefWant) || sqref.includes(sqrefWant);
            const typeOk = !cf.type || block.toLowerCase().includes(`type="${String(cf.type).toLowerCase()}`) ||
              (cf.type === 'cellIs' && block.includes('cfRule'));
            if (refOk && typeOk) { found = true; detail = `cf on ${sqref} in ${path}`; break; }
          }
        }
      } catch (e) { /* ignore */ }
    }
    ctx.push({
      name: label,
      status: found ? 'pass' : 'fail',
      expected: `conditional formatting ${cf.type || 'any'} on ${cf.range || 'range'}`,
      actual: found ? detail : 'none found',
      message: found ? undefined : 'Required conditional formatting not found',
    });
  }
}

module.exports = validate;
