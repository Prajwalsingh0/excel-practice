const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { attachUser } = require('./auth');
const { db, initDb } = require('./db');
const { hashPassword } = require('./util');

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(attachUser);

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api', require('./routes/student'));

app.use(express.static(path.join(__dirname, '..', 'public')));

// Basic health check
app.get('/api/health', (req, res) => res.json({ ok: true }));

// 404 for unknown API routes
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Seed on first run: admin user + demo content if DB empty
function ensureSeed() {
  const userCount = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (userCount === 0) {
    db.prepare('INSERT INTO users (username, password_hash, role, display_name) VALUES (?,?,?,?)')
      .run('admin', hashPassword('admin123'), 'admin', 'Administrator');
    db.prepare('INSERT INTO users (username, password_hash, role, display_name) VALUES (?,?,?,?)')
      .run('student', hashPassword('student123'), 'student', 'Student');
    console.log('[seed] Created default users: admin/admin123, student/student123');
    try {
      require('../scripts/seed-content').seed().catch(e => console.error('[seed] Content seed failed:', e));
      console.log('[seed] Demo content seeding started.');
    } catch (e) {
      console.error('[seed] Content seed failed:', e.message);
    }
  }
}

initDb().then(() => {
  app.listen(PORT, () => {
    ensureSeed();
    console.log(`Excel Practice Platform running at http://localhost:${PORT}`);
    console.log(`Admin: http://localhost:${PORT}/admin.html  (admin / admin123)`);
  });
}).catch(e => { console.error('DB init failed:', e); process.exit(1); });
