# Departmental Clearance System

This is a Vercel-ready copy of the existing Express application. It keeps the original clearance workflow and moves persistent data to Turso (libSQL, SQLite-compatible) and documents to a private Vercel Blob store. The local SQLite database and uploads are retained as migration sources and excluded from Git.

## Deploy on Vercel

1. Create a **private** GitHub repository and import it into Vercel.
2. Add the Turso database integration and a **private** Vercel Blob store to the Vercel project. Keep the integration-provided credentials in Vercel environment variables; never put them in this repository.
3. Deploy. Vercel detects the Express app automatically; dependency installation bundles the browser upload client. The app requires Node.js 22 or newer.
4. Before moving production traffic, migrate the preserved database and documents as described below. Verify student, admin, and officer accounts and document downloads after migration.

The app does not initialize or seed a hosted database with user rows. `Database/schema.sql` creates the tables and standard clearance units only. The login cookie is HTTP-only, SameSite=Lax, and Secure in production.

## Migrate existing records and documents

The original source files are `Database/clearance.sqlite` and `uploads/`. They are ignored by Git. Keep your separate original project copy unchanged. If you clone this repository into a new folder before migration, copy those two source items into the matching folders in that local clone first; do not add them to Git.

1. Create an empty Turso database and a private Blob store. Do not point the migration at a database that contains records you want to keep; the migration stops if non-unit tables already contain rows or if the standard units differ.
2. In a local terminal in this project, install dependencies with `npm install` and set `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, and `BLOB_READ_WRITE_TOKEN` for that terminal session.
3. Run `node import-existing-data.js` once. It copies documents to private Blob storage and imports the SQLite rows with their original IDs. The local database and uploads are read only from the script's perspective. It stops instead of overwriting existing destination records.
4. Confirm the migration completed, then set the same Turso and Blob credentials in the Vercel project's production environment and redeploy.

Never commit `.env` files, the SQLite database, or anything inside `uploads/`.
