const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { Readable } = require('node:stream');
const { handleUpload } = require('@vercel/blob/client');
const { get } = require('@vercel/blob');

// Import our SQLite database
const db = require('./database');
const bcrypt = require('bcryptjs');
const secureCookies = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

// Create the Express application
const app = express();
app.set('trust proxy', 1);
app.use(express.static(path.join(__dirname, 'public')));

// Allow the server to receive JSON data
app.use(express.json());
// Secure HTTP headers
app.use(helmet());
app.use(async (req, res, next) => {
    try {
        await db.initialize();
        next();
    } catch (error) {
        next(error);
    }
});

// Limit repeated login attempts
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: {
        success: false,
        message: 'Too many login attempts. Please try again in 15 minutes.'
    },
    standardHeaders: true,
    legacyHeaders: false
});

app.use('/api/login', loginLimiter);
// Read the user's login session from their browser cookie
app.use(async (req, res, next) => {
    try {
    const cookies = Object.fromEntries(
        (req.headers.cookie || '')
            .split(';')
            .filter(Boolean)
            .map(cookie => {
                const index = cookie.indexOf('=');
                return [
                    cookie.slice(0, index).trim(),
                    cookie.slice(index + 1).trim()
                ];
            })
    );

    const sessionId = cookies.sessionId;

    req.user = null;

    if (sessionId) {
        const session = await db.prepare(`
            SELECT users.id, users.full_name, users.email, users.role
            FROM sessions
            JOIN users ON users.id = sessions.user_id
            WHERE sessions.session_id = ?
            AND sessions.expires_at > ?
        `).get(sessionId, new Date().toISOString());

        if (session) {
            req.user = session;
        }
    }

    next();
    } catch (error) {
        next(error);
    }
});

// STUDENT AND STAFF LOGIN
app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: 'Email and password are required.'
            });
        }

        const user = await db.prepare(`
            SELECT * FROM users
            WHERE email = ? COLLATE NOCASE
        `).get(email.trim());

        if (!user) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        // Generate a secure random session ID
        const sessionId = crypto.randomBytes(32).toString('hex');

        const expiresAt = new Date(
            Date.now() + 2 * 60 * 60 * 1000
        ).toISOString();

        // Remove expired sessions
        await db.prepare(`
            DELETE FROM sessions WHERE expires_at <= ?
        `).run(new Date().toISOString());

        // Save the new session
        await db.prepare(`
            INSERT INTO sessions (
                session_id,
                user_id,
                session_data,
                expires_at
            )
            VALUES (?, ?, ?, ?)
        `).run(
            sessionId,
            user.id,
            JSON.stringify({ role: user.role }),
            expiresAt
        );

        // Send a secure, HTTP-only cookie
        res.cookie('sessionId', sessionId, {
            httpOnly: true,
            sameSite: 'lax',
            secure: secureCookies,
            maxAge: 2 * 60 * 60 * 1000,
            path: '/'
        });

        const redirect = user.role === 'admin'
            ? '/admin-dashboard.html'
            : user.role === 'officer'
            ? '/officer-dashboard.html'
            : '/student-dashboard.html';

        return res.json({
            message: 'Login successful!',
            redirect
        });

    } catch (error) {
        console.error('Login error:', error);

        return res.status(500).json({
            message: 'Unable to log in. Please try again.'
        });
    }
});
app.post('/api/register', async (req, res) => {
    try {
        // 1. Collect registration details
        const {
            fullName,
            email,
            matricNumber,
            department,
            level,
            password
        } = req.body;

        // 2. Validate required fields
        if (
            !fullName ||
            !email ||
            !matricNumber ||
            !department ||
            !level ||
            !password
        ) {
            return res.status(400).json({
                message: 'Please complete all required fields.'
            });
        }

        // 3. Validate password length
        if (password.length < 8) {
            return res.status(400).json({
                message: 'Password must contain at least 8 characters.'
            });
        }

        // 4. Check for an existing email or matric number
        const existingStudent = await db.prepare(`
            SELECT id FROM users
            WHERE email = ? COLLATE NOCASE
            OR matric_number = ?
        `).get(email.trim(), matricNumber.trim());

        if (existingStudent) {
            return res.status(409).json({
                message: 'Email or matric number is already registered.'
            });
        }

        // 5. Hash the password
        const passwordHash = await bcrypt.hash(password, 12);

        // 6. Save the student in SQLite
        const result = await db.prepare(`
            INSERT INTO users (
                full_name,
                email,
                matric_number,
                password_hash,
                role,
                department,
                level
            )
            VALUES (?, ?, ?, ?, 'student', ?, ?)
        `).run(
            fullName.trim(),
            email.trim(),
            matricNumber.trim(),
            passwordHash,
            department.trim(),
            level
        );

        // 7. Send success response
        return res.status(201).json({
            message: 'Your student account has been created successfully!',
            userId: Number(result.lastInsertRowid)
        });

    } catch (error) {
        console.error('Registration error:', error);

        return res.status(500).json({
            message: 'Something went wrong during registration.'
        });
    }
});

