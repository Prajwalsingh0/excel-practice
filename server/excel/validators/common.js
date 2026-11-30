// Individual validation helpers. Each receives ctx = { wb, buffer, push(check) }
// check = { name, status: 'pass'|'fail'|'skip', expected, actual, message }

function eqNum(a, b, tol = 1e-6) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= Math.max(tol, Math.abs(b) * 1e-9);
  return false;
}

function valuesEqual(expected, actual, tolerance) {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (typeof expected === 'number') {
    const tol = tolerance !== undefined ? tolerance : 1e-6;
    return eqNum(actual, expected, tol);
  }
  if (typeof expected === 'boolean') return actual === expected;
  if (expected instanceof Date) {
    return actual instanceof Date && Math.abs(actual - expected) < 86400000;
  }
  // string compare (trim, collapse whitespace)
  const norm = s => String(s ?? '').trim().replace(/\s+/g, ' ');
  return norm(actual).toLowerCase() === norm(expected).toLowerCase();
}

module.exports = { valuesEqual };
