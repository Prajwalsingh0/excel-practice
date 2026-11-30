/* global API, $, $$, esc, badge, fmtBytes, fmtDate, fmtNum, pct, statusBadge, checkIcon, checkStatusLabel */
let ME = null, TOPICS = [], DATASETS = [], QUESTIONS = [], TESTS = [];
let QUESTION_EDIT_ID = null;
let TEST_EDIT = null;
let SUBMISSIONS_CACHE = [];
let CURRENT_SUBMISSION = null;
const Q_FILTERS = { search: '', topic: '', difficulty: '', dataset: '', type: '', validation: 'all' };
const TEST_FILTERS = { search: '', status: 'all' };
const SUB_FILTERS = { search: '', status: 'all', test: 'all' };

const VALIDATION_TEMPLATE = `{
  "sheets": { "required": ["Sheet1"] },
  "cells": [{ "sheet": "Sheet1", "cell": "B2", "value": 123, "tolerance": 0.01 }],
  "formulaResults": [{ "sheet": "Sheet1", "cell": "C2", "value": 456, "tolerance": 0.01 }],
  "formulas": [{ "sheet": "Sheet1", "cell": "D2", "formula": "A2*B2", "match": "contains" }],
  "ranges": [{ "sheet": "Sheet1", "range": "A1:B2", "values": [["a",1]] }],
  "formatting": [{ "sheet": "Sheet1", "cell": "A1", "bold": true, "fill": "FFFF00" }],
  "conditionalFormatting": [{ "sheet": "Sheet1", "range": "B2:B100" }],
  "pivots": [{ "rows": ["Region"], "values": [{ "field": "Total Sales", "agg": "sum" }] }],
  "charts": [{ "type": "column", "sourceRange": "Sheet1!$A$1:$B$10" }]
}`;

// ---------- helpers ----------
function kpi(label, value, note = '') {
  return `<div class="kpi"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${value}</div>${note ? `<div class="kpi-note">${esc(note)}</div>` : ''}</div>`;
}
function chartRow(label, value, max, kind = '', display = value) {
  const width = max ? Math.max(2, Math.min(100, value / max * 100)) : 0;
  return `<div class="chart-row"><span class="label" title="${esc(label)}">${esc(label)}</span><span class="chart-track ${kind}"><span style="width:${width}%"></span></span><span class="chart-value">${esc(display)}</span></div>`;
}
function emptyRow(cols, text = 'No records found') {
  return `<tr class="empty-row"><td colspan="${cols}">${esc(text)}</td></tr>`;
}
function attemptScorePct(a) {
  return a.score != null && a.max_score ? a.score / a.max_score * 100 : null;
}
function isFinished(a) { return a.status !== 'active'; }
function isCompleted(a) { return a.status === 'submitted' || a.status === 'expired'; }
function submissionsByTest(rows = SUBMISSIONS_CACHE) {
  const map = {};
  rows.forEach(a => { (map[a.test_id] ||= []).push(a); });
  return map;
}
function testStats(t, rows) {
  const list = rows || [];
  const finished = list.filter(isFinished);
  const completed = list.filter(isCompleted);
  const submitted = list.filter(a => a.status === 'submitted');
  const scored = list.filter(a => attemptScorePct(a) != null);
  const avg = scored.length ? scored.reduce((s, a) => s + attemptScorePct(a), 0) / scored.length : null;
  return {
    attempts: list.length,
    finished: finished.length,
    completed: completed.length,
    submitted: submitted.length,
    completion: finished.length ? submitted.length / finished.length * 100 : null,
    avg,
  };
}
function showModal(html, wide = false) {
  $('#modal-root').innerHTML = `<div class="modal-bg" role="dialog" aria-modal="true"><div class="modal ${wide ? 'wide' : ''}"><div class="modal-body">${html}</div></div></div>`;
  const bg = $('.modal-bg');
  bg?.addEventListener('click', e => { if (e.target === bg) $('#modal-root').innerHTML = ''; });
}
function checkDetail(c) {
  const parts = [];
  if (c.status === 'fail') {
    if (c.expected !== undefined) parts.push(`Expected: ${esc(JSON.stringify(c.expected))}`);
    if (c.actual !== undefined && c.actual !== null) parts.push(`Detected: ${esc(JSON.stringify(c.actual))}`);
  }
  if (c.message) parts.push(esc(c.message));
  else if (c.status !== 'fail' && c.expected !== undefined) parts.push(`Expected: ${esc(JSON.stringify(c.expected))}`);
  return parts.join(' · ');
}

// ---------- boot / tabs ----------
async function init() {
  try { ME = await API('/api/auth/me'); } catch {}
  if (!ME || ME.role !== 'admin') { $('#login-view').classList.remove('hidden'); return; }
  showAdmin();
}

async function showAdmin() {
  $('#login-view').classList.add('hidden');
  $('#logout-btn').classList.remove('hidden');
  $('#app').classList.remove('hidden');
  const status = $('#admin-user-status');
  status.textContent = `${ME.displayName || ME.username} · admin`;
  status.className = 'status-line ok';
  await loadAll();
  bindTabs();
  renderDash();
}

async function loadAll() {
  [TOPICS, DATASETS, QUESTIONS, TESTS] = await Promise.all([
    API('/api/admin/topics'), API('/api/admin/datasets'), API('/api/admin/questions'), API('/api/admin/tests'),
  ]);
}

function bindTabs() {
  $$('#app [data-tab]').forEach(btn => btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    $$('#app [data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    $$('#app [id^="tab-"]').forEach(d => d.classList.toggle('hidden', d.id !== `tab-${tab}`));
    ({ questions: renderQuestions, tests: renderTests, datasets: renderDatasets, submissions: renderSubmissions, analytics: renderAnalytics, users: renderUsers, dash: renderDash })[tab]?.();
  }));
}

