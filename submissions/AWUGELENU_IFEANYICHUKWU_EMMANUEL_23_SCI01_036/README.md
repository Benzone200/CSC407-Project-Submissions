# Farmers' Produce Marketplace

**Student Name:** Awugelenu Ifeanyichukwu Emmanuel  
**Matric Number:** 23/SCI01/036  
**Course Code:** CSC407 – Net-Centric Computing  
**Lecturer:** Mr Felix Ayepeku  
**Institution:** Afe Babalola University (ABUAD)

## Project Description

Farmers' Produce Marketplace is a PHP and MySQL web application that allows farmers to publish agricultural products and buyers to browse products, add items to a cart, and place orders. The system also provides administrator functions for managing users, products, and orders.

## Technology Stack

- PHP
- MySQL
- HTML, CSS, and JavaScript
- XAMPP for local development

## Local Setup

1. Install and start Apache and MySQL using XAMPP.
2. Extract the project ZIP into the XAMPP `htdocs` directory.
3. Create a MySQL database named `farmers_marketplace`.
4. Import `database/schema.sql` using phpMyAdmin.
5. Configure the database connection in the project's configuration file using your local MySQL settings.
6. Open `http://localhost/farmers-produce-marketplace/` in your browser (adjust the folder name if you use a different one).

See the project README and included manual test plan for additional setup and testing details.

## Main Features

- Farmer and buyer registration and login
- Farmer product publishing and management
- Product browsing and search/filtering
- Shopping cart and order placement
- Order history
- Administrator dashboards and management functions
- Product image upload validation

## Security Measures

The application includes password hashing, prepared database statements, CSRF protection, output escaping, server-side role checks, input validation, and upload validation. These measures were manually smoke-tested; this is not a claim of a formal penetration test or comprehensive security audit.

## Testing and Deployment Status

The application was run and manually tested locally using XAMPP. It has **not yet been deployed to a public hosting service**. A live Vercel URL will be added only after a successful deployment. No payment gateway is currently integrated.

## Submission Contents

- `Farmers_Produce_Marketplace.zip` – complete project source code.
- This README – student and project documentation.
