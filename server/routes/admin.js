const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { db, DATA_DIR } = require('../db');
const { randomToken, sanitizeFilename } = require('../util');
const { requireAdmin } = require('../auth');

const router = express.Router();
router.use(requireAdmin);

const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(DATA_DIR, 'datasets'),
    filename: (req, file, cb) => cb(null, `${Date.now()}_${sanitizeFilename(file.originalname)}`),
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(xlsx|xlsm)$/i.test(file.originalname) ||
               ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'application/vnd.ms-excel.sheet.macroEnabled.12'].includes(file.mimetype);
    cb(ok ? null : new Error('Only .xlsx files are allowed'), ok);
  },
});

// ---------- Topics ----------
router.get('/topics', (req, res) => {
  const rows = db.prepare('SELECT * FROM topics ORDER BY parent_id, name').all();
  res.json(rows);
});

router.post('/topics', (req, res) => {
  const { name, parentId } = req.body || {};
  if (!name) return res.status(400).json({ error: 'name required' });
  try {
    const info = db.prepare('INSERT INTO topics (name, parent_id) VALUES (?,?)').run(name, parentId || null);
    res.json({ id: info.lastInsertRowid });
  } catch (e) { res.status(400).json({ error: 'Topic exists' }); }
});

// ---------- Datasets ----------
router.get('/datasets', (req, res) => {
  res.json(db.prepare('SELECT * FROM datasets ORDER BY id DESC').all());
});

router.post('/datasets', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file required (.xlsx)' });
  try {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(req.file.path);
    const ws = wb.worksheets[0];
    const rowCount = ws ? ws.rowCount - 1 : 0;
    const name = req.body.name || path.basename(req.file.originalname, path.extname(req.file.originalname));
    const info = db.prepare('INSERT INTO datasets (name, filename, original_name, row_count) VALUES (?,?,?,?)')
      .run(name, req.file.filename, req.file.originalname, Math.max(0, rowCount));
    res.json({ id: info.lastInsertRowid, name, rowCount });
  } catch (e) {
    fs.unlink(req.file.path, () => {});
    res.status(400).json({ error: `Invalid workbook: ${e.message}` });
  }
});

