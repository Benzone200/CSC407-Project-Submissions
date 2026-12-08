# Farmers' Produce Marketplace

**Student Name:** Awugelenu Ifeanyichukwu Emmanuel  
**Matric Number:** 23/SCI01/036  
**Course Code:** CSC407 – Net-Centric Computing  
**Lecturer:** Mr Felix Ayepeku  
**Institution:** Afe Babalola University (ABUAD)

## Project Description

Farmers' Produce Marketplace is a PHP and MySQL web application that allows farmers to publish agricultural products and buyers to browse products, add items to a cart, and place orders. The system also provides administrator functions for managing users, products, and orders.

## Technology Used

- PHP 8+
- MySQL / MariaDB
- HTML, CSS and JavaScript
- XAMPP (Apache and MySQL)

## Main Features

- Farmer, buyer and administrator accounts with role-based access
- User registration, login, logout and profile editing
- Farmer product listing and management
- Product search and category filtering
- Shopping cart and order placement
- Buyer order history and farmer order views
- Administrator management of users, products and orders
- Form validation and security protections, including password hashing, prepared statements, CSRF tokens and output escaping

## Installation and Local Testing

1. Extract `Farmers_Produce_Marketplace.zip` into the XAMPP `htdocs` directory.
2. Start Apache and MySQL in XAMPP.
3. Open phpMyAdmin and import `database/schema.sql` from the extracted project folder.
4. Copy `config/config.example.php` to `config/config.php` and enter the local database settings.
5. Ensure `uploads/products/` is writable by the web server.
6. Open `http://localhost/farmers-produce-marketplace/` in a browser.

See the project's `README.md` for the full setup instructions and administrator account setup.

## Deployment Status

**Live demo:** Not deployed yet.  
A Vercel URL will be added after a successful deployment. The current project uses PHP and MySQL and requires a compatible PHP runtime and database; no unverified deployment link is provided.

## Project Scope Note

The application records orders but does not currently integrate an online payment gateway. Payment and delivery arrangements are handled outside the application.
