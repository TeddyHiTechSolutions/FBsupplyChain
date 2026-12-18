# OptiCare ERP — SRS, API Catalog, Installation & Operations Manuals

## 1. Software Requirements Specification (SRS) Summary

- **Purpose**: End-to-end supply chain, medical store, pharmacy, optical retail, optical workshop manufacturing, and financial ledger ERP for multi-branch ophthalmology hospitals.
- **Core Invariants**:
  1. Strict multi-tenant (`organization_id`), branch (`branch_id`), and warehouse (`warehouse_id`) isolation enforced on every API request.
  2. Immutable stock ledger (`stock_transactions` + `stock_transaction_items`); posted transactions cannot be deleted and corrections require reversal entries.
  3. Non-negative stock balances enforced inside atomic database transactions.
  4. Automatic FEFO (First-Expired, First-Out) batch selection for expiry-tracked pharmaceuticals, IOLs, and surgical consumables; expired stock blocked from normal issuance/sale.
  5. Workshop material issuance strictly bound to job cards (`workshop_material_issues`) to guarantee zero double deduction.
  6. Balanced double-entry general ledger (`SUM(debit) == SUM(credit)`).

---

## 2. REST API Documentation (`/api/v1`)

| Module | Endpoint Prefix | Key Operations |
| :--- | :--- | :--- |
| **Auth & Admin** | `/api/auth` | `GET /bootstrap-status`, `POST /bootstrap`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me`, `GET/POST /users` |
| **Organization** | `/api/org` | `GET/POST /organizations`, `GET/POST /branches`, `GET/POST /departments`, `GET/POST /business-units` |
| **Products** | `/api/products` | `GET/POST /`, `GET/POST /categories`, `GET/POST /uoms`, `GET/POST /suppliers` |
| **Warehouses** | `/api/warehouses` | `GET/POST /`, `GET/POST /:id/zones`, `GET /:id/balances` |
| **Inventory** | `/api/inventory` | `GET /balances`, `GET /batches`, `GET /transactions`, `GET /stock-card/:productId`, `POST /adjust`, `POST /reverse/:txId`, `POST /counts` |
| **Procurement** | `/api/procurement` | `GET/POST /requisitions`, `POST /requisitions/:id/advance`, `GET/POST /orders`, `POST /orders/:id/receive`, `GET/POST /invoices`, `POST /returns` |
| **Transfers** | `/api/transfers` | `GET/POST /`, `POST /:id/approve`, `POST /:id/dispatch`, `POST /:id/receive` |
| **Departments** | `/api/departments` | `GET/POST /requisitions`, `POST /requisitions/:id/issue`, `POST /consumption`, `POST /returns` |
| **Pharmacy** | `/api/pharmacy` | `GET /catalog`, `GET/POST /sales`, `POST /sales/:id/return`, `GET /reconciliation` |
| **Optical Shop** | `/api/optical` | `GET/POST /customers`, `GET/POST /prescriptions`, `GET/POST /orders`, `POST /orders/:id/payment`, `POST /orders/:id/return` |
| **Workshop** | `/api/workshop` | `GET/POST /jobs`, `POST /jobs/:id/issue-materials`, `POST /jobs/:id/advance`, `POST /jobs/:id/qc`, `POST /jobs/:id/scrap-rework`, `POST /jobs/:id/deliver` |
| **Finance** | `/api/finance` | `GET/POST /accounts`, `GET/POST /journals`, `GET /branch-pnl`, `GET/POST /expenses`, `POST /supplier-payments` |
| **Approvals & Reports** | `/api/approvals`, `/api/reports` | `GET/POST /workflows`, `GET /requests`, `POST /requests/:id/act`, `GET /dashboard`, `GET /export/:reportType` |

---

## 3. Installation Guide

### Live Development / Preview Mode
1. Install dependencies: `npm install`
2. Configure environment variables from `.env.example`
3. Start full-stack Express + Vite server on port `3000`: `npm run dev`
4. Run automated test suite: `npm test`

### Production Docker + MySQL 8.0 + Redis + Nginx Deployment
1. Copy `.env.example` to `.env` and populate strong secrets (`DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`).
2. Start stack: `docker compose up -d --build`
3. Run MySQL migrations: `npx prisma migrate deploy --schema=prisma/schema.mysql.prisma`
4. Schedule automated backups using `scripts/backup-mysql.sh`.

---

## 4. User & Administrator Manuals

- **First-Run Administrator Setup**: On initial launch with an empty database, the administrator registers the initial Hospital Organization and Super Admin account (optionally loading realistic multi-branch ophthalmology hospital data including IOLs, ophthalmic drops, surgical consumables, frames, lenses, and chart of accounts).
- **Daily Store & Supply Chain Operations**: Use the top Organization/Branch/Warehouse selectors to switch operational scope. All receipts, issues, transfers, pharmacy POS, optical orders, and workshop jobs automatically post immutable stock movements and balanced accounting journal entries.
- **Printable A4 Documents**: Every Purchase Order, Goods Receipt Note, Stock Transfer Voucher, Department Issue Voucher, Pharmacy Receipt, Optical Invoice, and Workshop Job Card provides a formatted A4 print preview (`Print / Save PDF`).
