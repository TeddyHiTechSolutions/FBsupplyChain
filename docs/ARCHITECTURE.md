# OptiCare ERP — System Architecture & Phase Implementation Plan

## 1. Executive System Architecture

OptiCare ERP is a multi-tenant, multi-branch, and multi-warehouse enterprise supply chain platform designed specifically for specialized ophthalmology hospital networks.

### Layered Architecture

1. **Presentation Layer (React 19 + TypeScript + Vite + Tailwind CSS v4)**
   - Role-aware enterprise workspace with collapsible navigation, contextual Tenant (`organization_id`), Branch (`branch_id`), and Warehouse (`warehouse_id`) scope selectors, TanStack Query state management, React Hook Form + Zod validation, and A4 printable hospital vouchers.
2. **API Gateway & Security Middleware (Express.js + TypeScript)**
   - Helmet HTTP security headers, strict CORS policy, express-rate-limit, centralized Zod payload validation, JWT Bearer authentication (short-lived access token in memory + rotating refresh tokens), RBAC permission guard, and strict server-side tenant/branch/warehouse isolation middleware.
3. **Domain Service Layer (Modular Business Domains)**
   - Strict separation of HTTP controllers from transactional domain services.
   - Atomic ACID inventory ledger, FEFO/FIFO batch allocation engine, double-entry general ledger posting, configurable approval workflow engine, and workshop production costing without double-deduction.
4. **Persistence Layer**
   - **Production Target**: MySQL 8.0+ via Prisma ORM (`prisma/schema.mysql.prisma`) with InnoDB row-level locking, Redis + BullMQ background workers, S3-compatible document storage, and automated `mysqldump` backups.
   - **Live Runtime Engine**: Embedded SQLite (`node:sqlite` `DatabaseSync` with `PRAGMA foreign_keys = ON` and `BEGIN IMMEDIATE` ACID transactions) sharing the exact normalized relational model so the application runs immediately in zero-dependency environments while preserving full MySQL 8.0+ migration parity.

---

## 2. Module Dependency Map

```text
[Administration & Security] (Auth, RBAC, Tenant/Branch/Warehouse Access, Approvals, Audit)
       │
       ├──> [M01: Organization, Branch & Department Master]
       │          │
       │          ├──> [M02: Ophthalmic Product & Item Master]
       │          │          │
       │          │          └──> [M03: Warehouse, Zones & Locations]
       │          │                     │
       │          │                     └──> [M04: Inventory Ledger (FEFO/FIFO, Batches, Valuation)]
       │          │                                │
       │          ├────────────────────────────────┼───────────┬───────────────────┬─────────────────┐
       │          ▼                                ▼           ▼                   ▼                 ▼
       │   [M05: Procurement]             [M10: Transfers]  [M06: Dept Store]  [M07: Pharmacy]  [M08: Optical Shop]
       │   (PR -> RFQ -> PO -> GRN -> AP)  (In-Transit)     (Issues/Returns)   (Rx + POS)       (Rx + Frames/Lens)
       │          │                                                                                   │
       │          │                                                                                   ▼
       │          │                                                                             [M09: Optical Workshop]
       │          │                                                                             (Job Card -> Edging -> QC -> Delivery)
       │          ▼                                                                                   │
       └──> [M11: Finance & Accounting] <─────────────────────────────────────────────────────────────┘
            (Chart of Accounts, Double-Entry Journals, Valuation Layers, AP/AR, Branch P&L)
                  │
                  ▼
            [M12: Reports, Analytics & Printable A4 Documents]
```

---

## 3. Multi-Tenant, Multi-Branch & Multi-Warehouse Isolation Rules

1. Every protected endpoint derives `userId`, `organizationId`, `isSuperAdmin`, `allowedBranchIds`, and `allowedWarehouseIds` exclusively from verified server-side JWT claims and database access tables (`user_roles`, `user_branch_access`, `user_warehouse_access`).
2. Client-supplied `organization_id`, `branch_id`, or `warehouse_id` parameters (in path, query, or body) are validated against the authenticated user's server-side access matrix. Cross-tenant or unauthorized branch/warehouse access returns `403 Forbidden` and writes an `audit_logs` security event.
3. All inventory mutations (`GRN`, `ISSUE`, `TRANSFER_DISPATCH`, `TRANSFER_RECEIVE`, `PHARMACY_SALE`, `OPTICAL_SALE`, `WORKSHOP_ISSUE`, `ADJUSTMENT`, `REVERSAL`) execute inside a single ACID transaction with non-negative stock enforcement (`quantity_on_hand >= qty`).

---

## 4. Project Folder Structure