// ---------------- Dashboard ----------------
async function renderDash() {
  const [a, rows] = await Promise.all([API('/api/admin/analytics'), API('/api/admin/submissions')]);
  SUBMISSIONS_CACHE = rows;
  const finished = rows.filter(isFinished);
  const completed = rows.filter(isCompleted);
  const submitted = rows.filter(a => a.status === 'submitted');
  const active = rows.filter(a => a.status === 'active');
  const violations = rows.reduce((s, r) => s + (r.violations || 0), 0);
  const completion = finished.length ? submitted.length / finished.length * 100 : 0;
  const buckets = [
    ['0–49', r => r >= 0 && r < 50], ['50–59', r => r >= 50 && r < 60], ['60–69', r => r >= 60 && r < 70],
    ['70–79', r => r >= 70 && r < 80], ['80–89', r => r >= 80 && r < 90], ['90–100', r => r >= 90 && r <= 100],
  ].map(([label, fn]) => ({ label, count: rows.filter(r => { const p = attemptScorePct(r); return p != null && fn(p); }).length }));
  const maxBucket = Math.max(1, ...buckets.map(b => b.count));
  const statusCounts = ['submitted', 'active', 'abandoned', 'expired', 'terminated'].map(s => ({ s, count: rows.filter(r => r.status === s).length }));
  const maxStatus = Math.max(1, ...statusCounts.map(s => s.count));
  const recent = rows.slice(0, 8);

  $('#tab-dash').innerHTML = `
    <div class="kpi-strip" aria-label="Key metrics">
      ${kpi('Attempts', fmtNum(rows.length), `${active.length} active now`)}
      ${kpi('Completion', pct(completion), `${submitted.length}/${finished.length || 0} finished`)}
      ${kpi('Avg score', pct(a.averageScore || 0), `Best ${pct(a.highestScore || 0)}`)}
      ${kpi('Questions', fmtNum(a.totalQuestions), `${fmtNum(DATASETS.length)} datasets`)}
      ${kpi('Violations', fmtNum(violations), `${completed.length} completed`)}
    </div>

    <div class="grid-2 mt-3">
      <section class="panel" aria-labelledby="score-dist">
        <div class="panel-header"><div class="panel-title" id="score-dist">Score distribution</div><span class="muted">Finished attempts</span></div>
        <div class="chart-list">
          ${buckets.map(b => chartRow(b.label, b.count, maxBucket)).join('') || '<p class="muted">No scored attempts yet.</p>'}
        </div>
      </section>
      <section class="panel" aria-labelledby="status-dist">
        <div class="panel-header"><div class="panel-title" id="status-dist">Attempt status</div><span class="muted">All records</span></div>
        <div class="chart-list">
          ${statusCounts.map(s => chartRow(s.s, s.count, maxStatus, s.s === 'submitted' ? '' : s.s === 'active' ? 'info' : 'warn')).join('')}
        </div>
      </section>
    </div>

    <div class="section-title"><h2>Recent attempts</h2><span class="muted">Latest 8 submissions and active sessions</span></div>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Attempt</th><th>Test</th><th>Candidate</th><th>Status</th><th>Score</th><th>Violations</th><th>Started</th><th></th></tr></thead>
        <tbody>${recent.map(r => `<tr>
          <td class="mono">#${r.id}</td><td>${esc(r.test_title)}</td><td>${esc(r.student_name || '—')}</td>
          <td>${statusBadge(r.status)}</td>
          <td class="num">${r.score != null && r.max_score ? `${fmtNum(r.score)} / ${fmtNum(r.max_score)}` : '—'}</td>
          <td class="num">${r.violations || 0}</td><td class="muted nowrap">${fmtDate(r.started_at)}</td>
          <td class="actions"><button class="btn small secondary" onclick="viewSubmission(${r.id})">Inspect</button></td>
        </tr>`).join('') || emptyRow(8, 'No attempts yet')}</tbody>
      </table>
    </div>

    <div class="section-title"><h2>Validation failure signals</h2><span class="muted">Most common failed checks</span></div>
    <div class="panel"><div class="chart-list">
      ${(a.commonMistakes || []).slice(0, 6).map(m => chartRow(m.check, m.count, Math.max(1, ...(a.commonMistakes || []).map(x => x.count)), 'danger')).join('') || '<p class="muted" style="padding:16px">No validation failures recorded yet.</p>'}
    </div></div>`;
}

