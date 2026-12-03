import { upload } from '@vercel/blob/client';
const registrationForm = document.getElementById('registrationForm');

if (registrationForm) {
    registrationForm.addEventListener('submit', async function (event) {
        event.preventDefault();

        // Collect the student's information
        const fullName = document.getElementById('fullName').value.trim();
        const email = document.getElementById('email').value.trim();
        const matricNumber = document.getElementById('matricNumber').value.trim();
        const department = document.getElementById('department').value;
        const level = document.getElementById('level').value;
        const password = document.getElementById('password').value;
        const confirmPassword = document.getElementById('confirmPassword').value;

        const message = document.getElementById('registrationMessage');
        const button = registrationForm.querySelector('button[type="submit"]');

        // Check that passwords match
        if (password !== confirmPassword) {
            message.textContent = 'Your passwords do not match.';
            message.style.color = 'red';
            return;
        }

        // Basic password length check
        if (password.length < 8) {
            message.textContent = 'Password must contain at least 8 characters.';
            message.style.color = 'red';
            return;
        }

        // Prepare the information for the backend
        const studentData = {
            fullName,
            email,
            matricNumber,
            department,
            level,
            password
        };

        try {
            button.disabled = true;
            button.textContent = 'Creating Account...';

            // Send information to the backend
            const response = await fetch('/api/register', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(studentData)
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || 'Registration failed.');
            }

            message.textContent = result.message;
            message.style.color = 'green';

            registrationForm.reset();

        } catch (error) {
            message.textContent = error.message;
            message.style.color = 'red';

        } finally {
            button.disabled = false;
            button.textContent = 'Create Account';
        }
    });
}
const loginForm = document.getElementById('loginForm');

if (loginForm) {
    loginForm.addEventListener('submit', async function (event) {
        event.preventDefault();

        const email = document.getElementById('loginEmail').value.trim();
        const password = document.getElementById('loginPassword').value;

        const message = document.getElementById('loginMessage');
        const button = loginForm.querySelector('button');

        try {
            button.disabled = true;
            button.textContent = 'Logging in...';

            const response = await fetch('/api/login', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ email, password })
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message);
            }

            message.textContent = 'Login successful!';
            message.style.color = 'green';

            window.location.href = result.redirect;

        } catch (error) {
            message.textContent = error.message;
            message.style.color = 'red';

        } finally {
            button.disabled = false;
            button.textContent = 'Login';
        }
    });
}

const clearanceList = document.getElementById('clearanceList');

if (clearanceList) {
    async function loadStudentDashboard() {
        try {
            const response = await fetch('/api/student/dashboard');

            if (response.status === 401 || response.status === 403) {
                window.location.href = '/login.html';
                return;
            }

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.message);
            }

            document.getElementById('studentName').textContent =
                data.student.full_name;

            document.getElementById('applicationStatus').textContent =
                data.application
                    ? data.application.status.replace('_', ' ')
                    : 'Not submitted';

            const approved = data.clearances.filter(
                item => item.status === 'approved'
            ).length;

            document.getElementById('approvedCount').textContent =
                `${approved} / ${data.clearances.length || 5}`;

            if (!data.application) {
                clearanceList.textContent =
                    'You have not submitted a clearance application yet.';
                return;
            }

            clearanceList.replaceChildren();

            data.clearances.forEach(item => {
                const row = document.createElement('div');
                row.className = 'clearance-item';

                const name = document.createElement('strong');
                name.textContent = item.name;

                const status = document.createElement('span');
                status.textContent =
                    item.status.charAt(0).toUpperCase() +
                    item.status.slice(1);

                status.className = `status-${item.status}`;

                row.append(name, status);
                

    // Document upload control
if (item.status.toLowerCase() !== 'approved') {
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.pdf,.jpg,.jpeg,.png';

    const clearButton = document.createElement('button');
    clearButton.textContent = 'Remove Selected File';

    clearButton.addEventListener('click', () => {
        fileInput.value = '';
    });

    const uploadButton = document.createElement('button');
    uploadButton.textContent = 'Upload Document';

    uploadButton.addEventListener('click', async () => {
        if (!fileInput.files.length) {
            alert('Please select a document first.');
            return;
        }

        try {
            const file = fileInput.files[0];
            const allowed = ['application/pdf', 'image/jpeg', 'image/png'];
            if (!allowed.includes(file.type) || file.size > 5 * 1024 * 1024) {
                alert('Choose a PDF, JPG, or PNG file no larger than 5 MB.');
                return;
            }
            await upload(`clearance/${item.id}/${file.name}`, file, {
                access: 'private',
                handleUploadUrl: `/api/student/upload/${item.id}`,
                clientPayload: JSON.stringify({
                    clearanceId: item.id,
                    originalFilename: file.name,
                    mimeType: file.type,
                    fileSize: file.size
                })
            });
            alert('Document uploaded successfully.');
        } catch (error) {
            alert('Document upload failed.');
        }
    });

    row.append(fileInput, clearButton, uploadButton);
}

    
                clearanceList.appendChild(row);
            });

        } catch (error) {
            clearanceList.textContent =
                'Unable to load your clearance information.';
        }
    }

    loadStudentDashboard();
}

