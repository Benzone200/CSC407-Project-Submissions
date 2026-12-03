// One-time migration from the preserved local SQLite database and uploads.
// Set TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, and BLOB_READ_WRITE_TOKEN locally.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createClient } = require('@libsql/client');
const { put } = require('@vercel/blob');

const sourcePath = path.join(__dirname, 'Database', 'clearance.sqlite');
const schemaPath = path.join(__dirname, 'Database', 'schema.sql');
const uploadsPath = path.join(__dirname, 'uploads');
if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN || !process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error('Set TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, and BLOB_READ_WRITE_TOKEN before migration.');
}
if (!fs.existsSync(sourcePath)) throw new Error(`Preserved source database is missing: ${sourcePath}`);

const source = new DatabaseSync(sourcePath, { readOnly: true });
const destination = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
    intMode: 'number'
});

async function main() {
    const tableNames = [
        'users', 'clearance_units', 'officer_assignments', 'applications',
        'application_clearances', 'documents', 'activity_logs', 'sessions'
    ];
    const rowsByTable = Object.fromEntries(tableNames.map(name => [
        name,
        source.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()
    ]));

    await destination.executeMultiple(fs.readFileSync(schemaPath, 'utf8'));
    const unitRows = (await destination.execute('SELECT id, name FROM clearance_units ORDER BY id')).rows;
    const expectedUnits = rowsByTable.clearance_units;
    const unitsMatch = unitRows.length === expectedUnits.length && unitRows.every((row, index) =>
        Number(row.id) === Number(expectedUnits[index].id) && row.name === expectedUnits[index].name
    );
    if (!unitsMatch) throw new Error('The destination clearance units differ from the preserved source. Nothing was imported.');
    for (const name of tableNames.filter(table => table !== 'clearance_units')) {
        const count = Number((await destination.execute(`SELECT COUNT(*) AS count FROM ${name}`)).rows[0].count);
        if (count) throw new Error(`Destination table ${name} already has ${count} rows. Nothing was imported.`);
    }

    // Upload files first, without changing the source files or local database.
    const blobPaths = new Map();
    for (const document of rowsByTable.documents) {
        const originalPath = document.file_path;
        const localPath = fs.existsSync(originalPath)
            ? originalPath
            : path.join(uploadsPath, path.basename(originalPath));
        if (!fs.existsSync(localPath)) throw new Error(`Document ${document.id} is missing: ${localPath}`);
        const bytes = fs.readFileSync(localPath);
        const blob = await put(`migrated/${document.stored_filename || path.basename(localPath)}`, bytes, {
            access: 'private',
            addRandomSuffix: true,
            contentType: document.mime_type || 'application/octet-stream'
        });
        blobPaths.set(document.id, blob.pathname);
        console.log(`Copied document ${document.id} (${bytes.length} bytes).`);
    }

    const tx = await destination.transaction('write');
    try {
        for (const name of tableNames.filter(table => table !== 'clearance_units')) {
            for (const sourceRow of rowsByTable[name]) {
                const row = { ...sourceRow };
                if (name === 'documents') row.file_path = blobPaths.get(row.id);
                const columns = Object.keys(row);
                const placeholders = columns.map(() => '?').join(', ');
                await tx.execute({
                    sql: `INSERT INTO ${name} (${columns.join(', ')}) VALUES (${placeholders})`,
                    args: columns.map(column => row[column])
                });
            }
        }
        await tx.commit();
    } catch (error) {
        await tx.rollback();
        throw error;
    }

    console.log('Migration completed. Source database and uploads were left unchanged.');
}

main()
    .catch(error => {
        console.error('Migration failed:', error.message);
        process.exitCode = 1;
    })
    .finally(() => {
        source.close();
        destination.close();
    });
