export interface ClinicalDepartment {
  id: string;
  organization_id: string;
  branch_id: string;
  code: string;
  name: string;
  dept_type: string;
  cost_center_code: string | null;
  branch_name: string;
}

export interface EligibleWarehouse {
  id: string;
  branch_id: string;
  code: string;
  name: string;
  warehouse_type: string;
  branch_name: string;
}

export interface DeptReorderAlert {
  department_id: string;
  department_name: string;
  branch_id: string;
  product_id: string;
  sku: string;
  product_name: string;
  issue_uom: string;
  qty_on_hand: number;
  usable_qty: number;
  min_stock: number;
  max_stock: number;
  suggested_replenish_qty: number;
  severity: 'CRITICAL' | 'LOW';
  open_req_number: string | null;
  open_req_qty: number;
}

export interface DeptExpiryWatch {
  id: string;
  department_id: string;
  department_name: string;
  product_id: string;
  sku: string;
  product_name: string;
  issue_uom: string;
  batch_number: string;
  expiry_date: string;
  qty_on_hand: number;
  unit_cost: number;
  expiry_state: 'EXPIRED' | 'EXPIRING_SOON';
  days_remaining: number;
}

export interface DeptLedgerEntry {
  id: string;
  department_id: string;
  department_name: string;
  branch_name?: string;
  product_id: string;
  sku: string;
  product_name: string;
  issue_uom: string;
  batch_number: string | null;
  expiry_date: string | null;
  tx_number: string;
  tx_type: string;
  qty_delta: number;
  balance_after: number;
  unit_cost: number;
  total_value: number;
  patient_or_case_ref: string | null;
  reason: string | null;
  performed_by_name: string;
  approved_by: string | null;
  created_at: string;
}

export interface DeptDashboardData {
  departments: ClinicalDepartment[];
  warehouses: EligibleWarehouse[];
  kpis: {
    skuCount: number;
    totalUnits: number;
    totalValuation: number;
    lowStockCount: number;
    expiredBatchQty: number;
    expiringSoonBatchCount: number;
    pendingTransfersCount: number;
    pendingAdjustmentsCount: number;
    monthlyConsumptionValue: number;
  };
  reorderAlerts: DeptReorderAlert[];
  expiryWatchlist: DeptExpiryWatch[];
  recentLedger: DeptLedgerEntry[];
}

export type ExpiryStatus =
  | 'EXPIRED'
  | 'EXPIRING_30D'
  | 'EXPIRING_60D'
  | 'EXPIRING_90D'
  | 'VALID'
  | 'NON_EXPIRING';

export interface DeptBatch {
  id: string;
  product_id: string;
  batch_number: string;
  expiry_date: string | null;
  qty_on_hand: number;
  qty_reserved: number;
  unit_cost: number;
  received_at: string;
  warehouse_name: string | null;
  is_expired: boolean;
  days_remaining?: number | null;
  expiry_status?: ExpiryStatus;
}

export interface DeptStockItem {
  id: string;
  department_id: string;
  product_id: string;
  qty_on_hand: number;
  usable_qty: number;
  expired_qty: number;
  min_stock: number;
  max_stock: number;
  reorder_qty: number;
  avg_unit_cost: number;
  stock_value: number;
  stock_status: 'CRITICAL' | 'LOW' | 'OVERSTOCK' | 'OK';
  sku: string;
  barcode: string | null;
  product_name: string;
  generic_name: string | null;
  issue_uom: string;
  standard_cost: number;
  category_name: string | null;
  batches: DeptBatch[];
}

export interface DeptTransfer {
  id: string;
  transfer_number: string;
  from_branch_id: string;
  from_department_id: string;
  to_branch_id: string;
  to_department_id: string;
  from_dept_name: string;
  to_dept_name: string;
  from_branch_name: string;
  to_branch_name: string;
  status: 'PENDING_AUTH' | 'AUTHORIZED' | 'IN_TRANSIT' | 'RECEIVED' | 'REJECTED';
  notes: string | null;
  requested_by_name: string;
  authorized_by_name: string | null;
  rejection_reason: string | null;
  created_at: string;
}

export interface DeptTransferItem {
  id: string;
  transfer_id: string;
  product_id: string;
  sku: string;
  product_name: string;
  issue_uom: string;
  batch_number: string | null;
  expiry_date: string | null;
  qty_requested: number;
  qty_dispatched: number;
  qty_received: number;
  unit_cost: number;
}

export interface DeptAdjustment {
  id: string;
  department_id: string;
  department_name: string;
  branch_name: string;
  adjustment_number: string;
  product_id: string;
  sku: string;
  product_name: string;
  issue_uom: string;
  batch_number: string;
  expiry_date: string | null;
  adjustment_type: 'INCREASE' | 'DECREASE';
  qty: number;
  unit_cost: number;
  reason: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  requested_by_name: string;
  approved_by_name: string | null;
  rejection_reason: string | null;
  created_at: string;
}

export interface DeptCountHeader {
  id: string;
  department_name: string;
  branch_name: string;
  count_number: string;
  status: string;
  notes: string | null;
  counted_by_name: string;
  reconciled_by: string | null;
  counted_at: string;
}

