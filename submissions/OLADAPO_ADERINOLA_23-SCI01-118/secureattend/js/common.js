"use strict";
/* Shared by the public site and the portal: selector helper, theme toggle, mobile menu. No inline scripts anywhere (CSP: script-src 'self'). */
const $ = s => document.querySelector(s);
/* Icons: self-hosted inline SVG (Font Awesome-style glyphs). An external icon CDN would be blocked by our strict CSP and add a third-party dependency. */
const ICONS = {shield: `<path d='M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'/><path d='M9 12l2 2 4-4'/>`, menu: `<path d='M4 7h16M4 12h16M4 17h16'/>`, moon: `<path d='M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z'/>`, sun: `<circle cx='12' cy='12' r='4'/><path d='M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'/>`, student: `<path d='M2 9l10-5 10 5-10 5z'/><path d='M6 11.5V16c0 1.5 3 3 6 3s6-1.5 6-3v-4.5'/>`, lecturer: `<rect x='3' y='4' width='18' height='12' rx='1'/><path d='M8 20h8M12 16v4'/>`, admin: `<circle cx='12' cy='8' r='3.5'/><path d='M5 20c0-4 3-6 7-6s7 2 7 6'/>`, download: `<path d='M12 4v11M7 11l5 5 5-5M5 20h14'/>`, play: `<path d='M7 5l12 7-12 7z'/>`, check: `<path d='M4 12l5 5L20 6'/>`, x: `<path d='M6 6l12 12M18 6L6 18'/>`, left: `<path d='M19 12H5M11 6l-6 6 6 6'/>`, right: `<path d='M5 12h14M13 6l6 6-6 6'/>`, lock: `<rect x='5' y='11' width='14' height='9' rx='2'/><path d='M8 11V8a4 4 0 018 0v3'/>`, flask: `<path d='M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3'/>`, rocket: `<path d='M12 3c4 2 6 6 5 11l-3 3h-4l-3-3c-1-5 1-9 5-11z'/><circle cx='12' cy='10' r='1.5'/><path d='M9 17l-3 4M15 17l3 4'/>`, doc: `<path d='M6 3h8l4 4v14H6z'/><path d='M14 3v4h4M9 12h6M9 16h6'/>`, test: `<path d='M9 3h6v4l4 10a3 3 0 01-3 4H8a3 3 0 01-3-4l4-10z'/><path d='M8 14h8'/>`, users: `<circle cx='9' cy='8' r='3'/><path d='M3 20c0-3.5 2.5-5.5 6-5.5s6 2 6 5.5'/><path d='M16 5.5a3 3 0 010 5.5M18 15c2 .7 3 2.5 3 5'/>`};
const ic = n => ICONS[n] ? '<svg class="ic" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + ICONS[n] + '</svg>' : '';
const hydrate = (root = document) => root.querySelectorAll('[data-ic]').forEach(el => { if (!el.querySelector(':scope > svg.ic')) el.insertAdjacentHTML('afterbegin', ic(el.dataset.ic)); });
(function () {
  const root = document.documentElement;
  const get = () => { try { return localStorage.getItem('sa_theme'); } catch (e) { return null; } };
  const put = v => { try { localStorage.setItem('sa_theme', v); } catch (e) { /* storage blocked: theme just won't persist */ } };
  const t = get();
  if (t === 'dark' || t === 'light') root.setAttribute('data-theme', t);
  const isDark = () => root.getAttribute('data-theme') === 'dark' ||
    (!root.getAttribute('data-theme') && matchMedia('(prefers-color-scheme:dark)').matches);
  const btn = $('#theme');
  if (btn) {
    const paint = () => { btn.innerHTML = ic(isDark() ? 'sun' : 'moon') + '<span>' + (isDark() ? 'Light' : 'Dark') + '</span>'; btn.setAttribute('aria-label', isDark() ? 'Switch to light theme' : 'Switch to dark theme'); };
    paint();
    btn.addEventListener('click', () => { const n = isDark() ? 'light' : 'dark'; root.setAttribute('data-theme', n); put(n); paint(); });
  }
  const burger = $('#burger'), nav = $('#nav');
  if (burger && nav) burger.addEventListener('click', () => { const o = nav.classList.toggle('open'); burger.setAttribute('aria-expanded', o); });
  hydrate();
})();
