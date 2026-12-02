const app = document.getElementById('app'), nav = document.getElementById('nav');
const TYPES = ['Wedding', 'Portrait', 'Event', 'Product', 'Family'], SLOTS = ['09:00', '11:00', '13:00', '15:00', '17:00'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let csrf = '', me = null;

async function api(url, opt = {}) {
  opt.headers = Object.assign({ 'x-csrf-token': csrf }, opt.headers || {});
  if (opt.body && !(opt.body instanceof FormData)) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(opt.body); }
  const r = await fetch(url, { credentials: 'same-origin', ...opt });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
}
const loadCsrf = async () => { csrf = (await api('/api/csrf')).token; };
function toast(m) { const t = document.getElementById('toast'); t.textContent = m; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2600); }
const opts = (list, sel) => list.map(x => `<option ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('');

function renderNav() {
  nav.innerHTML = '<a href="#/">Photographers</a><a href="#/security">Security</a>' + (me
    ? `<a href="#/dashboard">My bookings</a>${me.role === 'photographer' ? '<a href="#/profile">My profile</a>' : ''}${me.role === 'admin' ? '<a href="#/admin">Admin</a>' : ''}<button data-act="logout">Log out (${esc(me.name)})</button>`
    : '<a href="#/login">Log in</a><a href="#/register">Create account</a>');
}

const views = {
  async home(q = {}) {
    const p = new URLSearchParams(); if (q.type) p.set('type', q.type); if (q.max) p.set('max', q.max);
    const list = await api('/api/photographers?' + p);
    app.innerHTML = `<section class="hero"><h1>Find the photographer<br>for your day.</h1><p>Browse portfolios, compare prices and book a time slot. Slots already taken are never offered twice.</p></section>
    <form id="filter" class="filters"><label>Shoot type<select name="type"><option value="">Any</option>${opts(TYPES, q.type)}</select></label>
    <label>Max price (₦)<input name="max" type="number" min="0" value="${esc(q.max || '')}" placeholder="No limit"></label><button class="btn">Search</button></form>
    <div class="grid">${list.map(x => `<article class="card">${x.image ? `<img class="img" src="/uploads/${esc(x.image)}" alt="Portfolio photo by ${esc(x.name)}">` : '<div class="img"></div>'}
    <div class="body"><h3>${esc(x.name)}</h3><span class="mut">${esc(x.specialty)}</span><span class="price">${x.price ? '₦' + Number(x.price).toLocaleString() + ' per session' : 'Price not set'}</span>
    <p class="mut">${esc(x.bio)}</p>${me?.role === 'client' ? `<a class="btn" href="#/book/${+x.id}">Book ${esc(x.name.split(' ')[0])}</a>` : me ? '' : '<a class="btn ghost" href="#/login">Log in to book</a>'}</div></article>`).join('') || '<p>No photographers match. Try different filters.</p>'}</div>`;
  },
  login() {
    app.innerHTML = `<h2>Log in</h2><form id="login" class="stack"><label>Email<input name="email" type="email" required autocomplete="email"></label>
    <label>Password<input name="password" type="password" required autocomplete="current-password"></label><div class="err" id="err"></div><button class="btn">Log in</button></form>
    <p>No account? <a href="#/register">Create one</a>.</p>`;
  },
  register() {
    app.innerHTML = `<h2>Create account</h2><form id="register" class="stack"><label>Full name<input name="name" required minlength="2" maxlength="60"></label>
    <label>Email<input name="email" type="email" required></label><label>Password<input name="password" type="password" required minlength="8" autocomplete="new-password"><span class="mut">8+ characters, letters and numbers</span></label>
    <label>I am a<select name="role"><option value="client">Client booking a shoot</option><option value="photographer">Photographer</option></select></label>
    <div class="err" id="err"></div><button class="btn">Create account</button></form>`;
  },
  async book(id) {
    if (me?.role !== 'client') return location.hash = '#/login';
    const [ph, taken] = await Promise.all([api('/api/photographers'), api(`/api/photographers/${+id}/taken`)]);
    const x = ph.find(p => p.id === +id); if (!x) return location.hash = '#/';
    const today = new Date().toISOString().slice(0, 10);
    app.innerHTML = `<h2>Book ${esc(x.name)}</h2><p class="mut">${esc(x.specialty)} · ${x.price ? '₦' + Number(x.price).toLocaleString() : 'price on request'}</p>
    <form id="book" class="stack" data-pid="${+id}"><label>Shoot type<select name="shoot_type">${opts(TYPES, x.specialty)}</select></label>
    <label>Date<input name="date" type="date" min="${today}" value="${today}" required></label>
    <fieldset class="slots" style="border:0;padding:0" id="slots"></fieldset><label>Notes (optional)<textarea name="notes" maxlength="300" rows="3"></textarea></label>
    <div class="err" id="err"></div><button class="btn">Request booking</button></form>`;
    const draw = () => { const d = document.querySelector('[name=date]').value; $slots.innerHTML = SLOTS.map((s, i) => { const t = taken.some(k => k.date === d && k.slot === s);
      return `<label class="${t ? 'taken' : ''}"><input type="radio" name="slot" value="${s}" ${t ? 'disabled' : ''} ${i === 0 && !t ? 'checked' : ''}>${s}</label>`; }).join(''); };
    const $slots = document.getElementById('slots'); document.querySelector('[name=date]').addEventListener('change', draw); draw();
  },
  async dashboard() {
    if (!me) return location.hash = '#/login';
    const list = await api('/api/bookings');
    const acts = b => me.role === 'client' ? (['Pending', 'Confirmed'].includes(b.status) ? btn(b, 'Cancelled', 'Cancel', 'danger') : '')
      : me.role === 'photographer' ? (b.status === 'Pending' ? btn(b, 'Confirmed', 'Accept') + btn(b, 'Cancelled', 'Decline', 'danger') : b.status === 'Confirmed' ? btn(b, 'Completed', 'Mark done') + btn(b, 'Cancelled', 'Cancel', 'danger') : '')
      : ['Confirmed', 'Completed', 'Cancelled'].filter(s => s !== b.status).map(s => btn(b, s, s, s === 'Cancelled' ? 'danger' : 'ghost')).join(' ');
    const btn = (b, s, l, c = 'ghost') => `<button class="btn sm ${c}" data-act="status" data-id="${+b.id}" data-status="${s}">${l}</button> `;
    app.innerHTML = `<h2>${me.role === 'client' ? 'My bookings' : me.role === 'photographer' ? 'Booking requests' : 'All bookings'}</h2>${list.length ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Time</th><th>${me.role === 'client' ? 'Photographer' : 'Client'}</th><th>Type</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map(b => `<tr><td>${esc(b.date)}</td><td>${esc(b.slot)}</td><td>${esc(me.role === 'client' ? b.photographer_name : b.client_name)}</td><td>${esc(b.shoot_type)}${b.notes ? `<div class="mut">${esc(b.notes)}</div>` : ''}</td><td><span class="tag ${esc(b.status)}">${esc(b.status)}</span></td><td>${acts(b)}</td></tr>`).join('')}</tbody></table></div>`
      : `<p>No bookings yet. ${me.role === 'client' ? '<a href="#/">Find a photographer</a> to get started.' : ''}</p>`}`;
  },
  async profile() {
    if (me?.role !== 'photographer') return location.hash = '#/login';
    const p = await api('/api/profile');
    app.innerHTML = `<h2>My profile</h2><form id="profile" class="stack"><label>Specialty<select name="specialty">${opts(TYPES, p.specialty)}</select></label>
    <label>Price per session (₦)<input name="price" type="number" min="0" required value="${+p.price || 0}"></label>
    <label>About you<textarea name="bio" maxlength="500" rows="4">${esc(p.bio)}</textarea></label>
    <label>Portfolio photo<input name="image" type="file" accept="image/jpeg,image/png,image/webp"><span class="mut">JPG, PNG or WEBP, max 2 MB</span></label>
    ${p.image ? `<img src="/uploads/${esc(p.image)}" alt="Current portfolio photo" style="max-width:240px">` : ''}<div class="err" id="err"></div><button class="btn">Save profile</button></form>`;
  },
  async admin() {
    if (me?.role !== 'admin') return location.hash = '#/login';
    const u = await api('/api/admin/users');
    app.innerHTML = `<h2>Users</h2><div class="tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr></thead><tbody>${u.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.email)}</td><td>${esc(x.role)}</td>
    <td>${x.id !== me.id ? `<button class="btn sm danger" data-act="deluser" data-id="${+x.id}">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table></div><p><a href="#/dashboard">View all bookings</a></p>`;
  },
  security() {
    app.innerHTML = `<h2>Security measures in this application</h2><ul class="sec">
    <li><b>Passwords</b> are hashed with bcrypt (12 rounds); plain passwords are never stored.</li>
    <li><b>Sessions</b> use HttpOnly, SameSite=Strict cookies that expire after 2 hours; the session ID is regenerated at login.</li>
    <li><b>Role-based access</b> is checked on the server for every request (client, photographer, admin).</li>
    <li><b>SQL injection</b> is prevented with parameterized queries only.</li>
    <li><b>XSS</b> is prevented by escaping all output and a strict Content-Security-Policy (Helmet).</li>
    <li><b>CSRF</b> is prevented with a per-session token sent on every state-changing request.</li>
    <li><b>Input validation</b> runs on the server: email format, password strength, dates, slots, lengths.</li>
    <li><b>File uploads</b> are limited to 2 MB, checked by file signature, and saved under random names.</li>
    <li><b>Brute-force protection</b> rate-limits login and registration.</li>
    <li><b>Double booking</b> is blocked by a database unique index.</li>
    <li><b>Secrets</b> live in environment variables; errors are logged on the server and never shown in detail to users.</li></ul>`;
  }
};

async function route() {
  const [, name = '', arg] = location.hash.replace('#', '').split('/');
  try {
    if (name === '') await views.home(Object.fromEntries(new URLSearchParams(location.search)));
    else if (views[name]) await views[name](arg);
    else await views.home();
  } catch (e) { app.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  renderNav(); window.scrollTo(0, 0);
}

document.addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target, err = document.getElementById('err'); if (err) err.textContent = '';
  const d = Object.fromEntries(new FormData(f));
  try {
    if (f.id === 'filter') { const p = new URLSearchParams(); if (d.type) p.set('type', d.type); if (d.max) p.set('max', d.max); history.replaceState(null, '', '?' + p + '#/'); return route(); }
    if (f.id === 'login') { me = (await api('/api/login', { method: 'POST', body: d })).user; await loadCsrf(); location.hash = '#/dashboard'; }
    if (f.id === 'register') { await api('/api/register', { method: 'POST', body: d }); toast('Account created. Please log in.'); location.hash = '#/login'; }
    if (f.id === 'book') { await api('/api/bookings', { method: 'POST', body: { ...d, photographer_id: +f.dataset.pid } }); toast('Booking requested'); location.hash = '#/dashboard'; }
    if (f.id === 'profile') { await api('/api/profile', { method: 'POST', body: new FormData(f) }); toast('Profile saved'); route(); }
  } catch (x) { if (err) err.textContent = x.message; else toast(x.message); }
});

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  try {
    if (b.dataset.act === 'logout') { await api('/api/logout', { method: 'POST' }); me = null; await loadCsrf(); location.hash = '#/'; renderNav(); }
    if (b.dataset.act === 'status') { await api('/api/bookings/' + +b.dataset.id, { method: 'PATCH', body: { status: b.dataset.status } }); toast('Booking updated'); route(); }
    if (b.dataset.act === 'deluser' && confirm('Delete this user and their bookings?')) { await api('/api/admin/users/' + +b.dataset.id, { method: 'DELETE' }); toast('User deleted'); route(); }
  } catch (x) { toast(x.message); }
});

addEventListener('hashchange', route);
(async () => { await loadCsrf(); me = (await api('/api/me')).user; route(); })();