router.delete('/datasets/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM datasets WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not found' });
  const inUse = db.prepare('SELECT COUNT(*) c FROM questions WHERE dataset_id = ?').get(row.id).c;
  if (inUse) return res.status(400).json({ error: `Dataset used by ${inUse} question(s)` });
  fs.unlink(path.join(DATA_DIR, 'datasets', row.filename), () => {});
  db.prepare('DELETE FROM datasets WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

// ---------- Questions ----------
router.get('/questions', (req, res) => {
  const rows = db.prepare(`
    SELECT q.*, t.name AS topic_name, d.name AS dataset_name
    FROM questions q
    LEFT JOIN topics t ON t.id = q.topic_id
    LEFT JOIN datasets d ON d.id = q.dataset_id
    ORDER BY q.id DESC`).all();
  res.json(rows.map(r => ({ ...r, validation_config: undefined, has_validation: !!r.validation_config })));
});

router.get('/questions/:id', (req, res) => {
  const q = db.prepare(`
    SELECT q.*, t.name AS topic_name, d.name AS dataset_name, d.filename AS dataset_filename
    FROM questions q LEFT JOIN topics t ON t.id=q.topic_id LEFT JOIN datasets d ON d.id=q.dataset_id
    WHERE q.id = ?`).get(req.params.id);
  if (!q) return res.status(404).json({ error: 'not found' });
  res.json(q);
});

function validateQuestionBody(b) {
  if (!b.title || !b.instructions) return 'title and instructions required';
  if (b.validation_config !== undefined) {
    try { JSON.parse(b.validation_config); } catch { return 'validation_config must be valid JSON'; }
  }
  return null;
}

router.post('/questions', (req, res) => {
  const err = validateQuestionBody(req.body || {});
  if (err) return res.status(400).json({ error: err });
  const b = req.body;
  const info = db.prepare(`INSERT INTO questions
    (title, instructions, question_type, topic_id, subtopic, difficulty, dataset_id, marks, time_limit_min, hints, explanation, validation_config)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    b.title, b.instructions, (b.question_type || b.questionType) || 'mixed', b.topicId || null, b.subtopic || null,
    b.difficulty || 'beginner', b.datasetId || null, b.marks ?? 10, b.timeLimitMin || null,
    b.hints || null, b.explanation || null, b.validation_config || '{}');
  res.json({ id: info.lastInsertRowid });
});

router.put('/questions/:id', (req, res) => {
  const err = validateQuestionBody(req.body || {});
  if (err) return res.status(400).json({ error: err });
  const b = req.body;
  db.prepare(`UPDATE questions SET title=?, instructions=?, question_type=?, topic_id=?, subtopic=?,
    difficulty=?, dataset_id=?, marks=?, time_limit_min=?, hints=?, explanation=?, validation_config=?
    WHERE id=?`).run(
    b.title, b.instructions, (b.question_type || b.questionType) || 'mixed', b.topicId || null, b.subtopic || null,
    b.difficulty || 'beginner', b.datasetId || null, b.marks ?? 10, b.timeLimitMin || null,
    b.hints || null, b.explanation || null, b.validation_config || '{}', req.params.id);
  res.json({ ok: true });
});

router.delete('/questions/:id', (req, res) => {
  db.prepare('DELETE FROM test_questions WHERE question_id = ?').run(req.params.id);
  db.prepare('DELETE FROM questions WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- Tests ----------
router.get('/tests', (req, res) => {
  const tests = db.prepare(`
    SELECT t.*, (SELECT COUNT(*) FROM test_questions tq WHERE tq.test_id=t.id) AS question_count
    FROM tests t ORDER BY t.id DESC`).all();
  const attempts = db.prepare(`
    SELECT test_id, COUNT(*) attempts, AVG(score*100.0/max_score) avg_pct, MAX(score*100.0/max_score) max_pct
    FROM attempts WHERE status IN ('submitted','expired') AND max_score > 0 GROUP BY test_id`).all();
  const amap = Object.fromEntries(attempts.map(a => [a.test_id, a]));
  res.json(tests.map(t => ({ ...t, stats: amap[t.id] || null })));
});

router.get('/tests/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM tests WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not found' });
  const qs = db.prepare(`
    SELECT tq.order_index, tq.marks AS override_marks, q.*, d.name AS dataset_name
    FROM test_questions tq JOIN questions q ON q.id=tq.question_id
    LEFT JOIN datasets d ON d.id=q.dataset_id
    WHERE tq.test_id=? ORDER BY tq.order_index`).all(t.id);
  res.json({ ...t, questions: qs });
});

router.post('/tests', (req, res) => {
  const b = req.body || {};
  if (!b.title) return res.status(400).json({ error: 'title required' });
  const token = randomToken(16);
  const tx = db.transaction(() => {
    const info = db.prepare('INSERT INTO tests (title, description, duration_min, passing_pct, max_violations, status, token) VALUES (?,?,?,?,?,?,?)')
      .run(b.title, b.description || null, b.durationMin || 60, b.passingPct ?? 60, b.maxViolations ?? 5, 'draft', token);
    const testId = info.lastInsertRowid;
    (b.questions || []).forEach((q, i) => {
      db.prepare('INSERT INTO test_questions (test_id, question_id, order_index, marks) VALUES (?,?,?,?)')
        .run(testId, q.questionId, i, q.marks ?? null);
    });
    return testId;
  });
  res.json({ id: tx(), token });
});

router.put('/tests/:id', (req, res) => {
  const b = req.body || {};
  const existing = db.prepare('SELECT * FROM tests WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE tests SET title=?, description=?, duration_min=?, passing_pct=?, max_violations=?, status=? WHERE id=?')
    .run(b.title ?? existing.title, b.description ?? existing.description,
      b.durationMin ?? existing.duration_min, b.passingPct ?? existing.passing_pct,
      b.maxViolations ?? existing.max_violations, b.status ?? existing.status, existing.id);
  if (Array.isArray(b.questions)) {
    db.prepare('DELETE FROM test_questions WHERE test_id = ?').run(existing.id);
    b.questions.forEach((q, i) => {
      db.prepare('INSERT INTO test_questions (test_id, question_id, order_index, marks) VALUES (?,?,?,?)')
        .run(existing.id, q.questionId, i, q.marks ?? null);
    });
  }
  res.json({ ok: true });
});

router.delete('/tests/:id', (req, res) => {
  db.prepare('DELETE FROM tests WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

router.post('/tests/:id/publish', (req, res) => {
  const t = db.prepare('SELECT * FROM tests WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not found' });
  const qc = db.prepare('SELECT COUNT(*) c FROM test_questions WHERE test_id=?').get(t.id).c;
  if (!qc) return res.status(400).json({ error: 'Test has no questions' });
  db.prepare(`UPDATE tests SET status=? WHERE id=?`).run(req.body.publish === false ? 'draft' : 'published', t.id);
  res.json({ ok: true });
});

// ---------- Submissions / Results ----------
router.get('/submissions', (req, res) => {
  const rows = db.prepare(`
    SELECT a.*, t.title AS test_title FROM attempts a JOIN tests t ON t.id=a.test_id
    ORDER BY a.id DESC LIMIT 200`).all();
  res.json(rows);
});

router.get('/submissions/:id', (req, res) => {
  const a = db.prepare(`SELECT a.*, t.title AS test_title, t.passing_pct FROM attempts a JOIN tests t ON t.id=a.test_id WHERE a.id=?`).get(req.params.id);
  if (!a) return res.status(404).json({ error: 'not found' });
  const questions = db.prepare(`
    SELECT aq.*, q.title, q.marks AS q_marks, q.topic_id, tp.name AS topic_name
    FROM attempt_questions aq JOIN questions q ON q.id=aq.question_id
    LEFT JOIN topics tp ON tp.id=q.topic_id
    WHERE aq.attempt_id=? ORDER BY aq.id`).all(a.id);
  const events = db.prepare('SELECT kind, detail, created_at FROM attempt_events WHERE attempt_id=? ORDER BY id').all(a.id);
  res.json({ attempt: a, questions, events });
});

// ---------- Analytics ----------
router.get('/analytics', (req, res) => {
  const totalQuestions = db.prepare('SELECT COUNT(*) c FROM questions').get().c;
  const totalTests = db.prepare('SELECT COUNT(*) c FROM tests').get().c;
  const totalAttempts = db.prepare('SELECT COUNT(*) c FROM attempts').get().c;
  const completed = db.prepare(`SELECT COUNT(*) c FROM attempts WHERE status IN ('submitted','expired')`).get().c;
  const scores = db.prepare(`SELECT score, max_score FROM attempts WHERE status IN ('submitted','expired') AND max_score>0`).all();
  const avg = scores.length ? scores.reduce((s, r) => s + r.score / r.max_score * 100, 0) / scores.length : 0;
  const highest = scores.length ? Math.max(...scores.map(r => r.score / r.max_score * 100)) : 0;

  // Topic-wise performance from attempt_questions
  const topicPerf = db.prepare(`
    SELECT tp.name AS topic, COUNT(*) checks_total,
      SUM(CASE WHEN json_extract(aq.validation_result,'$.ratio') >= 0.99 THEN 1 ELSE 0 END) AS full_pass
    FROM attempt_questions aq
    JOIN questions q ON q.id=aq.question_id
    LEFT JOIN topics tp ON tp.id=q.topic_id
    WHERE aq.validation_result IS NOT NULL
    GROUP BY tp.name ORDER BY tp.name`).all();

  // Per-question stats
  const qStats = db.prepare(`
    SELECT q.id, q.title, tp.name AS topic, COUNT(aq.id) attempts,
      AVG(COALESCE(aq.score,0)*1.0/NULLIF(q.marks,0)) avg_ratio
    FROM questions q
    LEFT JOIN topics tp ON tp.id=q.topic_id
    LEFT JOIN attempt_questions aq ON aq.question_id=q.id AND aq.validation_result IS NOT NULL
    GROUP BY q.id ORDER BY attempts DESC LIMIT 50`).all();

  // Common failure signatures from validation checks
  const failures = db.prepare(`
    SELECT aq.validation_result FROM attempt_questions aq
    WHERE aq.validation_result IS NOT NULL`).all();
  const failCounts = {};
  for (const f of failures) {
    try {
      const vr = JSON.parse(f.validation_result);
      for (const c of (vr.checks || [])) {
        if (c.status === 'fail') {
          const key = (c.name || 'check').replace(/!?[A-Z0-9]+!\$?[A-Z]+\$?\d+/gi, 'CELL');
          failCounts[key] = (failCounts[key] || 0) + 1;
        }
      }
    } catch {}
  }
  const commonMistakes = Object.entries(failCounts).sort((a, b) => b[1] - a[1]).slice(0, 15)
    .map(([check, count]) => ({ check, count }));

  res.json({
    totalQuestions, totalTests, totalAttempts, completed,
    averageScore: avg, highestScore: highest,
    topicPerformance: topicPerf, questionStats: qStats, commonMistakes,
  });
});

module.exports = router;
