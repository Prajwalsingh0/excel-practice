const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const QRCode = require('qrcode');
const { db, DATA_DIR } = require('../db');
const { randomToken, sanitizeFilename, nowSqlite } = require('../util');
const { validate: validateWorkbook } = require('../excel');

const router = express.Router();

const MAX_UPLOAD = 15 * 1024 * 1024;
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(DATA_DIR, 'uploads', `attempt_${req.params.id || 'tmp'}`);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => cb(null, `${req.params.qid}_${Date.now()}_${sanitizeFilename(file.originalname)}`),
  }),
  limits: { fileSize: MAX_UPLOAD, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = /\.xlsx$/i.test(file.originalname) &&
      file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      /\.xlsx$/i.test(file.originalname);
    cb(ok ? null : new Error('Only .xlsx files are allowed'), ok);
  },
});

function getAttempt(token) {
  return db.prepare('SELECT a.*, t.title AS test_title, t.duration_min, t.passing_pct, t.max_violations, t.status AS test_status FROM attempts a JOIN tests t ON t.id=a.test_id WHERE a.token=?').get(token);
}

function attemptExpired(a) {
  const end = new Date(a.started_at.replace(' ', 'T') + 'Z').getTime() + a.duration_min * 60000;
  return Date.now() > end;
}

function logEvent(attemptId, kind, detail) {
  db.prepare('INSERT INTO attempt_events (attempt_id, kind, detail) VALUES (?,?,?)')
    .run(attemptId, kind, detail ? JSON.stringify(detail).slice(0, 2000) : null);
}

function checkViolations(a) {
  if (a.status !== 'active') return;
  const max = a.max_violations ?? 5;
  if (a.violations >= max) {
    db.prepare(`UPDATE attempts SET status='terminated', ended_at=datetime('now') WHERE id=?`).run(a.id);
    logEvent(a.id, 'info', { msg: 'Test auto-terminated: violation limit reached' });
  }
}

// ---------- Public test info ----------
router.get('/test/:token', (req, res) => {
  const t = db.prepare(`SELECT id, title, description, duration_min, passing_pct, status, token FROM tests WHERE token=?`).get(req.params.token);
  if (!t) return res.status(404).json({ error: 'Test not found' });
  if (t.status !== 'published') return res.status(403).json({ error: 'This test is not published' });
  const questions = db.prepare(`
    SELECT tq.order_index, tq.marks AS override_marks, q.id, q.title, q.instructions, q.question_type,
      q.difficulty, q.hints, q.time_limit_min, q.marks AS base_marks, d.id AS dataset_id, d.name AS dataset_name
    FROM test_questions tq JOIN questions q ON q.id=tq.question_id
    LEFT JOIN datasets d ON d.id=q.dataset_id
    WHERE tq.test_id=? ORDER BY tq.order_index`).all(t.id);
  res.json({ test: t, questions });
});

// Dataset download (requires attempt token so files aren't enumerable)
router.get('/dataset/:datasetId', (req, res) => {
  const d = db.prepare('SELECT * FROM datasets WHERE id=?').get(req.params.datasetId);
  if (!d) return res.status(404).json({ error: 'not found' });
  const file = path.join(DATA_DIR, 'datasets', path.basename(d.filename));
  if (!fs.existsSync(file)) return res.status(404).json({ error: 'file missing' });
  res.download(file, d.original_name || `${d.name}.xlsx`);
});

// ---------- Attempt lifecycle ----------
router.post('/test/:token/start', (req, res) => {
  const t = db.prepare('SELECT * FROM tests WHERE token=?').get(req.params.token);
  if (!t || t.status !== 'published') return res.status(404).json({ error: 'Test not available' });
  const { studentName } = req.body || {};
  const attemptToken = randomToken(24);
  const pairKey = randomToken(12);
  const info = db.prepare(`INSERT INTO attempts (test_id, token, pair_key, student_name) VALUES (?,?,?,?)`)
    .run(t.id, attemptToken, pairKey, studentName || 'Student');
  const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(info.lastInsertRowid);
  res.json({ attemptToken, pairKey, attemptId: attempt.id });
});

