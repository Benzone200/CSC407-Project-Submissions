'use strict';
/* Database tests:  npm test   (starts the real server on port 8125 with a temporary SQLite file) */
const test = require('node:test'), assert = require('node:assert'), { spawn } = require('node:child_process'), os = require('os'), path = require('path'), fs = require('fs');
const PORT = 8125, base = 'http://localhost:' + PORT, dbf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sa-')), 't.sqlite');
let srv;
test.before(async () => {
  srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DB_FILE: dbf }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/healthz')).ok) return; } catch (e) { /* not up yet */ } await new Promise(r => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
test.after(() => srv.kill());
const put = (b, h = {}) => fetch(base + '/api/db', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b) });
const get = async () => (await fetch(base + '/api/db')).json();
const good = () => ({ v: 2, users: [{ id: 'u1', name: "Robert'); DROP TABLE users;--", email: 'a@b.co', role: 'student', active: true }, { id: 'u2', name: 'Lec', email: 'l@b.co', role: 'lecturer', active: true }],
  courses: [{ id: 'c1', code: 'CSC 401', title: 'NCC', lid: 'u2' }], enrol: [{ cid: 'c1', sid: 'u1' }], sessions: [{ id: 's1', cid: 'c1', title: 'L1', start: 1, exp: 2, open: false, code: null }],
  marks: [{ sid: 's1', uid: 'u1', status: 'present', t: 1, by: 'self' }], excuses: [], log: [{ t: 1, ev: 'x', who: 'y' }] });

test('records survive a round trip, and SQL-looking text is stored as plain text', async () => {
  assert.equal((await put(good())).status, 200);
  const d = await get();
  assert.equal(d.users.length, 2); assert.equal(d.users[0].name, "Robert'); DROP TABLE users;--"); assert.equal(d.marks[0].status, 'present');
});
test('duplicate email is rejected and the previous data is kept (rollback)', async () => {
  const bad = good(); bad.users.push({ id: 'u3', name: 'Dup', email: 'a@b.co', role: 'student', active: true });
  assert.equal((await put(bad)).status, 400); assert.equal((await get()).users.length, 2);
});
test('invalid attendance status is rejected by the database', async () => {
  const bad = good(); bad.marks[0].status = 'teleported'; assert.equal((await put(bad)).status, 400);
});
test('a student cannot be checked in twice for one session', async () => {
  const bad = good(); bad.marks.push({ sid: 's1', uid: 'u1', status: 'late', t: 2, by: 'self' }); assert.equal((await put(bad)).status, 400);
});
test('invalid role is rejected', async () => {
  const bad = good(); bad.users[0].role = 'superuser'; assert.equal((await put(bad)).status, 400);
});
test('cross-site and non-JSON writes are refused', async () => {
  assert.equal((await put(good(), { Origin: 'http://evil.example' })).status, 403);
  assert.equal((await fetch(base + '/api/db', { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 403);
});
test('database file and server source are not downloadable', async () => {
  for (const f of ['/data/attend.sqlite', '/server.js', '/package.json', '/.env']) assert.equal((await fetch(base + f)).status, 404, f);
});
test('security headers are present', async () => {
  const h = (await fetch(base + '/index.html')).headers;
  assert.match(h.get('content-security-policy'), /script-src 'self'/); assert.equal(h.get('x-frame-options'), 'DENY');
});
