/* global API, $, $$, esc, badge, fmtBytes, fmtDate, fmtNum, pct, statusBadge, checkIcon, checkStatusLabel */
const params = new URLSearchParams(location.search);
const TEST_TOKEN = params.get('token');
let ATTEMPT = null, QUESTIONS = [], CURRENT = 0, TIMER = null, HEARTBEAT = null;
let phonePaired = false, phoneLive = false, ended = false, pairPolling = false;
let flags = new Set();
let selectedFiles = new Map();
let results = new Map();
let uploading = false;
let monitor = { visible: true, focused: true, fullscreen: false };
let violations = 0, maxViolations = 0;

// ---------- monitoring / heartbeat ----------
let lastVisible = !document.hidden, lastFocused = document.hasFocus(), lastFs = !!document.fullscreenElement;

function currentMonitorState() {
  return {
    visible: !document.hidden,
    focused: document.hasFocus(),
    fullscreen: !!document.fullscreenElement,
    phoneAlive: phonePaired && phoneLive,
  };
}

function updateViolationsUI() {
  const el = $('#viol');
  if (!el) return;
  el.textContent = `${violations} / ${maxViolations || '—'}`;
  el.className = 'violation-count' + (violations >= Math.max(1, (maxViolations || 5) - 1) ? ' danger' : violations > 0 ? ' strong' : '');
}

function updateMonitorUI() {
  const chip = $('#monitor-chip');
  const text = $('#monitor-text');
  if (!chip || !text) return;
  let label, kind;
  if (!monitor.visible) { label = 'Tab hidden'; kind = 'danger'; }
  else if (!monitor.focused) { label = 'Window unfocused'; kind = 'warn'; }
  else if (!phonePaired) { label = 'Phone pending'; kind = 'warn'; }
  else if (!phoneLive) { label = 'Phone disconnected'; kind = 'warn'; }
  else if (monitor.fullscreen) { label = 'Monitoring active · fullscreen'; kind = 'ok'; }
  else { label = 'Monitoring active'; kind = 'ok'; }
  chip.className = `monitor-chip ${kind}`;
  text.textContent = label;
}

function sendHeartbeat() {
  if (!ATTEMPT || ended) return;
  const state = currentMonitorState();
  API(`/api/attempt/${ATTEMPT.token}/heartbeat`, { method: 'POST', body: JSON.stringify(state) }).then(r => {
    if (r.status && r.status !== 'active') { finishAttempt(r.status); return; }
    violations = r.violations ?? violations;
    maxViolations = r.maxViolations ?? maxViolations;
    updateViolationsUI();
  }).catch(() => {});
}

function trackState() {
  const v = !document.hidden, f = document.hasFocus(), fs = !!document.fullscreenElement;
  monitor = { visible: v, focused: f, fullscreen: fs };
  updateMonitorUI();
  if (v !== lastVisible || f !== lastFocused || fs !== lastFs) sendHeartbeat();
  lastVisible = v; lastFocused = f; lastFs = fs;
}

document.addEventListener('visibilitychange', trackState);
window.addEventListener('blur', trackState);
window.addEventListener('focus', trackState);
document.addEventListener('fullscreenchange', trackState);
window.addEventListener('beforeunload', () => {
  if (!ATTEMPT || ended) return;
  const state = currentMonitorState();
  const blob = new Blob([JSON.stringify(state)], { type: 'application/json' });
  navigator.sendBeacon?.(`/api/attempt/${ATTEMPT.token}/heartbeat`, blob);
});

// ---------- boot / attempt ----------
async function boot() {
  if (!TEST_TOKEN) {
    document.body.innerHTML = `<main class="container narrow"><section class="surface"><div class="card"><span class="badge red">Missing token</span><h1 class="page-title mt-2">Assessment link required</h1><p class="page-subtitle mt-1">Open the student link provided by your instructor.</p></div></section></main>`;
    return;
  }
  const data = await API(`/api/test/${TEST_TOKEN}`);
  QUESTIONS = data.questions || [];
  $('#t-code').textContent = `Token ${TEST_TOKEN.slice(0, 10).toUpperCase()}`;
  $('#t-desc').textContent = `${QUESTIONS.length} questions · ${data.test.duration_min} minutes · pass at ${data.test.passing_pct}%`;
  $('#landing').classList.remove('hidden');
  $('#start-btn').onclick = startAttempt;
}

