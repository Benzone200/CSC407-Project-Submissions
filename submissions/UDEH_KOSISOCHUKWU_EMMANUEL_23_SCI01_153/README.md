# Emergency Contact Management System (ECMS)

**Student Name:** Udeh Kosisochukwu Emmanuel  
**Matric Number:** 23/SCI01/153  
**Course Code:** CSC407 – Net-Centric Computing  
**Institution:** Afe Babalola University (ABUAD)  

---

## Project Description

**Emergency Contact Management System (ECMS)** is a full-stack web application for managing verified personal emergency contacts, medical/safety profiles, institutional campus emergency hotlines, deterministic multi-tier priority escalation (`Primary` -> `Secondary` -> `Tertiary`), and security audit logs.

## Technology Stack

- **Frontend:** Next.js 15 (App Router), React, TypeScript, Tailwind CSS, Zod, `/api/*` server-side proxy, nonce-based Content Security Policy (CSP), Light/Dark mode
- **Backend:** Python, Flask (modular Blueprints: `auth`, `public`, `user`, `coordinator`, `admin`), domain services (`contacts`, `escalation`, `notifications`), `Africa/Lagos` (WAT) timestamps
- **Database:** PostgreSQL via SQLAlchemy (`backend/schema.sql`), with environment-driven SQLite fallback for local development and testing
- **Security Controls:** `bcrypt` password hashing (cost factor 12), 5-attempt / 15-minute account lockout, IP rate limiting, CSRF + `Origin` validation, `HttpOnly`/`SameSite=Lax` session cookies, RBAC, and record ownership isolation

## Submission Contents

- `Emergency_Contact_Management_System.zip` — Complete source code (`backend/`, `frontend/`, `docs/`, `README.md`, `DEPLOYMENT.md`, `render.yaml`, `Procfile`, and automated `pytest`, `Vitest`, and `Playwright` test suites).

## Quick Local Setup (After Extracting `Emergency_Contact_Management_System.zip`)

1. **Backend (`http://127.0.0.1:5000`):**
   ```powershell
   python -m venv backend\.venv
   backend\.venv\Scripts\pip.exe install -r backend\requirements.txt
   backend\.venv\Scripts\python.exe backend\seed.py --reset
   backend\.venv\Scripts\python.exe backend\wsgi.py
   ```
2. **Frontend (`http://localhost:3000`):**
   ```powershell
   Set-Location frontend
   npm install
   npm run dev
   ```

## Seeded Demo Accounts (`backend/seed.py`)

| Role | Email | Password |
| :--- | :--- | :--- |
| **Administrator** | `admin@ecms.abuad.edu.ng` | `Admin@2026!` |
| **Emergency Coordinator** | `coordinator@ecms.abuad.edu.ng` | `Coord@2026!` |
| **Standard User 1** | `kosisochukwu.udeh@abuad.edu.ng` | `Student@2026!` |
| **Standard User 2** | `aisha.bello@abuad.edu.ng` | `Student@2026!` |
