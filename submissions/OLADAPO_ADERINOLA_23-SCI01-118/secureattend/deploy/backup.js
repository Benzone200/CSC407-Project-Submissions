'use strict';
/* Consistent SQLite backup:  node deploy/backup.js [backup-dir]   (run nightly from cron/systemd timer). Keeps the newest 14 copies. */
const fs = require('fs'), path = require('path'), { DatabaseSync } = require('node:sqlite');
const src = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'attend.sqlite');
const dir = process.argv[2] || path.join(path.dirname(src), 'backups');
fs.mkdirSync(dir, { recursive: true });
const out = path.join(dir, 'attend-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sqlite');
const db = new DatabaseSync(src); db.exec("VACUUM INTO '" + out.replace(/'/g, "''") + "'"); db.close();
fs.readdirSync(dir).filter(f => f.startsWith('attend-')).sort().slice(0, -14).forEach(f => fs.unlinkSync(path.join(dir, f)));
console.log('Backup written:', out);
