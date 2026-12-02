"use strict";
/* Public site: close the mobile menu on link click + password strength checker (runs locally, nothing is sent anywhere). */
document.querySelectorAll('#nav a').forEach(a => a.addEventListener('click', () => $('#nav').classList.remove('open')));
const COMMON = ['password', '123456', 'qwerty', 'letmein', 'welcome', 'admin', 'iloveyou', 'abc123'];
function rate(p) {
  const hints = []; let s = 0;
  if (!p) return { s: 0, v: 'Start typing to see feedback.', hints };
  if (p.length >= 8) s++; else hints.push('Use at least 8 characters.');
  if (p.length >= 12) s++; else hints.push('12+ characters is much stronger.');
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++; else hints.push('Mix upper and lower case.');
  if (/\d/.test(p)) s++; else hints.push('Add a number.');
  if (/[^A-Za-z0-9]/.test(p) || p.length >= 20) s++; else hints.push('Add a symbol or make it a long passphrase.');
  if (COMMON.some(c => p.toLowerCase().includes(c))) { s = Math.min(s, 1); hints.unshift('Contains a very common password pattern.'); }
  return { s, v: ['Very weak', 'Weak', 'Fair', 'Good', 'Strong', 'Excellent'][s], hints };
}
$('#pw').addEventListener('input', e => {
  const r = rate(e.target.value), bar = $('#bar');
  bar.style.width = (r.s / 5 * 100) + '%';
  bar.style.background = r.s <= 1 ? 'var(--bad)' : r.s <= 3 ? '#c9a227' : 'var(--ok)';
  $('#verdict').textContent = e.target.value ? ('Strength: ' + r.v) : r.v;
  const ul = $('#hints'); ul.textContent = '';
  r.hints.forEach(h => { const li = document.createElement('li'); li.textContent = h; ul.appendChild(li); });
});