async function startAttempt() {
  const name = $('#stu-name').value.trim() || 'Student';
  const r = await API(`/api/test/${TEST_TOKEN}/start`, { method: 'POST', body: JSON.stringify({ studentName: name }) });
  ATTEMPT = { token: r.attemptToken };
  await loadAttempt();
  $('#landing').classList.add('hidden');
  $('#test-view').classList.remove('hidden');
  $('#exam-status').classList.remove('hidden');
  $('#side-test').textContent = ATTEMPT.info.test.title;
  $('#side-pass').textContent = `${ATTEMPT.info.attempt.passingPct}%`;
  $('#side-count').textContent = QUESTIONS.length;
  maxViolations = ATTEMPT.info.attempt.maxViolations || 0;
  violations = ATTEMPT.info.attempt.violations || 0;
  updateViolationsUI();

  const qr = await API(`/api/attempt/${ATTEMPT.token}/qr`);
  $('#qr-img').src = qr.dataUrl;
  pollPairing();
  startTimer();
  HEARTBEAT = setInterval(() => { sendHeartbeat(); checkPhone(); }, 10000);
  sendHeartbeat();
  updateMonitorUI();
}

async function loadAttempt() {
  const d = await API(`/api/attempt/${ATTEMPT.token}`);
  ATTEMPT.info = d;
  QUESTIONS = d.questions || [];
  $('#side-student').textContent = d.attempt.studentName || 'Student';
  $('#side-test').textContent = d.test.title;
  $('#side-pass').textContent = `${d.attempt.passingPct}%`;
  $('#side-count').textContent = QUESTIONS.length;
  violations = d.attempt.violations || 0;
  maxViolations = d.attempt.maxViolations || 0;
  updateViolationsUI();
}

function markPhonePaired() {
  if (phonePaired) return;
  phonePaired = true;
  phoneLive = true;
  $('#pair-status').textContent = 'Phone connected';
  $('#pair-status').className = 'status-line ok';
  $('#pair-step-1').classList.add('done');
  $('#pair-step-2').classList.add('done');
  $('#paired-btn').disabled = false;
  updateMonitorUI();
}

async function pollPairing() {
  if (pairPolling || ended) return;
  pairPolling = true;
  while (!phonePaired && !ended && ATTEMPT) {
    try {
      const d = await API(`/api/attempt/${ATTEMPT.token}`);
      if (d.attempt.phoneLastSeen) { markPhonePaired(); break; }
      $('#pair-status').textContent = 'Waiting for phone…';
      $('#pair-status').className = 'status-line warn';
    } catch { break; }
    await new Promise(r => setTimeout(r, 3000));
  }
  pairPolling = false;
}

async function checkPhone() {
  if (!ATTEMPT || ended) return;
  try {
    const d = await API(`/api/attempt/${ATTEMPT.token}`);
    const seen = d.attempt.phoneLastSeen ? new Date(String(d.attempt.phoneLastSeen).replace(' ', 'T') + 'Z').getTime() : 0;
    phoneLive = !!seen && Date.now() - seen < 50000;
    if (d.attempt.phoneLastSeen) markPhonePaired();
    updateMonitorUI();
  } catch {}
}

$('#paired-btn').onclick = () => {
  $('#exam').classList.remove('hidden');
  $('#pair-card').classList.add('hidden');
  $('#pair-step-3').classList.add('done');
  renderNav();
  showQuestion(0);
};

// ---------- timer ----------
function startTimer() {
  const started = new Date(ATTEMPT.info.attempt.startedAt.replace(' ', 'T') + 'Z').getTime();
  const end = started + ATTEMPT.info.attempt.durationMin * 60000;
  const tick = () => {
    const left = Math.max(0, end - Date.now());
    const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
    $('#timer').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    $('#timer').className = 'timer' + (left < 60000 ? ' critical' : left < 300000 ? ' low' : '');
    $('#timer-label').textContent = left < 60000 ? 'Final minute' : left < 300000 ? 'Time critical' : 'Time remaining';
    if (left <= 0) { clearInterval(TIMER); submitAll(true); }
  };
  tick();
  TIMER = setInterval(tick, 1000);
}