// SUBMIT APPLICATION
const applyButton = document.getElementById('applyButton');

if (applyButton) {
    applyButton.addEventListener('click', async () => {
        const academicSession = prompt(
            'Enter your academic session (e.g. 2026/2027):'
        );

        if (!academicSession) return;

        try {
            const response = await fetch('/api/student/apply', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ academicSession })
            });

            const result = await response.json();

            alert(result.message);

            if (response.ok) {
                window.location.reload();
            }

        } catch (error) {
            alert('Unable to submit your application.');
        }
    });
}

// LOGOUT
const logoutButton = document.getElementById('logoutButton');

if (logoutButton) {
    logoutButton.addEventListener('click', async () => {
        await fetch('/api/logout', { method: 'POST' });
        window.location.href = '/login.html';
    });
}
// ADMIN DASHBOARD FUNCTIONALITY

const officerForm = document.getElementById('officerForm');
const assignmentForm = document.getElementById('assignmentForm');

async function loadAdminDashboard() {
    try {
        const response = await fetch('/api/admin/dashboard');

        if (response.status === 401 || response.status === 403) {
            window.location.href = 'login.html';
            return;
        }

        const data = await response.json();

        if (!data.success) return;

        document.getElementById('totalStudents').textContent = data.totalStudents;
        document.getElementById('totalApplications').textContent = data.totalApplications;
        document.getElementById('completedApplications').textContent = data.completedApplications;

        const container = document.getElementById('adminApplications');
        container.innerHTML = '';

        if (data.applications.length === 0) {
            container.textContent = 'No clearance applications yet.';
            return;
        }

        const table = document.createElement('table');
        table.className = 'admin-table';

        table.innerHTML = `
            <thead>
                <tr>
                    <th>Student</th>
                    <th>Matric Number</th>
                    <th>Session</th>
                    <th>Status</th>
                </tr>
            </thead>
            <tbody></tbody>
        `;

        const tbody = table.querySelector('tbody');

        data.applications.forEach(application => {
            const row = document.createElement('tr');

            [
                application.full_name,
                application.matric_number,
                application.academic_session,
                application.status
            ].forEach(value => {
                const cell = document.createElement('td');
                cell.textContent = value || '-';
                row.appendChild(cell);
            });

            tbody.appendChild(row);
        });

        container.appendChild(table);

    } catch (error) {
        console.error('Admin dashboard error:', error);
    }
}

// CREATE OFFICER
if (officerForm) {
    officerForm.addEventListener('submit', async (event) => {
        event.preventDefault();

        const message = document.getElementById('officerMessage');

        const response = await fetch('/api/admin/officers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                fullName: document.getElementById('officerName').value,
                email: document.getElementById('officerEmail').value,
                password: document.getElementById('officerPassword').value
            })
        });

        const data = await response.json();
        message.textContent = data.message;

        if (data.success) {
            officerForm.reset();
            loadAdminOfficers();
        }
    });
}

