-- OptiCare Eye Hospital Supply Chain & Store Management ERP
-- MySQL 8.0+ Initial Migration (InnoDB, UTF8MB4, Foreign Keys & Performance Indexes)

CREATE DATABASE IF NOT EXISTS `opticare_erp` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `opticare_erp`;

CREATE TABLE `organizations` (
  `id` VARCHAR(64) NOT NULL,
  `code` VARCHAR(32) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `tax_id` VARCHAR(64) NULL,
  `currency` VARCHAR(8) NOT NULL DEFAULT 'USD',
  `costing_method` VARCHAR(32) NOT NULL DEFAULT 'FEFO_WEIGHTED_AVG',
  `address` TEXT NULL,
  `phone` VARCHAR(40) NULL,
  `email` VARCHAR(120) NULL,
  `status` VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_org_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `branches` (
  `id` VARCHAR(64) NOT NULL,
  `organization_id` VARCHAR(64) NOT NULL,
  `code` VARCHAR(32) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `is_head_office` TINYINT(1) NOT NULL DEFAULT 0,
  `doc_prefix` VARCHAR(16) NOT NULL,
  `manager_name` VARCHAR(120) NULL,
  `address` TEXT NULL,
  `phone` VARCHAR(40) NULL,
  `status` VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_branch_org_code` (`organization_id`, `code`),
  KEY `idx_branch_org` (`organization_id`),
  CONSTRAINT `fk_branch_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `warehouses` (
  `id` VARCHAR(64) NOT NULL,
  `organization_id` VARCHAR(64) NOT NULL,
  `branch_id` VARCHAR(64) NOT NULL,
  `code` VARCHAR(32) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `warehouse_type` VARCHAR(48) NOT NULL,
  `manager_name` VARCHAR(120) NULL,
  `status` VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_wh_branch_code` (`branch_id`, `code`),
  KEY `idx_wh_org_branch` (`organization_id`, `branch_id`),
  CONSTRAINT `fk_wh_org` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`),
  CONSTRAINT `fk_wh_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `stock_balances` (
  `id` VARCHAR(64) NOT NULL,
  `organization_id` VARCHAR(64) NOT NULL,
  `branch_id` VARCHAR(64) NOT NULL,
  `warehouse_id` VARCHAR(64) NOT NULL,
  `product_id` VARCHAR(64) NOT NULL,
  `qty_on_hand` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `qty_reserved` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `qty_in_transit` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `avg_unit_cost` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `reorder_level` DECIMAL(12, 2) NULL,
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sb_wh_prod` (`warehouse_id`, `product_id`),
  KEY `idx_sb_org_branch` (`organization_id`, `branch_id`),
  CONSTRAINT `fk_sb_wh` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `stock_transactions` (
  `id` VARCHAR(64) NOT NULL,
  `organization_id` VARCHAR(64) NOT NULL,
  `branch_id` VARCHAR(64) NOT NULL,
  `warehouse_id` VARCHAR(64) NOT NULL,
  `tx_number` VARCHAR(64) NOT NULL,
  `tx_type` VARCHAR(48) NOT NULL,
  `reference_type` VARCHAR(48) NULL,
  `reference_id` VARCHAR(64) NULL,
  `reversed_tx_id` VARCHAR(64) NULL,
  `notes` TEXT NULL,
  `posted_by` VARCHAR(64) NOT NULL,
  `posted_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tx_org_num` (`organization_id`, `tx_number`),
  KEY `idx_tx_ledger` (`organization_id`, `branch_id`, `warehouse_id`, `posted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