// Home route
app.get('/', (req, res) => {
    res.send('Departmental Clearance System API is running!');
});

// Route to retrieve clearance units
app.get('/api/clearance-units', async (req, res) => {
    const units = await db.prepare(
        'SELECT * FROM clearance_units'
    ).all();

    res.json(units);
});

// Start the server
const PORT = Number(process.env.PORT || 3000);

// PROTECT ROUTES THAT REQUIRE LOGIN
function requireAuth(req, res, next) {
    if (!req.user) {
        return res.status(401).json({
            message: 'Please log in to continue.'
        });
    }

    next();
}

// STUDENT-ONLY ACCESS
function requireStudent(req, res, next) {
    if (!req.user || req.user.role !== 'student') {
        return res.status(403).json({
            message: 'Student access only.'
        });
    }

    next();
}

// GET STUDENT DASHBOARD INFORMATION
app.get('/api/student/dashboard', requireStudent, async (req, res) => {
    const student = await db.prepare(`
        SELECT id, full_name, email, matric_number, department, level
        FROM users
        WHERE id = ?
    `).get(req.user.id);

    const application = await db.prepare(`
        SELECT id, academic_session, status
        FROM applications
        WHERE student_id = ?
        ORDER BY id DESC
        LIMIT 1
    `).get(req.user.id);

    let clearances = [];

    if (application) {
        clearances = await db.prepare(`
            SELECT
                application_clearances.id AS id,
                clearance_units.name,
                application_clearances.status,
                application_clearances.comments
            FROM application_clearances
            JOIN clearance_units
                ON clearance_units.id = application_clearances.unit_id
            WHERE application_clearances.application_id = ?
            ORDER BY clearance_units.id
        `).all(application.id);
    }

    res.json({
        student,
        application: application || null,
        clearances
    });
});

// SUBMIT CLEARANCE APPLICATION

app.post('/api/student/apply', requireStudent, async (req, res) => {
    try {
        const academicSession = req.body.academicSession;

        if (
            typeof academicSession !== 'string' ||
            !/^\d{4}\/\d{4}$/.test(academicSession)
        ) {
            return res.status(400).json({
                message: 'Please provide a valid academic session.'
            });
        }

        const existing = await db.prepare(`
            SELECT id FROM applications
            WHERE student_id = ? AND academic_session = ?
        `).get(req.user.id, academicSession);

        if (existing) {
            return res.status(409).json({
                message: 'You already have an application for this session.'
            });
        }

        const applicationId = await db.transaction(async transaction => {
            const result = await transaction.prepare(`
                INSERT INTO applications
                    (student_id, academic_session)
                VALUES (?, ?)
            `).run(req.user.id, academicSession);

            const applicationId = Number(result.lastInsertRowid);

            const units = await transaction.prepare(`
                SELECT id FROM clearance_units
            `).all();

            const unitsInsert = transaction.prepare(`
                INSERT INTO application_clearances
                    (application_id, unit_id)
                VALUES (?, ?)
            `);

            for (const unit of units) {
                await unitsInsert.run(applicationId, unit.id);
            }
            return Number(result.lastInsertRowid);
        });

        return res.status(201).json({
            message: 'Clearance application submitted successfully!',
            applicationId
        });

    } catch (error) {
        console.error('Application error:', error);

        return res.status(500).json({
            message: 'Unable to submit your application.'
        });
    }
});