// ---------- question navigation ----------
function questionState(q) {
  if (!q.done) return flags.has(q.id) ? 'flagged' : 'pending';
  const score = Number(q.score ?? 0);
  return score < Number(q.marks ?? 0) ? 'failed' : 'done';
}

function renderNav() {
  const done = QUESTIONS.filter(q => q.done).length;
  const pctDone = QUESTIONS.length ? Math.round(done / QUESTIONS.length * 100) : 0;
  $('#qnav').innerHTML = QUESTIONS.map((q, i) => {
    const state = questionState(q);
    const label = `Question ${i + 1}, ${state}`;
    return `<button type="button" class="qnav-button ${state === 'done' ? 'done' : ''} ${state === 'failed' ? 'failed' : ''} ${state === 'flagged' ? 'flagged' : ''} ${i === CURRENT ? 'current' : ''}" data-index="${i}" aria-label="${esc(label)}" aria-current="${i === CURRENT ? 'true' : 'false'}">${i + 1}</button>`;
  }).join('');
  $('#prog').style.width = pctDone + '%';
  $('#prog-bar').setAttribute('aria-valuenow', pctDone);
  $('#prog-label').textContent = `${done} / ${QUESTIONS.length} complete`;
  updateSideStats();
}

function updateSideStats() {
  const done = QUESTIONS.filter(q => q.done).length;
  const earned = QUESTIONS.reduce((s, q) => s + (q.done ? Number(q.score || 0) : 0), 0);
  const total = QUESTIONS.reduce((s, q) => s + Number(q.marks || 0), 0);
  const el = $('#side-stats');
  if (el) el.innerHTML = `<div class="mini-stat"><span>Completed</span><strong>${done}/${QUESTIONS.length}</strong></div><div class="mini-stat"><span>Marks earned</span><strong>${fmtNum(earned)} / ${fmtNum(total)}</strong></div>`;
}

