const { loadWorkbook } = require('./workbook');
const sheetsValidator = require('./validators/sheets');
const cellsValidator = require('./validators/cells');
const formattingValidator = require('./validators/formatting');
const pivotValidator = require('./validators/pivot');
const chartValidator = require('./validators/charts');

/**
 * ExcelValidator — validates an uploaded .xlsx buffer against a data-driven
 * validation_config JSON stored on the question. Never trusts the client.
 *
 * config shape:
 * {
 *   sheets: { required: [], forbidden: [], exactOrder: [] },
 *   cells: [{ sheet, cell, value, tolerance }],
 *   formulaResults: [{ sheet, cell, value, tolerance }],
 *   formulas: [{ sheet, cell, formula, match: 'exact'|'contains'|'regex' }],
 *   ranges: [{ sheet, range, values: [[..]], tolerance }],
 *   formatting: [{ sheet, cell|range, bold, fill, numFmt, ... }],
 *   conditionalFormatting: [{ sheet, range, type }],
 *   pivots: [{ rows, cols, values:[{field,agg}], filters }],
 *   charts: [{ type, sourceRange }]
 * }
 */
async function validate(buffer, config) {
  const checks = [];
  const ctx = {
    buffer,
    config: config || {},
    wb: null,
    push(c) { checks.push(c); },
  };

  let wb;
  try {
    wb = await loadWorkbook(buffer);
    ctx.wb = wb;
  } catch (e) {
    return {
      ok: false,
      error: `Could not parse workbook: ${e.message}`,
      checks: [{ name: 'Workbook parse', status: 'fail', expected: 'valid .xlsx', actual: e.message }],
      ratio: 0,
    };
  }

  try { sheetsValidator(ctx); } catch (e) { ctx.push({ name: 'Sheet validation', status: 'fail', actual: e.message }); }
  try { cellsValidator.validate(ctx); } catch (e) { ctx.push({ name: 'Cell validation', status: 'fail', actual: e.message }); }
  try { cellsValidator.validateResults(ctx); } catch (e) { ctx.push({ name: 'Formula-result validation', status: 'fail', actual: e.message }); }
  try { cellsValidator.validateFormulas(ctx); } catch (e) { ctx.push({ name: 'Formula validation', status: 'fail', actual: e.message }); }
  try { cellsValidator.validateRanges(ctx); } catch (e) { ctx.push({ name: 'Range validation', status: 'fail', actual: e.message }); }
  try { await formattingValidator(ctx); } catch (e) { ctx.push({ name: 'Formatting validation', status: 'fail', actual: e.message }); }
  try { await pivotValidator(ctx); } catch (e) { ctx.push({ name: 'Pivot validation', status: 'fail', actual: e.message }); }
  try { await chartValidator(ctx); } catch (e) { ctx.push({ name: 'Chart validation', status: 'fail', actual: e.message }); }

  const scored = checks.filter(c => c.status !== 'skip');
  const passed = scored.filter(c => c.status === 'pass').length;
  const failed = scored.filter(c => c.status === 'fail').length;
  const ratio = scored.length ? passed / scored.length : 0;

  return {
    ok: failed === 0 && passed > 0,
    checks,
    summary: { total: checks.length, passed, failed, skipped: checks.length - scored.length },
    ratio,
  };
}

module.exports = { validate };