// ---------------- Questions ----------------
function renderQuestions() {
  QUESTION_EDIT_ID = null;
  const el = $('#tab-questions');
  el.innerHTML = `
    <section class="panel mb-3" aria-labelledby="question-form-title">
      <div class="panel-header"><div><div class="eyebrow">Authoring</div><div class="panel-title mt-1" id="question-form-title">Question record</div></div><span class="badge outline" id="q-form-state">Create mode</span></div>
      <div class="panel-body">
        <div class="form-grid">
          <div class="field"><label for="q-title">Title</label><input id="q-title" class="input" type="text"></div>
          <div class="field"><label for="q-type">Type</label><select id="q-type" class="input">${['mixed','practical','formula','data_cleaning','lookup','chart','pivot'].map(t => `<option>${t}</option>`).join('')}</select></div>
          <div class="field"><label for="q-diff">Difficulty</label><select id="q-diff" class="input"><option>beginner</option><option>intermediate</option><option>advanced</option></select></div>
          <div class="field"><label for="q-marks">Marks</label><input id="q-marks" class="input" type="number" value="10" min="0" step="0.5"></div>
          <div class="field"><label for="q-topic">Topic</label><select id="q-topic" class="input"><option value="">Uncategorized</option>${TOPICS.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
          <div class="field"><label for="q-sub">Subtopic</label><input id="q-sub" class="input" type="text"></div>
          <div class="field"><label for="q-dataset">Dataset</label><select id="q-dataset" class="input"><option value="">— none —</option>${DATASETS.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></div>
          <div class="field"><label for="q-time">Time limit (min)</label><input id="q-time" class="input" type="number" min="1"></div>
        </div>
        <div class="grid-2 mt-3">
          <div class="field"><label for="q-instr">Instructions shown to student</label><textarea id="q-instr" class="input" style="min-height:130px"></textarea></div>
          <div class="stack">
            <div class="field"><label for="q-hints">Hints</label><input id="q-hints" class="input" type="text"></div>
            <div class="field"><label for="q-expl">Explanation</label><input id="q-expl" class="input" type="text"></div>
            <div class="field"><label for="q-val">Validation config JSON</label><textarea id="q-val" class="input code-input" style="min-height:190px">${VALIDATION_TEMPLATE}</textarea><span class="field-hint">Stored server-side only; never sent to students.</span></div>
          </div>
        </div>
        <div class="btn-row mt-3"><button class="btn" id="q-save" type="button">Create question</button><button class="btn ghost small hidden" id="q-cancel-edit" type="button">Cancel edit</button></div>
      </div>
    </section>

    <section aria-labelledby="questions-title">
      <div class="section-title"><h2 id="questions-title">Question library</h2><span class="muted">${QUESTIONS.length} records</span></div>
      <div class="table-wrap">
        <div class="table-toolbar">
          <div class="field"><label for="q-filter-search" class="small">Search</label><input id="q-filter-search" class="input" type="search" placeholder="Title, topic, subtopic"></div>
          <div class="btn-row">
            <select id="q-filter-topic" class="input" style="width:auto" aria-label="Filter by topic"><option value="">All topics</option>${TOPICS.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
            <select id="q-filter-diff" class="input" style="width:auto" aria-label="Filter by difficulty"><option value="">All levels</option><option>beginner</option><option>intermediate</option><option>advanced</option></select>
            <select id="q-filter-type" class="input" style="width:auto" aria-label="Filter by type"><option value="">All types</option>${['mixed','practical','formula','data_cleaning','lookup','chart','pivot'].map(t => `<option>${t}</option>`).join('')}</select>
            <select id="q-filter-dataset" class="input" style="width:auto" aria-label="Filter by dataset"><option value="">All datasets</option>${DATASETS.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select>
            <select id="q-filter-validation" class="input" style="width:auto" aria-label="Filter by validation"><option value="all">All validation</option><option value="yes">Configured</option><option value="no">Missing</option></select>
          </div>
        </div>
        <table class="data-table">
          <thead><tr><th>ID</th><th>Question</th><th>Topic</th><th>Type</th><th>Level</th><th>Dataset</th><th>Marks</th><th>Validation</th><th class="right">Actions</th></tr></thead>
          <tbody id="q-table-body"></tbody>
        </table>
      </div>
    </section>`;

  $('#q-save').onclick = saveQuestion;
  $('#q-cancel-edit').onclick = resetQuestionForm;
  ['search','topic','diff','type','dataset','validation'].forEach(key => {
    $('#q-filter-' + key).addEventListener('input', e => {
      Q_FILTERS[{ search: 'search', topic: 'topic', diff: 'difficulty', type: 'type', dataset: 'dataset', validation: 'validation' }[key]] = e.target.value;
      renderQuestionRows();
    });
  });
  renderQuestionRows();
}

function filteredQuestions() {
  const f = Q_FILTERS;
  return QUESTIONS.filter(q => {
    const hay = `${q.title || ''} ${q.topic_name || ''} ${q.subtopic || ''}`.toLowerCase();
    return (!f.search || hay.includes(f.search.toLowerCase()))
      && (!f.topic || String(q.topic_id) === f.topic)
      && (!f.difficulty || q.difficulty === f.difficulty)
      && (!f.type || q.question_type === f.type)
      && (!f.dataset || String(q.dataset_id) === f.dataset)
      && (f.validation === 'all' || (f.validation === 'yes') === !!q.has_validation);
  });
}

function renderQuestionRows() {
  const rows = filteredQuestions();
  $('#q-table-body').innerHTML = rows.map(q => `<tr>
    <td class="mono">Q-${String(q.id).padStart(3, '0')}</td>
    <td><div class="strong">${esc(q.title)}</div>${q.subtopic ? `<div class="muted">${esc(q.subtopic)}</div>` : ''}</td>
    <td>${esc(q.topic_name || '—')}</td><td>${badge(q.question_type || 'mixed', 'blue')}</td>
    <td>${badge(q.difficulty || 'beginner', q.difficulty === 'advanced' ? 'red' : q.difficulty === 'intermediate' ? 'yellow' : 'green')}</td>
    <td>${esc(q.dataset_name || '—')}</td><td class="num">${fmtNum(q.marks)}</td>
    <td>${q.has_validation ? badge('Configured', 'green') : badge('Missing', 'red')}</td>
    <td class="actions"><button class="btn small secondary" onclick="editQuestion(${q.id})">Edit</button><button class="btn small danger" onclick="delQuestion(${q.id})">Delete</button></td>
  </tr>`).join('') || emptyRow(9, 'No questions match the current filters');
}

function questionPayload() {
  return {
    title: $('#q-title').value.trim(), instructions: $('#q-instr').value,
    questionType: $('#q-type').value, topicId: +$('#q-topic').value || null,
    subtopic: $('#q-sub').value.trim() || null, difficulty: $('#q-diff').value,
    datasetId: +$('#q-dataset').value || null, marks: +$('#q-marks').value || 10,
    timeLimitMin: +$('#q-time').value || null, hints: $('#q-hints').value,
    explanation: $('#q-expl').value, validation_config: $('#q-val').value,
  };
}