export interface DeptCountItem {
  id: string;
  count_id: string;
  product_id: string;
  sku: string;
  product_name: string;
  issue_uom: string;
  batch_number: string;
  expiry_date: string | null;
  system_qty: number;
  counted_qty: number;
  variance_qty: number;
  unit_cost: number;
  notes: string | null;
}

export interface DeptRequisitionOverview {
  requisitions: Array<{
    id: string;
    req_number: string;
    department_id: string;
    warehouse_id: string;
    department_name: string;
    dept_type: string;
    warehouse_name: string;
    branch_name: string;
    status: string;
    created_at: string;
  }>;
  items: Array<{
    id: string;
    requisition_id: string;
    product_id: string;
    product_name: string;
    sku: string;
    issue_uom: string;
    qty_requested: number;
    qty_issued: number;
    qty_consumed: number;
    qty_returned: number;
  }>;
}

export interface EligibleWarehouseBatch {
  id: string;
  warehouse_id: string;
  product_id: string;
  batch_number: string;
  expiry_date: string | null;
  qty_on_hand: number;
  qty_reserved: number;
  qty_available: number;
  unit_cost: number;
  location_code: string | null;
  received_at: string;
  sku: string;
  product_name: string;
  issue_uom: string;
  warehouse_name: string;
  is_expired: boolean;
  days_remaining: number | null;
  expiry_status: ExpiryStatus;
}

export interface UnifiedBatchRecord {
  id: string;
  location_kind: 'DEPARTMENT' | 'WAREHOUSE';
  location_id: string;
  location_code: string;
  location_name: string;
  location_type: string;
  branch_id: string;
  branch_name: string;
  product_id: string;
  sku: string;
  product_name: string;
  category_name: string | null;
  issue_uom: string;
  batch_number: string;
  expiry_date: string | null;
  days_remaining: number | null;
  expiry_status: ExpiryStatus;
  is_expired: boolean;
  qty_on_hand: number;
  qty_reserved: number;
  qty_available: number;
  unit_cost: number;
  total_value: number;
  source_warehouse_name: string | null;
  location_code_bin: string | null;
  received_at: string;
  batch_tracked: number;
  expiry_tracked: number;
}

export interface UnifiedBatchSummary {
  totalBatches: number;
  totalUnits: number;
  totalValuation: number;
  expiredCount: number;
  expiredQty: number;
  expiredValue: number;
  expiring30Count: number;
  expiring60Count: number;
  expiring90Count: number;
  expiringSoonCount: number;
  validCount: number;
  nonExpiringCount: number;
}

export interface StoreBatchBreakdown {
  location_kind: 'DEPARTMENT' | 'WAREHOUSE';
  location_id: string;
  location_code: string;
  location_name: string;
  location_type: string;
  branch_name: string;
  batch_count: number;
  total_qty: number;
  expired_count: number;
  expiring_90_count: number;
  valuation: number;
}

export interface UnifiedBatchRegistryResponse {
  summary: UnifiedBatchSummary;
  storeBreakdown: StoreBatchBreakdown[];
  batches: UnifiedBatchRecord[];
}

export interface BatchTraceabilityResponse {
  batchNumber: string;
  grnReceipts: Array<{
    id: string;
    grn_number: string;
    received_at: string;
    supplier_name: string;
    warehouse_name: string;
    sku: string;
    product_name: string;
    batch_number: string;
    expiry_date: string | null;
    qty_received: number;
    unit_cost: number;
  }>;
  warehouseBalances: Array<{
    id: string;
    warehouse_id: string;
    warehouse_code: string;
    warehouse_name: string;
    warehouse_type: string;
    branch_name: string;
    sku: string;
    product_name: string;
    issue_uom: string;
    batch_number: string;
    expiry_date: string | null;
    qty_on_hand: number;
    qty_reserved: number;
    location_code: string | null;
    is_expired: boolean;
    days_remaining: number | null;
    expiry_status: ExpiryStatus;
  }>;
  departmentBalances: Array<{
    id: string;
    department_id: string;
    dept_code: string;
    department_name: string;
    dept_type: string;
    branch_name: string;
    sku: string;
    product_name: string;
    issue_uom: string;
    batch_number: string;
    expiry_date: string | null;
    qty_on_hand: number;
    source_warehouse_name: string | null;
    is_expired: boolean;
    days_remaining: number | null;
    expiry_status: ExpiryStatus;
  }>;
  warehouseMovements: Array<{
    id: string;
    tx_number: string;
    tx_type: string;
    notes: string | null;
    posted_at: string;
    warehouse_name: string;
    sku: string;
    product_name: string;
    qty_delta: number;
    actor_name: string | null;
  }>;
  departmentMovements: Array<{
    id: string;
    tx_number: string;
    tx_type: string;
    department_name: string;
    sku: string;
    product_name: string;
    qty_delta: number;
    balance_after: number;
    expiry_date: string | null;
    patient_or_case_ref: string | null;
    reason: string | null;
    performed_by_name: string;
    created_at: string;
  }>;
}
