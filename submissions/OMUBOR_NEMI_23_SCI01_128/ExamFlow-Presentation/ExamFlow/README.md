# ExamFlow — full-stack examination scheduling system

## Start on Windows, macOS or Linux
Install Python 3.11 or newer from python.org (on Windows select Add Python to PATH). Extract the ZIP, open a terminal in this folder and run `python app.py` (or `python3 app.py`). On Windows you can also double-click Start-Windows.bat. Open http://127.0.0.1:8000 in your browser. On first run the terminal displays the administrator username `admin` and a randomly generated password. Copy it and change it on first login. Keep the terminal open while using the website. No pip packages or XAMPP needed. SQLite automatically creates examflow.sqlite3.

## Workflow
1. Create departments, courses (with expected enrollment), and venues.
2. Create invigilator and student accounts with temporary passwords of at least 12 characters. Share credentials privately. Each user must change their initial password.
3. Register each student for their courses; accurate registrations are essential for personalized schedules and cross-department conflict detection.
4. Set session, semester and exam date range. Generate the draft or manually add/reschedule exams. Review any unscheduled courses. Publish once all courses are scheduled and validated.
5. Students and invigilators sign in to see their own published examinations. The administrator sees all exams. Use search, CSV export or browser Print. Publish announcements under Notices.
6. To revise a published timetable, edit the draft and publish again. Published records are snapshots; later registrations are reflected only after republishing.

## Architecture and limitations
Python standard-library HTTP backend, SQLite relational database, responsive server-rendered HTML/CSS. Role checks, salted PBKDF2 password hashes, expiring sessions, CSRF checks, parameterized SQL, and audit log. The greedy algorithm uses three fixed two-hour slots, one venue and one invigilator per course, and treats same-department/level groups conservatively. It checks actual shared student registrations, capacity, dates and resource clashes. It may not find a feasible solution even when one exists. The system manages one active academic period and one published snapshot; no historical archive, email/SMS or self-service registration is included. Admins manage accounts and reset passwords. No live hosting is included.

For local use only by default. Before internet deployment use a production-grade server/reverse proxy, HTTPS, EXAMFLOW_HTTPS=1, restricted database file permissions, login rate limits, monitoring, backups and a security review. The built-in Python HTTP server is for development, not public production. Back up the SQLite file with the server stopped. Do not delete it unless intentionally resetting the system.

Run `python test_app.py` to test the database and scheduling logic with temporary data.
