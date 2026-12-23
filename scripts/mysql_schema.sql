-- OptiCare Enterprise ERP — Complete MySQL 8.0+ Schema
-- Generated from the live application schema (all 83 tables).
-- Safe to re-run (uses CREATE TABLE IF NOT EXISTS).
-- Import via phpMyAdmin / MySQL Workbench or run: npm run db:init:mysql

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS `organizations` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `tax_id` VARCHAR(191) NULL,
  `currency` VARCHAR(255) NOT NULL DEFAULT 'USD',
  `costing_method` VARCHAR(255) NOT NULL DEFAULT 'FEFO_WEIGHTED_AVG',
  `address` TEXT NULL,
  `phone` VARCHAR(255) NULL,
  `email` VARCHAR(255) NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  `created_at` VARCHAR(64) NOT NULL,
  `tin` VARCHAR(255) NULL,
  `vat_number` VARCHAR(255) NULL,
  `website` VARCHAR(255) NULL,
  `logo_data_url` LONGTEXT NULL,
  `updated_at` VARCHAR(64) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_organizations_1` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `branches` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `is_head_office` TINYINT(1) NOT NULL DEFAULT 0,
  `doc_prefix` VARCHAR(255) NOT NULL,
  `manager_name` VARCHAR(255) NULL,
  `address` TEXT NULL,
  `phone` VARCHAR(255) NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_branches_1` (`organization_id`, `code`),
  CONSTRAINT `fk_branches_1` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `departments` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `dept_type` VARCHAR(255) NOT NULL,
  `cost_center_code` VARCHAR(191) NULL,
  `head_user_id` VARCHAR(191) NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_departments_1` (`branch_id`, `code`),
  CONSTRAINT `fk_departments_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_departments_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `business_units` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `unit_type` VARCHAR(255) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_business_units_1` (`branch_id`, `code`),
  CONSTRAINT `fk_business_units_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_business_units_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `users` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `full_name` VARCHAR(255) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `role_code` VARCHAR(191) NOT NULL,
  `is_super_admin` TINYINT(1) NOT NULL DEFAULT 0,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  `last_login_at` VARCHAR(64) NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_1` (`email`),
  CONSTRAINT `fk_users_1` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `roles` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `permissions_json` TEXT NOT NULL,
  `description` TEXT NULL,
  `is_system` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` VARCHAR(64) NULL,
  `updated_at` VARCHAR(64) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_roles_1` (`organization_id`, `code`),
  CONSTRAINT `fk_roles_1` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_branch_access` (
  `user_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  PRIMARY KEY (`user_id`, `branch_id`),
  CONSTRAINT `fk_user_branch_access_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_user_branch_access_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `warehouses` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `warehouse_type` VARCHAR(255) NOT NULL,
  `manager_name` VARCHAR(255) NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_warehouses_1` (`branch_id`, `code`),
  CONSTRAINT `fk_warehouses_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_warehouses_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_warehouse_access` (
  `user_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `can_issue` TINYINT(1) NOT NULL DEFAULT 1,
  `can_receive` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`user_id`, `warehouse_id`),
  CONSTRAINT `fk_user_warehouse_access_1` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_user_warehouse_access_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `refresh_tokens` (
  `id` VARCHAR(191) NOT NULL,
  `user_id` VARCHAR(191) NOT NULL,
  `token_hash` VARCHAR(191) NOT NULL,
  `expires_at` VARCHAR(64) NOT NULL,
  `revoked_at` VARCHAR(64) NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_refresh_tokens_1` (`token_hash`),
  CONSTRAINT `fk_refresh_tokens_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `warehouse_zones` (
  `id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `temp_control` VARCHAR(255) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_warehouse_zones_1` (`warehouse_id`, `code`),
  CONSTRAINT `fk_warehouse_zones_1` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `warehouse_locations` (
  `id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `zone_id` VARCHAR(191) NOT NULL,
  `rack` VARCHAR(255) NOT NULL,
  `shelf` VARCHAR(255) NOT NULL,
  `bin` VARCHAR(255) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_warehouse_locations_1` (`warehouse_id`, `code`),
  CONSTRAINT `fk_warehouse_locations_1` FOREIGN KEY (`zone_id`) REFERENCES `warehouse_zones` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_warehouse_locations_2` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `product_categories` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `domain` VARCHAR(255) NOT NULL,
  `description` TEXT NULL,
  `code_prefix` VARCHAR(32) NOT NULL DEFAULT '',
  `code_start` INT NULL,
  `code_end` INT NULL,
  `next_code` INT NULL,
  `code_padding` INT NOT NULL DEFAULT 0,
  `auto_generate_code` INT NOT NULL DEFAULT 1,
  `allow_manual_code` INT NOT NULL DEFAULT 1,
  `is_active` INT NOT NULL DEFAULT 1,
  `created_at` VARCHAR(64) NULL,
  `updated_at` VARCHAR(64) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_product_categories_1` (`organization_id`, `code`),
  KEY `idx_product_categories_org_active` (`organization_id`, `is_active`),
  KEY `idx_product_categories_org_range` (`organization_id`, `code_start`, `code_end`),
  CONSTRAINT `fk_product_categories_1` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `units_of_measure` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_units_of_measure_1` (`organization_id`, `code`),
  CONSTRAINT `fk_units_of_measure_1` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `products` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `category_id` VARCHAR(191) NOT NULL,
  `product_code` VARCHAR(191) NOT NULL,
  `sku` VARCHAR(191) NOT NULL,
  `barcode` VARCHAR(191) NULL,
  `name` VARCHAR(255) NOT NULL,
  `generic_name` VARCHAR(255) NULL,
  `manufacturer` VARCHAR(255) NULL,
  `brand` VARCHAR(255) NULL,
  `purchase_uom` VARCHAR(255) NOT NULL,
  `issue_uom` VARCHAR(255) NOT NULL,
  `conversion_factor` DECIMAL(18,4) NOT NULL DEFAULT 1,
  `reorder_level` DECIMAL(18,4) NOT NULL DEFAULT 10,
  `max_stock` DECIMAL(18,4) NOT NULL DEFAULT 500,
  `batch_tracked` INT NOT NULL DEFAULT 1,
  `expiry_tracked` INT NOT NULL DEFAULT 1,
  `serial_tracked` INT NOT NULL DEFAULT 0,
  `storage_condition` VARCHAR(255) NULL,
  `standard_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `selling_price` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `optical_attributes_json` TEXT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  `created_at` VARCHAR(64) NOT NULL,
  `image_url` VARCHAR(255) NULL,
  `wholesale_price` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `item_domain` VARCHAR(64) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_products_1` (`organization_id`, `sku`),
  UNIQUE KEY `uq_products_org_code` (`organization_id`, `product_code`),
  CONSTRAINT `fk_products_1` FOREIGN KEY (`category_id`) REFERENCES `product_categories` (`id`),
  CONSTRAINT `fk_products_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `suppliers` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `contact_person` VARCHAR(255) NULL,
  `email` VARCHAR(255) NULL,
  `phone` VARCHAR(255) NULL,
  `payment_terms` VARCHAR(255) NOT NULL DEFAULT 'NET_30',
  `rating` DECIMAL(18,4) NOT NULL DEFAULT 5.0,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_suppliers_1` (`organization_id`, `code`),
  CONSTRAINT `fk_suppliers_1` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `product_batches` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `location_code` VARCHAR(191) NULL,
  `batch_number` VARCHAR(191) NOT NULL,
  `serial_number` VARCHAR(255) NULL,
  `expiry_date` VARCHAR(64) NULL,
  `qty_on_hand` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `qty_reserved` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `unit_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `received_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_product_batches_1` (`warehouse_id`, `product_id`, `batch_number`),
  CONSTRAINT `fk_product_batches_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_product_batches_2` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_product_batches_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_product_batches_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_balances` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `qty_on_hand` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `qty_reserved` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `qty_in_transit` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `avg_unit_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `reorder_level` DECIMAL(18,4) NULL,
  `updated_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_balances_1` (`warehouse_id`, `product_id`),
  CONSTRAINT `fk_stock_balances_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_stock_balances_2` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_stock_balances_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_stock_balances_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_transactions` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `tx_number` VARCHAR(191) NOT NULL,
  `tx_type` VARCHAR(255) NOT NULL,
  `reference_type` VARCHAR(255) NULL,
  `reference_id` VARCHAR(191) NULL,
  `reversed_tx_id` VARCHAR(191) NULL,
  `notes` TEXT NULL,
  `posted_by` VARCHAR(255) NOT NULL,
  `posted_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_transactions_1` (`organization_id`, `tx_number`),
  CONSTRAINT `fk_stock_transactions_1` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_stock_transactions_2` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_stock_transactions_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_transaction_items` (
  `id` VARCHAR(191) NOT NULL,
  `transaction_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `batch_id` VARCHAR(191) NULL,
  `batch_number` VARCHAR(191) NULL,
  `qty_delta` DECIMAL(18,4) NOT NULL,
  `unit_cost` DECIMAL(18,4) NOT NULL,
  `total_value` DECIMAL(18,4) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_stock_transaction_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_stock_transaction_items_2` FOREIGN KEY (`transaction_id`) REFERENCES `stock_transactions` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_counts` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `count_number` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'POSTED',
  `notes` TEXT NULL,
  `counted_by` VARCHAR(255) NOT NULL,
  `counted_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_counts_1` (`organization_id`, `count_number`),
  CONSTRAINT `fk_stock_counts_1` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_stock_counts_2` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_stock_counts_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_count_items` (
  `id` VARCHAR(191) NOT NULL,
  `stock_count_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `system_qty` DECIMAL(18,4) NOT NULL,
  `counted_qty` DECIMAL(18,4) NOT NULL,
  `variance_qty` DECIMAL(18,4) NOT NULL,
  `unit_cost` DECIMAL(18,4) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_stock_count_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_stock_count_items_2` FOREIGN KEY (`stock_count_id`) REFERENCES `stock_counts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_requisitions` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `pr_number` VARCHAR(191) NOT NULL,
  `department_name` VARCHAR(255) NOT NULL,
  `priority` VARCHAR(255) NOT NULL DEFAULT 'NORMAL',
  `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING_DEPT',
  `estimated_total` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  `requested_by` VARCHAR(255) NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_purchase_requisitions_1` (`organization_id`, `pr_number`),
  CONSTRAINT `fk_purchase_requisitions_1` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_purchase_requisitions_2` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_purchase_requisitions_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_requisition_items` (
  `id` VARCHAR(191) NOT NULL,
  `requisition_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `qty_requested` DECIMAL(18,4) NOT NULL,
  `estimated_unit_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_purchase_requisition_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_purchase_requisition_items_2` FOREIGN KEY (`requisition_id`) REFERENCES `purchase_requisitions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `supplier_quotations` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `requisition_id` VARCHAR(191) NULL,
  `supplier_id` VARCHAR(191) NOT NULL,
  `quote_number` VARCHAR(255) NOT NULL,
  `total_amount` DECIMAL(18,4) NOT NULL,
  `lead_time_days` INT NOT NULL DEFAULT 5,
  `status` VARCHAR(191) NOT NULL DEFAULT 'SUBMITTED',
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_supplier_quotations_1` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`),
  CONSTRAINT `fk_supplier_quotations_2` FOREIGN KEY (`requisition_id`) REFERENCES `purchase_requisitions` (`id`),
  CONSTRAINT `fk_supplier_quotations_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_orders` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `supplier_id` VARCHAR(191) NOT NULL,
  `requisition_id` VARCHAR(191) NULL,
  `po_number` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'DRAFT',
  `total_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `expected_date` VARCHAR(64) NULL,
  `notes` TEXT NULL,
  `created_by` VARCHAR(255) NOT NULL,
  `approved_by` VARCHAR(255) NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_purchase_orders_1` (`organization_id`, `po_number`),
  CONSTRAINT `fk_purchase_orders_1` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`),
  CONSTRAINT `fk_purchase_orders_2` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_purchase_orders_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_purchase_orders_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_order_items` (
  `id` VARCHAR(191) NOT NULL,
  `purchase_order_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `qty_ordered` DECIMAL(18,4) NOT NULL,
  `qty_received` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `unit_price` DECIMAL(18,4) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_purchase_order_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_purchase_order_items_2` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `goods_receipts` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `purchase_order_id` VARCHAR(191) NOT NULL,
  `grn_number` VARCHAR(191) NOT NULL,
  `qc_status` VARCHAR(255) NOT NULL DEFAULT 'PASSED',
  `notes` TEXT NULL,
  `received_by` VARCHAR(255) NOT NULL,
  `received_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_goods_receipts_1` (`organization_id`, `grn_number`),
  CONSTRAINT `fk_goods_receipts_1` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders` (`id`),
  CONSTRAINT `fk_goods_receipts_2` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_goods_receipts_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_goods_receipts_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `goods_receipt_items` (
  `id` VARCHAR(191) NOT NULL,
  `goods_receipt_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `batch_number` VARCHAR(191) NOT NULL,
  `expiry_date` VARCHAR(64) NULL,
  `qty_received` DECIMAL(18,4) NOT NULL,
  `unit_cost` DECIMAL(18,4) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_goods_receipt_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_goods_receipt_items_2` FOREIGN KEY (`goods_receipt_id`) REFERENCES `goods_receipts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_invoices` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `purchase_order_id` VARCHAR(191) NOT NULL,
  `supplier_id` VARCHAR(191) NOT NULL,
  `invoice_number` VARCHAR(191) NOT NULL,
  `match_status` VARCHAR(255) NOT NULL DEFAULT 'MATCHED_3WAY',
  `total_amount` DECIMAL(18,4) NOT NULL,
  `paid_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `status` VARCHAR(191) NOT NULL DEFAULT 'UNPAID',
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_purchase_invoices_1` (`organization_id`, `invoice_number`),
  CONSTRAINT `fk_purchase_invoices_1` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`),
  CONSTRAINT `fk_purchase_invoices_2` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders` (`id`),
  CONSTRAINT `fk_purchase_invoices_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_purchase_invoices_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `supplier_payments` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `invoice_id` VARCHAR(191) NOT NULL,
  `supplier_id` VARCHAR(191) NOT NULL,
  `payment_number` VARCHAR(255) NOT NULL,
  `amount` DECIMAL(18,4) NOT NULL,
  `payment_method` VARCHAR(255) NOT NULL,
  `paid_by` VARCHAR(255) NOT NULL,
  `paid_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_supplier_payments_1` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`),
  CONSTRAINT `fk_supplier_payments_2` FOREIGN KEY (`invoice_id`) REFERENCES `purchase_invoices` (`id`),
  CONSTRAINT `fk_supplier_payments_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_supplier_payments_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_returns` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `purchase_order_id` VARCHAR(191) NOT NULL,
  `return_number` VARCHAR(255) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `qty_returned` DECIMAL(18,4) NOT NULL,
  `unit_cost` DECIMAL(18,4) NOT NULL,
  `reason` TEXT NOT NULL,
  `created_by` VARCHAR(255) NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_purchase_returns_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_purchase_returns_2` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders` (`id`),
  CONSTRAINT `fk_purchase_returns_3` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_purchase_returns_4` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_purchase_returns_5` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `warehouse_transfers` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `transfer_number` VARCHAR(191) NOT NULL,
  `from_branch_id` VARCHAR(191) NOT NULL,
  `from_warehouse_id` VARCHAR(191) NOT NULL,
  `to_branch_id` VARCHAR(191) NOT NULL,
  `to_warehouse_id` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING_APPROVAL',
  `notes` TEXT NULL,
  `requested_by` VARCHAR(255) NOT NULL,
  `approved_by` VARCHAR(255) NULL,
  `dispatched_at` VARCHAR(64) NULL,
  `received_at` VARCHAR(64) NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_warehouse_transfers_1` (`organization_id`, `transfer_number`),
  CONSTRAINT `fk_warehouse_transfers_1` FOREIGN KEY (`to_warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_warehouse_transfers_2` FOREIGN KEY (`to_branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_warehouse_transfers_3` FOREIGN KEY (`from_warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_warehouse_transfers_4` FOREIGN KEY (`from_branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_warehouse_transfers_5` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `warehouse_transfer_items` (
  `id` VARCHAR(191) NOT NULL,
  `transfer_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `qty_requested` DECIMAL(18,4) NOT NULL,
  `qty_dispatched` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `qty_received` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `qty_damaged` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `unit_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_warehouse_transfer_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_warehouse_transfer_items_2` FOREIGN KEY (`transfer_id`) REFERENCES `warehouse_transfers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_requisitions` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `department_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `req_number` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING_APPROVAL',
  `notes` TEXT NULL,
  `requested_by` VARCHAR(255) NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_department_requisitions_1` (`organization_id`, `req_number`),
  CONSTRAINT `fk_department_requisitions_1` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_department_requisitions_2` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`),
  CONSTRAINT `fk_department_requisitions_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_department_requisitions_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_requisition_items` (
  `id` VARCHAR(191) NOT NULL,
  `requisition_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `qty_requested` DECIMAL(18,4) NOT NULL,
  `qty_issued` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `qty_consumed` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `qty_returned` DECIMAL(18,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_department_requisition_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_department_requisition_items_2` FOREIGN KEY (`requisition_id`) REFERENCES `department_requisitions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pharmacy_sales` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `sale_number` VARCHAR(191) NOT NULL,
  `patient_name` VARCHAR(255) NOT NULL,
  `patient_mrn` VARCHAR(255) NULL,
  `visit_type` VARCHAR(255) NOT NULL DEFAULT 'OUTPATIENT',
  `prescriber_name` VARCHAR(255) NULL,
  `payment_method` VARCHAR(255) NOT NULL DEFAULT 'CASH',
  `subtotal_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `discount_percent` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `discount_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `total_amount` DECIMAL(18,4) NOT NULL,
  `cost_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `status` VARCHAR(191) NOT NULL DEFAULT 'COMPLETED',
  `dispensed_by` VARCHAR(255) NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  `patient_id` VARCHAR(191) NULL,
  `prescription_id` VARCHAR(191) NULL,
  `payment_reference` VARCHAR(255) NULL,
  `credit_authorized_by` VARCHAR(255) NULL,
  `amount_tendered` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `change_due` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `dispensed_by_name` VARCHAR(255) NULL,
  `counseling_notes` TEXT NULL,
  `is_walk_in` TINYINT(1) NOT NULL DEFAULT 0,
  `tax_rate` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `tax_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pharmacy_sales_1` (`organization_id`, `sale_number`),
  CONSTRAINT `fk_pharmacy_sales_1` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_pharmacy_sales_2` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_pharmacy_sales_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pharmacy_sale_items` (
  `id` VARCHAR(191) NOT NULL,
  `sale_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `batch_number` VARCHAR(191) NULL,
  `qty` DECIMAL(18,4) NOT NULL,
  `unit_price` DECIMAL(18,4) NOT NULL,
  `unit_cost` DECIMAL(18,4) NOT NULL,
  `line_total` DECIMAL(18,4) NOT NULL,
  `qty_returned` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `prescription_item_id` VARCHAR(191) NULL,
  `eye_designation` VARCHAR(255) NULL,
  `dosage_instructions` TEXT NULL,
  `expiry_date` VARCHAR(64) NULL,
  `batch_allocations_json` TEXT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_pharmacy_sale_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_pharmacy_sale_items_2` FOREIGN KEY (`sale_id`) REFERENCES `pharmacy_sales` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_customers` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `patient_mrn` VARCHAR(255) NULL,
  `full_name` VARCHAR(255) NOT NULL,
  `phone` VARCHAR(255) NOT NULL,
  `email` VARCHAR(255) NULL,
  `created_at` VARCHAR(64) NOT NULL,
  `patient_id` VARCHAR(191) NULL,
  `card_barcode` VARCHAR(255) NULL,
  `credit_authorized` INT NOT NULL DEFAULT 0,
  `credit_limit` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `credit_balance` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `insurance_provider` VARCHAR(255) NULL,
  `insurance_policy_no` VARCHAR(255) NULL,
  `notes` TEXT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_customers_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_optical_customers_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_prescriptions` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `customer_id` VARCHAR(191) NOT NULL,
  `prescribed_by` VARCHAR(255) NOT NULL,
  `rx_date` VARCHAR(64) NOT NULL,
  `binocular_pd` DECIMAL(18,4) NULL,
  `monocular_pd_od` DECIMAL(18,4) NULL,
  `monocular_pd_os` DECIMAL(18,4) NULL,
  `segment_height` DECIMAL(18,4) NULL,
  `fitting_height` DECIMAL(18,4) NULL,
  `frame_a` DECIMAL(18,4) NULL,
  `frame_b` DECIMAL(18,4) NULL,
  `frame_dbl` DECIMAL(18,4) NULL,
  `eyes_json` TEXT NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  `rx_number` VARCHAR(255) NULL,
  `branch_id` VARCHAR(191) NULL,
  `patient_id` VARCHAR(191) NULL,
  `temple_length` DECIMAL(18,4) NULL,
  `vertex_distance` DECIMAL(18,4) NULL,
  `pantoscopic_tilt` DECIMAL(18,4) NULL,
  `wrap_angle` DECIMAL(18,4) NULL,
  `fitting_height_od` DECIMAL(18,4) NULL,
  `fitting_height_os` DECIMAL(18,4) NULL,
  `verification_status` VARCHAR(255) NOT NULL DEFAULT 'VERIFIED',
  `verified_by` VARCHAR(255) NULL,
  `verified_at` VARCHAR(64) NULL,
  `revision_count` INT NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_prescriptions_1` FOREIGN KEY (`customer_id`) REFERENCES `optical_customers` (`id`),
  CONSTRAINT `fk_optical_prescriptions_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_orders` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `customer_id` VARCHAR(191) NOT NULL,
  `prescription_id` VARCHAR(191) NULL,
  `order_number` VARCHAR(191) NOT NULL,
  `frame_product_id` VARCHAR(191) NULL,
  `lens_product_id` VARCHAR(191) NULL,
  `qty` INT NOT NULL DEFAULT 1,
  `discount_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `total_amount` DECIMAL(18,4) NOT NULL,
  `paid_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `payment_status` VARCHAR(255) NOT NULL DEFAULT 'UNPAID',
  `status` VARCHAR(191) NOT NULL DEFAULT 'CONFIRMED',
  `warranty_months` INT NOT NULL DEFAULT 12,
  `created_by` VARCHAR(255) NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  `order_type` VARCHAR(255) NOT NULL DEFAULT 'CUSTOM_RX',
  `register_id` VARCHAR(191) NULL,
  `customer_name_snapshot` VARCHAR(255) NULL,
  `subtotal_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `coating_charges` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `workshop_charges` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `additional_charges` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `discount_approved_by` VARCHAR(255) NULL,
  `expected_delivery_date` VARCHAR(64) NULL,
  `delivered_at` VARCHAR(64) NULL,
  `delivered_by` VARCHAR(255) NULL,
  `delivered_by_name` VARCHAR(255) NULL,
  `notes` TEXT NULL,
  `tax_rate` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `tax_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_optical_orders_1` (`organization_id`, `order_number`),
  CONSTRAINT `fk_optical_orders_1` FOREIGN KEY (`lens_product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_optical_orders_2` FOREIGN KEY (`frame_product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_optical_orders_3` FOREIGN KEY (`prescription_id`) REFERENCES `optical_prescriptions` (`id`),
  CONSTRAINT `fk_optical_orders_4` FOREIGN KEY (`customer_id`) REFERENCES `optical_customers` (`id`),
  CONSTRAINT `fk_optical_orders_5` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_optical_orders_6` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_optical_orders_7` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_payments` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `order_id` VARCHAR(191) NOT NULL,
  `amount` DECIMAL(18,4) NOT NULL,
  `payment_method` VARCHAR(255) NOT NULL,
  `received_by` VARCHAR(255) NOT NULL,
  `paid_at` VARCHAR(64) NOT NULL,
  `register_id` VARCHAR(191) NULL,
  `payment_type` VARCHAR(255) NOT NULL DEFAULT 'PAYMENT',
  `reference_number` VARCHAR(255) NULL,
  `split_group_id` VARCHAR(191) NULL,
  `received_by_name` VARCHAR(255) NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_payments_1` FOREIGN KEY (`order_id`) REFERENCES `optical_orders` (`id`),
  CONSTRAINT `fk_optical_payments_2` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_optical_payments_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `workshop_jobs` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `optical_order_id` VARCHAR(191) NULL,
  `job_number` VARCHAR(191) NOT NULL,
  `job_type` VARCHAR(255) NOT NULL DEFAULT 'CUSTOM_RX',
  `priority` VARCHAR(255) NOT NULL DEFAULT 'NORMAL',
  `technician_name` VARCHAR(255) NULL,
  `stage` VARCHAR(191) NOT NULL DEFAULT 'JOB_CARD_CREATED',
  `frame_product_id` VARCHAR(191) NULL,
  `lens_product_id` VARCHAR(191) NULL,
  `materials_issued` INT NOT NULL DEFAULT 0,
  `qc_passed` INT NULL,
  `qc_notes` TEXT NULL,
  `scrap_qty` INT NOT NULL DEFAULT 0,
  `rework_count` INT NOT NULL DEFAULT 0,
  `production_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `created_by` VARCHAR(255) NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  `delivered_at` VARCHAR(64) NULL,
  `order_pair_id` VARCHAR(191) NULL,
  `technician_id` VARCHAR(191) NULL,
  `rx_snapshot_json` TEXT NULL,
  `expected_completion_date` VARCHAR(64) NULL,
  `actual_completion_at` VARCHAR(64) NULL,
  `qc_status` VARCHAR(255) NOT NULL DEFAULT 'PENDING',
  `qc_exception_by` VARCHAR(255) NULL,
  `qc_exception_reason` TEXT NULL,
  `notified_at` VARCHAR(64) NULL,
  `notified_channel` VARCHAR(255) NULL,
  `delivered_by_name` VARCHAR(255) NULL,
  `notes` TEXT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_workshop_jobs_1` (`organization_id`, `job_number`),
  CONSTRAINT `fk_workshop_jobs_1` FOREIGN KEY (`lens_product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_workshop_jobs_2` FOREIGN KEY (`frame_product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_workshop_jobs_3` FOREIGN KEY (`optical_order_id`) REFERENCES `optical_orders` (`id`),
  CONSTRAINT `fk_workshop_jobs_4` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_workshop_jobs_5` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_workshop_jobs_6` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `workshop_material_issues` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `job_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `qty_issued` DECIMAL(18,4) NOT NULL,
  `unit_cost` DECIMAL(18,4) NOT NULL,
  `stock_tx_id` VARCHAR(191) NOT NULL,
  `issued_by` VARCHAR(255) NOT NULL,
  `issued_at` VARCHAR(64) NOT NULL,
  `tx_type` VARCHAR(255) NOT NULL DEFAULT 'ISSUED',
  `batch_number` VARCHAR(191) NULL,
  `notes` TEXT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_workshop_material_issues_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_workshop_material_issues_2` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_workshop_material_issues_3` FOREIGN KEY (`job_id`) REFERENCES `workshop_jobs` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_workshop_material_issues_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chart_of_accounts` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `account_type` VARCHAR(255) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chart_of_accounts_1` (`organization_id`, `code`),
  CONSTRAINT `fk_chart_of_accounts_1` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `journal_entries` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `entry_number` VARCHAR(191) NOT NULL,
  `source_module` VARCHAR(255) NOT NULL,
  `source_id` VARCHAR(191) NULL,
  `description` TEXT NOT NULL,
  `posted_by` VARCHAR(255) NOT NULL,
  `posted_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_journal_entries_1` (`organization_id`, `entry_number`),
  CONSTRAINT `fk_journal_entries_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_journal_entries_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `journal_entry_lines` (
  `id` VARCHAR(191) NOT NULL,
  `journal_entry_id` VARCHAR(191) NOT NULL,
  `account_id` VARCHAR(191) NOT NULL,
  `debit` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `credit` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `memo` VARCHAR(255) NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_journal_entry_lines_1` FOREIGN KEY (`account_id`) REFERENCES `chart_of_accounts` (`id`),
  CONSTRAINT `fk_journal_entry_lines_2` FOREIGN KEY (`journal_entry_id`) REFERENCES `journal_entries` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `expenses` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `expense_number` VARCHAR(255) NOT NULL,
  `category` VARCHAR(255) NOT NULL,
  `amount` DECIMAL(18,4) NOT NULL,
  `description` TEXT NOT NULL,
  `recorded_by` VARCHAR(255) NOT NULL,
  `recorded_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_expenses_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_expenses_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `approval_workflows` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `transaction_type` VARCHAR(255) NOT NULL,
  `approval_mode` VARCHAR(255) NOT NULL DEFAULT 'SEQUENTIAL',
  `min_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `stages_json` TEXT NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_approval_workflows_1` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `approval_requests` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `workflow_id` VARCHAR(191) NOT NULL,
  `transaction_type` VARCHAR(255) NOT NULL,
  `reference_id` VARCHAR(191) NOT NULL,
  `reference_number` VARCHAR(255) NOT NULL,
  `amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `current_stage` INT NOT NULL DEFAULT 1,
  `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
  `requested_by` VARCHAR(255) NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_approval_requests_1` FOREIGN KEY (`workflow_id`) REFERENCES `approval_workflows` (`id`),
  CONSTRAINT `fk_approval_requests_2` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_approval_requests_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `approval_actions` (
  `id` VARCHAR(191) NOT NULL,
  `request_id` VARCHAR(191) NOT NULL,
  `stage` INT NOT NULL,
  `user_id` VARCHAR(191) NOT NULL,
  `user_name` VARCHAR(255) NOT NULL,
  `action` VARCHAR(255) NOT NULL,
  `comments` TEXT NULL,
  `previous_status` VARCHAR(255) NOT NULL,
  `new_status` VARCHAR(255) NOT NULL,
  `acted_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_approval_actions_1` FOREIGN KEY (`request_id`) REFERENCES `approval_requests` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NULL,
  `user_id` VARCHAR(191) NULL,
  `action` VARCHAR(255) NOT NULL,
  `entity_type` VARCHAR(255) NOT NULL,
  `entity_id` VARCHAR(191) NULL,
  `details_json` TEXT NULL,
  `ip_address` TEXT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `doc_sequences` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `scope_key` VARCHAR(191) NOT NULL,
  `doc_type` VARCHAR(191) NOT NULL,
  `current_val` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_doc_sequences_1` (`organization_id`, `scope_key`, `doc_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `patients` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `mrn` VARCHAR(191) NOT NULL,
  `card_barcode` VARCHAR(191) NULL,
  `full_name` VARCHAR(255) NOT NULL,
  `phone` VARCHAR(255) NOT NULL,
  `date_of_birth` VARCHAR(255) NULL,
  `allergies` VARCHAR(255) NULL,
  `insurance_provider` VARCHAR(255) NULL,
  `insurance_policy_no` VARCHAR(255) NULL,
  `credit_authorized` INT NOT NULL DEFAULT 0,
  `credit_limit` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `credit_balance` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_patients_1` (`organization_id`, `mrn`),
  CONSTRAINT `fk_patients_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_patients_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pharmacy_prescriptions` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `rx_number` VARCHAR(191) NOT NULL,
  `patient_id` VARCHAR(191) NULL,
  `patient_name` VARCHAR(255) NOT NULL,
  `patient_mrn` VARCHAR(255) NULL,
  `visit_type` VARCHAR(255) NOT NULL DEFAULT 'OUTPATIENT',
  `prescriber_name` VARCHAR(255) NOT NULL,
  `prescriber_license` VARCHAR(255) NULL,
  `prescriber_verified` INT NOT NULL DEFAULT 0,
  `prescribed_at` VARCHAR(64) NOT NULL,
  `expires_at` VARCHAR(64) NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
  `validated_by` VARCHAR(255) NULL,
  `validated_at` VARCHAR(64) NULL,
  `notes` TEXT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pharmacy_prescriptions_1` (`organization_id`, `rx_number`),
  CONSTRAINT `fk_pharmacy_prescriptions_1` FOREIGN KEY (`patient_id`) REFERENCES `patients` (`id`),
  CONSTRAINT `fk_pharmacy_prescriptions_2` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_pharmacy_prescriptions_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pharmacy_prescription_items` (
  `id` VARCHAR(191) NOT NULL,
  `prescription_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `eye_designation` VARCHAR(255) NOT NULL DEFAULT 'OU',
  `dosage_instructions` TEXT NOT NULL,
  `qty_prescribed` DECIMAL(18,4) NOT NULL,
  `qty_dispensed` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `validated` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_pharmacy_prescription_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_pharmacy_prescription_items_2` FOREIGN KEY (`prescription_id`) REFERENCES `pharmacy_prescriptions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pharmacy_reservations` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `patient_id` VARCHAR(191) NULL,
  `prescription_id` VARCHAR(191) NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `batch_id` VARCHAR(191) NOT NULL,
  `batch_number` VARCHAR(191) NOT NULL,
  `expiry_date` VARCHAR(64) NULL,
  `qty` DECIMAL(18,4) NOT NULL,
  `unit_cost` DECIMAL(18,4) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  `reserved_by` VARCHAR(255) NOT NULL,
  `reserved_by_name` VARCHAR(255) NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  `expires_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_pharmacy_reservations_1` FOREIGN KEY (`batch_id`) REFERENCES `product_batches` (`id`),
  CONSTRAINT `fk_pharmacy_reservations_2` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_pharmacy_reservations_3` FOREIGN KEY (`prescription_id`) REFERENCES `pharmacy_prescriptions` (`id`),
  CONSTRAINT `fk_pharmacy_reservations_4` FOREIGN KEY (`patient_id`) REFERENCES `patients` (`id`),
  CONSTRAINT `fk_pharmacy_reservations_5` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_pharmacy_reservations_6` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_pharmacy_reservations_7` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pharmacy_cashbook_entries` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `sale_id` VARCHAR(191) NULL,
  `entry_number` VARCHAR(191) NOT NULL,
  `entry_type` VARCHAR(255) NOT NULL,
  `payment_method` VARCHAR(255) NOT NULL,
  `cash_in` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `cash_out` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `reference` VARCHAR(255) NULL,
  `recorded_by` VARCHAR(255) NOT NULL,
  `recorded_by_name` VARCHAR(255) NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pharmacy_cashbook_entries_1` (`organization_id`, `entry_number`),
  CONSTRAINT `fk_pharmacy_cashbook_entries_1` FOREIGN KEY (`sale_id`) REFERENCES `pharmacy_sales` (`id`),
  CONSTRAINT `fk_pharmacy_cashbook_entries_2` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_pharmacy_cashbook_entries_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_pharmacy_cashbook_entries_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_frame_specs` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `brand` VARCHAR(255) NULL,
  `model` VARCHAR(255) NULL,
  `frame_type` VARCHAR(255) NOT NULL DEFAULT 'FULL_RIM',
  `frame_shape` VARCHAR(255) NULL,
  `material` VARCHAR(255) NULL,
  `color` VARCHAR(255) NULL,
  `gender_category` VARCHAR(255) NOT NULL DEFAULT 'UNISEX',
  `tier` VARCHAR(255) NOT NULL DEFAULT 'STANDARD',
  `frame_size` VARCHAR(255) NULL,
  `lens_width_mm` DECIMAL(18,4) NULL,
  `bridge_width_mm` DECIMAL(18,4) NULL,
  `temple_length_mm` DECIMAL(18,4) NULL,
  `warranty_months` INT NOT NULL DEFAULT 12,
  `serial_tracked` INT NOT NULL DEFAULT 0,
  `image_url` VARCHAR(255) NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_optical_frame_specs_1` (`product_id`),
  CONSTRAINT `fk_optical_frame_specs_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_optical_frame_specs_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_lens_specs` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `manufacturer` VARCHAR(255) NULL,
  `brand` VARCHAR(255) NULL,
  `lens_type` VARCHAR(255) NOT NULL DEFAULT 'SINGLE_VISION',
  `material` VARCHAR(255) NOT NULL DEFAULT 'CR39',
  `lens_index` VARCHAR(255) NOT NULL DEFAULT '1.50',
  `coating` VARCHAR(255) NULL,
  `treatments_json` TEXT NULL,
  `diameter_mm` DECIMAL(18,4) NOT NULL DEFAULT 70,
  `sph_min` DECIMAL(18,4) NOT NULL DEFAULT -10,
  `sph_max` DECIMAL(18,4) NOT NULL DEFAULT 6,
  `cyl_min` DECIMAL(18,4) NOT NULL DEFAULT -4,
  `cyl_max` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `is_custom_lab` TINYINT(1) NOT NULL DEFAULT 0,
  `image_url` VARCHAR(255) NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_optical_lens_specs_1` (`product_id`),
  CONSTRAINT `fk_optical_lens_specs_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_optical_lens_specs_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_price_rules` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NULL,
  `price_tier` VARCHAR(255) NOT NULL DEFAULT 'RETAIL',
  `unit_price` DECIMAL(18,4) NOT NULL,
  `promo_price` DECIMAL(18,4) NULL,
  `effective_from` VARCHAR(255) NULL,
  `effective_to` VARCHAR(255) NULL,
  `updated_by` VARCHAR(255) NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_price_rules_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_optical_price_rules_2` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_optical_price_rules_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_price_history` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NULL,
  `price_tier` VARCHAR(255) NOT NULL,
  `old_price` DECIMAL(18,4) NOT NULL,
  `new_price` DECIMAL(18,4) NOT NULL,
  `changed_by` VARCHAR(255) NOT NULL,
  `changed_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_price_history_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_optical_price_history_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_prescription_revisions` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `prescription_id` VARCHAR(191) NOT NULL,
  `revision_no` INT NOT NULL,
  `previous_snapshot_json` TEXT NOT NULL,
  `new_snapshot_json` TEXT NOT NULL,
  `reason` TEXT NOT NULL,
  `revised_by` VARCHAR(255) NOT NULL,
  `revised_by_name` VARCHAR(255) NOT NULL,
  `revised_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_prescription_revisions_1` FOREIGN KEY (`prescription_id`) REFERENCES `optical_prescriptions` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_optical_prescription_revisions_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_cash_registers` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `register_code` VARCHAR(191) NOT NULL,
  `register_name` VARCHAR(255) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'OPEN',
  `opened_by` VARCHAR(255) NOT NULL,
  `opened_by_name` VARCHAR(255) NOT NULL,
  `opened_at` VARCHAR(64) NOT NULL,
  `opening_float` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `cash_total` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `card_total` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `mobile_total` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `telebirr_total` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `insurance_total` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `credit_total` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `refund_total` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `closed_by` VARCHAR(255) NULL,
  `closed_at` VARCHAR(64) NULL,
  `counted_cash` DECIMAL(18,4) NULL,
  `variance_amount` DECIMAL(18,4) NULL,
  `notes` TEXT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_cash_registers_1` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_optical_cash_registers_2` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_optical_cash_registers_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_pos_holds` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `customer_id` VARCHAR(191) NULL,
  `customer_name` VARCHAR(255) NOT NULL,
  `cart_json` TEXT NOT NULL,
  `discount_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  `held_by` VARCHAR(255) NOT NULL,
  `held_by_name` VARCHAR(255) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'HELD',
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_pos_holds_1` FOREIGN KEY (`customer_id`) REFERENCES `optical_customers` (`id`),
  CONSTRAINT `fk_optical_pos_holds_2` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_optical_pos_holds_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_optical_pos_holds_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_order_pairs` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `order_id` VARCHAR(191) NOT NULL,
  `pair_index` INT NOT NULL DEFAULT 1,
  `prescription_id` VARCHAR(191) NULL,
  `rx_snapshot_json` TEXT NULL,
  `frame_product_id` VARCHAR(191) NULL,
  `frame_serial` VARCHAR(255) NULL,
  `frame_price` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `right_lens_product_id` VARCHAR(191) NULL,
  `left_lens_product_id` VARCHAR(191) NULL,
  `right_lens_price` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `left_lens_price` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `coating_charge` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `workshop_charge` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `pair_discount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `pair_total` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_order_pairs_1` FOREIGN KEY (`left_lens_product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_optical_order_pairs_2` FOREIGN KEY (`right_lens_product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_optical_order_pairs_3` FOREIGN KEY (`frame_product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_optical_order_pairs_4` FOREIGN KEY (`prescription_id`) REFERENCES `optical_prescriptions` (`id`),
  CONSTRAINT `fk_optical_order_pairs_5` FOREIGN KEY (`order_id`) REFERENCES `optical_orders` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_optical_order_pairs_6` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_technicians` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `user_id` VARCHAR(191) NULL,
  `full_name` VARCHAR(255) NOT NULL,
  `specialty` VARCHAR(255) NOT NULL DEFAULT 'Edging & Assembly',
  `max_concurrent_jobs` INT NOT NULL DEFAULT 8,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_technicians_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_optical_technicians_2` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_optical_technicians_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `workshop_qc_checks` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `job_id` VARCHAR(191) NOT NULL,
  `inspector_id` VARCHAR(191) NOT NULL,
  `inspector_name` VARCHAR(255) NOT NULL,
  `checklist_json` TEXT NOT NULL,
  `result` VARCHAR(255) NOT NULL,
  `remarks` TEXT NULL,
  `exception_reason` TEXT NULL,
  `inspected_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_workshop_qc_checks_1` FOREIGN KEY (`job_id`) REFERENCES `workshop_jobs` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_workshop_qc_checks_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_notifications` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `customer_id` VARCHAR(191) NULL,
  `order_id` VARCHAR(191) NULL,
  `job_id` VARCHAR(191) NULL,
  `channel` VARCHAR(255) NOT NULL DEFAULT 'SMS',
  `recipient` VARCHAR(255) NOT NULL,
  `message` VARCHAR(255) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'SENT',
  `sent_by` VARCHAR(255) NOT NULL,
  `sent_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_notifications_1` FOREIGN KEY (`job_id`) REFERENCES `workshop_jobs` (`id`),
  CONSTRAINT `fk_optical_notifications_2` FOREIGN KEY (`order_id`) REFERENCES `optical_orders` (`id`),
  CONSTRAINT `fk_optical_notifications_3` FOREIGN KEY (`customer_id`) REFERENCES `optical_customers` (`id`),
  CONSTRAINT `fk_optical_notifications_4` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_optical_notifications_5` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_warranties` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `customer_id` VARCHAR(191) NOT NULL,
  `order_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NULL,
  `warranty_scope` VARCHAR(255) NOT NULL DEFAULT 'FRAME_AND_LENS',
  `start_date` VARCHAR(64) NOT NULL,
  `end_date` VARCHAR(64) NOT NULL,
  `terms` VARCHAR(255) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_warranties_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_optical_warranties_2` FOREIGN KEY (`order_id`) REFERENCES `optical_orders` (`id`),
  CONSTRAINT `fk_optical_warranties_3` FOREIGN KEY (`customer_id`) REFERENCES `optical_customers` (`id`),
  CONSTRAINT `fk_optical_warranties_4` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_optical_warranties_5` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_warranty_claims` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `warranty_id` VARCHAR(191) NOT NULL,
  `claim_number` VARCHAR(255) NOT NULL,
  `claim_date` VARCHAR(64) NOT NULL,
  `claim_reason` TEXT NOT NULL,
  `inspection_result` VARCHAR(255) NOT NULL,
  `decision` VARCHAR(255) NOT NULL,
  `handled_by` VARCHAR(255) NOT NULL,
  `handled_by_name` VARCHAR(255) NOT NULL,
  `resolved_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_optical_warranty_claims_1` FOREIGN KEY (`warranty_id`) REFERENCES `optical_warranties` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_optical_warranty_claims_2` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `optical_returns` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `order_id` VARCHAR(191) NOT NULL,
  `return_number` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NULL,
  `qty` DECIMAL(18,4) NOT NULL DEFAULT 1,
  `reason` TEXT NOT NULL,
  `inspection_notes` TEXT NULL,
  `disposition` VARCHAR(255) NOT NULL,
  `refund_amount` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `refund_method` VARCHAR(255) NOT NULL DEFAULT 'CASH',
  `approved_by` VARCHAR(255) NULL,
  `processed_by` VARCHAR(255) NOT NULL,
  `processed_by_name` VARCHAR(255) NOT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_optical_returns_1` (`organization_id`, `return_number`),
  CONSTRAINT `fk_optical_returns_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_optical_returns_2` FOREIGN KEY (`order_id`) REFERENCES `optical_orders` (`id`),
  CONSTRAINT `fk_optical_returns_3` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_optical_returns_4` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_optical_returns_5` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_stock_balances` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `department_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `qty_on_hand` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `qty_reserved` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `min_stock` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `max_stock` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `reorder_qty` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `avg_unit_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `updated_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_department_stock_balances_1` (`department_id`, `product_id`),
  CONSTRAINT `fk_department_stock_balances_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_department_stock_balances_2` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`),
  CONSTRAINT `fk_department_stock_balances_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_department_stock_balances_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_stock_batches` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `department_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `source_warehouse_id` VARCHAR(191) NULL,
  `batch_number` VARCHAR(191) NOT NULL,
  `expiry_date` VARCHAR(64) NULL,
  `qty_on_hand` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `qty_reserved` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `unit_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `received_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_department_stock_batches_1` (`department_id`, `product_id`, `batch_number`),
  CONSTRAINT `fk_department_stock_batches_1` FOREIGN KEY (`source_warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_department_stock_batches_2` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_department_stock_batches_3` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`),
  CONSTRAINT `fk_department_stock_batches_4` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_department_stock_batches_5` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_stock_ledger` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `department_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `batch_number` VARCHAR(191) NULL,
  `expiry_date` VARCHAR(64) NULL,
  `tx_number` VARCHAR(255) NOT NULL,
  `tx_type` VARCHAR(255) NOT NULL,
  `qty_delta` DECIMAL(18,4) NOT NULL,
  `balance_after` DECIMAL(18,4) NOT NULL,
  `unit_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `total_value` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `reference_type` VARCHAR(255) NULL,
  `reference_id` VARCHAR(191) NULL,
  `patient_or_case_ref` VARCHAR(255) NULL,
  `reason` TEXT NULL,
  `performed_by` VARCHAR(255) NOT NULL,
  `performed_by_name` VARCHAR(255) NOT NULL,
  `approved_by` VARCHAR(255) NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_department_stock_ledger_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_department_stock_ledger_2` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`),
  CONSTRAINT `fk_department_stock_ledger_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_department_stock_ledger_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_transfers` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `transfer_number` VARCHAR(191) NOT NULL,
  `from_branch_id` VARCHAR(191) NOT NULL,
  `from_department_id` VARCHAR(191) NOT NULL,
  `to_branch_id` VARCHAR(191) NOT NULL,
  `to_department_id` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING_AUTH',
  `notes` TEXT NULL,
  `requested_by` VARCHAR(255) NOT NULL,
  `requested_by_name` VARCHAR(255) NOT NULL,
  `authorized_by` VARCHAR(255) NULL,
  `authorized_by_name` VARCHAR(255) NULL,
  `authorized_at` VARCHAR(64) NULL,
  `rejection_reason` TEXT NULL,
  `dispatched_at` VARCHAR(64) NULL,
  `received_at` VARCHAR(64) NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_department_transfers_1` (`organization_id`, `transfer_number`),
  CONSTRAINT `fk_department_transfers_1` FOREIGN KEY (`to_department_id`) REFERENCES `departments` (`id`),
  CONSTRAINT `fk_department_transfers_2` FOREIGN KEY (`to_branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_department_transfers_3` FOREIGN KEY (`from_department_id`) REFERENCES `departments` (`id`),
  CONSTRAINT `fk_department_transfers_4` FOREIGN KEY (`from_branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_department_transfers_5` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_transfer_items` (
  `id` VARCHAR(191) NOT NULL,
  `transfer_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `batch_number` VARCHAR(191) NULL,
  `expiry_date` VARCHAR(64) NULL,
  `qty_requested` DECIMAL(18,4) NOT NULL,
  `qty_dispatched` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `qty_received` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `unit_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_department_transfer_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_department_transfer_items_2` FOREIGN KEY (`transfer_id`) REFERENCES `department_transfers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_stock_adjustments` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `department_id` VARCHAR(191) NOT NULL,
  `adjustment_number` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `batch_number` VARCHAR(191) NOT NULL,
  `expiry_date` VARCHAR(64) NULL,
  `adjustment_type` VARCHAR(255) NOT NULL,
  `qty` DECIMAL(18,4) NOT NULL,
  `unit_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `reason` TEXT NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING_APPROVAL',
  `requested_by` VARCHAR(255) NOT NULL,
  `requested_by_name` VARCHAR(255) NOT NULL,
  `approved_by` VARCHAR(255) NULL,
  `approved_by_name` VARCHAR(255) NULL,
  `approved_at` VARCHAR(64) NULL,
  `rejection_reason` TEXT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_department_stock_adjustments_1` (`organization_id`, `adjustment_number`),
  CONSTRAINT `fk_department_stock_adjustments_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_department_stock_adjustments_2` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`),
  CONSTRAINT `fk_department_stock_adjustments_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_department_stock_adjustments_4` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_stock_counts` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `department_id` VARCHAR(191) NOT NULL,
  `count_number` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'RECONCILED',
  `notes` TEXT NULL,
  `counted_by` VARCHAR(255) NOT NULL,
  `counted_by_name` VARCHAR(255) NOT NULL,
  `reconciled_by` VARCHAR(255) NULL,
  `counted_at` VARCHAR(64) NOT NULL,
  `reconciled_at` VARCHAR(64) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_department_stock_counts_1` (`organization_id`, `count_number`),
  CONSTRAINT `fk_department_stock_counts_1` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`),
  CONSTRAINT `fk_department_stock_counts_2` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_department_stock_counts_3` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_stock_count_items` (
  `id` VARCHAR(191) NOT NULL,
  `count_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `batch_number` VARCHAR(191) NOT NULL,
  `expiry_date` VARCHAR(64) NULL,
  `system_qty` DECIMAL(18,4) NOT NULL,
  `counted_qty` DECIMAL(18,4) NOT NULL,
  `variance_qty` DECIMAL(18,4) NOT NULL,
  `unit_cost` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_department_stock_count_items_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`),
  CONSTRAINT `fk_department_stock_count_items_2` FOREIGN KEY (`count_id`) REFERENCES `department_stock_counts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `permissions` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `module_code` VARCHAR(191) NOT NULL,
  `module_name` VARCHAR(255) NOT NULL,
  `action_code` VARCHAR(191) NOT NULL,
  `action_label` VARCHAR(255) NOT NULL,
  `description` TEXT NULL,
  `is_legacy` TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_permissions_1` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `role_permissions` (
  `role_id` VARCHAR(191) NOT NULL,
  `permission_code` VARCHAR(191) NOT NULL,
  `granted_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`role_id`, `permission_code`),
  CONSTRAINT `fk_role_permissions_1` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_roles` (
  `user_id` VARCHAR(191) NOT NULL,
  `role_id` VARCHAR(191) NOT NULL,
  `assigned_by` VARCHAR(255) NULL,
  `assigned_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`user_id`, `role_id`),
  CONSTRAINT `fk_user_roles_1` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_user_roles_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Secondary & Performance Indexes
CREATE INDEX `idx_batches_fefo` ON `product_batches` (`warehouse_id`, `product_id`, `expiry_date`);
CREATE INDEX `idx_stock_balances_scope` ON `stock_balances` (`organization_id`, `branch_id`, `warehouse_id`);
CREATE INDEX `idx_stock_tx_org` ON `stock_transactions` (`organization_id`, `branch_id`, `posted_at`);
CREATE INDEX `idx_opt_orders_org` ON `optical_orders` (`organization_id`, `branch_id`, `status`);
CREATE INDEX `idx_wks_jobs_org` ON `workshop_jobs` (`organization_id`, `branch_id`, `stage`);
CREATE INDEX `idx_audit_org` ON `audit_logs` (`organization_id`, `created_at`);
CREATE INDEX `idx_patients_lookup` ON `patients` (`organization_id`, `mrn`, `card_barcode`);
CREATE INDEX `idx_phm_rx_patient` ON `pharmacy_prescriptions` (`organization_id`, `patient_id`, `status`);
CREATE INDEX `idx_phm_res_active` ON `pharmacy_reservations` (`warehouse_id`, `status`);
CREATE INDEX `idx_phm_cashbook_org` ON `pharmacy_cashbook_entries` (`organization_id`, `created_at`);
CREATE INDEX `idx_opt_reg_org` ON `optical_cash_registers` (`organization_id`, `status`);
CREATE INDEX `idx_opt_pairs_order` ON `optical_order_pairs` (`order_id`);
CREATE INDEX `idx_dept_bal_scope` ON `department_stock_balances` (`organization_id`, `branch_id`, `department_id`);
CREATE INDEX `idx_dept_batch_fefo` ON `department_stock_batches` (`department_id`, `product_id`, `expiry_date`);
CREATE INDEX `idx_dept_ledger_scope` ON `department_stock_ledger` (`organization_id`, `department_id`, `created_at`);
CREATE INDEX `idx_dept_trf_org` ON `department_transfers` (`organization_id`, `status`);
CREATE INDEX `idx_dept_adj_org` ON `department_stock_adjustments` (`organization_id`, `status`);
CREATE INDEX `idx_permissions_module` ON `permissions` (`module_code`);
CREATE INDEX `idx_role_permissions_role` ON `role_permissions` (`role_id`);
CREATE INDEX `idx_user_roles_role` ON `user_roles` (`role_id`);
CREATE INDEX `idx_user_roles_user` ON `user_roles` (`user_id`);


CREATE TABLE IF NOT EXISTS `stock_item_requests` (
  `id` VARCHAR(191) NOT NULL,
  `organization_id` VARCHAR(191) NOT NULL,
  `branch_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NULL,
  `department_id` VARCHAR(191) NULL,
  `department_name` VARCHAR(255) NOT NULL,
  `request_number` VARCHAR(128) NOT NULL,
  `request_date` VARCHAR(32) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
  `currency` VARCHAR(16) NOT NULL DEFAULT 'USD',
  `grand_total` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  `requested_by_user_id` VARCHAR(191) NULL,
  `requested_by_name` VARCHAR(255) NOT NULL,
  `requested_at` VARCHAR(64) NULL,
  `issued_by_user_id` VARCHAR(191) NULL,
  `issued_by_name` VARCHAR(255) NULL,
  `issued_at` VARCHAR(64) NULL,
  `approved_by_user_id` VARCHAR(191) NULL,
  `approved_by_name` VARCHAR(255) NULL,
  `approved_at` VARCHAR(64) NULL,
  `approval_request_id` VARCHAR(191) NULL,
  `rejection_reason` TEXT NULL,
  `created_at` VARCHAR(64) NOT NULL,
  `updated_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sir_org_number` (`organization_id`, `request_number`),
  KEY `idx_sir_org_date` (`organization_id`, `request_date`),
  KEY `idx_sir_org_status` (`organization_id`, `status`),
  CONSTRAINT `fk_sir_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`),
  CONSTRAINT `fk_sir_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`),
  CONSTRAINT `fk_sir_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`),
  CONSTRAINT `fk_sir_dept` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_item_request_items` (
  `id` VARCHAR(191) NOT NULL,
  `request_id` VARCHAR(191) NOT NULL,
  `line_no` INT NOT NULL,
  `product_id` VARCHAR(191) NULL,
  `item_code` VARCHAR(128) NOT NULL,
  `item_description` VARCHAR(500) NOT NULL,
  `uom` VARCHAR(64) NOT NULL,
  `qty` DECIMAL(18,4) NOT NULL,
  `unit_price` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `total_price` DECIMAL(18,4) NOT NULL DEFAULT 0,
  `notes` VARCHAR(500) NULL,
  PRIMARY KEY (`id`),
  KEY `idx_sir_items_request` (`request_id`, `line_no`),
  CONSTRAINT `fk_sir_items_req` FOREIGN KEY (`request_id`) REFERENCES `stock_item_requests` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_sir_items_prod` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS `user_department_access` (
  `user_id` VARCHAR(191) NOT NULL,
  `department_id` VARCHAR(191) NOT NULL,
  `can_request` TINYINT(1) NOT NULL DEFAULT 1,
  `can_manage` TINYINT(1) NOT NULL DEFAULT 0,
  `assigned_by` VARCHAR(191) NULL,
  `assigned_at` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`user_id`, `department_id`),
  KEY `idx_user_dept_access_user` (`user_id`),
  KEY `idx_user_dept_access_dept` (`department_id`),
  CONSTRAINT `fk_uda_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_uda_dept` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
