'use strict';
/* SecureAttend server: serves the site and stores all records in SQLite (Node 22.5+, no npm packages).
   Run:  node server.js     (PORT and DB_FILE env vars optional)                                        */
const http = require('http'), fs = require('fs'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const PORT = Number(process.env.PORT) || 8000, ROOT = __dirname;
const DB_FILE = process.env.DB_FILE || path.join(ROOT, 'data', 'attend.sqlite');
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const sql = new DatabaseSync(DB_FILE);
sql.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, matric TEXT,
  role TEXT NOT NULL CHECK(role IN ('student','lecturer','admin')), active INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS courses(id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, title TEXT NOT NULL, lid TEXT, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS enrol(cid TEXT NOT NULL, sid TEXT NOT NULL, PRIMARY KEY(cid, sid));
CREATE TABLE IF NOT EXISTS class_sessions(id TEXT PRIMARY KEY, cid TEXT NOT NULL, title TEXT NOT NULL, starts INTEGER NOT NULL, expires INTEGER NOT NULL, open INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attendance(sid TEXT NOT NULL, uid TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('present','late','absent','excused')), data TEXT NOT NULL, PRIMARY KEY(sid, uid));
CREATE TABLE IF NOT EXISTS excuses(id TEXT PRIMARY KEY, sid TEXT NOT NULL, uid TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')), data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL);`);

const J = r => JSON.parse(r.data);
function readAll() {
  const all = t => sql.prepare('SELECT data FROM ' + t).all().map(J);
  return { v: 2, users: all('users'), courses: all('courses'), enrol: sql.prepare('SELECT cid, sid FROM enrol').all().map(r => ({ cid: r.cid, sid: r.sid })), sessions: all('class_sessions'), marks: all('attendance'), excuses: all('excuses'),
    log: sql.prepare('SELECT data FROM audit_log ORDER BY id DESC').all().map(J) };
}
function writeAll(d) {
  const ok = ['users', 'courses', 'enrol', 'sessions', 'marks', 'excuses', 'log'].every(k => Array.isArray(d[k]) && d[k].every(x => x && typeof x === 'object'));
  if (d.v !== 2 || !ok) throw new Error('bad shape');
  const S = String, js = JSON.stringify;
  sql.exec('BEGIN');
  try {
    ['users', 'courses', 'enrol', 'class_sessions', 'attendance', 'excuses', 'audit_log'].forEach(t => sql.exec('DELETE FROM ' + t));   /* parameterised inserts below; CHECK/UNIQUE/PK constraints reject bad data */
    d.users.forEach(x => sql.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?)').run(S(x.id), S(x.name), S(x.email), S(x.matric || ''), S(x.role), x.active ? 1 : 0, js(x)));
    d.courses.forEach(x => sql.prepare('INSERT INTO courses VALUES(?,?,?,?,?)').run(S(x.id), S(x.code), S(x.title), x.lid ? S(x.lid) : null, js(x)));
    d.enrol.forEach(x => sql.prepare('INSERT INTO enrol VALUES(?,?)').run(S(x.cid), S(x.sid)));
    d.sessions.forEach(x => sql.prepare('INSERT INTO class_sessions VALUES(?,?,?,?,?,?,?)').run(S(x.id), S(x.cid), S(x.title), Number(x.start), Number(x.exp), x.open ? 1 : 0, js(x)));
    d.marks.forEach(x => sql.prepare('INSERT INTO attendance VALUES(?,?,?,?)').run(S(x.sid), S(x.uid), S(x.status), js(x)));
    d.excuses.forEach(x => sql.prepare('INSERT INTO excuses VALUES(?,?,?,?,?)').run(S(x.id), S(x.sid), S(x.uid), S(x.status), js(x)));
    d.log.slice(0, 200).reverse().forEach(x => sql.prepare('INSERT INTO audit_log(data) VALUES(?)').run(js(x)));
    sql.exec('COMMIT');
  } catch (e) { sql.exec('ROLLBACK'); throw e; }
}

const HEAD = { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.md': 'text/plain' };
const send = (res, code, body, type = 'text/plain') => { res.writeHead(code, { ...HEAD, 'Content-Type': type }); res.end(body); };

http.createServer((req, res) => { try {
  const url = new URL(req.url, 'http://x');
  res.on('finish', () => console.log(new Date().toISOString(), req.method, url.pathname, res.statusCode));   /* no bodies or query strings logged */
  if (url.pathname === '/healthz') return send(res, 200, 'ok');
  if (url.pathname === '/api/db') {
    const host = req.headers.host, o = req.headers.origin;
    if (req.method === 'GET') return send(res, 200, JSON.stringify(readAll()), 'application/json');
    if (req.method === 'PUT') {
      if ((o && new URL(o).host !== host) || !/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 403, 'Forbidden');   /* same-origin JSON only */
      let n = 0; const parts = [];
      req.on('data', c => { n += c.length; if (n > 5e6) { send(res, 413, 'Too large'); req.destroy(); } else parts.push(c); });
      req.on('end', () => { try { writeAll(JSON.parse(Buffer.concat(parts).toString())); send(res, 200, '{"ok":true}', 'application/json'); } catch (e) { console.warn('write rejected:', e.message); send(res, 400, 'Rejected'); } });
      return;
    }
    return send(res, 405, 'Method not allowed');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  let p = decodeURIComponent(url.pathname); if (p === '/') p = '/index.html';
  const f = path.resolve(ROOT, '.' + p), rel = path.relative(ROOT, f);
  const hidden = rel.startsWith('..') || /^(data|node_modules)(\/|$)/.test(rel) || rel === 'server.js' || rel === 'package.json' || rel.split(path.sep).some(s => s.startsWith('.') && s !== '.well-known');
  if (hidden || !TYPES[path.extname(f)]) return send(res, 404, 'Not found');
  fs.readFile(f, (e, b) => e ? send(res, 404, 'Not found') : send(res, 200, b, TYPES[path.extname(f)]));
} catch (e) { console.error(e); if (!res.headersSent) send(res, 500, 'Server error'); } }).listen(PORT, () => console.log('SecureAttend on http://localhost:' + PORT + '  (database: ' + DB_FILE + ')'));