async function saveQuestion() {
  const payload = questionPayload();
  try { JSON.parse(payload.validation_config || '{}'); } catch { alert('Validation config must be valid JSON'); return; }
  try {
    if (QUESTION_EDIT_ID) await API(`/api/admin/questions/${QUESTION_EDIT_ID}`, { method: 'PUT', body: JSON.stringify(payload) });
    else await API('/api/admin/questions', { method: 'POST', body: JSON.stringify(payload) });
    await loadAll(); renderQuestions();
  } catch (e) { alert(e.message); }
}

function resetQuestionForm() {
  QUESTION_EDIT_ID = null;
  ['q-title','q-sub','q-hints','q-expl'].forEach(id => $('#' + id).value = '');
  $('#q-instr').value = ''; $('#q-val').value = VALIDATION_TEMPLATE; $('#q-marks').value = 10; $('#q-time').value = '';
  $('#q-type').value = 'mixed'; $('#q-diff').value = 'beginner'; $('#q-topic').value = ''; $('#q-dataset').value = '';
  $('#q-save').textContent = 'Create question'; $('#q-cancel-edit').classList.add('hidden'); $('#q-form-state').textContent = 'Create mode';
}

async function editQuestion(id) {
  const q = await API(`/api/admin/questions/${id}`);
  QUESTION_EDIT_ID = id;
  $('#q-title').value = q.title; $('#q-type').value = q.question_type; $('#q-diff').value = q.difficulty;
  $('#q-marks').value = q.marks; $('#q-topic').value = q.topic_id || ''; $('#q-sub').value = q.subtopic || '';
  $('#q-dataset').value = q.dataset_id || ''; $('#q-time').value = q.time_limit_min || '';
  $('#q-instr').value = q.instructions; $('#q-hints').value = q.hints || ''; $('#q-expl').value = q.explanation || '';
  $('#q-val').value = typeof q.validation_config === 'string' ? q.validation_config : JSON.stringify(q.validation_config || {}, null, 2);
  $('#q-save').textContent = 'Update question'; $('#q-cancel-edit').classList.remove('hidden'); $('#q-form-state').textContent = `Editing Q-${id}`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function delQuestion(id) {
  if (!confirm('Delete this question? It will also be removed from tests.')) return;
  await API(`/api/admin/questions/${id}`, { method: 'DELETE' });
  await loadAll(); renderQuestions();
}

// ---------------- Datasets ----------------
function renderDatasets() {
  const questionCount = id => QUESTIONS.filter(q => q.dataset_id === id).length;
  $('#tab-datasets').innerHTML = `
    <section class="panel mb-3" aria-labelledby="dataset-upload-title">
      <div class="panel-header"><div><div class="eyebrow">Workbook source</div><div class="panel-title mt-1" id="dataset-upload-title">Register dataset</div></div></div>
      <div class="panel-body">
        <div class="form-grid three">
          <div class="field"><label for="ds-name">Dataset name</label><input id="ds-name" class="input" type="text" placeholder="e.g., Sales 2024"></div>
          <div class="field"><label for="ds-file">Workbook file</label><input id="ds-file" class="input" type="file" accept=".xlsx,.xlsm"></div>
          <div class="field"><label>&nbsp;</label><button class="btn" id="ds-upload" type="button">Upload dataset</button></div>
        </div>
        <div id="ds-file-meta" class="muted mt-2"></div>
      </div>
    </section>
    <section aria-labelledby="datasets-title">
      <div class="section-title"><h2 id="datasets-title">Dataset registry</h2><span class="muted">${DATASETS.length} workbooks</span></div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>ID</th><th>Dataset</th><th>Workbook</th><th>Rows</th><th>Questions</th><th>Created</th><th class="right">Actions</th></tr></thead>
        <tbody>${DATASETS.map(d => `<tr>
          <td class="mono">DS-${String(d.id).padStart(3, '0')}</td>
          <td><div class="strong">${esc(d.name)}</div><div class="muted mono">${esc(d.original_name || d.filename)}</div></td>
          <td><span class="badge outline">.xlsx</span></td>
          <td class="num">${fmtNum(d.row_count)}</td>
          <td class="num">${questionCount(d.id)}</td>
          <td class="muted nowrap">${fmtDate(d.created_at)}</td>
          <td class="actions"><button class="btn small danger" onclick="delDataset(${d.id})">Delete</button></td>
        </tr>`).join('') || emptyRow(7, 'No datasets registered')}</tbody>
      </table></div>
    </section>`;
  $('#ds-file').addEventListener('change', e => {
    const f = e.target.files[0];
    $('#ds-file-meta').textContent = f ? `${f.name} · ${fmtBytes(f.size)}` : '';
  });
  $('#ds-upload').onclick = async () => {
    const f = $('#ds-file').files[0];
    if (!f) return alert('Choose a workbook first');
    const fd = new FormData(); fd.append('file', f); fd.append('name', $('#ds-name').value || f.name);
    const res = await fetch('/api/admin/datasets', { method: 'POST', body: fd, credentials: 'same-origin' });
    const data = await res.json();
    if (!res.ok) return alert(data.error);
    await loadAll(); renderDatasets();
  };
}
async function delDataset(id) {
  if (!confirm('Delete this dataset? Questions using it must be updated first.')) return;
  try { await API(`/api/admin/datasets/${id}`, { method: 'DELETE' }); await loadAll(); renderDatasets(); }
  catch (e) { alert(e.message); }
}

// ---------------- Tests ----------------
let TESTS_SUBMISSIONS = [];
async function renderTests() {
  TESTS_SUBMISSIONS = await API('/api/admin/submissions');
  const byTest = submissionsByTest(TESTS_SUBMISSIONS);
  const el = $('#tab-tests');
  el.innerHTML = `
    <section class="panel mb-3" aria-labelledby="test-form-title">
      <div class="panel-header"><div><div class="eyebrow">Assessment</div><div class="panel-title mt-1" id="test-form-title">Test record</div></div></div>
      <div class="panel-body">
        <div class="form-grid">
          <div class="field"><label for="t-title">Title</label><input id="t-title" class="input" type="text"></div>
          <div class="field"><label for="t-dur">Duration (min)</label><input id="t-dur" class="input" type="number" value="60" min="1"></div>
          <div class="field"><label for="t-pass">Passing %</label><input id="t-pass" class="input" type="number" value="60" min="0" max="100"></div>
          <div class="field"><label for="t-viol">Max violations</label><input id="t-viol" class="input" type="number" value="5" min="1"></div>
        </div>
        <div class="field mt-3"><label for="t-desc">Description</label><input id="t-desc" class="input" type="text"></div>
        <div class="btn-row mt-3"><button class="btn" id="t-save" type="button">Create test</button></div>
      </div>
    </section>
    <section aria-labelledby="tests-title">
      <div class="section-title"><h2 id="tests-title">Published assessment links</h2><span class="muted">${TESTS.length} tests</span></div>
      <div class="table-wrap">
        <div class="table-toolbar">
          <div class="field"><label for="test-filter-search" class="small">Search</label><input id="test-filter-search" class="input" type="search" placeholder="Test title"></div>
          <select id="test-filter-status" class="input" style="width:auto" aria-label="Filter by status"><option value="all">All statuses</option><option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option></select>
        </div>
        <table class="data-table">
          <thead><tr><th>ID</th><th>Test</th><th>Questions</th><th>Attempts</th><th>Avg score</th><th>Completion</th><th>Status</th><th>Created</th><th class="right">Actions</th></tr></thead>
          <tbody id="test-table-body"></tbody>
        </table>
      </div>
    </section>
    <div id="test-editor" class="mt-3"></div>`;
  $('#t-save').onclick = async () => {
    try {
      const r = await API('/api/admin/tests', { method: 'POST', body: JSON.stringify({
        title: $('#t-title').value, description: $('#t-desc').value, durationMin: +$('#t-dur').value,
        passingPct: +$('#t-pass').value, maxViolations: +$('#t-viol').value, questions: [],
      })});
      await loadAll(); await renderTests(); await editTest(r.id);
    } catch (e) { alert(e.message); }
  };
  $('#test-filter-search').addEventListener('input', e => { TEST_FILTERS.search = e.target.value; renderTestRows(byTest); });
  $('#test-filter-status').addEventListener('change', e => { TEST_FILTERS.status = e.target.value; renderTestRows(byTest); });
  renderTestRows(byTest);
}

function filteredTests(byTest) {
  return TESTS.filter(t => {
    const stats = testStats(t, byTest[t.id] || []);
    return (!TEST_FILTERS.search || t.title.toLowerCase().includes(TEST_FILTERS.search.toLowerCase()))
      && (TEST_FILTERS.status === 'all' || t.status === TEST_FILTERS.status);
  });
}

function renderTestRows(byTest) {
  const rows = filteredTests(byTest);
  $('#test-table-body').innerHTML = rows.map(t => {
    const stats = testStats(t, byTest[t.id] || []);
    return `<tr>
      <td class="mono">T-${String(t.id).padStart(3, '0')}</td>
      <td><div class="strong">${esc(t.title)}</div><div class="muted">${fmtNum(t.duration_min)} min · pass ${fmtNum(t.passing_pct)}%</div></td>
      <td class="num">${t.question_count || 0}</td><td class="num">${stats.attempts}</td>
      <td class="num">${stats.avg != null ? pct(stats.avg) : '—'}</td>
      <td class="num">${stats.completion != null ? pct(stats.completion) : '—'}</td>
      <td>${statusBadge(t.status)}</td><td class="muted nowrap">${fmtDate(t.created_at)}</td>
      <td class="actions"><button class="btn small secondary" onclick="copyLink(${t.id})">Copy link</button><button class="btn small" onclick="editTest(${t.id})">Edit</button><button class="btn small secondary" onclick="togglePublish(${t.id},'${t.status}')">${t.status === 'published' ? 'Unpublish' : 'Publish'}</button><button class="btn small danger" onclick="delTest(${t.id})">Delete</button></td>
    </tr>`;
  }).join('') || emptyRow(9, 'No tests match the current filters');
}

async function editTest(id) {
  const t = await API(`/api/admin/tests/${id}`);
  TEST_EDIT = t;
  $('#test-editor').innerHTML = `
    <section class="panel" aria-labelledby="test-edit-title">
      <div class="panel-header"><div><div class="eyebrow">Composition</div><div class="panel-title mt-1" id="test-edit-title">Edit ${esc(t.title)}</div></div><span class="badge ${t.status === 'published' ? 'green' : 'gray'}">${esc(t.status)}</span></div>
      <div class="panel-body">
        <div class="form-grid">
          <div class="field"><label for="et-title">Title</label><input id="et-title" class="input" value="${esc(t.title)}"></div>
          <div class="field"><label for="et-dur">Duration</label><input id="et-dur" class="input" type="number" value="${t.duration_min}"></div>
          <div class="field"><label for="et-pass">Passing %</label><input id="et-pass" class="input" type="number" value="${t.passing_pct}"></div>
          <div class="field"><label for="et-viol">Max violations</label><input id="et-viol" class="input" type="number" value="${t.max_violations}"></div>
        </div>
        <div class="table-wrap mt-3"><table class="data-table">
          <thead><tr><th>Order</th><th>Include</th><th>ID</th><th>Question</th><th>Topic</th><th>Base marks</th><th>Override marks</th></tr></thead>
          <tbody>${QUESTIONS.map(qi => {
            const existing = t.questions.find(x => x.id === qi.id);
            return `<tr data-qid="${qi.id}">
              <td><input class="input ord" type="number" value="${existing ? existing.order_index : 999}" style="width:72px"></td>
              <td><input class="inc" type="checkbox" ${existing ? 'checked' : ''} aria-label="Include question ${qi.id}"></td>
              <td class="mono">Q-${String(qi.id).padStart(3, '0')}</td><td>${esc(qi.title)}</td><td>${esc(qi.topic_name || '—')}</td><td class="num">${fmtNum(qi.marks)}</td>
              <td><input class="input mk" type="number" value="${existing?.override_marks ?? qi.marks}" style="width:82px"></td></tr>`;
          }).join('') || emptyRow(7, 'No questions available')}</tbody>
        </table></div>
        <div class="btn-row mt-3">
          <button class="btn" id="et-save" type="button">Save test</button>
          <button class="btn secondary" id="et-copy" type="button">Copy student link</button>
          <button class="btn ghost" id="et-close" type="button">Close</button>
        </div>
      </div>
    </section>`;
  $('#et-save').onclick = async () => {
    const questions = $$('#test-editor .inc:checked').map(cb => {
      const tr = cb.closest('tr');
      return { questionId: +tr.dataset.qid, order: +tr.querySelector('.ord').value, marks: +tr.querySelector('.mk').value };
    }).sort((a, b) => a.order - b.order).map(x => ({ questionId: x.questionId, marks: x.marks }));
    try {
      await API(`/api/admin/tests/${t.id}`, { method: 'PUT', body: JSON.stringify({
        title: $('#et-title').value, durationMin: +$('#et-dur').value, passingPct: +$('#et-pass').value,
        maxViolations: +$('#et-viol').value, questions,
      })});
      await loadAll(); await renderTests();
    } catch (e) { alert(e.message); }
  };
  $('#et-copy').onclick = () => copyLink(t.id);
  $('#et-close').onclick = () => { $('#test-editor').innerHTML = ''; };
  $('#test-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function copyLink(id) {
  const t = TESTS.find(x => x.id === id) || await API(`/api/admin/tests/${id}`);
  const url = `${location.origin}/student.html?token=${t.token}`;
  await navigator.clipboard.writeText(url).catch(() => prompt('Copy link:', url));
}
async function togglePublish(id, status) {
  await API(`/api/admin/tests/${id}/publish`, { method: 'POST', body: JSON.stringify({ publish: status !== 'published' }) });
  await loadAll(); renderTests();
}
async function delTest(id) {
  if (!confirm('Delete this test and its question assignments?')) return;
  await API(`/api/admin/tests/${id}`, { method: 'DELETE' }); await loadAll(); renderTests();
}

// ---------------- Submissions ----------------
async function renderSubmissions() {
  SUBMISSIONS_CACHE = await API('/api/admin/submissions');
  const tests = [{ id: 'all', title: 'All tests' }, ...TESTS.map(t => ({ id: t.id, title: t.title }))];
  $('#tab-submissions').innerHTML = `
    <section aria-labelledby="submissions-title">
      <div class="section-title"><h2 id="submissions-title">Attempts and submissions</h2><span class="muted">${SUBMISSIONS_CACHE.length} records</span></div>
      <div class="table-wrap">
        <div class="table-toolbar">
          <div class="field"><label for="sub-filter-search" class="small">Search</label><input id="sub-filter-search" class="input" type="search" placeholder="Student, test, attempt ID"></div>
          <div class="btn-row">
            <select id="sub-filter-test" class="input" style="width:auto" aria-label="Filter by test">${tests.map(t => `<option value="${t.id}">${esc(t.title)}</option>`).join('')}</select>
            <select id="sub-filter-status" class="input" style="width:auto" aria-label="Filter by status"><option value="all">All statuses</option>${['active','submitted','abandoned','expired','terminated'].map(s => `<option>${s}</option>`).join('')}</select>
          </div>
        </div>
        <table class="data-table">
          <thead><tr><th>ID</th><th>Test</th><th>Candidate</th><th>Status</th><th>Score</th><th>Violations</th><th>Started</th><th class="right">Actions</th></tr></thead>
          <tbody id="sub-table-body"></tbody>
        </table>
      </div>
    </section>`;
  $('#sub-filter-search').addEventListener('input', e => { SUB_FILTERS.search = e.target.value; renderSubRows(); });
  $('#sub-filter-test').addEventListener('change', e => { SUB_FILTERS.test = e.target.value; renderSubRows(); });
  $('#sub-filter-status').addEventListener('change', e => { SUB_FILTERS.status = e.target.value; renderSubRows(); });
  renderSubRows();
}

function renderSubRows() {
  const f = SUB_FILTERS;
  const rows = SUBMISSIONS_CACHE.filter(a => {
    const hay = `${a.id} ${a.test_title || ''} ${a.student_name || ''}`.toLowerCase();
    return (!f.search || hay.includes(f.search.toLowerCase()))
      && (f.test === 'all' || String(a.test_id) === f.test)
      && (f.status === 'all' || a.status === f.status);
  });
  $('#sub-table-body').innerHTML = rows.map(a => `<tr>
    <td class="mono">#${a.id}</td><td>${esc(a.test_title)}</td><td>${esc(a.student_name || '—')}</td>
    <td>${statusBadge(a.status)}</td>
    <td class="num">${a.score != null && a.max_score ? `${fmtNum(a.score)} / ${fmtNum(a.max_score)}` : '—'}</td>
    <td class="num">${a.violations || 0}</td><td class="muted nowrap">${fmtDate(a.started_at)}</td>
    <td class="actions"><button class="btn small" onclick="viewSubmission(${a.id})">Inspect</button></td>
  </tr>`).join('') || emptyRow(8, 'No attempts match the current filters');
}

async function viewSubmission(id) {
  const d = await API(`/api/admin/submissions/${id}`);
  CURRENT_SUBMISSION = d;
  const a = d.attempt;
  const pctValue = a.score != null && a.max_score ? a.score / a.max_score * 100 : null;
  showModal(`
    <div class="modal-head" style="padding:0 0 14px;border:0">
      <div><div class="eyebrow">Attempt inspection</div><h2 class="mt-1">#${a.id} · ${esc(a.test_title)}</h2></div>
      <button class="modal-close" onclick="$('#modal-root').innerHTML=''" aria-label="Close">×</button>
    </div>
    <div class="grid-3 mb-3">
      <div class="result-metric"><span>Candidate</span><strong>${esc(a.student_name || '—')}</strong></div>
      <div class="result-metric"><span>Status</span><strong>${statusBadge(a.status)}</strong></div>
      <div class="result-metric"><span>Score</span><strong>${a.score != null ? `${fmtNum(a.score)} / ${fmtNum(a.max_score)}${pctValue != null ? ` · ${pctValue.toFixed(1)}%` : ''}` : '—'}</strong></div>
      <div class="result-metric"><span>Violations</span><strong>${a.violations || 0}</strong></div>
      <div class="result-metric"><span>Started</span><strong>${fmtDate(a.started_at)}</strong></div>
      <div class="result-metric"><span>Ended</span><strong>${fmtDate(a.ended_at)}</strong></div>
    </div>
    <div class="section-title"><h2>Question evidence</h2><span class="muted">${d.questions.length} uploaded</span></div>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Q</th><th>Question</th><th>Topic</th><th>Score</th><th>Checks</th><th class="right">Detail</th></tr></thead>
      <tbody>${d.questions.map(q => {
        let vr = null; try { vr = q.validation_result ? JSON.parse(q.validation_result) : null; } catch {}
        const checks = vr?.checks || [];
        return `<tr><td class="mono">Q-${String(q.question_id).padStart(3, '0')}</td><td>${esc(q.title)}</td><td>${esc(q.topic_name || '—')}</td>
          <td class="num">${q.score != null ? fmtNum(q.score) : '—'}</td><td class="num">${checks.length || '—'}</td>
          <td class="actions"><button class="btn small secondary" onclick="viewChecks(${a.id},${q.question_id})">Checks</button></td></tr>`;
      }).join('') || emptyRow(6, 'No uploaded workbooks recorded')}</tbody>
    </table></div>
    <div class="section-title"><h2>Monitoring events</h2><span class="muted">${d.events.length} events</span></div>
    <div class="inset" style="max-height:260px;overflow:auto">
      ${d.events.map(e => `<div class="check-row ${e.kind === 'violation' ? 'fail' : e.kind === 'phone' ? 'pass' : 'skip'}" style="border-bottom:1px solid var(--line)"><span class="check-icon">${e.kind === 'violation' ? '!' : e.kind === 'phone' ? '✓' : '–'}</span><div><div class="check-name mono">${esc(e.kind)}</div><span class="check-detail">${esc(e.detail || '')}</span></div><span class="check-state">${fmtDate(e.created_at)}</span></div>`).join('') || '<p class="muted" style="padding:14px">No monitoring events recorded.</p>'}
    </div>`, true);
}

function viewChecks(attemptId, qid) {
  const d = CURRENT_SUBMISSION;
  if (!d || d.attempt.id !== attemptId) return;
  const q = d.questions.find(x => x.question_id === qid);
  if (!q) return;
  let vr = null; try { vr = q.validation_result ? JSON.parse(q.validation_result) : null; } catch {}
  const checks = vr?.checks || [];
  const pass = checks.filter(c => c.status === 'pass').length;
  const fail = checks.filter(c => c.status === 'fail').length;
  const skip = checks.filter(c => c.status === 'skip').length;
  showModal(`
    <div class="modal-head" style="padding:0 0 14px;border:0">
      <div><div class="eyebrow">Validation evidence</div><h2 class="mt-1">Q-${String(qid).padStart(3, '0')} · ${esc(q.title)}</h2></div>
      <button class="modal-close" onclick="viewSubmission(${attemptId})" aria-label="Back to attempt">×</button>
    </div>
    <div class="validation-score mb-3"><strong>${fmtNum(q.score ?? 0)}</strong><span>marks · ${pass} passed · ${fail} failed · ${skip} skipped</span></div>
    ${vr?.error ? `<div class="field-error mb-2">${esc(vr.error)}</div>` : ''}
    <div class="check-list">${checks.map(c => `
      <div class="check-row ${c.status === 'pass' ? 'pass' : c.status === 'fail' ? 'fail' : 'skip'}">
        <span class="check-icon">${checkIcon(c.status)}</span>
        <div><div class="check-name">${esc(c.name || 'Validation check')}</div>${checkDetail(c) ? `<span class="check-detail">${checkDetail(c)}</span>` : ''}</div>
        <span class="check-state">${checkStatusLabel(c.status)}</span>
      </div>`).join('') || '<p class="muted">No detailed checks recorded.</p>'}</div>
    <div class="btn-row mt-3"><button class="btn secondary" onclick="viewSubmission(${attemptId})">Back to attempt</button></div>`, true);
}

// ---------------- Analytics ----------------
async function renderAnalytics() {
  const [a, rows] = await Promise.all([API('/api/admin/analytics'), API('/api/admin/submissions')]);
  SUBMISSIONS_CACHE = rows;
  const finished = rows.filter(isFinished);
  const submitted = rows.filter(r => r.status === 'submitted');
  const completion = finished.length ? submitted.length / finished.length * 100 : 0;
  const violations = rows.reduce((s, r) => s + (r.violations || 0), 0);
  const buckets = [
    ['0–49', r => r >= 0 && r < 50], ['50–59', r => r >= 50 && r < 60], ['60–69', r => r >= 60 && r < 70],
    ['70–79', r => r >= 70 && r < 80], ['80–89', r => r >= 80 && r < 90], ['90–100', r => r >= 90 && r <= 100],
  ].map(([label, fn]) => ({ label, count: rows.filter(r => { const p = attemptScorePct(r); return p != null && fn(p); }).length }));
  const maxBucket = Math.max(1, ...buckets.map(b => b.count));
  const topicRows = (a.topicPerformance || []).map(t => ({ ...t, rate: t.checks_total ? t.full_pass / t.checks_total * 100 : 0 }));
  const maxTopic = Math.max(1, ...topicRows.map(t => t.rate));
  const mistakes = a.commonMistakes || [];
  const maxMistake = Math.max(1, ...mistakes.map(m => m.count));
  const questionRows = (a.questionStats || []).slice(0, 12);
  const maxAttempts = Math.max(1, ...questionRows.map(q => q.attempts || 0));

  $('#tab-analytics').innerHTML = `
    <div class="kpi-strip mb-3">
      ${kpi('Average score', pct(a.averageScore || 0), `Highest ${pct(a.highestScore || 0)}`)}
      ${kpi('Completion', pct(completion), `${submitted.length}/${finished.length || 0} finished`)}
      ${kpi('Attempts', fmtNum(rows.length), `${rows.filter(r => r.status === 'active').length} active`)}
      ${kpi('Violations', fmtNum(violations), 'Across all attempts')}
    </div>
    <div class="analytics-grid">
      <section class="panel" aria-labelledby="analytics-score">
        <div class="panel-header"><div class="panel-title" id="analytics-score">Score distribution</div><span class="muted">Percentage bands</span></div>
        <div class="chart-list">${buckets.map(b => chartRow(b.label, b.count, maxBucket)).join('') || '<p class="muted" style="padding:16px">No scored attempts yet.</p>'}</div>
      </section>
      <section class="panel" aria-labelledby="analytics-fail">
        <div class="panel-header"><div class="panel-title" id="analytics-fail">Failure signals</div><span class="muted">Validation checks</span></div>
        <div class="mistake-list">${mistakes.slice(0, 10).map(m => `<div class="mistake-row"><span class="mistake-name" title="${esc(m.check)}">${esc(m.check)}</span><span class="mistake-count">${m.count}</span></div>`).join('') || '<p class="muted" style="padding:16px">No failures recorded yet.</p>'}</div>
      </section>
    </div>
    <div class="section-title"><h2>Topic performance</h2><span class="muted">Full-pass rate by topic</span></div>
    <div class="panel"><div class="chart-list">${topicRows.map(t => chartRow(t.topic || 'Uncategorized', t.rate, maxTopic, t.rate < 60 ? 'danger' : t.rate < 80 ? 'warn' : '', `${pct(t.rate)} · ${t.full_pass}/${t.checks_total}`)).join('') || '<p class="muted" style="padding:16px">No topic data yet.</p>'}</div></div>
    <div class="section-title"><h2>Most attempted questions</h2><span class="muted">Top 12 by upload volume</span></div>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Question</th><th>Topic</th><th>Attempts</th><th>Avg score</th><th>Volume</th></tr></thead>
      <tbody>${questionRows.map(q => `<tr><td><div class="strong">${esc(q.title)}</div><div class="muted mono">Q-${String(q.id).padStart(3, '0')}</div></td><td>${esc(q.topic || '—')}</td><td class="num">${q.attempts || 0}</td><td class="num">${q.avg_ratio != null ? pct(q.avg_ratio * 100) : '—'}</td><td style="min-width:160px"><div class="chart-track"><span style="width:${q.attempts ? q.attempts / maxAttempts * 100 : 0}%"></span></div></td></tr>`).join('') || emptyRow(5, 'No question attempts yet')}</tbody>
    </table></div>`;
}

// ---------------- Users ----------------
function renderUsers() {
  $('#tab-users').innerHTML = `
    <section class="panel" style="max-width:720px" aria-labelledby="users-title">
      <div class="panel-header"><div><div class="eyebrow">Access</div><div class="panel-title mt-1" id="users-title">Create user</div></div></div>
      <div class="panel-body">
        <div class="form-grid two">
          <div class="field"><label for="u-name">Username</label><input id="u-name" class="input" type="text" autocomplete="off"></div>
          <div class="field"><label for="u-pass">Password</label><input id="u-pass" class="input" type="password" autocomplete="new-password"></div>
          <div class="field"><label for="u-role">Role</label><select id="u-role" class="input"><option value="student">student</option><option value="admin">admin</option></select></div>
          <div class="field"><label for="u-disp">Display name</label><input id="u-disp" class="input" type="text"></div>
        </div>
        <div class="btn-row mt-3"><button class="btn" id="u-save" type="button">Create user</button><span id="u-msg" class="status-line"></span></div>
        <p class="field-hint mt-2">Student assessment access is token-based; user accounts are primarily for administrative roles.</p>
      </div>
    </section>`;
  $('#u-save').onclick = async () => {
    const msg = $('#u-msg');
    try {
      await API('/api/auth/users', { method: 'POST', body: JSON.stringify({
        username: $('#u-name').value, password: $('#u-pass').value, role: $('#u-role').value, displayName: $('#u-disp').value })});
      msg.textContent = 'User created'; msg.className = 'status-line ok';
      ['u-name','u-pass','u-disp'].forEach(id => $('#' + id).value = '');
    } catch (e) { msg.textContent = e.message; msg.className = 'status-line danger'; }
  };
}

// ---------------- auth ----------------
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    ME = await API('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: $('#login-user').value, password: $('#login-pass').value }) });
    if (ME.role !== 'admin') { await API('/api/auth/logout', { method: 'POST' }); $('#login-err').textContent = 'This account is not an admin'; return; }
    $('#login-err').textContent = '';
    showAdmin();
  } catch (err) { $('#login-err').textContent = err.message; }
});
$('#logout-btn').onclick = async () => { await API('/api/auth/logout', { method: 'POST' }); location.reload(); };
init();
