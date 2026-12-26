# CaterPro Server

Backend REST API for **CaterPro – Catering Service Management Platform** (`Assignment-10_CAT_0015`).

## Purpose
Centralizes catering package management (with embedded menu items), strict server-side fixed-price booking workflows, role-based access control (Admin, Catering Manager, Customer), Stripe pay-after-completion payment verification, MongoDB aggregation analytics, and the Gemini-powered **CaterPro Assistant** AI advisor.

## Live URL
- Production Server URL: *(add your deployed server URL here)*
- Live Client URL: *(add your deployed client URL here)*

## Key Features
- **BetterAuth JWT Verification (JWKS) & RBAC** middleware (`jose`)
- **Backend Search, Filtering, Sorting & Pagination** on `/api/packages`
- **Embedded Menu Items** inside catering packages (no separate menu endpoints)
- **Strict Fixed-Price Bookings**: `totalAmount = pricePerPerson × guestCount` computed strictly on the server
- **Pay-After-Service-Completion Model**: `Pending → Confirmed → Preparation → In Progress → Completed → Paid`
- **Stripe Checkout & Webhook Verification** with duplicate-payment protection at the DB level
- **MongoDB Aggregation Analytics** for Customer, Manager, and Admin dashboards
- **CaterPro Assistant (Gemini API)** grounded strictly in live MongoDB package data

## NPM Packages Used
- `express`, `cors`, `helmet`, `morgan`, `dotenv`
- `mongoose`
- `zod`
- `jose` (JWKS JWT verification)
- `stripe`
- `@google/genai`
- Dev: `typescript`, `tsx`, `nodemon`, `@types/*`

## Setup & Scripts
```bash
npm install
cp .env.example .env   # fill in your credentials
npm run seed           # seed categories, demo managers & sample packages
npm run dev            # start development server
npm run build          # compile TypeScript to dist/
npm run start          # run compiled production server
```