function showQuestion(i) {
  if (!QUESTIONS.length) return;
  CURRENT = Math.max(0, Math.min(i, QUESTIONS.length - 1));
  const q = QUESTIONS[CURRENT];
  const idx = CURRENT + 1;
  const state = questionState(q);
  const result = results.get(q.id);
  const selected = selectedFiles.get(q.id);

  $('#q-body').innerHTML = `
    <div class="question-top">
      <div>
        <div class="question-kicker">
          <span class="badge outline mono">Q${String(idx).padStart(2, '0')} / ${String(QUESTIONS.length).padStart(2, '0')}</span>
          <span class="badge blue">${esc(q.question_type || 'task')}</span>
          <span class="badge ${q.difficulty === 'advanced' ? 'red' : q.difficulty === 'intermediate' ? 'yellow' : 'green'}">${esc(q.difficulty || 'beginner')}</span>
          ${state === 'failed' ? '<span class="badge red">Needs review</span>' : ''}
          ${state === 'flagged' ? '<span class="badge yellow">Flagged</span>' : ''}
        </div>
        <h1 class="question-title">${esc(q.title)}</h1>
      </div>
      <div class="question-marks"><strong>${fmtNum(q.marks)}</strong><span>marks</span></div>
    </div>
    <div class="question-body">
      <section class="task-panel" aria-labelledby="task-label">
        <div class="panel-label" id="task-label">Task</div>
        <div class="panel-body">
          <div class="instructions">${esc(q.instructions)}</div>
          ${q.hints ? `<div class="hint-box mt-2"><strong>Hint</strong><span>${esc(q.hints)}</span></div>` : ''}
          ${q.done && q.explanation ? `<details class="mt-2"><summary class="muted" style="cursor:pointer">Explanation</summary><p class="instructions mt-1">${esc(q.explanation)}</p></details>` : ''}
        </div>
      </section>

      ${q.dataset_id ? `
      <section class="dataset-panel" aria-labelledby="dataset-label">
        <div class="panel-label" id="dataset-label">Workbook dataset</div>
        <div class="dataset-grid">
          <div><span>Dataset</span><strong>${esc(q.dataset_name || 'Attached workbook')}</strong></div>
          <div><span>Reference</span><strong class="mono">DS-${String(q.dataset_id).padStart(3, '0')}</strong></div>
          <div><span>Format</span><strong>.xlsx workbook</strong></div>
          <div><span>Delivery</span><strong>Authenticated download</strong></div>
        </div>
        <div class="panel-body" style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap">
          <span class="muted">Download the source workbook before starting this task.</span>
          <a class="btn secondary small" href="/api/dataset/${q.dataset_id}" download>Download dataset</a>
        </div>
      </section>` : ''}

      <section class="upload-panel" aria-labelledby="upload-label">
        <div class="panel-label" id="upload-label">Workbook submission</div>
        <div class="upload-shell">
          <label class="upload-drop" id="upload-drop" for="qfile">
            <div class="upload-icon" aria-hidden="true">XL</div>
            <div class="upload-copy">
              <strong id="upload-title">${selected ? esc(selected.name) : 'Select completed workbook'}</strong>
              <span id="upload-subtitle">${selected ? `${fmtBytes(selected.size)} · ready to validate` : 'Only .xlsx files accepted · max 15 MB'}</span>
            </div>
            <div class="upload-actions">
              <span class="file-chip" id="file-chip" ${selected ? '' : 'hidden'}><span class="file-name">${selected ? esc(selected.name) : ''}</span><span class="file-size">${selected ? fmtBytes(selected.size) : ''}</span></span>
              <span class="badge ${q.done ? 'green' : 'gray'}">${q.done ? 'Submitted' : 'Pending'}</span>
            </div>
            <input id="qfile" class="upload-input" type="file" accept=".xlsx" aria-label="Choose completed Excel workbook">
          </label>
          <div class="progress-track mt-2" id="upload-progress-wrap" ${uploading ? '' : 'hidden'}><span id="upload-progress"></span></div>
          <div class="pipeline-steps mt-2" id="pipeline-steps" aria-label="Upload pipeline">
            <div class="pipeline-step" data-step="select">Workbook selected</div>
            <div class="pipeline-step" data-step="upload">Uploading</div>
            <div class="pipeline-step" data-step="validate">Validating checks</div>
          </div>
          <div class="btn-row mt-2">
            <button class="btn" id="upload-btn" type="button" ${selected && !uploading ? '' : 'disabled'}>Validate &amp; submit answer</button>
            ${selected ? '<button class="btn ghost small" id="clear-file" type="button">Clear</button>' : ''}
            ${q.done ? `<span class="status-line ok">Saved score ${fmtNum(q.score)} / ${fmtNum(q.marks)}</span>` : ''}
          </div>
          <div id="upload-status" class="mt-2">${result ? renderValidationReport(result, q) : ''}</div>
        </div>
      </section>
    </div>`;

  $('#qfile').addEventListener('change', e => {
    const f = e.target.files[0];
    if (f) selectFile(q, f);
  });
  $('#upload-drop').addEventListener('dragover', e => { e.preventDefault(); $('#upload-drop').style.borderColor = 'var(--accent)'; });
  $('#upload-drop').addEventListener('dragleave', () => { $('#upload-drop').style.borderColor = ''; });
  $('#upload-drop').addEventListener('drop', e => {
    e.preventDefault();
    $('#upload-drop').style.borderColor = '';
    const f = e.dataTransfer.files[0];
    if (f) selectFile(q, f);
  });
  $('#upload-btn').onclick = () => uploadFile(q);
  const clear = $('#clear-file');
  if (clear) clear.onclick = () => { selectedFiles.delete(q.id); showQuestion(CURRENT); };
  if (selected) setPipeline({ select: 'done' });

  renderNav();
  renderFlagButton();
  $('#prev-q').disabled = CURRENT === 0;
  $('#next-q').disabled = CURRENT === QUESTIONS.length - 1;
  $('#prev-q').onclick = () => showQuestion(CURRENT - 1);
  $('#next-q').onclick = () => showQuestion(CURRENT + 1);
}
window.showQuestion = showQuestion;