// LOAD OFFICERS AND UNITS
async function loadAdminOfficers() {
    const response = await fetch('/api/admin/officers');
    const data = await response.json();

    if (!data.success) return;

    const select = document.getElementById('officerSelect');
    select.innerHTML = '<option value="">Select Officer</option>';

    data.officers.forEach(officer => {
        const option = document.createElement('option');
        option.value = officer.id;
        option.textContent = officer.full_name;
        select.appendChild(option);
    });
}

async function loadAdminUnits() {
    const response = await fetch('/api/admin/units');
    const data = await response.json();

    if (!data.success) return;

    const select = document.getElementById('unitSelect');
    select.innerHTML = '<option value="">Select Clearance Unit</option>';

    data.units.forEach(unit => {
        const option = document.createElement('option');
        option.value = unit.id;
        option.textContent = unit.name;
        select.appendChild(option);
    });
}

// ASSIGN OFFICER
if (assignmentForm) {
    assignmentForm.addEventListener('submit', async (event) => {
        event.preventDefault();

        const message = document.getElementById('assignmentMessage');

        const response = await fetch('/api/admin/assignments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                officerId: document.getElementById('officerSelect').value,
                unitId: document.getElementById('unitSelect').value
            })
        });

        const data = await response.json();
        message.textContent = data.message;

        if (data.success) assignmentForm.reset();
    });
}

// RUN ONLY ON ADMIN DASHBOARD
if (document.getElementById('officerForm')) {
    loadAdminDashboard();
    loadAdminOfficers();
    loadAdminUnits();
}

// OFFICER DASHBOARD

async function loadOfficerDashboard() {
    const container = document.getElementById('officerRequests');

    try {
        const response = await fetch('/api/officer/dashboard');

        if (response.status === 401 || response.status === 403) {
            window.location.href = 'login.html';
            return;
        }

        const data = await response.json();

        if (!data.success) {
            container.textContent = data.message || 'Unable to load requests.';
            return;
        }

        document.getElementById('officerName').textContent = data.officerName;

        container.innerHTML = '';

        if (data.requests.length === 0) {
            container.textContent = 'No clearance requests assigned to you yet.';
            return;
        }

        data.requests.forEach(request => {
            const card = document.createElement('div');
            card.className = 'clearance-card';

            const heading = document.createElement('h3');
            heading.textContent = request.student_name;

            const details = document.createElement('p');
            details.textContent =
                `Matric Number: ${request.matric_number} | Unit: ${request.unit_name} | Session: ${request.academic_session}`;

            const status = document.createElement('p');
            status.textContent = `Status: ${request.status}`;

            const comments = document.createElement('p');
            comments.textContent = `Previous comment: ${request.comments || 'None'}`;

            card.append(heading, details, status, comments);
            const documentLink = document.createElement('a');

documentLink.href =
    `/api/officer/clearances/${request.clearance_id}/document`;

documentLink.textContent = 'Download Supporting Document';
documentLink.style.display = 'block';
documentLink.style.margin = '10px 0';

card.appendChild(documentLink);

            if (request.status !== 'approved') {
                const commentInput = document.createElement('textarea');
                commentInput.placeholder = 'Enter a comment (required for rejection)';

                const approveButton = document.createElement('button');
                approveButton.textContent = 'Approve';

                approveButton.addEventListener('click', () => {
                    reviewClearance(request.clearance_id, 'approved', commentInput.value);
                });

                const rejectButton = document.createElement('button');
                rejectButton.textContent = 'Reject';

                rejectButton.addEventListener('click', () => {
                    reviewClearance(request.clearance_id, 'rejected', commentInput.value);
                });

                card.append(commentInput, approveButton, rejectButton);
            }

            container.appendChild(card);
        });

    } catch (error) {
        console.error(error);
        container.textContent = 'Unable to connect to the server.';
    }
}

async function reviewClearance(id, status, comments) {
    const response = await fetch(`/api/officer/clearances/${id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, comments })
    });

    const data = await response.json();
    alert(data.message);

    if (data.success) loadOfficerDashboard();
}

if (document.getElementById('officerRequests')) {
    loadOfficerDashboard();
}
