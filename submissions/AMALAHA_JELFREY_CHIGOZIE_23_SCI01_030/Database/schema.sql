
PRAGMA foreign_keys = ON;

-- 1. USERS TABLE
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    matric_number TEXT UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL
        CHECK (role IN ('student', 'officer', 'admin')),
    department TEXT NOT NULL DEFAULT 'Computer Science',
    level TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CHECK (
        (role = 'student' AND matric_number IS NOT NULL)
        OR
        (role IN ('officer', 'admin') AND matric_number IS NULL)
    )
);

-- 2. CLEARANCE UNITS TABLE
CREATE TABLE IF NOT EXISTS clearance_units (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. OFFICER ASSIGNMENTS TABLE
CREATE TABLE IF NOT EXISTS officer_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    officer_id INTEGER NOT NULL,
    unit_id INTEGER NOT NULL,
    assigned_by INTEGER NOT NULL,
    assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    UNIQUE (officer_id, unit_id),

    FOREIGN KEY (officer_id)
        REFERENCES users(id),

    FOREIGN KEY (unit_id)
        REFERENCES clearance_units(id),

    FOREIGN KEY (assigned_by)
        REFERENCES users(id)
);

-- 4. APPLICATIONS TABLE
CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    academic_session TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'in_progress', 'completed')),
    submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT,

    UNIQUE (student_id, academic_session),

    FOREIGN KEY (student_id)
        REFERENCES users(id)
);

-- 5. APPLICATION CLEARANCES TABLE
CREATE TABLE IF NOT EXISTS application_clearances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    application_id INTEGER NOT NULL,
    unit_id INTEGER NOT NULL,
    officer_id INTEGER,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
    comments TEXT,
    reviewed_at TEXT,

    UNIQUE (application_id, unit_id),

    FOREIGN KEY (application_id)
        REFERENCES applications(id),

    FOREIGN KEY (unit_id)
        REFERENCES clearance_units(id),

    FOREIGN KEY (officer_id, unit_id)
        REFERENCES officer_assignments(officer_id, unit_id)
);

-- 6. DOCUMENTS TABLE
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    application_clearance_id INTEGER NOT NULL,
    uploaded_by INTEGER NOT NULL,
    original_filename TEXT NOT NULL,
    stored_filename TEXT NOT NULL,
    file_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL CHECK (file_size > 0),
    uploaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (application_clearance_id)
        REFERENCES application_clearances(id),

    FOREIGN KEY (uploaded_by)
        REFERENCES users(id)
);

-- 7. ACTIVITY LOGS TABLE
CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    action TEXT NOT NULL,
    entity_type TEXT,
    entity_id INTEGER,
    details TEXT,
    ip_address TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE SET NULL
);

-- 8. SESSIONS TABLE
CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    session_data TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
);

-- INDEXES
CREATE INDEX IF NOT EXISTS idx_users_role
ON users(role);

CREATE INDEX IF NOT EXISTS idx_applications_student
ON applications(student_id);

CREATE INDEX IF NOT EXISTS idx_applications_status
ON applications(status);

CREATE INDEX IF NOT EXISTS idx_clearances_application
ON application_clearances(application_id);

CREATE INDEX IF NOT EXISTS idx_clearances_officer
ON application_clearances(officer_id);

CREATE INDEX IF NOT EXISTS idx_documents_clearance
ON documents(application_clearance_id);

CREATE INDEX IF NOT EXISTS idx_logs_user
ON activity_logs(user_id);

CREATE INDEX IF NOT EXISTS idx_sessions_user
ON sessions(user_id);

-- FIVE CLEARANCE UNITS
INSERT OR IGNORE INTO clearance_units (name, description)
VALUES
('Departmental Office', 'Departmental administrative clearance'),
('Academic Adviser', 'Academic adviser clearance'),
('Departmental Library', 'Library clearance'),
('Laboratory / ICT Unit', 'Laboratory and ICT clearance'),
('Project Coordinator', 'Final year project clearance');