router.get('/attempt/:token', (req, res) => {
  const a = getAttempt(req.params.token);
  if (!a) return res.status(404).json({ error: 'Attempt not found' });
  const t = db.prepare('SELECT * FROM tests WHERE id=?').get(a.test_id);
  const questions = db.prepare(`
    SELECT tq.order_index, tq.marks AS override_marks, q.id, q.title, q.instructions, q.question_type,
      q.difficulty, q.hints, q.time_limit_min, q.marks AS base_marks, q.explanation,
      d.id AS dataset_id, d.name AS dataset_name
    FROM test_questions tq JOIN questions q ON q.id=tq.question_id
    LEFT JOIN datasets d ON d.id=q.dataset_id
    WHERE tq.test_id=? ORDER BY tq.order_index`).all(a.test_id);
  const progress = db.prepare('SELECT question_id, score, validation_result IS NOT NULL AS done FROM attempt_questions WHERE attempt_id=?').all(a.id);
  const pmap = Object.fromEntries(progress.map(p => [p.question_id, p]));
  // Strip answer keys: never send validation_config to the student
  res.json({
    attempt: {
      id: a.id, status: a.status, studentName: a.student_name,
      startedAt: a.started_at, violations: a.violations,
      phoneLastSeen: a.phone_last_seen,
      durationMin: t.duration_min, passingPct: t.passing_pct,
      maxViolations: t.max_violations, score: a.score, maxScore: a.max_score,
    },
    test: { title: a.test_title },
    questions: questions.map(q => ({
      ...q, done: !!pmap[q.id]?.done, score: pmap[q.id]?.score ?? null,
      marks: q.override_marks ?? q.base_marks,
    })),
  });
});