app.post('/api/logout', async (req, res) => {
    const cookies = Object.fromEntries(
        (req.headers.cookie || '')
            .split(';')
            .filter(Boolean)
            .map(cookie => {
                const index = cookie.indexOf('=');
                return [
                    cookie.slice(0, index).trim(),
                    cookie.slice(index + 1).trim()
                ];
            })
    );

    const sessionId = cookies.sessionId;

    if (sessionId) {
        await db.prepare(
            'DELETE FROM sessions WHERE session_id = ?'
        ).run(sessionId);
    }

    res.clearCookie('sessionId', {
        httpOnly: true,
        sameSite: 'lax',
        secure: secureCookies,
        path: '/'
    });

    res.json({ message: 'Logged out successfully.' });
});

function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== 'admin') {
        return res.status(403).json({
            success: false,
            message: 'Admin access required.'
        });
    }
    next();
}

// ADMIN DASHBOARD STATISTICS AND APPLICATIONS
app.get('/api/admin/dashboard', requireAuth, requireAdmin, async (req, res) => {
    try {
        const totalStudents = (await db.prepare(
            "SELECT COUNT(*) AS count FROM users WHERE role = 'student'"
        ).get()).count;

        const totalApplications = (await db.prepare(
            "SELECT COUNT(*) AS count FROM applications"
        ).get()).count;

        const completedApplications = (await db.prepare(
            "SELECT COUNT(*) AS count FROM applications WHERE status = 'completed'"
        ).get()).count;

        const applications = await db.prepare(`
            SELECT
                applications.id,
                applications.academic_session,
                applications.status,
                applications.submitted_at,
                users.full_name,
                users.matric_number
            FROM applications
            JOIN users ON applications.student_id = users.id
            ORDER BY applications.submitted_at DESC
        `).all();

        res.json({
            success: true,
            totalStudents,
            totalApplications,
            completedApplications,
            applications
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: 'Could not load admin dashboard.' });
    }
});

// GET ALL OFFICERS
app.get('/api/admin/officers', requireAuth, requireAdmin, async (req, res) => {
    const officers = await db.prepare(
        "SELECT id, full_name, email FROM users WHERE role = 'officer' ORDER BY full_name"
    ).all();

    res.json({ success: true, officers });
});

// GET ALL CLEARANCE UNITS
app.get('/api/admin/units', requireAuth, requireAdmin, async (req, res) => {
    const units = await db.prepare(
        'SELECT id, name FROM clearance_units ORDER BY id'
    ).all();

    res.json({ success: true, units });
});

// CREATE OFFICER ACCOUNT
app.post('/api/admin/officers', requireAuth, requireAdmin, async (req, res) => {
    try {
        const { fullName, email, password } = req.body;

        if (!fullName || !email || !password) {
            return res.status(400).json({
                success: false,
                message: 'All fields are required.'
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                success: false,
                message: 'Password must contain at least 8 characters.'
            });
        }

        const existing = await db.prepare(
            'SELECT id FROM users WHERE email = ?'
        ).get(email.trim());

        if (existing) {
            return res.status(409).json({
                success: false,
                message: 'An account with this email already exists.'
            });
        }

        const passwordHash = await bcrypt.hash(password, 12);

        await db.prepare(`
            INSERT INTO users (full_name, email, password_hash, role, department)
            VALUES (?, ?, ?, 'officer', 'Computer Science')
        `).run(fullName.trim(), email.trim().toLowerCase(), passwordHash);

        res.status(201).json({
            success: true,
            message: 'Officer account created successfully.'
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: 'Could not create officer account.' });
    }
});

