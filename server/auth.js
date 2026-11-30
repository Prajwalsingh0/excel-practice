const { db } = require('./db');
const { randomToken, nowSqlite } = require('./util');

const SESSION_DAYS = 7;

function createSession(userId) {
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString().replace('T', ' ').slice(0, 19);
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)').run(token, userId, expires);
  return token;
}

function destroySession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function getSessionUser(req) {
  const token = req.cookies && req.cookies.sid;
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.username, u.role, u.display_name, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ?`).get(token);
  if (!row) return null;
  if (row.expires_at < nowSqlite()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return row;
}

function attachUser(req, res, next) {
  req.user = getSessionUser(req) || null;
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(401).json({ error: 'Admin authentication required' });
  }
  next();
}

// Simple in-memory rate limiter for login
const loginAttempts = new Map();
function loginRateLimit(req, res, next) {
  const ip = req.ip;
  const now = Date.now();
  const rec = loginAttempts.get(ip) || { count: 0, reset: now + 60000 };
  if (now > rec.reset) { rec.count = 0; rec.reset = now + 60000; }
  rec.count++;
  loginAttempts.set(ip, rec);
  if (rec.count > 10) return res.status(429).json({ error: 'Too many login attempts, try again later' });
  next();
}

module.exports = { createSession, destroySession, attachUser, requireAdmin, loginRateLimit, getSessionUser };
