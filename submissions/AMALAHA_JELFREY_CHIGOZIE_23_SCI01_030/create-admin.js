
const db = require('./database.js');
const bcrypt = require('bcryptjs');
const readline = require('readline/promises');

async function createAdmin() {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });

    try {
        await db.initialize();
        const fullName = await rl.question('Admin full name: ');
        const email = await rl.question('Admin email: ');
        const password = await rl.question('Admin password (minimum 8 characters): ');

        if (!fullName.trim() || !email.trim() || password.length < 8) {
            console.log('Please enter valid details. Password must be at least 8 characters.');
            return;
        }

        const existing = await db.prepare(
            'SELECT id FROM users WHERE email = ?'
        ).get(email.trim().toLowerCase());

        if (existing) {
            console.log('An account with this email already exists.');
            return;
        }

        const passwordHash = await bcrypt.hash(password, 12);

        await db.prepare(`
            INSERT INTO users (full_name, email, password_hash, role, department)
            VALUES (?, ?, ?, 'admin', 'Computer Science')
        `).run(fullName.trim(), email.trim().toLowerCase(), passwordHash);

        console.log('Administrator account created successfully!');
    } catch (error) {
        console.error('Error:', error.message);
    } finally {
        rl.close();
        db.close();
    }
}

createAdmin();
