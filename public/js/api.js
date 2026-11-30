async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    credentials: 'same-origin',
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const badge = (text, cls) => `<span class="badge ${cls}">${esc(text)}</span>`;
const fmtBytes = n => {
  if (!Number.isFinite(+n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = +n, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
};
const fmtDate = value => {
  if (!value) return '—';
  const d = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z'));
  if (Number.isNaN(d.getTime())) return esc(value);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const fmtNum = n => Number(n || 0).toLocaleString();
const pct = n => `${Number(n || 0).toFixed(n >= 10 ? 0 : 1)}%`;
const statusBadge = status => badge(String(status || 'unknown').replace(/_/g, ' '), status);
const checkStatusLabel = status => status === 'pass' ? 'Pass' : status === 'fail' ? 'Fail' : 'Skipped';
const checkIcon = status => status === 'pass' ? '✓' : status === 'fail' ? '!' : '–';
const slug = s => String(s || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
const el = (tag, attrs = {}, html = '') => {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : v);
  });
  if (html) node.innerHTML = html;
  return node;
};

window.API = api;
window.$ = $;
window.$$ = $$;
window.esc = esc;
window.badge = badge;
window.fmtBytes = fmtBytes;
window.fmtDate = fmtDate;
window.fmtNum = fmtNum;
window.pct = pct;
window.statusBadge = statusBadge;
window.checkStatusLabel = checkStatusLabel;
window.checkIcon = checkIcon;
window.slug = slug;
window.el = el;