// ASSIGN OFFICER TO A CLEARANCE UNIT
app.post('/api/admin/assignments', requireAuth, requireAdmin, async (req, res) => {
    try {
        const { officerId, unitId } = req.body;

        if (!officerId || !unitId) {
            return res.status(400).json({
                success: false,
                message: 'Select an officer and a clearance unit.'
            });
        }

        const officer = await db.prepare(
            "SELECT id FROM users WHERE id = ? AND role = 'officer'"
        ).get(officerId);

        const unit = await db.prepare(
            'SELECT id FROM clearance_units WHERE id = ?'
        ).get(unitId);

        if (!officer || !unit) {
            return res.status(404).json({
                success: false,
                message: 'Officer or clearance unit not found.'
            });
        }

        await db.prepare(`
            INSERT INTO officer_assignments (officer_id, unit_id, assigned_by)
            VALUES (?, ?, ?)
        `).run(officerId, unitId, req.user.id);

        res.status(201).json({
            success: true,
            message: 'Officer assigned successfully.'
        });
    } catch (error) {
        if (String(error.message).includes('UNIQUE')) {
            return res.status(409).json({
                success: false,
                message: 'This officer is already assigned to that unit.'
            });
        }

        console.error(error);
        res.status(500).json({ success: false, message: 'Could not assign officer.' });
    }
});

function requireOfficer(req, res, next) {
    if (!req.user || req.user.role !== 'officer') {
        return res.status(403).json({
            success: false,
            message: 'Officer access required.'
        });
    }
    next();
}

// LOAD REQUESTS ASSIGNED TO THE LOGGED-IN OFFICER
app.get('/api/officer/dashboard', requireAuth, requireOfficer, async (req, res) => {
    try {
        const requests = await db.prepare(`
            SELECT
                ac.id AS clearance_id,
                ac.status,
                ac.comments,
                cu.name AS unit_name,
                a.id AS application_id,
                a.academic_session,
                u.full_name AS student_name,
                u.matric_number
            FROM application_clearances ac
            JOIN clearance_units cu ON ac.unit_id = cu.id
            JOIN applications a ON ac.application_id = a.id
            JOIN users u ON a.student_id = u.id
            JOIN officer_assignments oa
                ON oa.unit_id = ac.unit_id
                AND oa.officer_id = ?
            ORDER BY a.submitted_at DESC
        `).all(req.user.id);

        res.json({
            success: true,
            officerName: req.user.full_name,
            requests
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            success: false,
            message: 'Could not load officer requests.'
        });
    }
});

