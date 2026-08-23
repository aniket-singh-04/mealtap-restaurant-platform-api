# Restaurant Ordering Platform - Backend

A robust, enterprise-ready backend infrastructure driving the entire Restaurant Ordering Platform ecosystem. Leveraging Node.js, Express, and a highly structured architectural approach, this repository provides data handling, authentication, inventory tracking, and payment processing for diners, branch staff, and platform administrators.

## 🚀 Project Overview

The system runs on an Express framework tightly coupled with Mongoose/MongoDB, structured heavily around `Service` layer encapsulation. This allows complex flows like secure Webhook ingestion (Razorpay), idempotent transaction tracking, stateful table-management systems, and granular multi-tenant Role-Based Access Controls (RBAC) to efficiently orchestrate concurrent high-velocity orders.

## 🛠 Tech Stack

- **Node.js & Express.js** – Core API execution layer.
- **TypeScript** – For rigid, scalable type-safety.
- **MongoDB & Mongoose** – Document mapping enforcing clean entity lifecycles.
- **Razorpay** – Direct secure integration for online checkout workflows.
- **Zod** – Runtime type validation schema enforcement layer.
- **Serverless Framework** – Direct serverless abstractions mapping API routes to AWS Lambda constraints.

## 📁 Folder Structure

```text
src/
├── config/        # Environment loading, connection wrappers
├── controllers/   # Route/HTTP mapping abstractions
├── middlewares/   # Authentication, RBAC wrappers, Input schema checks
├── model/         # Mongoose DB schema definitions
├── routes/        # Router mounting and endpoint mappings
├── services/      # Core reusable business logic
└── validators/    # Zod schemas mapping direct endpoint payload security
```

For full details regarding internal logic choices, see the [`DOCUMENTATION.md`](./DOCUMENTATION.md) file.

## ⚙️ Setup & Installation Instructions

Ensure you have **Node.js (v20+)** installed on your core system.

1. **Clone the code** and enter the repository:
   ```bash
   git clone https://github.com/aniket-singh-04/Restaurant-Ordering-Platform-Backend.git
   cd Restaurant-Ordering-Platform-Backend
   ```

2. **Install all required dependencies:**
   ```bash
   npm install
   ```

## 🔒 Environment Variable Guide

Create a `.env` file referencing the `.env.example`. 

You must define:
- **`MONGO_URI`** – Your MongoDB connection string.
- **`PORT`** – `3000` (or operational port).
- **`JWT_SECRET`** – Secure cryptographic string defining your token encoding layer.
- **`RAZORPAY_KEY_ID` & `RAZORPAY_KEY_SECRET` & `RAZORPAY_WEBHOOK_SECRET`** – Sourced precisely from your Razorpay business dashboard. `RAZORPAY_SECRET` is still accepted as a legacy alias, but do not set both secret names to different values.
- **`RAZORPAY_ROUTE_DEBUG`** – Optional. Set to `true` temporarily to print sanitized Razorpay Route request diagnostics in production logs.

## 🚀 API Start Scripts

- `npm run dev`: Bootstraps the local `tsx` watcher executing out of `src/server.ts` directly for development iteration.
- `npm run build`: Safely bundles TypeScript execution structures outputting into `/dist`.

## 📌 Core Endpoint Overview

- **Auth** `POST /api/v1/auth/login` - Acquires JWT cookies establishing system sessions.
- **Order Flow** `POST /api/v1/orders` - Assembles Order representations from verified payload states.
- **Razorpay Callback** `POST /api/v1/payments/webhooks/razorpay` - Executes webhook security verifications completing the financial state.

## ⛅ Deployment Steps

We utilize the **Serverless Framework** pointing explicitly towards AWS resources.

```bash
# Deploys code payload securely defining Lambda integrations to the 'prod' stage.
npm run deploy:prod
```

## 🤝 Contribution Guidelines

Backend contribution standards demand adherence to the architectural boundaries. Any database operations must remain strictly inside `Repositories` or `Services`, leaving `Controllers` completely free of Mongoose operations. All inputs entering the controllers **must** be validated prior via robust Zod definitions enclosed manually at the `routes` level.

Please ensure `npm run lint` and `npm run typecheck` run clearly before raising PRs.

## 📝 License

This project is proprietary. All rights reserved. Do not distribute without explicit permission.