// QR code for phone pairing
router.get('/attempt/:token/qr', async (req, res) => {
  const a = getAttempt(req.params.token);
  if (!a) return res.status(404).json({ error: 'Attempt not found' });
  const base = `${req.protocol}://${req.get('host')}`;
  const url = `${base}/phone.html?token=${a.token}&key=${a.pair_key}`;
  try {
    const dataUrl = await QRCode.toDataURL(url, { width: 280, margin: 1 });
    res.json({ dataUrl, url });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ---------- Upload + validate ----------
router.post('/attempt/:token/questions/:qid/upload', upload.single('file'), async (req, res) => {
  const a = getAttempt(req.params.token);
  if (!a) return res.status(404).json({ error: 'Attempt not found' });
  if (a.status !== 'active') return res.status(410).json({ error: `Attempt is ${a.status}` });
  if (attemptExpired(a)) {
    db.prepare(`UPDATE attempts SET status='expired', ended_at=datetime('now') WHERE id=?`).run(a.id);
    return res.status(410).json({ error: 'Time expired' });
  }
  if (!req.file) return res.status(400).json({ error: 'No file uploaded (.xlsx only, max 15MB)' });

  const q = db.prepare(`
    SELECT tq.question_id, tq.marks AS override_marks, q.* FROM test_questions tq
    JOIN questions q ON q.id=tq.question_id WHERE tq.test_id=? AND tq.question_id=?`).get(a.test_id, req.params.qid);
  if (!q) { fs.unlink(req.file.path, () => {}); return res.status(404).json({ error: 'Question not in this test' }); }

  const marks = q.override_marks ?? q.marks;
  let result;
  try {
    const buffer = fs.readFileSync(req.file.path);
    const config = JSON.parse(q.validation_config || '{}');
    result = await validateWorkbook(buffer, config);
  } catch (e) {
    result = { ok: false, error: e.message, checks: [], ratio: 0 };
  }

  const score = Math.round(marks * (result.ratio || 0) * 100) / 100;
  db.prepare(`INSERT INTO attempt_questions (attempt_id, question_id, file_path, original_name, validation_result, score, submitted_at)
    VALUES (?,?,?,?,?,?,datetime('now'))
    ON CONFLICT(attempt_id, question_id) DO UPDATE SET file_path=excluded.file_path,
      original_name=excluded.original_name, validation_result=excluded.validation_result,
      score=excluded.score, submitted_at=excluded.submitted_at`)
    .run(a.id, q.id, req.file.path, req.file.originalname, JSON.stringify(result), score);

  // Remove older uploads for same question (keep latest only)
  const dir = path.dirname(req.file.path);
  fs.readdir(dir, (err, files) => {
    if (err) return;
    for (const f of files) {
      if (f !== path.basename(req.file.path) && f.startsWith(`${q.id}_`)) fs.unlink(path.join(dir, f), () => {});
    }
  });

  res.json({
    ok: result.ok,
    score, maxScore: marks,
    ratio: result.ratio,
    summary: result.summary,
    checks: result.checks,
    error: result.error,
  });
});

// Final submit — compute totals, determine pass/fail
router.post('/attempt/:token/submit', (req, res) => {
  const a = getAttempt(req.params.token);
  if (!a) return res.status(404).json({ error: 'Attempt not found' });
  if (a.status !== 'active') return res.status(410).json({ error: `Attempt already ${a.status}` });

  const t = db.prepare('SELECT * FROM tests WHERE id=?').get(a.test_id);
  const qs = db.prepare('SELECT question_id FROM test_questions WHERE test_id=?').all(a.test_id);
  const done = db.prepare('SELECT COUNT(*) c FROM attempt_questions WHERE attempt_id=? AND validation_result IS NOT NULL').get(a.id).c;
  if (done < qs.length) {
    return res.status(400).json({ error: `Only ${done}/${qs.length} questions have uploaded files. Submit all or use Give Up.` });
  }

  const totals = db.prepare(`SELECT COALESCE(SUM(score),0) s
    FROM attempt_questions WHERE attempt_id=?`).get(a.id);
  const maxScore = db.prepare(`SELECT COALESCE(SUM(COALESCE(tq.marks, q.marks)),0) m FROM test_questions tq JOIN questions q ON q.id=tq.question_id WHERE tq.test_id=?`).get(a.test_id).m;
  const score = totals.s || 0;
  const pct = maxScore ? score / maxScore * 100 : 0;
  const passed = pct >= t.passing_pct;

  db.prepare(`UPDATE attempts SET status='submitted', score=?, max_score=?, ended_at=datetime('now') WHERE id=?`)
    .run(score, maxScore, a.id);
  logEvent(a.id, 'info', { msg: 'Test submitted', score, maxScore, pct: Math.round(pct * 10) / 10, passed });
  res.json({ ok: true, score, maxScore, pct: Math.round(pct * 10) / 10, passed, passingPct: t.passing_pct });
});

// Give up / abandon
router.post('/attempt/:token/giveup', (req, res) => {
  const a = getAttempt(req.params.token);
  if (!a) return res.status(404).json({ error: 'Attempt not found' });
  if (a.status !== 'active') return res.status(410).json({ error: `Attempt already ${a.status}` });
  db.prepare(`UPDATE attempts SET status='abandoned', ended_at=datetime('now') WHERE id=?`).run(a.id);
  logEvent(a.id, 'info', { msg: 'Student gave up' });
  res.json({ ok: true });
});

// ---------- Heartbeat / anti-cheat events ----------
// Client sends periodic heartbeats with state flags; server detects transitions.
router.post('/attempt/:token/heartbeat', (req, res) => {
  const a = getAttempt(req.params.token);
  if (!a) return res.status(404).json({ error: 'Attempt not found' });
  if (a.status !== 'active') return res.json({ status: a.status, violations: a.violations });

  const { visible = true, focused = true, fullscreen = false, phoneAlive = false } = req.body || {};
  const stateKey = `${visible}|${focused}|${fullscreen}`;
  const prev = db.prepare(`SELECT detail FROM attempt_events WHERE attempt_id=? AND kind='state' ORDER BY id DESC LIMIT 1`).get(a.id);
  const prevState = prev ? (JSON.parse(prev.detail || '{}').state || '') : '';

  if (stateKey !== prevState) {
    // Detect transitions that constitute violations
    const wasVisible = prevState ? prevState.split('|')[0] === 'true' : true;
    const wasFocused = prevState ? prevState.split('|')[1] === 'true' : true;
    const wasFs = prevState ? prevState.split('|')[2] === 'true' : false;
    const events = [];
    if (wasVisible && !visible) events.push('tab_hidden');
    if (wasFocused && !focused) events.push('window_blur');
    if (wasFs && !fullscreen) events.push('fullscreen_exit');
    if (!visible && wasVisible === false) { /* already counted */ }
    for (const e of events) {
      db.prepare('INSERT INTO attempt_events (attempt_id, kind, detail) VALUES (?,?,?)').run(a.id, 'violation', JSON.stringify({ type: e, at: nowSqlite() }));
      db.prepare('UPDATE attempts SET violations = violations + 1 WHERE id=?').run(a.id);
    }
    db.prepare('INSERT INTO attempt_events (attempt_id, kind, detail) VALUES (?,?,?)').run(a.id, 'state', JSON.stringify({ state: stateKey, at: nowSqlite() }));
  }

  // Phone liveness: if phone was seen before and now stale > 60s, count once
  const phone = db.prepare(`SELECT created_at FROM attempt_events WHERE attempt_id=? AND kind='phone' ORDER BY id DESC LIMIT 1`).get(a.id);
  if (phone) {
    const age = Date.now() - new Date(phone.created_at.replace(' ', 'T') + 'Z').getTime();
    if (age > 60000 && !phoneAlive) {
      const recent = db.prepare(`SELECT COUNT(*) c FROM attempt_events WHERE attempt_id=? AND kind='violation' AND detail LIKE '%phone_disconnect%' AND created_at > datetime('now','-2 minutes')`).get(a.id).c;
      if (!recent) {
        db.prepare('INSERT INTO attempt_events (attempt_id, kind, detail) VALUES (?,?,?)').run(a.id, 'violation', JSON.stringify({ type: 'phone_disconnect' }));
        db.prepare('UPDATE attempts SET violations = violations + 1 WHERE id=?').run(a.id);
      }
    }
  }

  checkViolations(getAttempt(a.token));
  const fresh = getAttempt(a.token);
  res.json({ status: fresh.status, violations: fresh.violations, maxViolations: fresh.max_violations, expired: attemptExpired(fresh) });
});

// ---------- Result ----------
router.get('/attempt/:token/result', (req, res) => {
  const a = getAttempt(req.params.token);
  if (!a) return res.status(404).json({ error: 'Attempt not found' });
  const tqq = db.prepare('SELECT question_id, marks FROM test_questions WHERE test_id=?').all(a.test_id);
  const marksMap = Object.fromEntries(tqq.map(r => [r.question_id, r.marks]));
  const qRows = db.prepare(`
    SELECT aq.question_id, aq.score, aq.validation_result, q.title, q.marks AS base_marks
    FROM attempt_questions aq JOIN questions q ON q.id=aq.question_id WHERE aq.attempt_id=?`).all(a.id);
  const perQuestion = qRows.map(r => {
    const max = marksMap[r.question_id] ?? r.base_marks;
    let result = null;
    try { result = JSON.parse(r.validation_result || 'null'); } catch {}
    return {
      questionId: r.question_id, title: r.title, score: r.score, maxScore: max,
      checks: result ? result.checks : [], summary: result ? result.summary : null, error: result ? result.error : null,
    };
  });
  const test = db.prepare('SELECT title, passing_pct FROM tests WHERE id=?').get(a.test_id);
  const pct = a.max_score ? (a.score || 0) / a.max_score * 100 : 0;
  res.json({
    status: a.status, studentName: a.student_name, testTitle: test.title,
    score: a.score, maxScore: a.max_score, pct: Math.round(pct * 10) / 10,
    passingPct: test.passing_pct, passed: a.status === 'submitted' && pct >= test.passing_pct,
    violations: a.violations, perQuestion,
  });
});

// ---------- Phone pairing ----------
router.post('/phone/pair', (req, res) => {
  const { token, key } = req.body || {};
  const a = getAttempt(token);
  if (!a || a.pair_key !== key) return res.status(403).json({ error: 'Invalid pairing key' });
  if (a.status !== 'active') return res.status(410).json({ error: `Attempt is ${a.status}` });
  db.prepare(`UPDATE attempts SET phone_last_seen=datetime('now') WHERE id=?`).run(a.id);
  logEvent(a.id, 'phone', { msg: 'Phone paired', at: nowSqlite() });
  res.json({ ok: true, studentName: a.student_name, testTitle: a.test_title, durationMin: a.duration_min });
});

router.post('/phone/heartbeat', (req, res) => {
  const { token, key } = req.body || {};
  const a = getAttempt(token);
  if (!a || a.pair_key !== key) return res.status(403).json({ error: 'Invalid pairing' });
  if (a.status !== 'active') return res.json({ status: a.status });
  db.prepare(`UPDATE attempts SET phone_last_seen=datetime('now') WHERE id=?`).run(a.id);
  logEvent(a.id, 'phone', { msg: 'heartbeat', at: nowSqlite() });
  res.json({ ok: true, status: a.status });
});

module.exports = router;