```text
/
├── docs/
│   ├── ARCHITECTURE.md            # System architecture, dependency map, phase roadmap
│   ├── ER_DIAGRAM.md              # Full Mermaid ER diagram & table inventory
│   └── SRS_AND_MANUALS.md         # SRS, OpenAPI REST catalog, install/user/admin manuals
├── prisma/
│   ├── schema.mysql.prisma        # Full MySQL 8.0+ Prisma ORM schema (~85 tables)
│   └── migrations/0001_init_mysql/migration.sql
├── scripts/
│   └── backup-mysql.sh            # Automated MySQL backup script
├── docker-compose.yml             # MySQL 8.0 + Redis + App + Nginx stack
├── Dockerfile                     # Multi-stage production container
├── nginx.conf                     # Reverse proxy & TLS headers
├── server.ts                      # Express + Vite / static entrypoint on port 3000
├── server/src/
│   ├── config/env.ts              # Environment & secret management
│   ├── database/
│   │   ├── db.ts                  # ACID transaction engine & parameterized query helpers
│   │   ├── sqliteSchema.ts        # Normalized relational schema initialization
│   │   └── seedOphthalmology.ts   # Realistic multi-branch eye hospital seed data
│   ├── middleware/
│   │   ├── auth.ts                # JWT verification, RBAC, tenant/branch/warehouse isolation
│   │   ├── errorHandler.ts        # Centralized safe error responses
│   │   └── audit.ts               # Immutable audit trail logger
│   ├── modules/
│   │   ├── auth/                  # First-run admin bootstrap, login, refresh rotation, user admin
│   │   ├── organization/          # Organizations, branches, departments, business units
│   │   ├── products/              # Ophthalmic product catalog, UOM, categories, variants
│   │   ├── warehouses/            # Warehouses, zones, racks/bins, balances
│   │   ├── inventory/             # Ledger, FEFO/FIFO engine, batches, adjustments, stock cards
│   │   ├── procurement/           # PR -> RFQ -> PO -> GRN -> Invoice -> Return
│   │   ├── transfers/             # Inter-warehouse & inter-branch in-transit transfers
│   │   ├── requisitions/          # Departmental requisitions, issuance, consumption
│   │   ├── pharmacy/              # Ophthalmic pharmacy dispensing, FEFO POS, returns
│   │   ├── optical/               # Customers, OD/OS Rx, frames/lenses, optical orders/POS
│   │   ├── workshop/              # Job cards, material issuance, QC, rework/scrap, delivery
│   │   ├── finance/               # COA, balanced journal entries, AP/AR, branch P&L
│   │   ├── approvals/             # Configurable multi-stage approval workflow engine
│   │   └── reports/               # Executive & module analytics + CSV/printable data
│   └── tests/erp.test.ts          # Automated Vitest integration & business rule suite
└── src/
    ├── api/client.ts              # Authenticated API client with automatic token refresh
    ├── context/AuthContext.tsx     # In-memory JWT auth & active Org/Branch/Warehouse scope
    ├── components/                # Reusable Enterprise DataTable, PrintableDocument, Badges, Layout
    └── pages/                     # All 12 ERP modules + Executive Dashboard + Auth/Setup
```

---

## 5. Phase Implementation Plan & Status Checklist

| Phase | Scope | Status |
| :--- | :--- | :--- |
| **Phase 0** | Architecture, ER diagram, Prisma MySQL schema, SQL migrations, Docker/Nginx, security foundation, ACID DB engine | Implemented & Tested |
| **Phase 1** | Organizations, Branches, Departments, Business Units, Warehouses, Zones/Locations, Ophthalmic Product Master, Users & RBAC | Implemented & Tested |
| **Phase 2** | Immutable Inventory Ledger, Batch & Expiry Tracking, FEFO/FIFO Selection, Stock Cards, Adjustments & Reversals | Implemented & Tested |
| **Phase 3** | Procurement Lifecycle (Requisitions, RFQs, Quotations, Purchase Orders, Partial GRN, Invoices, Supplier Payments, Returns) | Implemented & Tested |
| **Phase 4** | Inter-Warehouse & Inter-Branch In-Transit Transfers, Departmental Requisitions, Issuance & Consumption | Implemented & Tested |
| **Phase 5** | Ophthalmic Pharmacy Management, Prescription Dispensing, FEFO POS, Returns & Cashier Reconciliation | Implemented & Tested |
| **Phase 6** | Optical Shop Management, OD/OS Prescriptions, Frame & Lens Catalog, Sales Orders, POS & Payments | Implemented & Tested |
| **Phase 7** | Optical Workshop Production, Job Cards, Single-Deduction Material Issuance, QC Checklists, Scrap/Rework & Delivery | Implemented & Tested |
| **Phase 8** | Finance & Accounting, Chart of Accounts, Balanced Double-Entry Journals, Valuation, AP/AR & Branch P&L | Implemented & Tested |
| **Phase 9** | Executive & Role Dashboards, Configurable Approval Engine, Multi-Filter Reports, Printable A4 Documents | Implemented & Tested |
| **Phase 10** | Automated Vitest Test Suite, Build Verification, Documentation & Deployment Configs | Implemented & Tested |
