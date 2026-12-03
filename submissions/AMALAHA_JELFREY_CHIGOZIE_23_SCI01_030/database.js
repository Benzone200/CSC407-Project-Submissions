const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@libsql/client');

const localDatabasePath = process.env.DATABASE_PATH || path.join(
    __dirname,
    'Database',
    'clearance.sqlite'
);
const databaseUrl = process.env.TURSO_DATABASE_URL || `file:${localDatabasePath}`;
const client = createClient({
    url: databaseUrl,
    authToken: process.env.TURSO_AUTH_TOKEN,
    intMode: 'number'
});

let initialization;

function plainRow(row) {
    if (!row) return undefined;
    return typeof row.toJSON === 'function'
        ? row.toJSON()
        : Object.fromEntries(Object.keys(row).map(key => [key, row[key]]));
}

function executorFor(executor) {
    return {
        prepare(sql) {
            return {
                async get(...args) {
                    const result = await executor.execute({ sql, args });
                    return plainRow(result.rows[0]);
                },
                async all(...args) {
                    const result = await executor.execute({ sql, args });
                    return result.rows.map(plainRow);
                },
                async run(...args) {
                    const result = await executor.execute({ sql, args });
                    return {
                        changes: Number(result.rowsAffected || 0),
                        lastInsertRowid: Number(result.lastInsertRowid || 0)
                    };
                }
            };
        }
    };
}

const db = {
    ...executorFor(client),
    async initialize() {
        if (!initialization) {
            const schema = fs.readFileSync(
                path.join(__dirname, 'Database', 'schema.sql'),
                'utf8'
            );
            initialization = client.executeMultiple(schema);
        }
        return initialization;
    },
    async transaction(work) {
        const transaction = await client.transaction('write');
        try {
            const value = await work(executorFor(transaction));
            await transaction.commit();
            return value;
        } catch (error) {
            await transaction.rollback();
            throw error;
        }
    },
    close() {
        client.close();
    },
    client
};

module.exports = db;
