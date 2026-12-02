require('dotenv').config();
const express = require('express'), session = require('express-session'), helmet = require('helmet');
const rateLimit = require('express-rate-limit'), bcrypt = require('bcryptjs'), { DatabaseSync } = require('node:sqlite');
const multer = require('multer'), crypto = require('crypto'), path = require('path'), fs = require('fs');

fs.mkdirSync(path.join(__dirname, 'uploads'), { recursive: true });
const PROD = process.env.NODE_ENV === 'production';
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.SESSION_SECRET) console.warn('WARNING: SESSION_SECRET not set; using a temporary one.');

/* ---------- Database ---------- */
const db = new DatabaseSync(process.env.DB_PATH || 'data.db');
db.exec('PRAGMA foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
  hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('client','photographer','admin')), created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS profiles(user_id INTEGER PRIMARY KEY REFERENCES users(id), bio TEXT, specialty TEXT, price INTEGER, image TEXT);
CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES users(id),
  photographer_id INTEGER NOT NULL REFERENCES users(id), shoot_type TEXT NOT NULL, date TEXT NOT NULL, slot TEXT NOT NULL,
  notes TEXT, status TEXT NOT NULL DEFAULT 'Pending', created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS no_double_booking ON bookings(photographer_id, date, slot) WHERE status IN ('Pending','Confirmed');