function selectFile(q, file) {
  if (!/\.xlsx$/i.test(file.name)) { alert('Only .xlsx files are accepted'); return; }
  selectedFiles.set(q.id, file);
  showQuestion(CURRENT);
}

function setPipeline(state) {
  const steps = { select: 'pending', upload: 'pending', validate: 'pending', ...state };
  $$('#pipeline-steps .pipeline-step').forEach(step => {
    const key = step.dataset.step;
    step.className = 'pipeline-step ' + (steps[key] === 'done' ? 'done' : steps[key] === 'active' ? 'active' : steps[key] === 'failed' ? 'failed' : '');
  });
}

function updateUploadProgress(percent) {
  $('#upload-progress').style.width = Math.max(0, Math.min(100, percent)) + '%';
}

async function uploadFile(q) {
  const f = selectedFiles.get(q.id) || $('#qfile')?.files?.[0];
  if (!f) return;
  if (!/\.xlsx$/i.test(f.name)) { alert('Only .xlsx files are accepted'); return; }
  if (uploading) return;
  uploading = true;
  setPipeline({ select: 'done', upload: 'active' });
  $('#upload-progress-wrap').hidden = false;
  $('#upload-btn').disabled = true;
  $('#upload-status').innerHTML = '<span class="status-line info">Uploading workbook…</span>';
  updateUploadProgress(0);

  const fd = new FormData();
  fd.append('file', f);
  const xhr = new XMLHttpRequest();
  xhr.open('POST', `/api/attempt/${ATTEMPT.token}/questions/${q.id}/upload`);
  xhr.upload.onprogress = e => {
    if (e.lengthComputable) {
      const pctUp = e.loaded / e.total * 100;
      updateUploadProgress(pctUp);
      if (pctUp >= 100) {
        setPipeline({ select: 'done', upload: 'done', validate: 'active' });
        $('#upload-status').innerHTML = '<span class="status-line info">Workbook received — validating checks…</span>';
      } else {
        $('#upload-status').innerHTML = `<span class="status-line info">Uploading ${Math.round(pctUp)}%</span>`;
      }
    }
  };
  xhr.onload = () => {
    let data = {};
    try { data = JSON.parse(xhr.responseText || '{}'); } catch {}
    if (xhr.status < 200 || xhr.status >= 300) {
      setPipeline({ select: 'done', upload: 'failed', validate: 'failed' });
      $('#upload-status').innerHTML = `<div class="validation-report"><div class="validation-head"><div><span class="badge red">Upload failed</span><p class="muted mt-1">${esc(data.error || `HTTP ${xhr.status}`)}</p></div></div></div>`;
      uploading = false;
      renderNav();
      return;
    }
    setPipeline({ select: 'done', upload: 'done', validate: 'active' });
    $('#upload-status').innerHTML = '<span class="status-line info">Validating workbook checks…</span>';
    // The server validates synchronously before responding; this state is shown while the request completes.
    handleUploadResult(q, data, f);
  };
  xhr.onerror = () => {
    setPipeline({ select: 'done', upload: 'failed', validate: 'failed' });
    $('#upload-status').innerHTML = '<div class="validation-report"><div class="validation-head"><div><span class="badge red">Network error</span><p class="muted mt-1">The workbook could not be uploaded. Check your connection and try again.</p></div></div></div>';
    uploading = false;
    renderNav();
  };
  xhr.send(fd);
}

