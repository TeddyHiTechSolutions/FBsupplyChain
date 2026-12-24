import type { DatabaseSync } from 'node:sqlite';

export function applySqliteSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      tax_id TEXT,
      currency TEXT NOT NULL DEFAULT 'USD',
      costing_method TEXT NOT NULL DEFAULT 'FEFO_WEIGHTED_AVG',
      address TEXT,
      phone TEXT,
      email TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      is_head_office INTEGER NOT NULL DEFAULT 0,
      doc_prefix TEXT NOT NULL,
      manager_name TEXT,
      address TEXT,
      phone TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, code)
    );

    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      dept_type TEXT NOT NULL,
      cost_center_code TEXT,
      head_user_id TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      UNIQUE(branch_id, code)
    );

    CREATE TABLE IF NOT EXISTS business_units (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      unit_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      UNIQUE(branch_id, code)
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role_code TEXT NOT NULL,
      is_super_admin INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      last_login_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      permissions_json TEXT NOT NULL,
      UNIQUE(organization_id, code)
    );

    CREATE TABLE IF NOT EXISTS user_branch_access (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      PRIMARY KEY(user_id, branch_id)
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      warehouse_type TEXT NOT NULL,
      manager_name TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      UNIQUE(branch_id, code)
    );

    CREATE TABLE IF NOT EXISTS user_warehouse_access (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
      can_issue INTEGER NOT NULL DEFAULT 1,
      can_receive INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY(user_id, warehouse_id)
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warehouse_zones (
      id TEXT PRIMARY KEY,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      temp_control TEXT,
      UNIQUE(warehouse_id, code)
    );

    CREATE TABLE IF NOT EXISTS warehouse_locations (
      id TEXT PRIMARY KEY,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
      zone_id TEXT NOT NULL REFERENCES warehouse_zones(id) ON DELETE CASCADE,
      rack TEXT NOT NULL,
      shelf TEXT NOT NULL,
      bin TEXT NOT NULL,
      code TEXT NOT NULL,
      UNIQUE(warehouse_id, code)
    );

    CREATE TABLE IF NOT EXISTS product_categories (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      domain TEXT NOT NULL,
      UNIQUE(organization_id, code)
    );

    CREATE TABLE IF NOT EXISTS units_of_measure (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      UNIQUE(organization_id, code)
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      category_id TEXT NOT NULL REFERENCES product_categories(id),
      product_code TEXT NOT NULL,
      sku TEXT NOT NULL,
      barcode TEXT,
      name TEXT NOT NULL,
      generic_name TEXT,
      manufacturer TEXT,
      brand TEXT,
      purchase_uom TEXT NOT NULL,
      issue_uom TEXT NOT NULL,
      conversion_factor REAL NOT NULL DEFAULT 1,
      reorder_level REAL NOT NULL DEFAULT 10,
      max_stock REAL NOT NULL DEFAULT 500,
      batch_tracked INTEGER NOT NULL DEFAULT 1,
      expiry_tracked INTEGER NOT NULL DEFAULT 1,
      serial_tracked INTEGER NOT NULL DEFAULT 0,
      storage_condition TEXT,
      standard_cost REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      optical_attributes_json TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, sku)
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      contact_person TEXT,
      email TEXT,
      phone TEXT,
      payment_terms TEXT NOT NULL DEFAULT 'NET_30',
      rating REAL NOT NULL DEFAULT 5.0,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      UNIQUE(organization_id, code)
    );

    CREATE TABLE IF NOT EXISTS product_batches (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      location_code TEXT,
      batch_number TEXT NOT NULL,
      serial_number TEXT,
      expiry_date TEXT,
      qty_on_hand REAL NOT NULL DEFAULT 0,
      qty_reserved REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0,
      received_at TEXT NOT NULL,
      UNIQUE(warehouse_id, product_id, batch_number)
    );

    CREATE TABLE IF NOT EXISTS stock_balances (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      qty_on_hand REAL NOT NULL DEFAULT 0,
      qty_reserved REAL NOT NULL DEFAULT 0,
      qty_in_transit REAL NOT NULL DEFAULT 0,
      avg_unit_cost REAL NOT NULL DEFAULT 0,
      reorder_level REAL,
      updated_at TEXT NOT NULL,
      UNIQUE(warehouse_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS stock_transactions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      tx_number TEXT NOT NULL,
      tx_type TEXT NOT NULL,
      reference_type TEXT,
      reference_id TEXT,
      reversed_tx_id TEXT,
      notes TEXT,
      posted_by TEXT NOT NULL,
      posted_at TEXT NOT NULL,
      UNIQUE(organization_id, tx_number)
    );

    CREATE TABLE IF NOT EXISTS stock_transaction_items (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES stock_transactions(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_id TEXT,
      batch_number TEXT,
      qty_delta REAL NOT NULL,
      unit_cost REAL NOT NULL,
      total_value REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stock_counts (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      count_number TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'POSTED',
      notes TEXT,
      counted_by TEXT NOT NULL,
      counted_at TEXT NOT NULL,
      UNIQUE(organization_id, count_number)
    );

    CREATE TABLE IF NOT EXISTS stock_count_items (
      id TEXT PRIMARY KEY,
      stock_count_id TEXT NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      system_qty REAL NOT NULL,
      counted_qty REAL NOT NULL,
      variance_qty REAL NOT NULL,
      unit_cost REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_requisitions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      pr_number TEXT NOT NULL,
      department_name TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'NORMAL',
      status TEXT NOT NULL DEFAULT 'PENDING_DEPT',
      estimated_total REAL NOT NULL DEFAULT 0,
      notes TEXT,
      requested_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, pr_number)
    );

    CREATE TABLE IF NOT EXISTS purchase_requisition_items (
      id TEXT PRIMARY KEY,
      requisition_id TEXT NOT NULL REFERENCES purchase_requisitions(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      qty_requested REAL NOT NULL,
      estimated_unit_cost REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS supplier_quotations (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      requisition_id TEXT REFERENCES purchase_requisitions(id),
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      quote_number TEXT NOT NULL,
      total_amount REAL NOT NULL,
      lead_time_days INTEGER NOT NULL DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'SUBMITTED',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      requisition_id TEXT,
      po_number TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      total_amount REAL NOT NULL DEFAULT 0,
      expected_date TEXT,
      notes TEXT,
      created_by TEXT NOT NULL,
      approved_by TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, po_number)
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id TEXT PRIMARY KEY,
      purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      qty_ordered REAL NOT NULL,
      qty_received REAL NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS goods_receipts (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),
      grn_number TEXT NOT NULL,
      qc_status TEXT NOT NULL DEFAULT 'PASSED',
      notes TEXT,
      received_by TEXT NOT NULL,
      received_at TEXT NOT NULL,
      UNIQUE(organization_id, grn_number)
    );

    CREATE TABLE IF NOT EXISTS goods_receipt_items (
      id TEXT PRIMARY KEY,
      goods_receipt_id TEXT NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_number TEXT NOT NULL,
      expiry_date TEXT,
      qty_received REAL NOT NULL,
      unit_cost REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_invoices (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      invoice_number TEXT NOT NULL,
      match_status TEXT NOT NULL DEFAULT 'MATCHED_3WAY',
      total_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'UNPAID',
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, invoice_number)
    );

    CREATE TABLE IF NOT EXISTS supplier_payments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      invoice_id TEXT NOT NULL REFERENCES purchase_invoices(id),
      supplier_id TEXT NOT NULL REFERENCES suppliers(id),
      payment_number TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      paid_by TEXT NOT NULL,
      paid_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_returns (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),
      return_number TEXT NOT NULL,
      product_id TEXT NOT NULL REFERENCES products(id),
      qty_returned REAL NOT NULL,
      unit_cost REAL NOT NULL,
      reason TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warehouse_transfers (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      transfer_number TEXT NOT NULL,
      from_branch_id TEXT NOT NULL REFERENCES branches(id),
      from_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      to_branch_id TEXT NOT NULL REFERENCES branches(id),
      to_warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
      notes TEXT,
      requested_by TEXT NOT NULL,
      approved_by TEXT,
      dispatched_at TEXT,
      received_at TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, transfer_number)
    );

    CREATE TABLE IF NOT EXISTS warehouse_transfer_items (
      id TEXT PRIMARY KEY,
      transfer_id TEXT NOT NULL REFERENCES warehouse_transfers(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      qty_requested REAL NOT NULL,
      qty_dispatched REAL NOT NULL DEFAULT 0,
      qty_received REAL NOT NULL DEFAULT 0,
      qty_damaged REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS department_requisitions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      department_id TEXT NOT NULL REFERENCES departments(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      req_number TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
      notes TEXT,
      requested_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, req_number)
    );

    CREATE TABLE IF NOT EXISTS department_requisition_items (
      id TEXT PRIMARY KEY,
      requisition_id TEXT NOT NULL REFERENCES department_requisitions(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      qty_requested REAL NOT NULL,
      qty_issued REAL NOT NULL DEFAULT 0,
      qty_consumed REAL NOT NULL DEFAULT 0,
      qty_returned REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS pharmacy_sales (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      sale_number TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      patient_mrn TEXT,
      visit_type TEXT NOT NULL DEFAULT 'OUTPATIENT',
      prescriber_name TEXT,
      payment_method TEXT NOT NULL DEFAULT 'CASH',
      subtotal_amount REAL NOT NULL DEFAULT 0,
      discount_percent REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      cost_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      dispensed_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, sale_number)
    );

    CREATE TABLE IF NOT EXISTS pharmacy_sale_items (
      id TEXT PRIMARY KEY,
      sale_id TEXT NOT NULL REFERENCES pharmacy_sales(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_number TEXT,
      qty REAL NOT NULL,
      unit_price REAL NOT NULL,
      unit_cost REAL NOT NULL,
      line_total REAL NOT NULL,
      qty_returned REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS optical_customers (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      patient_mrn TEXT,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_prescriptions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      customer_id TEXT NOT NULL REFERENCES optical_customers(id),
      prescribed_by TEXT NOT NULL,
      rx_date TEXT NOT NULL,
      binocular_pd REAL,
      monocular_pd_od REAL,
      monocular_pd_os REAL,
      segment_height REAL,
      fitting_height REAL,
      frame_a REAL,
      frame_b REAL,
      frame_dbl REAL,
      eyes_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_orders (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      customer_id TEXT NOT NULL REFERENCES optical_customers(id),
      prescription_id TEXT REFERENCES optical_prescriptions(id),
      order_number TEXT NOT NULL,
      frame_product_id TEXT REFERENCES products(id),
      lens_product_id TEXT REFERENCES products(id),
      qty INTEGER NOT NULL DEFAULT 1,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'UNPAID',
      status TEXT NOT NULL DEFAULT 'CONFIRMED',
      warranty_months INTEGER NOT NULL DEFAULT 12,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, order_number)
    );

    CREATE TABLE IF NOT EXISTS optical_payments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      order_id TEXT NOT NULL REFERENCES optical_orders(id),
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      received_by TEXT NOT NULL,
      paid_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workshop_jobs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      optical_order_id TEXT REFERENCES optical_orders(id),
      job_number TEXT NOT NULL,
      job_type TEXT NOT NULL DEFAULT 'CUSTOM_RX',
      priority TEXT NOT NULL DEFAULT 'NORMAL',
      technician_name TEXT,
      stage TEXT NOT NULL DEFAULT 'JOB_CARD_CREATED',
      frame_product_id TEXT REFERENCES products(id),
      lens_product_id TEXT REFERENCES products(id),
      materials_issued INTEGER NOT NULL DEFAULT 0,
      qc_passed INTEGER,
      qc_notes TEXT,
      scrap_qty INTEGER NOT NULL DEFAULT 0,
      rework_count INTEGER NOT NULL DEFAULT 0,
      production_cost REAL NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      delivered_at TEXT,
      UNIQUE(organization_id, job_number)
    );

    CREATE TABLE IF NOT EXISTS workshop_material_issues (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      job_id TEXT NOT NULL REFERENCES workshop_jobs(id) ON DELETE CASCADE,
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      qty_issued REAL NOT NULL,
      unit_cost REAL NOT NULL,
      stock_tx_id TEXT NOT NULL,
      issued_by TEXT NOT NULL,
      issued_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chart_of_accounts (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL,
      UNIQUE(organization_id, code)
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      entry_number TEXT NOT NULL,
      source_module TEXT NOT NULL,
      source_id TEXT,
      description TEXT NOT NULL,
      posted_by TEXT NOT NULL,
      posted_at TEXT NOT NULL,
      UNIQUE(organization_id, entry_number)
    );

    CREATE TABLE IF NOT EXISTS journal_entry_lines (
      id TEXT PRIMARY KEY,
      journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES chart_of_accounts(id),
      debit REAL NOT NULL DEFAULT 0,
      credit REAL NOT NULL DEFAULT 0,
      memo TEXT
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      expense_number TEXT NOT NULL,
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      description TEXT NOT NULL,
      recorded_by TEXT NOT NULL,
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approval_workflows (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      name TEXT NOT NULL,
      transaction_type TEXT NOT NULL,
      approval_mode TEXT NOT NULL DEFAULT 'SEQUENTIAL',
      min_amount REAL NOT NULL DEFAULT 0,
      stages_json TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS approval_requests (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      workflow_id TEXT NOT NULL REFERENCES approval_workflows(id),
      transaction_type TEXT NOT NULL,
      reference_id TEXT NOT NULL,
      reference_number TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      current_stage INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'PENDING',
      requested_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approval_actions (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES approval_requests(id) ON DELETE CASCADE,
      stage INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      action TEXT NOT NULL,
      comments TEXT,
      previous_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      acted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      branch_id TEXT,
      user_id TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details_json TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS doc_sequences (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      scope_key TEXT NOT NULL,
      doc_type TEXT NOT NULL,
      current_val INTEGER NOT NULL DEFAULT 0,
      UNIQUE(organization_id, scope_key, doc_type)
    );

    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      mrn TEXT NOT NULL,
      card_barcode TEXT,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      date_of_birth TEXT,
      allergies TEXT,
      insurance_provider TEXT,
      insurance_policy_no TEXT,
      credit_authorized INTEGER NOT NULL DEFAULT 0,
      credit_limit REAL NOT NULL DEFAULT 0,
      credit_balance REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, mrn)
    );

    CREATE TABLE IF NOT EXISTS pharmacy_prescriptions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      rx_number TEXT NOT NULL,
      patient_id TEXT REFERENCES patients(id),
      patient_name TEXT NOT NULL,
      patient_mrn TEXT,
      visit_type TEXT NOT NULL DEFAULT 'OUTPATIENT',
      prescriber_name TEXT NOT NULL,
      prescriber_license TEXT,
      prescriber_verified INTEGER NOT NULL DEFAULT 0,
      prescribed_at TEXT NOT NULL,
      expires_at TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING',
      validated_by TEXT,
      validated_at TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, rx_number)
    );

    CREATE TABLE IF NOT EXISTS pharmacy_prescription_items (
      id TEXT PRIMARY KEY,
      prescription_id TEXT NOT NULL REFERENCES pharmacy_prescriptions(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      eye_designation TEXT NOT NULL DEFAULT 'OU',
      dosage_instructions TEXT NOT NULL,
      qty_prescribed REAL NOT NULL,
      qty_dispensed REAL NOT NULL DEFAULT 0,
      validated INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS pharmacy_reservations (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      patient_id TEXT REFERENCES patients(id),
      prescription_id TEXT REFERENCES pharmacy_prescriptions(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_id TEXT NOT NULL REFERENCES product_batches(id),
      batch_number TEXT NOT NULL,
      expiry_date TEXT,
      qty REAL NOT NULL,
      unit_cost REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      reserved_by TEXT NOT NULL,
      reserved_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pharmacy_cashbook_entries (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      sale_id TEXT REFERENCES pharmacy_sales(id),
      entry_number TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      cash_in REAL NOT NULL DEFAULT 0,
      cash_out REAL NOT NULL DEFAULT 0,
      reference TEXT,
      recorded_by TEXT NOT NULL,
      recorded_by_name TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, entry_number)
    );

    CREATE TABLE IF NOT EXISTS optical_frame_specs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      product_id TEXT NOT NULL UNIQUE REFERENCES products(id) ON DELETE CASCADE,
      brand TEXT,
      model TEXT,
      frame_type TEXT NOT NULL DEFAULT 'FULL_RIM',
      frame_shape TEXT,
      material TEXT,
      color TEXT,
      gender_category TEXT NOT NULL DEFAULT 'UNISEX',
      tier TEXT NOT NULL DEFAULT 'STANDARD',
      frame_size TEXT,
      lens_width_mm REAL,
      bridge_width_mm REAL,
      temple_length_mm REAL,
      warranty_months INTEGER NOT NULL DEFAULT 12,
      serial_tracked INTEGER NOT NULL DEFAULT 0,
      image_url TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_lens_specs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      product_id TEXT NOT NULL UNIQUE REFERENCES products(id) ON DELETE CASCADE,
      manufacturer TEXT,
      brand TEXT,
      lens_type TEXT NOT NULL DEFAULT 'SINGLE_VISION',
      material TEXT NOT NULL DEFAULT 'CR39',
      lens_index TEXT NOT NULL DEFAULT '1.50',
      coating TEXT,
      treatments_json TEXT,
      diameter_mm REAL NOT NULL DEFAULT 70,
      sph_min REAL NOT NULL DEFAULT -10,
      sph_max REAL NOT NULL DEFAULT 6,
      cyl_min REAL NOT NULL DEFAULT -4,
      cyl_max REAL NOT NULL DEFAULT 0,
      is_custom_lab INTEGER NOT NULL DEFAULT 0,
      image_url TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_price_rules (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      branch_id TEXT REFERENCES branches(id),
      price_tier TEXT NOT NULL DEFAULT 'RETAIL',
      unit_price REAL NOT NULL,
      promo_price REAL,
      effective_from TEXT,
      effective_to TEXT,
      updated_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_price_history (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      branch_id TEXT,
      price_tier TEXT NOT NULL,
      old_price REAL NOT NULL,
      new_price REAL NOT NULL,
      changed_by TEXT NOT NULL,
      changed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_prescription_revisions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      prescription_id TEXT NOT NULL REFERENCES optical_prescriptions(id) ON DELETE CASCADE,
      revision_no INTEGER NOT NULL,
      previous_snapshot_json TEXT NOT NULL,
      new_snapshot_json TEXT NOT NULL,
      reason TEXT NOT NULL,
      revised_by TEXT NOT NULL,
      revised_by_name TEXT NOT NULL,
      revised_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_cash_registers (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      register_code TEXT NOT NULL,
      register_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      opened_by TEXT NOT NULL,
      opened_by_name TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      opening_float REAL NOT NULL DEFAULT 0,
      cash_total REAL NOT NULL DEFAULT 0,
      card_total REAL NOT NULL DEFAULT 0,
      mobile_total REAL NOT NULL DEFAULT 0,
      telebirr_total REAL NOT NULL DEFAULT 0,
      insurance_total REAL NOT NULL DEFAULT 0,
      credit_total REAL NOT NULL DEFAULT 0,
      refund_total REAL NOT NULL DEFAULT 0,
      closed_by TEXT,
      closed_at TEXT,
      counted_cash REAL,
      variance_amount REAL,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS optical_pos_holds (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      customer_id TEXT REFERENCES optical_customers(id),
      customer_name TEXT NOT NULL,
      cart_json TEXT NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      notes TEXT,
      held_by TEXT NOT NULL,
      held_by_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'HELD',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_order_pairs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      order_id TEXT NOT NULL REFERENCES optical_orders(id) ON DELETE CASCADE,
      pair_index INTEGER NOT NULL DEFAULT 1,
      prescription_id TEXT REFERENCES optical_prescriptions(id),
      rx_snapshot_json TEXT,
      frame_product_id TEXT REFERENCES products(id),
      frame_serial TEXT,
      frame_price REAL NOT NULL DEFAULT 0,
      right_lens_product_id TEXT REFERENCES products(id),
      left_lens_product_id TEXT REFERENCES products(id),
      right_lens_price REAL NOT NULL DEFAULT 0,
      left_lens_price REAL NOT NULL DEFAULT 0,
      coating_charge REAL NOT NULL DEFAULT 0,
      workshop_charge REAL NOT NULL DEFAULT 0,
      pair_discount REAL NOT NULL DEFAULT 0,
      pair_total REAL NOT NULL DEFAULT 0,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS optical_technicians (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      full_name TEXT NOT NULL,
      specialty TEXT NOT NULL DEFAULT 'Edging & Assembly',
      max_concurrent_jobs INTEGER NOT NULL DEFAULT 8,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workshop_qc_checks (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      job_id TEXT NOT NULL REFERENCES workshop_jobs(id) ON DELETE CASCADE,
      inspector_id TEXT NOT NULL,
      inspector_name TEXT NOT NULL,
      checklist_json TEXT NOT NULL,
      result TEXT NOT NULL,
      remarks TEXT,
      exception_reason TEXT,
      inspected_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_notifications (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      customer_id TEXT REFERENCES optical_customers(id),
      order_id TEXT REFERENCES optical_orders(id),
      job_id TEXT REFERENCES workshop_jobs(id),
      channel TEXT NOT NULL DEFAULT 'SMS',
      recipient TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SENT',
      sent_by TEXT NOT NULL,
      sent_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_warranties (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      customer_id TEXT NOT NULL REFERENCES optical_customers(id),
      order_id TEXT NOT NULL REFERENCES optical_orders(id),
      product_id TEXT REFERENCES products(id),
      warranty_scope TEXT NOT NULL DEFAULT 'FRAME_AND_LENS',
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      terms TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_warranty_claims (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      warranty_id TEXT NOT NULL REFERENCES optical_warranties(id) ON DELETE CASCADE,
      claim_number TEXT NOT NULL,
      claim_date TEXT NOT NULL,
      claim_reason TEXT NOT NULL,
      inspection_result TEXT NOT NULL,
      decision TEXT NOT NULL,
      handled_by TEXT NOT NULL,
      handled_by_name TEXT NOT NULL,
      resolved_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS optical_returns (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
      order_id TEXT NOT NULL REFERENCES optical_orders(id),
      return_number TEXT NOT NULL,
      product_id TEXT REFERENCES products(id),
      qty REAL NOT NULL DEFAULT 1,
      reason TEXT NOT NULL,
      inspection_notes TEXT,
      disposition TEXT NOT NULL,
      refund_amount REAL NOT NULL DEFAULT 0,
      refund_method TEXT NOT NULL DEFAULT 'CASH',
      approved_by TEXT,
      processed_by TEXT NOT NULL,
      processed_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, return_number)
    );

    CREATE TABLE IF NOT EXISTS department_stock_balances (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      department_id TEXT NOT NULL REFERENCES departments(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      qty_on_hand REAL NOT NULL DEFAULT 0,
      qty_reserved REAL NOT NULL DEFAULT 0,
      min_stock REAL NOT NULL DEFAULT 0,
      max_stock REAL NOT NULL DEFAULT 0,
      reorder_qty REAL NOT NULL DEFAULT 0,
      avg_unit_cost REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(department_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS department_stock_batches (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      department_id TEXT NOT NULL REFERENCES departments(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      source_warehouse_id TEXT REFERENCES warehouses(id),
      batch_number TEXT NOT NULL,
      expiry_date TEXT,
      qty_on_hand REAL NOT NULL DEFAULT 0,
      qty_reserved REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0,
      received_at TEXT NOT NULL,
      UNIQUE(department_id, product_id, batch_number)
    );

    CREATE TABLE IF NOT EXISTS department_stock_ledger (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      department_id TEXT NOT NULL REFERENCES departments(id),
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_number TEXT,
      expiry_date TEXT,
      tx_number TEXT NOT NULL,
      tx_type TEXT NOT NULL,
      qty_delta REAL NOT NULL,
      balance_after REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      total_value REAL NOT NULL DEFAULT 0,
      reference_type TEXT,
      reference_id TEXT,
      patient_or_case_ref TEXT,
      reason TEXT,
      performed_by TEXT NOT NULL,
      performed_by_name TEXT NOT NULL,
      approved_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS department_transfers (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      transfer_number TEXT NOT NULL,
      from_branch_id TEXT NOT NULL REFERENCES branches(id),
      from_department_id TEXT NOT NULL REFERENCES departments(id),
      to_branch_id TEXT NOT NULL REFERENCES branches(id),
      to_department_id TEXT NOT NULL REFERENCES departments(id),
      status TEXT NOT NULL DEFAULT 'PENDING_AUTH',
      notes TEXT,
      requested_by TEXT NOT NULL,
      requested_by_name TEXT NOT NULL,
      authorized_by TEXT,
      authorized_by_name TEXT,
      authorized_at TEXT,
      rejection_reason TEXT,
      dispatched_at TEXT,
      received_at TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, transfer_number)
    );

    CREATE TABLE IF NOT EXISTS department_transfer_items (
      id TEXT PRIMARY KEY,
      transfer_id TEXT NOT NULL REFERENCES department_transfers(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_number TEXT,
      expiry_date TEXT,
      qty_requested REAL NOT NULL,
      qty_dispatched REAL NOT NULL DEFAULT 0,
      qty_received REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS department_stock_adjustments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      department_id TEXT NOT NULL REFERENCES departments(id),
      adjustment_number TEXT NOT NULL,
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_number TEXT NOT NULL,
      expiry_date TEXT,
      adjustment_type TEXT NOT NULL,
      qty REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
      requested_by TEXT NOT NULL,
      requested_by_name TEXT NOT NULL,
      approved_by TEXT,
      approved_by_name TEXT,
      approved_at TEXT,
      rejection_reason TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, adjustment_number)
    );

    CREATE TABLE IF NOT EXISTS department_stock_counts (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      department_id TEXT NOT NULL REFERENCES departments(id),
      count_number TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'RECONCILED',
      notes TEXT,
      counted_by TEXT NOT NULL,
      counted_by_name TEXT NOT NULL,
      reconciled_by TEXT,
      counted_at TEXT NOT NULL,
      reconciled_at TEXT,
      UNIQUE(organization_id, count_number)
    );

    CREATE TABLE IF NOT EXISTS department_stock_count_items (
      id TEXT PRIMARY KEY,
      count_id TEXT NOT NULL REFERENCES department_stock_counts(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      batch_number TEXT NOT NULL,
      expiry_date TEXT,
      system_qty REAL NOT NULL,
      counted_qty REAL NOT NULL,
      variance_qty REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      notes TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_stock_balances_scope ON stock_balances(organization_id, branch_id, warehouse_id);
    CREATE INDEX IF NOT EXISTS idx_batches_fefo ON product_batches(warehouse_id, product_id, expiry_date);
    CREATE INDEX IF NOT EXISTS idx_stock_tx_org ON stock_transactions(organization_id, branch_id, posted_at);
    CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_logs(organization_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_patients_lookup ON patients(organization_id, mrn, card_barcode);
    CREATE INDEX IF NOT EXISTS idx_phm_rx_patient ON pharmacy_prescriptions(organization_id, patient_id, status);
    CREATE INDEX IF NOT EXISTS idx_phm_res_active ON pharmacy_reservations(warehouse_id, status);
    CREATE INDEX IF NOT EXISTS idx_phm_cashbook_org ON pharmacy_cashbook_entries(organization_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_opt_orders_org ON optical_orders(organization_id, branch_id, status);
    CREATE INDEX IF NOT EXISTS idx_opt_pairs_order ON optical_order_pairs(order_id);
    CREATE INDEX IF NOT EXISTS idx_opt_reg_org ON optical_cash_registers(organization_id, status);
    CREATE INDEX IF NOT EXISTS idx_wks_jobs_org ON workshop_jobs(organization_id, branch_id, stage);
    CREATE INDEX IF NOT EXISTS idx_dept_bal_scope ON department_stock_balances(organization_id, branch_id, department_id);
    CREATE INDEX IF NOT EXISTS idx_dept_batch_fefo ON department_stock_batches(department_id, product_id, expiry_date);
    CREATE INDEX IF NOT EXISTS idx_dept_ledger_scope ON department_stock_ledger(organization_id, department_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_dept_trf_org ON department_transfers(organization_id, status);
    CREATE INDEX IF NOT EXISTS idx_dept_adj_org ON department_stock_adjustments(organization_id, status);
  `);

  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  ensureColumn('departments', 'head_user_id', 'TEXT');
  ensureColumn('products', 'image_url', 'TEXT');
  ensureColumn('products', 'wholesale_price', 'REAL NOT NULL DEFAULT 0');

  ensureColumn('pharmacy_sales', 'patient_id', 'TEXT');
  ensureColumn('pharmacy_sales', 'prescription_id', 'TEXT');
  ensureColumn('pharmacy_sales', 'payment_reference', 'TEXT');
  ensureColumn('pharmacy_sales', 'credit_authorized_by', 'TEXT');
  ensureColumn('pharmacy_sales', 'amount_tendered', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('pharmacy_sales', 'change_due', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('pharmacy_sales', 'dispensed_by_name', 'TEXT');
  ensureColumn('pharmacy_sales', 'counseling_notes', 'TEXT');
  ensureColumn('pharmacy_sales', 'is_walk_in', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('pharmacy_sales', 'subtotal_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('pharmacy_sales', 'discount_percent', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('pharmacy_sales', 'discount_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('pharmacy_sales', 'tax_rate', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('pharmacy_sales', 'tax_amount', 'REAL NOT NULL DEFAULT 0');

  ensureColumn('pharmacy_sale_items', 'prescription_item_id', 'TEXT');
  ensureColumn('pharmacy_sale_items', 'eye_designation', 'TEXT');
  ensureColumn('pharmacy_sale_items', 'dosage_instructions', 'TEXT');
  ensureColumn('pharmacy_sale_items', 'expiry_date', 'TEXT');
  ensureColumn('pharmacy_sale_items', 'batch_allocations_json', 'TEXT');

  ensureColumn('optical_customers', 'patient_id', 'TEXT');
  ensureColumn('optical_customers', 'card_barcode', 'TEXT');
  ensureColumn('optical_customers', 'credit_authorized', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('optical_customers', 'credit_limit', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('optical_customers', 'credit_balance', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('optical_customers', 'insurance_provider', 'TEXT');
  ensureColumn('optical_customers', 'insurance_policy_no', 'TEXT');
  ensureColumn('optical_customers', 'notes', 'TEXT');

  ensureColumn('optical_prescriptions', 'rx_number', 'TEXT');
  ensureColumn('optical_prescriptions', 'branch_id', 'TEXT');
  ensureColumn('optical_prescriptions', 'patient_id', 'TEXT');
  ensureColumn('optical_prescriptions', 'temple_length', 'REAL');
  ensureColumn('optical_prescriptions', 'vertex_distance', 'REAL');
  ensureColumn('optical_prescriptions', 'pantoscopic_tilt', 'REAL');
  ensureColumn('optical_prescriptions', 'wrap_angle', 'REAL');
  ensureColumn('optical_prescriptions', 'fitting_height_od', 'REAL');
  ensureColumn('optical_prescriptions', 'fitting_height_os', 'REAL');
  ensureColumn('optical_prescriptions', 'verification_status', "TEXT NOT NULL DEFAULT 'VERIFIED'");
  ensureColumn('optical_prescriptions', 'verified_by', 'TEXT');
  ensureColumn('optical_prescriptions', 'verified_at', 'TEXT');
  ensureColumn('optical_prescriptions', 'revision_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('optical_prescriptions', 'notes', 'TEXT');

  ensureColumn('optical_orders', 'order_type', "TEXT NOT NULL DEFAULT 'CUSTOM_RX'");
  ensureColumn('optical_orders', 'register_id', 'TEXT');
  ensureColumn('optical_orders', 'customer_name_snapshot', 'TEXT');
  ensureColumn('optical_orders', 'subtotal_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('optical_orders', 'coating_charges', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('optical_orders', 'workshop_charges', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('optical_orders', 'additional_charges', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('optical_orders', 'discount_approved_by', 'TEXT');
  ensureColumn('optical_orders', 'expected_delivery_date', 'TEXT');
  ensureColumn('optical_orders', 'delivered_at', 'TEXT');
  ensureColumn('optical_orders', 'delivered_by', 'TEXT');
  ensureColumn('optical_orders', 'delivered_by_name', 'TEXT');
  ensureColumn('optical_orders', 'notes', 'TEXT');
  ensureColumn('optical_orders', 'tax_rate', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('optical_orders', 'tax_amount', 'REAL NOT NULL DEFAULT 0');

  ensureColumn('optical_payments', 'register_id', 'TEXT');
  ensureColumn('optical_payments', 'payment_type', "TEXT NOT NULL DEFAULT 'PAYMENT'");
  ensureColumn('optical_payments', 'reference_number', 'TEXT');
  ensureColumn('optical_payments', 'split_group_id', 'TEXT');
  ensureColumn('optical_payments', 'received_by_name', 'TEXT');

  ensureColumn('workshop_jobs', 'order_pair_id', 'TEXT');
  ensureColumn('workshop_jobs', 'technician_id', 'TEXT');
  ensureColumn('workshop_jobs', 'rx_snapshot_json', 'TEXT');
  ensureColumn('workshop_jobs', 'expected_completion_date', 'TEXT');
  ensureColumn('workshop_jobs', 'actual_completion_at', 'TEXT');
  ensureColumn('workshop_jobs', 'qc_status', "TEXT NOT NULL DEFAULT 'PENDING'");
  ensureColumn('workshop_jobs', 'qc_exception_by', 'TEXT');
  ensureColumn('workshop_jobs', 'qc_exception_reason', 'TEXT');
  ensureColumn('workshop_jobs', 'notified_at', 'TEXT');
  ensureColumn('workshop_jobs', 'notified_channel', 'TEXT');
  ensureColumn('workshop_jobs', 'delivered_by_name', 'TEXT');
  ensureColumn('workshop_jobs', 'notes', 'TEXT');

  ensureColumn('workshop_material_issues', 'tx_type', "TEXT NOT NULL DEFAULT 'ISSUED'");
  ensureColumn('workshop_material_issues', 'batch_number', 'TEXT');
  ensureColumn('workshop_material_issues', 'notes', 'TEXT');
  ensureColumn('workshop_material_issues', 'status', "TEXT NOT NULL DEFAULT 'ACTIVE'");

  // Company Settings extensions on organizations
  ensureColumn('organizations', 'tin', 'TEXT');
  ensureColumn('organizations', 'vat_number', 'TEXT');
  ensureColumn('organizations', 'website', 'TEXT');
  ensureColumn('organizations', 'logo_data_url', 'TEXT');
  ensureColumn('organizations', 'updated_at', 'TEXT');

  // Enhanced RBAC metadata on roles
  ensureColumn('roles', 'description', 'TEXT');
  ensureColumn('roles', 'is_system', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('roles', 'created_at', 'TEXT');
  ensureColumn('roles', 'updated_at', 'TEXT');

  db.exec(`
    CREATE TABLE IF NOT EXISTS permissions (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      module_code TEXT NOT NULL,
      module_name TEXT NOT NULL,
      action_code TEXT NOT NULL,
      action_label TEXT NOT NULL,
      description TEXT,
      is_legacy INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_code TEXT NOT NULL,
      granted_at TEXT NOT NULL,
      PRIMARY KEY(role_id, permission_code)
    );

    CREATE TABLE IF NOT EXISTS user_roles (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      assigned_by TEXT,
      assigned_at TEXT NOT NULL,
      PRIMARY KEY(user_id, role_id)
    );

    CREATE INDEX IF NOT EXISTS idx_permissions_module ON permissions(module_code);
    CREATE INDEX IF NOT EXISTS idx_role_permissions_role ON role_permissions(role_id);
    CREATE INDEX IF NOT EXISTS idx_user_roles_user ON user_roles(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_roles_role ON user_roles(role_id);
  `);

  // Dynamic Product Category Management & Product Code Range Configuration
  ensureColumn('product_categories', 'description', 'TEXT');
  ensureColumn('product_categories', 'code_prefix', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('product_categories', 'code_start', 'INTEGER');
  ensureColumn('product_categories', 'code_end', 'INTEGER');
  ensureColumn('product_categories', 'next_code', 'INTEGER');
  ensureColumn('product_categories', 'code_padding', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('product_categories', 'auto_generate_code', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('product_categories', 'allow_manual_code', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('product_categories', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('product_categories', 'created_at', 'TEXT');
  ensureColumn('product_categories', 'updated_at', 'TEXT');
  ensureColumn('products', 'item_domain', 'TEXT');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_product_categories_org_active ON product_categories(organization_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_product_categories_org_range ON product_categories(organization_id, code_start, code_end);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_products_org_code ON products(organization_id, product_code);

    CREATE TABLE IF NOT EXISTS stock_item_requests (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      branch_id TEXT NOT NULL REFERENCES branches(id),
      warehouse_id TEXT REFERENCES warehouses(id),
      department_id TEXT REFERENCES departments(id),
      department_name TEXT NOT NULL,
      request_number TEXT NOT NULL,
      request_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      currency TEXT NOT NULL DEFAULT 'USD',
      grand_total REAL NOT NULL DEFAULT 0,
      notes TEXT,
      requested_by_user_id TEXT,
      requested_by_name TEXT NOT NULL,
      requested_at TEXT,
      issued_by_user_id TEXT,
      issued_by_name TEXT,
      issued_at TEXT,
      approved_by_user_id TEXT,
      approved_by_name TEXT,
      approved_at TEXT,
      approval_request_id TEXT,
      rejection_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(organization_id, request_number)
    );

    CREATE TABLE IF NOT EXISTS stock_item_request_items (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES stock_item_requests(id) ON DELETE CASCADE,
      line_no INTEGER NOT NULL,
      product_id TEXT REFERENCES products(id),
      item_code TEXT NOT NULL,
      item_description TEXT NOT NULL,
      uom TEXT NOT NULL,
      qty REAL NOT NULL,
      unit_price REAL NOT NULL DEFAULT 0,
      total_price REAL NOT NULL DEFAULT 0,
      notes TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sir_org_date ON stock_item_requests(organization_id, request_date);
    CREATE INDEX IF NOT EXISTS idx_sir_org_status ON stock_item_requests(organization_id, status);
    CREATE INDEX IF NOT EXISTS idx_sir_items_request ON stock_item_request_items(request_id, line_no);

    CREATE TABLE IF NOT EXISTS user_department_access (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      can_request INTEGER NOT NULL DEFAULT 1,
      can_manage INTEGER NOT NULL DEFAULT 0,
      assigned_by TEXT,
      assigned_at TEXT NOT NULL,
      PRIMARY KEY(user_id, department_id)
    );
    CREATE INDEX IF NOT EXISTS idx_user_dept_access_user ON user_department_access(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_dept_access_dept ON user_department_access(department_id);
  `);
}
