# SecureAttend – Student Attendance Management (Net Centric Computing)

A public-facing student attendance system built with security as the main goal.
Theme: Matcha Mist + Dusty Coal (light/dark).

## Structure
- `index.html`     public website (how it works, roles, security, password check, FAQ)
- `privacy.html`   privacy notice
- `app.html`       portal (login, register, dashboards, courses, check-in, rosters, reports, excuses, users, audit log, security / testing / deployment / review pages)
- `css/style.css`  one shared stylesheet (no inline styles anywhere)
- `js/common.js`   theme toggle + mobile menu
- `js/landing.js`  public-site password-strength checker
- `deploy/nginx.conf`, `_headers`, `robots.txt`, `.well-known/security.txt`, `favicon.svg`  hardening/hosting extras (edit the example.edu values before going live)
- `js/app.js`      portal logic (PBKDF2 hashing, RBAC, object-level checks, check-in codes, validation, XSS escaping, CSV-injection guard, sessions, tests)

## Run with the database (recommended)
Needs Node 22.5 or newer, nothing to install:

    node server.js        # then visit http://localhost:8000

Records are saved in `data/attend.sqlite` (tables: users, courses, enrol, class_sessions, attendance, excuses, audit_log) with UNIQUE, PRIMARY KEY and CHECK constraints, so duplicate emails, duplicate check-ins and invalid statuses are rejected by the database itself. Data survives restarts and is shared across devices. Without the server (static hosting or `file://`) the portal falls back to browser storage.

**Honest limit:** this database stores what the browser sends, and the access checks still run in the browser, so it is not yet safe for real student data. Move the checks into server routes (Deployment page lists them) before a real launch.

## Tests and operations
- `npm test`: database tests (round trip, rollback, constraints, SQL-injection text, cross-site writes, headers).
- Portal Testing page: 31 automated browser checks + manual checklist.
- `node deploy/backup.js`: consistent SQLite backup (keeps 14). `deploy/secureattend.service`: systemd unit. `/healthz`: uptime check. `.env.example`: environment variables.

## Run without the database
Serve the folder and open it (recommended, Web Crypto needs a secure context):

    python3 -m http.server 8000      # then visit http://localhost:8000

Opening `index.html` directly also works in most browsers.

## Demo accounts (demo build only)
| Role     | Email               | Password       |
|----------|---------------------|----------------|
| Student  | student@ncc.edu     | Student#2026   |
| Lecturer | lecturer@ncc.edu    | Lecturer#2026  |
| Admin    | admin@ncc.edu       | Admin#2026     |

Sample courses, classmates and attendance history are created on first load.
Try: log in as the lecturer, open a session on `CSC 401`, copy the 6-digit code, then in a second tab log in as the student and check in. The roster updates live.

## Going public
1. Set `const DEMO = false;` at the top of `js/app.js` – removes demo accounts/data and enables the first-run admin setup page.
2. Replace browser storage with the Node/Express + PostgreSQL backend described on the Deployment page (schema + API table included). Client-side code cannot be the source of truth for a public site.
3. Serve over HTTPS with the headers from the Deployment page (CSP, HSTS, X-Frame-Options, secure cookies).
