-- OptiCare Enterprise ERP — Validation CHECK Constraints (MySQL 8.0.16+ & MariaDB 10.2.1+)
-- Companion to scripts/mysql_schema.sql. Safe to run on an already-imported database via:
--   npm run db:init:mysql
-- (The runner ignores duplicate constraint errors if re-applied.)

-- Products: positive conversion factor and non-negative pricing/thresholds
ALTER TABLE `products`
  ADD CONSTRAINT `chk_products_conversion_pos` CHECK (`conversion_factor` > 0);
ALTER TABLE `products`
  ADD CONSTRAINT `chk_products_pricing_nonneg` CHECK (`standard_cost` >= 0 AND `selling_price` >= 0 AND `reorder_level` >= 0 AND `max_stock` >= 0);

-- Warehouse stock balances & batches
ALTER TABLE `stock_balances`
  ADD CONSTRAINT `chk_stock_balances_nonneg` CHECK (`qty_reserved` >= 0 AND `qty_in_transit` >= 0 AND `avg_unit_cost` >= 0 AND `reorder_level` >= 0);

ALTER TABLE `product_batches`
  ADD CONSTRAINT `chk_product_batches_nonneg` CHECK (`qty_on_hand` >= 0 AND `qty_reserved` >= 0 AND `unit_cost` >= 0);

-- Department stock balances & batches
ALTER TABLE `department_stock_balances`
  ADD CONSTRAINT `chk_dept_balances_nonneg` CHECK (`qty_on_hand` >= 0 AND `qty_reserved` >= 0 AND `min_stock` >= 0 AND `max_stock` >= 0 AND `reorder_qty` >= 0 AND `avg_unit_cost` >= 0);

ALTER TABLE `department_stock_batches`
  ADD CONSTRAINT `chk_dept_batches_nonneg` CHECK (`qty_on_hand` >= 0 AND `qty_reserved` >= 0 AND `unit_cost` >= 0);

-- Procurement
ALTER TABLE `purchase_order_items`
  ADD CONSTRAINT `chk_po_items_valid` CHECK (`qty_ordered` > 0 AND `qty_received` >= 0 AND `unit_price` >= 0);

-- Finance & General Ledger (non-negative debits/credits; balanced entries enforced in service transactions)
ALTER TABLE `journal_entry_lines`
  ADD CONSTRAINT `chk_jel_amounts_nonneg` CHECK (`debit` >= 0 AND `credit` >= 0 AND (`debit` > 0 OR `credit` > 0));

-- Optical Shop & Multi-pair orders
ALTER TABLE `optical_orders`
  ADD CONSTRAINT `chk_optical_orders_amounts` CHECK (`qty` > 0 AND `discount_amount` >= 0 AND `total_amount` >= 0 AND `paid_amount` >= 0 AND `tax_rate` >= 0 AND `tax_rate` <= 100 AND `tax_amount` >= 0);

ALTER TABLE `optical_order_pairs`
  ADD CONSTRAINT `chk_optical_pairs_amounts` CHECK (`pair_index` >= 1 AND `frame_price` >= 0 AND `right_lens_price` >= 0 AND `left_lens_price` >= 0 AND `coating_charge` >= 0 AND `workshop_charge` >= 0 AND `pair_discount` >= 0 AND `pair_total` >= 0);

-- Pharmacy POS sales
ALTER TABLE `pharmacy_sales`
  ADD CONSTRAINT `chk_pharmacy_sales_amounts` CHECK (`subtotal_amount` >= 0 AND `discount_percent` >= 0 AND `discount_percent` <= 100 AND `discount_amount` >= 0 AND `total_amount` >= 0 AND `tax_rate` >= 0 AND `tax_rate` <= 100 AND `tax_amount` >= 0);

-- Organizations: costing method & non-empty ISO currency
ALTER TABLE `organizations`
  ADD CONSTRAINT `chk_org_costing_method` CHECK (`costing_method` IN ('FEFO_WEIGHTED_AVG', 'FIFO', 'WEIGHTED_AVG'));
ALTER TABLE `organizations`
  ADD CONSTRAINT `chk_org_currency_len` CHECK (CHAR_LENGTH(`currency`) BETWEEN 3 AND 8);

-- Roles: boolean system flag
ALTER TABLE `roles`
  ADD CONSTRAINT `chk_roles_is_system` CHECK (`is_system` IN (0, 1));

-- Product Categories: valid non-negative numeric code ranges and flags
ALTER TABLE `product_categories`
  ADD CONSTRAINT `chk_cat_code_range_valid` CHECK (`code_start` IS NULL OR (`code_start` >= 1 AND `code_end` >= `code_start`));
ALTER TABLE `product_categories`
  ADD CONSTRAINT `chk_cat_code_padding` CHECK (`code_padding` BETWEEN 0 AND 12);
ALTER TABLE `product_categories`
  ADD CONSTRAINT `chk_cat_auto_generate_flag` CHECK (`auto_generate_code` IN (0, 1));
ALTER TABLE `product_categories`
  ADD CONSTRAINT `chk_cat_allow_manual_flag` CHECK (`allow_manual_code` IN (0, 1));
ALTER TABLE `product_categories`
  ADD CONSTRAINT `chk_cat_is_active_flag` CHECK (`is_active` IN (0, 1));

-- Stock Item Requests: valid status, positive qty, non-negative prices/totals
ALTER TABLE `stock_item_requests`
  ADD CONSTRAINT `chk_sir_status` CHECK (`status` IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'ISSUED', 'REJECTED'));
ALTER TABLE `stock_item_requests`
  ADD CONSTRAINT `chk_sir_grand_total_nonneg` CHECK (`grand_total` >= 0);
ALTER TABLE `stock_item_request_items`
  ADD CONSTRAINT `chk_sir_items_qty_pos` CHECK (`qty` > 0);
ALTER TABLE `stock_item_request_items`
  ADD CONSTRAINT `chk_sir_items_unit_price_nonneg` CHECK (`unit_price` >= 0);
ALTER TABLE `stock_item_request_items`
  ADD CONSTRAINT `chk_sir_items_total_price_nonneg` CHECK (`total_price` >= 0);

