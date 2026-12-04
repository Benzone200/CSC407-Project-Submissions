const crypto = require('crypto');
const db = require('../Db');

const SESSION_DAYS = 14;
exports.SESSION_MAX_AGE = SESSION_DAYS * 24 * 60 * 60;

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    flat TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  );
`);
db.exec("DELETE FROM sessions WHERE expires_at <= datetime('now')");

// Only a hash of the session token is stored, so a leaked database cannot be used to sign in.
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

exports.findUserByEmail = (email) =>
  db.prepare('SELECT * FROM users WHERE email = ?').get(email);

exports.createUser = ({ name, flat, email, passwordHash }) => {
  const { lastInsertRowid } = db.prepare(
    'INSERT INTO users (name, flat, email, password_hash) VALUES (?, ?, ?, ?)'
  ).run(name, flat, email, passwordHash);
  return Number(lastInsertRowid);
};

exports.createSession = (userId) => {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))"
  ).run(hashToken(token), userId, `+${SESSION_DAYS} days`);
  return token;
};

exports.findUserBySession = (token) =>
  db.prepare(
    `SELECT u.id, u.name, u.flat, u.email
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > datetime('now')`
  ).get(hashToken(token));

exports.deleteSession = (token) =>
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));