function handleUploadResult(q, data, file) {
  q.done = true;
  q.score = data.score;
  results.set(q.id, { ...data, fileName: file?.name });
  const checkCount = data.checks?.length || data.summary?.total || 0;
  setPipeline({ select: 'done', upload: 'done', validate: checkCount ? 'done' : 'failed' });
  updateUploadProgress(100);
  $('#upload-status').innerHTML = renderValidationReport(data, q);
  uploading = false;
  renderNav();
  if (QUESTIONS[CURRENT]?.id === q.id) {
    const btn = $('#upload-btn');
    if (btn) btn.disabled = !selectedFiles.get(q.id);
  }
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

function renderValidationReport(data, q) {
  const checks = data.checks || [];
  const summary = data.summary || {};
  const passed = summary.passed ?? checks.filter(c => c.status === 'pass').length;
  const failed = summary.failed ?? checks.filter(c => c.status === 'fail').length;
  const skipped = summary.skipped ?? checks.filter(c => c.status === 'skip').length;
  const scored = checks.filter(c => c.status !== 'skip').length;
  const scoreText = `${fmtNum(data.score)} / ${fmtNum(data.maxScore)}`;
  const ratioText = data.ratio != null ? pct(data.ratio * 100) : '—';
  const fileName = data.fileName ? `<span class="file-chip"><span class="file-name">${esc(data.fileName)}</span></span>` : '';
  return `
    <div class="validation-report fade-in">
      <div class="validation-head">
        <div>
          <div class="eyebrow">Validation result</div>
          <div class="validation-score mt-1"><strong>${scoreText}</strong><span>${ratioText} accuracy</span></div>
        </div>
        <div class="right">
          ${fileName}
          ${data.ok ? badge('All checks passed', 'green') : badge(`${failed} check${failed === 1 ? '' : 's'} failed`, 'red')}
        </div>
      </div>
      <div class="panel-body" style="border-bottom:1px solid var(--line)">
        <div class="mini-stat"><span>Checks passed</span><strong>${passed} / ${scored || checks.length}</strong></div>
        <div class="mini-stat"><span>Skipped</span><strong>${skipped}</strong></div>
        ${data.error ? `<div class="field-error mt-1">${esc(data.error)}</div>` : ''}
      </div>
      <div class="check-list" aria-label="Validation checks">
        ${checks.length ? checks.map(c => `
          <div class="check-row ${c.status === 'pass' ? 'pass' : c.status === 'fail' ? 'fail' : 'skip'}">
            <span class="check-icon" aria-hidden="true">${checkIcon(c.status)}</span>
            <div>
              <div class="check-name">${esc(c.name || 'Validation check')}</div>
              ${checkDetail(c) ? `<span class="check-detail">${checkDetail(c)}</span>` : ''}
            </div>
            <span class="check-state">${checkStatusLabel(c.status)}</span>
          </div>`).join('') : '<div class="check-row skip"><span class="check-icon">–</span><div><div class="check-name">No detailed checks returned</div></div><span class="check-state">—</span></div>'}
      </div>
    </div>`;
}

// ---------- submit / give up ----------
$('#submit-all').onclick = () => {
  const done = QUESTIONS.filter(q => q.done).length;
  if (done < QUESTIONS.length) {
    showModal(`<h3>Submit test?</h3><p>${done}/${QUESTIONS.length} questions have uploaded workbooks. You cannot submit until every question is answered, or you can end the attempt with Give up.</p>
      <div class="btn-row mt-3"><button class="btn" id="m-ok">OK</button></div>`);
    $('#m-ok').onclick = () => { $('#modal-root').innerHTML = ''; };
    return;
  }
  confirmSubmit();
};

function confirmSubmit() {
  showModal(`<h3>Submit test?</h3><p>This finalizes your attempt and computes the result. You cannot change uploaded workbooks afterward.</p>
    <div class="btn-row mt-3"><button class="btn" id="m-yes">Submit</button><button class="btn secondary" id="m-no">Cancel</button></div>`);
  $('#m-yes').onclick = submitAll;
  $('#m-no').onclick = () => { $('#modal-root').innerHTML = ''; };
}

async function submitAll(auto = false) {
  if (ended) return;
  try {
    const r = await API(`/api/attempt/${ATTEMPT.token}/submit`, { method: 'POST' });
    ended = true;
    clearInterval(TIMER);
    clearInterval(HEARTBEAT);
    showResult(r);
  } catch (e) {
    if (auto) {
      ended = true;
      clearInterval(TIMER);
      clearInterval(HEARTBEAT);
      showResult({});
    } else {
      alert(e.message);
    }
  }
}

$('#giveup').onclick = () => {
  showModal(`<h3>Give up test?</h3><p>This permanently ends the attempt. Work already uploaded remains recorded, but the test will be marked abandoned.</p>
    <div class="btn-row mt-3"><button class="btn danger" id="m-give">Give up</button><button class="btn secondary" id="m-cancel">Cancel</button></div>`);
  $('#m-give').onclick = async () => {
    $('#modal-root').innerHTML = '';
    try { await API(`/api/attempt/${ATTEMPT.token}/giveup`, { method: 'POST' }); } catch {}
    ended = true;
    clearInterval(TIMER);
    clearInterval(HEARTBEAT);
    location.reload();
  };
  $('#m-cancel').onclick = () => { $('#modal-root').innerHTML = ''; };
};

function finishAttempt(status) {
  if (status === 'expired') { submitAll(true); return; }
  ended = true;
  clearInterval(TIMER);
  clearInterval(HEARTBEAT);
  if (status === 'terminated') {
    showModal(`<h3>Assessment terminated</h3><p>Too many monitoring violations were detected. The attempt has been ended automatically.</p><div class="btn-row mt-3"><button class="btn" id="m-close">View result</button></div>`);
    $('#m-close')?.addEventListener('click', () => showResult({}));
  } else if (status === 'abandoned' || status === 'submitted') {
    showResult({});
  }
}

// ---------- result ----------
async function showResult() {
  const full = await API(`/api/attempt/${ATTEMPT.token}/result`);
  $('#exam').classList.add('hidden');
  $('#pair-card').classList.add('hidden');
  $('#test-view').classList.add('hidden');
  $('#exam-status').classList.add('hidden');
  $('#result-view').classList.remove('hidden');

  const perQuestion = full.perQuestion || [];
  const checks = perQuestion.flatMap(q => q.checks || []);
  const checkPass = checks.filter(c => c.status === 'pass').length;
  const checkFail = checks.filter(c => c.status === 'fail').length;
  const checkSkip = checks.filter(c => c.status === 'skip').length;
  const checkTotal = checks.filter(c => c.status !== 'skip').length || checks.length;
  const score = Number(full.score ?? 0);
  const maxScore = Number(full.maxScore ?? 0);
  const pctValue = Number(full.pct ?? (maxScore ? score / maxScore * 100 : 0));
  const passed = !!full.passed;
  const status = full.status || 'submitted';

  $('#result-view').innerHTML = `
    <section class="result-hero fade-in" aria-labelledby="result-title">
      <div class="surface score-panel">
        <div class="eyebrow">Assessment result</div>
        <h1 id="result-title" class="page-title mt-1">${esc(full.testTitle || 'Workbook assessment')}</h1>
        <p class="page-subtitle mt-1">${esc(full.studentName || 'Student')} · ${statusBadge(status)} ${passed ? badge('Passed', 'green') : badge('Not passed', 'red')}</p>
        <div class="score-figure"><strong>${fmtNum(score)}</strong><span>/ ${fmtNum(maxScore)} marks</span></div>
        <div class="score-status">${badge(`${pctValue.toFixed(1)}%`, passed ? 'green' : 'red')} <span class="muted">Passing threshold ${full.passingPct ?? '—'}%</span></div>
      </div>
      <div class="result-metrics" aria-label="Result metrics">
        <div class="result-metric"><span>Checks passed</span><strong>${checkPass} / ${checkTotal}</strong></div>
        <div class="result-metric"><span>Accuracy</span><strong>${pctValue.toFixed(1)}%</strong></div>
        <div class="result-metric"><span>Marks</span><strong>${fmtNum(score)} / ${fmtNum(maxScore)}</strong></div>
        <div class="result-metric"><span>Questions</span><strong>${perQuestion.length} / ${QUESTIONS.length || perQuestion.length}</strong></div>
        <div class="result-metric"><span>Failed checks</span><strong>${checkFail}</strong></div>
        <div class="result-metric"><span>Violations</span><strong>${full.violations ?? 0}</strong></div>
      </div>
    </section>

    <section class="mt-3" aria-labelledby="breakdown-title">
      <div class="section-title"><h2 id="breakdown-title">Question breakdown</h2><span class="muted">${perQuestion.length} submitted workbook${perQuestion.length === 1 ? '' : 's'}</span></div>
      <div class="stack">
        ${perQuestion.length ? perQuestion.map((q, i) => {
          const qChecks = q.checks || [];
          const qPass = qChecks.filter(c => c.status === 'pass').length;
          const qFail = qChecks.filter(c => c.status === 'fail').length;
          const qMax = Number(q.maxScore ?? 0);
          const qScore = Number(q.score ?? 0);
          const ratio = qMax ? qScore / qMax : 0;
          return `<details class="result-question">
            <summary>
              <span class="q-title"><span class="mono muted">Q${String(i + 1).padStart(2, '0')}</span> ${esc(q.title)}</span>
              <span class="q-score">${fmtNum(qScore)} / ${fmtNum(qMax)}</span>
              <span class="q-caret" aria-hidden="true">›</span>
            </summary>
            <div class="details-body">
              <div class="breakdown-row"><span>Score</span><div class="track-cell"><div class="chart-track"><span style="width:${Math.max(0, Math.min(100, ratio * 100))}%"></span></div></div><strong>${Math.round(ratio * 100)}%</strong></div>
              <div class="mini-stat"><span>Checks</span><strong>${qPass} passed · ${qFail} failed · ${qChecks.length - qPass - qFail} skipped</strong></div>
              ${q.error ? `<div class="field-error mt-1">${esc(q.error)}</div>` : ''}
              ${qChecks.length ? `<div class="check-list mt-2">${qChecks.map(c => `
                <div class="check-row ${c.status === 'pass' ? 'pass' : c.status === 'fail' ? 'fail' : 'skip'}">
                  <span class="check-icon" aria-hidden="true">${checkIcon(c.status)}</span>
                  <div><div class="check-name">${esc(c.name || 'Validation check')}</div>${checkDetail(c) ? `<span class="check-detail">${checkDetail(c)}</span>` : ''}</div>
                  <span class="check-state">${checkStatusLabel(c.status)}</span>
                </div>`).join('')}</div>` : '<p class="muted mt-2">No detailed checks were recorded for this question.</p>'}
            </div>
          </details>`;
        }).join('') : '<div class="surface"><div class="card center"><p class="muted">No submitted workbook data is available for this attempt.</p></div></div>'}
      </div>
    </section>

    <p class="muted mt-3">Your session has ended. You may close this page.</p>`;
}

// ---------- modal / flag ----------
function renderFlagButton() {
  const q = QUESTIONS[CURRENT];
  const btn = $('#flag-btn');
  if (!btn || !q) return;
  const active = flags.has(q.id);
  btn.textContent = active ? 'Remove flag' : 'Flag question';
  btn.className = `btn small flag-button mt-2 ${active ? 'active warning' : 'secondary'}`;
}

$('#flag-btn').onclick = () => {
  const q = QUESTIONS[CURRENT];
  if (!q) return;
  flags.has(q.id) ? flags.delete(q.id) : flags.add(q.id);
  renderNav();
  renderFlagButton();
};

$('#qnav').addEventListener('click', e => {
  const btn = e.target.closest('.qnav-button');
  if (btn) showQuestion(+btn.dataset.index);
});

function showModal(html) {
  $('#modal-root').innerHTML = `<div class="modal-bg" role="dialog" aria-modal="true"><div class="modal"><div class="modal-body">${html}</div></div></div>`;
  $('.modal-bg').addEventListener('click', e => { if (e.target.classList.contains('modal-bg')) $('#modal-root').innerHTML = ''; });
}

boot().catch(e => {
  document.body.innerHTML = `<main class="container narrow"><section class="surface"><div class="card"><span class="badge red">Unable to load</span><h1 class="page-title mt-2">Assessment unavailable</h1><p class="page-subtitle mt-1">${esc(e.message)}</p></div></section></main>`;
});
