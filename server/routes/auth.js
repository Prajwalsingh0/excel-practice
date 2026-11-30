const express = require('express');
const { db } = require('../db');
const { hashPassword, verifyPassword } = require('../util');
const { createSession, destroySession, loginRateLimit } = require('../auth');

const router = express.Router();

router.post('/login', loginRateLimit, (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username).trim().toLowerCase());
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  const token = createSession(user.id);
  res.cookie('sid', token, { httpOnly: true, sameSite: 'lax', maxAge: 7 * 864e5 });
  res.json({ id: user.id, username: user.username, role: user.role, displayName: user.display_name });
});

router.post('/logout', (req, res) => {
  destroySession(req.cookies && req.cookies.sid);
  res.clearCookie('sid');
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  res.json(req.user || null);
});

// Admin-only user management (create student/admin accounts)
router.post('/users', (req, res) => {
  if (!req.user || req.user.role !== 'admin') return res.status(401).json({ error: 'Admin only' });
  const { username, password, role = 'student', displayName } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'username and password required' });
  if (!['admin', 'student'].includes(role)) return res.status(400).json({ error: 'invalid role' });
  try {
    const info = db.prepare('INSERT INTO users (username, password_hash, role, display_name) VALUES (?,?,?,?)')
      .run(String(username).trim().toLowerCase(), hashPassword(password), role, displayName || username);
    res.json({ id: info.lastInsertRowid });
  } catch (e) {
    res.status(400).json({ error: 'Username already exists' });
  }
});

module.exports = router;
