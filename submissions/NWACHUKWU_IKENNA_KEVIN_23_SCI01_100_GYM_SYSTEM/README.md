IronPulse Gym Membership Management System

Student Name: Nwachukwu Ikenna Kevin
Matric Number: 23/SCI01/100
Course Code: CSC 407
Lecturer: MR. FELIX AYEPEKU
Institution: Afe Babalola University (ABUAD)

Project Description
IronPulse is a full-stack gym membership web application built with React and Node.js. It allows visitors to view membership plans and register, members to manage their membership and book gym classes, and administrators to manage members, plans, classes and bookings. The project was built for the semi-project "Building Web Applications: Web Application Security, Testing, Deployment and Review".

Technology Used

React (Vite), Tailwind CSS and React Router (frontend)
Node.js and Express (backend API)
In-memory data storage, seeded with sample data on server start (no database)
JSON Web Tokens (JWT) and bcrypt (bcryptjs) for authentication and password hashing
Vercel (hosting)
Main Features

Member and administrator accounts with role-based access
User registration, login, logout, profile editing and password change
Public landing page with Monthly, Quarterly and Annual membership plans
Member dashboard showing membership status, plan, expiry date and payment summary
Gym class browsing, booking and cancellation, with a "Class full" message when capacity is reached
Member payment history
Administrator dashboard with statistics (members, active and expired memberships, revenue, upcoming classes)
Administrator management of members (search, filter, activate, deactivate, delete, record payments), plans, classes and bookings
A Security page explaining the protections used in the app
Form validation and security protections, including password hashing, JWT authentication with token expiry, role-based access control, server-side validation and sanitisation, CORS, secure HTTP headers and login rate limiting
Live Demo
https://gym-system-z471.vercel.app

Demo Accounts
Administrator: admin@gym.com / Admin123!
Member (active): chidi@example.com / Member123!
Member (expired membership): tunde@example.com / Member123!

Installation and Local Testing

Install Node.js 18 or newer.
Extract the project folder and open it in a terminal.
Run: npm install
Copy .env.example to .env and set a value for JWT_SECRET.
Run: npm run dev:all
Open http://localhost:5173 in a browser.
See the project's README.md for the full setup instructions, TESTING.md for the test cases, DEPLOYMENT.md for hosting steps and REVIEW.md for the project evaluation.

Deployment Status
Deployed on Vercel: https://gym-system-z471.vercel.app
The frontend and the Express API are deployed together as a single Vercel project. HTTPS is provided by Vercel.

Project Scope Note
The application stores its data in memory, so data resets when the server restarts. Newly registered users or bookings may therefore be lost, while the seeded demo accounts are always available. The application does not integrate an online payment gateway; payments are simulated at sign-up or recorded manually by an administrator. It also does not include email verification.
