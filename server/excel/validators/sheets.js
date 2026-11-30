const { getSheet, inspectCell } = require('../workbook');
const { valuesEqual } = require('./common');

// config.sheets: { required: [names], forbidden: [names], exactOrder?: bool }
function validate(ctx) {
  const cfg = ctx.config.sheets;
  if (!cfg) return;
  const names = ctx.wb.worksheets.map(w => w.name);
  for (const req of cfg.required || []) {
    const ok = names.includes(req);
    ctx.push({
      name: `Sheet "${req}" exists`, status: ok ? 'pass' : 'fail',
      expected: req, actual: names.join(', ') || '(none)',
      message: ok ? undefined : `Required worksheet "${req}" is missing`,
    });
  }
  for (const f of cfg.forbidden || []) {
    const ok = !names.includes(f);
    ctx.push({
      name: `Sheet "${f}" absent`, status: ok ? 'pass' : 'fail',
      expected: 'absent', actual: names.includes(f) ? 'present' : 'absent',
    });
  }
  if (cfg.exactOrder && Array.isArray(cfg.exactOrder)) {
    const ok = JSON.stringify(names) === JSON.stringify(cfg.exactOrder);
    ctx.push({ name: 'Worksheet order', status: ok ? 'pass' : 'fail', expected: cfg.exactOrder.join(' | '), actual: names.join(' | ') });
  }
}

module.exports = validate;
