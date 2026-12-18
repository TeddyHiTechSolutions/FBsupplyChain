# OptiCare ERP — Normalized Database ER Diagram

## 1. Core Entity Relationship Diagram (Mermaid)

```mermaid
erDiagram
    organizations ||--o{ branches : "has"
    organizations ||--o{ users : "employs"
    organizations ||--o{ products : "catalogs"
    organizations ||--o{ suppliers : "registers"
    organizations ||--o{ chart_of_accounts : "owns"
    organizations ||--o{ approval_workflows : "configures"

    branches ||--o{ departments : "contains"
    branches ||--o{ business_units : "operates"
    branches ||--o{ warehouses : "manages"
    branches ||--o{ purchase_orders : "orders"
    branches ||--o{ optical_orders : "sells"

    warehouses ||--o{ warehouse_zones : "divided_into"
    warehouse_zones ||--o{ warehouse_locations : "contains"
    warehouses ||--o{ stock_balances : "holds"
    warehouses ||--o{ product_batches : "tracks"
    warehouses ||--o{ stock_transactions : "records"

    products ||--o{ product_batches : "batch_tracked"
    products ||--o{ stock_balances : "balanced_in"
    products ||--o{ stock_transaction_items : "moved_in"
    products ||--o{ purchase_order_items : "ordered_in"

    suppliers ||--o{ purchase_orders : "fulfills"
    purchase_orders ||--o{ purchase_order_items : "line_items"
    purchase_orders ||--o{ goods_receipts : "received_via"
    goods_receipts ||--o{ goods_receipt_items : "batches_received"
    purchase_orders ||--o{ purchase_invoices : "billed_by"

    warehouses ||--o{ warehouse_transfers : "transfers_from"
    warehouse_transfers ||--o{ warehouse_transfer_items : "items"

    departments ||--o{ department_requisitions : "requests"
    department_requisitions ||--o{ department_requisition_items : "items"

    optical_customers ||--o{ optical_prescriptions : "prescribed"
    optical_prescriptions ||--o{ optical_prescription_eyes : "OD_OS"
    optical_customers ||--o{ optical_orders : "places"
    optical_orders ||--o{ workshop_jobs : "manufactured_via"
    workshop_jobs ||--o{ workshop_material_issues : "consumes"
    workshop_jobs ||--o{ workshop_quality_checks : "inspected_by"

    journal_entries ||--o{ journal_entry_lines : "balances"
    chart_of_accounts ||--o{ journal_entry_lines : "posted_to"
```

## 2. Complete Table Inventory by Domain (86 Normalized Tables)

- **Organization & Security (10)**: `organizations`, `branches`, `departments`, `business_units`, `users`, `roles`, `permissions`, `user_roles`, `user_branch_access`, `user_warehouse_access`
- **Warehouse & Transfers (7)**: `warehouses`, `warehouse_zones`, `warehouse_locations`, `warehouse_transfers`, `warehouse_transfer_items`, `transfer_dispatches`, `transfer_receipts`
- **Product & Supplier Master (10)**: `products`, `product_categories`, `product_subcategories`, `product_variants`, `product_barcodes`, `units_of_measure`, `unit_conversions`, `manufacturers`, `suppliers`, `supplier_products`
- **Inventory Ledger (9)**: `product_batches`, `product_serial_numbers`, `stock_balances`, `stock_transactions`, `stock_transaction_items`, `stock_reservations`, `stock_counts`, `stock_count_items`, `stock_adjustments`
- **Procurement (12)**: `procurement_plans`, `purchase_requisitions`, `purchase_requisition_items`, `rfqs`, `supplier_quotations`, `supplier_quotation_items`, `purchase_orders`, `purchase_order_items`, `goods_receipts`, `goods_receipt_items`, `purchase_invoices`, `purchase_returns`
- **Departmental Store (6)**: `department_requisitions`, `department_requisition_items`, `stock_issues`, `stock_issue_items`, `department_returns`, `department_consumption`
- **Pharmacy (5)**: `pharmacy_prescriptions`, `pharmacy_prescription_items`, `pharmacy_sales`, `pharmacy_sale_items`, `pharmacy_returns`
- **Optical Shop (15)**: `optical_customers`, `optical_prescriptions`, `optical_prescription_eyes`, `optical_prescription_measurements`, `optical_frames`, `frame_variants`, `optical_lens_catalog`, `optical_lens_variants`, `optical_orders`, `optical_order_items`, `optical_sales`, `optical_sale_items`, `optical_payments`, `optical_returns`, `optical_warranties`
- **Optical Workshop (12)**: `workshop_jobs`, `workshop_job_items`, `workshop_operations`, `workshop_material_issues`, `workshop_material_issue_items`, `workshop_assignments`, `workshop_production_outputs`, `workshop_quality_checks`, `workshop_rework`, `workshop_scrap`, `workshop_deliveries`, `workshop_job_costs`
- **Finance & Accounting (11)**: `chart_of_accounts`, `financial_periods`, `journal_entries`, `journal_entry_lines`, `cash_accounts`, `bank_accounts`, `expenses`, `customer_receivables`, `supplier_payments`, `inventory_valuation_layers`, `cost_centers`
- **Administration & Governance (7)**: `approval_workflows`, `approval_steps`, `approval_requests`, `approval_actions`, `audit_logs`, `notification_logs`, `system_settings`