`);
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD &&
    !db.prepare('SELECT 1 FROM users WHERE email=?').get(process.env.ADMIN_EMAIL.toLowerCase())) {
  db.prepare('INSERT INTO users(name,email,hash,role) VALUES(?,?,?,?)')
    .run('Administrator', process.env.ADMIN_EMAIL.toLowerCase(), bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12), 'admin');
}

const TYPES = ['Wedding', 'Portrait', 'Event', 'Product', 'Family'];
const SLOTS = ['09:00', '11:00', '13:00', '15:00', '17:00'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (s, max) => String(s ?? '').trim().slice(0, max);

/* ---------- App + security middleware ---------- */
const app = express();
if (PROD) app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet());                       // CSP, X-Frame-Options, nosniff, HSTS ...
app.use(express.json({ limit: '10kb' }));
app.use(session({
  name: 'sid', secret: SECRET, resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'strict', secure: PROD, maxAge: 1000 * 60 * 60 * 2 }
}));
app.use((req, res, next) => {            // CSRF protection (synchronizer token)
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const t = req.get('x-csrf-token') || '';
  if (t.length === req.session.csrf.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(req.session.csrf))) return next();
  res.status(403).json({ error: 'Invalid CSRF token' });
});
app.use((req, res, next) => {            // load current user fresh from DB every request
  req.user = req.session.uid ? db.prepare('SELECT id,name,email,role FROM users WHERE id=?').get(req.session.uid) : null;
  next();
});
const need = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  if (roles.length && !roles.includes(req.user.role)) return res.status(403).json({ error: 'Access denied' });
  next();
};
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, message: { error: 'Too many attempts. Try again later.' } });

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), { setHeaders: r => r.setHeader('Content-Disposition', 'inline') }));

/* ---------- Auth ---------- */
app.get('/api/csrf', (req, res) => res.json({ token: req.session.csrf }));
app.get('/api/me', (req, res) => res.json({ user: req.user }));

app.post('/api/register', authLimiter, (req, res) => {
  const name = clean(req.body.name, 60), email = clean(req.body.email, 120).toLowerCase();
  const password = String(req.body.password || ''), role = req.body.role;
  if (name.length < 2) return res.status(400).json({ error: 'Enter your full name' });
  if (!EMAIL.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password))
    return res.status(400).json({ error: 'Password needs 8+ characters with letters and numbers' });
  if (!['client', 'photographer'].includes(role)) return res.status(400).json({ error: 'Choose a valid account type' });
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) return res.status(409).json({ error: 'Email already registered' });
  const uid = Number(db.prepare('INSERT INTO users(name,email,hash,role) VALUES(?,?,?,?)').run(name, email, bcrypt.hashSync(password, 12), role).lastInsertRowid);
  if (role === 'photographer') db.prepare('INSERT INTO profiles(user_id,bio,specialty,price) VALUES(?,?,?,?)').run(uid, '', 'Portrait', 0);
  res.status(201).json({ ok: true });
});

app.post('/api/login', authLimiter, (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase(), u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.hash)) return res.status(401).json({ error: 'Incorrect email or password' });
  req.session.regenerate(err => {        // new session id on login (prevents session fixation)
    if (err) return res.status(500).json({ error: 'Login failed' });
    req.session.uid = u.id; req.session.csrf = crypto.randomBytes(24).toString('hex');
    res.json({ user: { id: u.id, name: u.name, email: u.email, role: u.role } });
  });
});

app.post('/api/logout', (req, res) => req.session.destroy(() => { res.clearCookie('sid'); res.json({ ok: true }); }));

/* ---------- Photographers ---------- */
app.get('/api/photographers', (req, res) => {
  const type = TYPES.includes(req.query.type) ? req.query.type : null;
  const max = Number.isFinite(+req.query.max) && +req.query.max > 0 ? +req.query.max : null;
  res.json(db.prepare(`SELECT u.id,u.name,p.bio,p.specialty,p.price,p.image FROM users u JOIN profiles p ON p.user_id=u.id
    WHERE u.role='photographer' AND (? IS NULL OR p.specialty=?) AND (? IS NULL OR p.price<=?) ORDER BY u.name`).all(type, type, max, max));
});
app.get('/api/photographers/:id/taken', (req, res) => {
  res.json(db.prepare(`SELECT date,slot FROM bookings WHERE photographer_id=? AND status IN('Pending','Confirmed') AND date>=date('now')`).all(+req.params.id));
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
function imageExt(b) {                   // verify real file type from magic bytes, not the client's claim
  if (b.length > 12 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
  if (b.length > 12 && b.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47]))) return 'png';
  if (b.length > 12 && b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}
app.get('/api/profile', need('photographer'), (req, res) => res.json(db.prepare('SELECT * FROM profiles WHERE user_id=?').get(req.user.id)));
app.post('/api/profile', need('photographer'), upload.single('image'), (req, res) => {
  const specialty = req.body.specialty, price = parseInt(req.body.price, 10), bio = clean(req.body.bio, 500);
  if (!TYPES.includes(specialty)) return res.status(400).json({ error: 'Choose a valid specialty' });
  if (!Number.isInteger(price) || price < 0 || price > 10000000) return res.status(400).json({ error: 'Enter a valid price' });
  let image = null;
  if (req.file) {
    const ext = imageExt(req.file.buffer);
    if (!ext) return res.status(400).json({ error: 'Only JPG, PNG or WEBP images are allowed' });
    image = crypto.randomBytes(16).toString('hex') + '.' + ext;
    fs.writeFileSync(path.join(__dirname, 'uploads', image), req.file.buffer);
  }
  db.prepare(`INSERT INTO profiles(user_id,bio,specialty,price,image) VALUES(?,?,?,?,?) ON CONFLICT(user_id)
    DO UPDATE SET bio=excluded.bio,specialty=excluded.specialty,price=excluded.price,image=COALESCE(excluded.image,image)`)
    .run(req.user.id, bio, specialty, price, image);
  res.json({ ok: true });
});

/* ---------- Bookings ---------- */
app.post('/api/bookings', need('client'), (req, res) => {
  const { photographer_id, shoot_type, date, slot } = req.body, notes = clean(req.body.notes, 300);
  if (!db.prepare("SELECT 1 FROM users WHERE id=? AND role='photographer'").get(+photographer_id)) return res.status(400).json({ error: 'Photographer not found' });
  if (!TYPES.includes(shoot_type)) return res.status(400).json({ error: 'Choose a shoot type' });
  if (!SLOTS.includes(slot)) return res.status(400).json({ error: 'Choose a time slot' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || isNaN(Date.parse(date))) return res.status(400).json({ error: 'Choose a valid date' });
  if (date < new Date().toISOString().slice(0, 10)) return res.status(400).json({ error: 'Date cannot be in the past' });
  try {
    db.prepare('INSERT INTO bookings(client_id,photographer_id,shoot_type,date,slot,notes) VALUES(?,?,?,?,?,?)').run(req.user.id, +photographer_id, shoot_type, date, slot, notes);
    res.status(201).json({ ok: true });
  } catch (e) {
    if (/constraint/i.test(e.message)) return res.status(409).json({ error: 'That slot is already booked' });
    throw e;
  }
});
app.get('/api/bookings', need(), (req, res) => {
  const where = { client: 'b.client_id=?', photographer: 'b.photographer_id=?', admin: '1=1' }[req.user.role];
  const args = req.user.role === 'admin' ? [] : [req.user.id];
  res.json(db.prepare(`SELECT b.*,c.name client_name,p.name photographer_name FROM bookings b JOIN users c ON c.id=b.client_id
    JOIN users p ON p.id=b.photographer_id WHERE ${where} ORDER BY b.date DESC,b.slot`).all(...args));
});
app.patch('/api/bookings/:id', need(), (req, res) => {
  const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(+req.params.id), s = req.body.status, u = req.user;
  if (!b) return res.status(404).json({ error: 'Booking not found' });
  const open = ['Pending', 'Confirmed'].includes(b.status);
  const ok = u.role === 'admin' ? ['Pending', 'Confirmed', 'Cancelled', 'Completed'].includes(s)
    : u.role === 'client' ? b.client_id === u.id && s === 'Cancelled' && open
    : u.role === 'photographer' ? b.photographer_id === u.id && ((b.status === 'Pending' && ['Confirmed', 'Cancelled'].includes(s)) || (b.status === 'Confirmed' && ['Completed', 'Cancelled'].includes(s))) : false;
  if (!ok) return res.status(403).json({ error: 'Access denied' });
  try { db.prepare('UPDATE bookings SET status=? WHERE id=?').run(s, b.id); res.json({ ok: true }); }
  catch (e) { res.status(409).json({ error: 'Slot conflict' }); }
});

/* ---------- Admin ---------- */
app.get('/api/admin/users', need('admin'), (req, res) => res.json(db.prepare('SELECT id,name,email,role,created FROM users ORDER BY id').all()));
app.delete('/api/admin/users/:id', need('admin'), (req, res) => {
  const id = +req.params.id;
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account' });
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM bookings WHERE client_id=? OR photographer_id=?').run(id, id);
    db.prepare('DELETE FROM profiles WHERE user_id=?').run(id);
    db.prepare('DELETE FROM users WHERE id=?').run(id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true });
});

/* ---------- Errors ---------- */
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  console.error(new Date().toISOString(), req.method, req.url, err.message);   // logged server-side only
  res.status(err.code === 'LIMIT_FILE_SIZE' ? 400 : 500).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Image must be under 2 MB' : 'Something went wrong' });
});

app.listen(process.env.PORT || 3000, () => console.log('PhotoBook running on port ' + (process.env.PORT || 3000)));
