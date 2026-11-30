const { getSheet, inspectCell } = require('../workbook');
const { valuesEqual } = require('./common');

// config.cells: [{ sheet, cell, value|expected, tolerance?, type? }]
// Also supports expectedFormulaResult via config.formulaResults separately.
function validate(ctx) {
  const list = ctx.config.cells || [];
  for (const c of list) {
    const ws = getSheet(ctx.wb, c.sheet);
    if (!ws) {
      ctx.push({ name: `${c.sheet}!${c.cell}`, status: 'fail', expected: c.value, actual: null, message: `Sheet "${c.sheet}" not found` });
      continue;
    }
    const info = inspectCell(ws.getCell(c.cell));
    if (!info) {
      ctx.push({ name: `${c.sheet}!${c.cell}`, status: 'fail', expected: c.value, actual: null, message: 'Cell is empty' });
      continue;
    }
    const ok = valuesEqual(c.value ?? c.expected, info.value, c.tolerance);
    ctx.push({
      name: `${ws.name}!${c.cell} = ${JSON.stringify(c.value ?? c.expected)}`,
      status: ok ? 'pass' : 'fail',
      expected: c.value ?? c.expected,
      actual: info.value,
      message: ok ? undefined : `Expected ${JSON.stringify(c.value ?? c.expected)}, got ${JSON.stringify(info.value)}`,
    });
  }
}

// config.formulaResults: [{ sheet, cell, value, tolerance? }] — validate cached formula result
function validateResults(ctx) {
  const list = ctx.config.formulaResults || [];
  for (const c of list) {
    const ws = getSheet(ctx.wb, c.sheet);
    const label = `${c.sheet || '(first)'}!${c.cell}`;
    if (!ws) { ctx.push({ name: label, status: 'fail', expected: c.value, actual: null, message: 'Sheet not found' }); continue; }
    const info = inspectCell(ws.getCell(c.cell));
    if (!info) { ctx.push({ name: label, status: 'fail', expected: c.value, actual: null, message: 'Cell empty' }); continue; }
    // Prefer cached formula result; fall back to displayed value
    const actual = info.result !== undefined ? info.result : info.value;
    if (actual === undefined || actual === null) {
      ctx.push({ name: `${label} result`, status: 'skip', expected: c.value, actual: null, message: 'No cached formula result (file may not have been recalculated in Excel)' });
      continue;
    }
    const ok = valuesEqual(c.value, actual, c.tolerance);
    ctx.push({
      name: `${label} result = ${JSON.stringify(c.value)}`,
      status: ok ? 'pass' : 'fail',
      expected: c.value, actual,
      message: ok ? undefined : `Expected result ${JSON.stringify(c.value)}, got ${JSON.stringify(actual)}`,
    });
  }
}

// config.formulas: [{ sheet, cell, formula, match?: 'exact'|'regex'|'contains' }]
function validateFormulas(ctx) {
  const list = ctx.config.formulas || [];
  for (const f of list) {
    const ws = getSheet(ctx.wb, f.sheet);
    const label = `${f.sheet || '(first)'}!${f.cell}`;
    if (!ws) { ctx.push({ name: label, status: 'fail', expected: f.formula, actual: null, message: 'Sheet not found' }); continue; }
    const info = inspectCell(ws.getCell(f.cell));
    const actual = info && info.formula ? '=' + info.formula : (info ? String(info.value) : null);
    if (!info || !info.isFormula) {
      ctx.push({ name: `${label} formula`, status: 'fail', expected: f.formula, actual, message: 'Cell does not contain a formula' });
      continue;
    }
    const norm = s => String(s).replace(/\s+/g, '').toUpperCase();
    let ok;
    if (f.match === 'regex') ok = new RegExp(f.formula, 'i').test('=' + info.formula);
    else if (f.match === 'contains') ok = norm('=' + info.formula).includes(norm(f.formula));
    else ok = norm('=' + info.formula) === norm(f.formula);
    ctx.push({
      name: `${label} formula`,
      status: ok ? 'pass' : 'fail',
      expected: f.formula, actual: '=' + info.formula,
      message: ok ? undefined : `Expected formula ~${f.formula}, got =${info.formula}`,
    });
  }
}

// config.ranges: [{ sheet, range, values: [[...]], tolerance? }]
function validateRanges(ctx) {
  const { rangeValues } = require('../workbook');
  const list = ctx.config.ranges || [];
  for (const r of list) {
    const ws = getSheet(ctx.wb, r.sheet);
    const label = `${r.sheet || '(first)'}!${r.range}`;
    if (!ws) { ctx.push({ name: label, status: 'fail', expected: 'range values', actual: null, message: 'Sheet not found' }); continue; }
    const actual = rangeValues(ws, r.range);
    if (!actual) { ctx.push({ name: label, status: 'fail', expected: r.range, actual: null, message: 'Invalid range' }); continue; }
    const expected = r.values || [];
    let mismatches = 0, firstBad = null;
    for (let i = 0; i < expected.length; i++) {
      for (let j = 0; j < (expected[i] || []).length; j++) {
        const exp = expected[i][j];
        const act = actual[i] && actual[i][j];
        if (exp === undefined) continue;
        if (!valuesEqual(exp, act, r.tolerance)) {
          mismatches++;
          if (!firstBad) firstBad = { row: i + 1, col: j + 1, expected: exp, actual: act };
        }
      }
    }
    ctx.push({
      name: `${label} (${expected.length}x${expected[0] ? expected[0].length : 0} cells)`,
      status: mismatches === 0 ? 'pass' : 'fail',
      expected: 'all cells match',
      actual: mismatches ? `${mismatches} mismatched cell(s), first at ${JSON.stringify(firstBad)}` : 'all match',
      message: mismatches ? `${mismatches} cell(s) differ` : undefined,
    });
  }
}

module.exports = { validate, validateResults, validateFormulas, validateRanges };