// APPROVE OR REJECT A CLEARANCE REQUEST
app.post('/api/officer/clearances/:id/review', requireAuth, requireOfficer, async (req, res) => {
    try {
        const clearanceId = Number(req.params.id);
        const { status, comments } = req.body;

        if (!Number.isInteger(clearanceId) || clearanceId < 1) {
            return res.status(400).json({
                success: false,
                message: 'Invalid clearance request.'
            });
        }

        if (!['approved', 'rejected'].includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Choose approve or reject.'
            });
        }

        if (status === 'rejected' && !String(comments || '').trim()) {
            return res.status(400).json({
                success: false,
                message: 'Please provide a reason for rejection.'
            });
        }

        const assignment = await db.prepare(`
            SELECT ac.id, ac.application_id
            FROM application_clearances ac
            JOIN officer_assignments oa
                ON oa.unit_id = ac.unit_id
                AND oa.officer_id = ?
            WHERE ac.id = ?
        `).get(req.user.id, clearanceId);

        if (!assignment) {
            return res.status(404).json({
                success: false,
                message: 'Request not found or not assigned to you.'
            });
        }

        await db.transaction(async transaction => {
            await transaction.prepare(`
                UPDATE application_clearances
                SET status = ?,
                    comments = ?,
                    officer_id = ?,
                    reviewed_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(status, String(comments || '').trim(), req.user.id, clearanceId);

            const remaining = (await transaction.prepare(`
                SELECT COUNT(*) AS count
                FROM application_clearances
                WHERE application_id = ? AND status != 'approved'
            `).get(assignment.application_id)).count;

            const newApplicationStatus = remaining === 0
                ? 'completed'
                : 'in_progress';

            await transaction.prepare(`
                UPDATE applications
                SET status = ?,
                    completed_at = CASE
                        WHEN ? = 'completed' THEN CURRENT_TIMESTAMP
                        ELSE NULL
                    END
                WHERE id = ?
            `).run(
                newApplicationStatus,
                newApplicationStatus,
                assignment.application_id
            );

        });

        res.json({
            success: true,
            message: `Clearance ${status} successfully.`
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            success: false,
            message: 'Could not review clearance request.'
        });
    }
});
// Direct private Blob uploads keep document bytes out of the function request.
app.post('/api/student/upload/:clearanceId', requireAuth, requireStudent, async (req, res) => {
    try {
        const clearanceId = Number(req.params.clearanceId);
        const clearance = await db.prepare(`
            SELECT ac.id
            FROM application_clearances ac
            JOIN applications a ON a.id = ac.application_id
            WHERE ac.id = ? AND a.student_id = ?
        `).get(clearanceId, req.user.id);
        if (!clearance) return res.status(404).json({ success: false, message: 'Clearance request not found.' });

        const response = await handleUpload({
            body: req.body,
            request: req,
            onBeforeGenerateToken: async (pathname, clientPayload) => {
                const payload = JSON.parse(clientPayload || '{}');
                if (Number(payload.clearanceId) !== clearanceId) throw new Error('Invalid clearance request.');
                return {
                    allowedContentTypes: ['application/pdf', 'image/jpeg', 'image/png'],
                    maximumSizeInBytes: 5 * 1024 * 1024,
                    addRandomSuffix: true,
                    access: 'private',
                    tokenPayload: JSON.stringify({
                        clearanceId,
                        userId: req.user.id,
                        originalFilename: payload.originalFilename,
                        mimeType: payload.mimeType,
                        fileSize: payload.fileSize
                    })
                };
            },
            onUploadCompleted: async ({ blob, tokenPayload }) => {
                const payload = JSON.parse(tokenPayload || '{}');
                const owner = await db.prepare(`
                    SELECT ac.id
                    FROM application_clearances ac
                    JOIN applications a ON a.id = ac.application_id
                    WHERE ac.id = ? AND a.student_id = ?
                `).get(payload.clearanceId, payload.userId);
                if (!owner) throw new Error('Clearance request is no longer available.');
                await db.prepare(`
                    INSERT INTO documents (
                        application_clearance_id, uploaded_by, original_filename,
                        stored_filename, file_path, mime_type, file_size
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                `).run(
                    owner.id, payload.userId,
                    String(payload.originalFilename || 'document').slice(0, 255),
                    blob.pathname, blob.pathname, payload.mimeType || blob.contentType,
                    Number(payload.fileSize || blob.size)
                );
            }
        });
        res.status(200).json(response);
    } catch (error) {
        console.error('Upload token error:', error);
        res.status(400).json({ success: false, message: 'Unable to authorize this document upload.' });
    }
});
// OFFICER DOWNLOADS STUDENT DOCUMENT
app.get(
    '/api/officer/clearances/:id/document',
    requireAuth,
    requireOfficer,
    async (req, res) => {
        try {
            const document = await db.prepare(`
                SELECT d.file_path, d.original_filename
                FROM documents d
                JOIN application_clearances ac
                    ON ac.id = d.application_clearance_id
                JOIN officer_assignments oa
                    ON oa.unit_id = ac.unit_id
                WHERE ac.id = ?
                AND oa.officer_id = ?
                ORDER BY d.id DESC
                LIMIT 1
            `).get(req.params.id, req.user.id);

            if (!document) {
                return res.status(404).send('Document not found.');
            }
            const blob = await get(document.file_path, { access: 'private' });
            if (!blob || blob.statusCode !== 200 || !blob.stream) return res.status(404).send('Document not found.');
            res.setHeader('Content-Type', blob.blob.contentType || 'application/octet-stream');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Cache-Control', 'private, no-store');
            res.setHeader('Content-Disposition', `attachment; filename="${path.basename(document.original_filename).replace(/["\r\n]/g, '_')}"`);
            Readable.fromWeb(blob.stream).pipe(res);

        } catch (error) {
            console.error(error);
            res.status(500).send('Unable to download document.');
        }
    }
);
if (!process.env.VERCEL) {
    app.listen(PORT, () => console.log(`Server running at http://localhost:${PORT}`));
}

module.exports = app;
