export interface OpticalCustomer {
  id: string;
  branch_id: string;
  branch_name: string;
  patient_id: string | null;
  patient_mrn: string | null;
  card_barcode: string | null;
  full_name: string;
  phone: string;
  email: string | null;
  credit_authorized: number;
  credit_limit: number;
  credit_balance: number;
  insurance_provider: string | null;
  insurance_policy_no: string | null;
  notes: string | null;
  created_at: string;
}

export interface OpticalPrescription {
  id: string;
  customer_id: string;
  customer_name: string;
  patient_mrn: string | null;
  rx_number: string | null;
  prescribed_by: string;
  rx_date: string;
  binocular_pd: number | null;
  monocular_pd_od: number | null;
  monocular_pd_os: number | null;
  segment_height: number | null;
  fitting_height: number | null;
  fitting_height_od: number | null;
  fitting_height_os: number | null;
  frame_a: number | null;
  frame_b: number | null;
  frame_dbl: number | null;
  temple_length: number | null;
  vertex_distance: number | null;
  pantoscopic_tilt: number | null;
  wrap_angle: number | null;
  eyes_json: string;
  verification_status: string;
  verified_by: string | null;
  revision_count: number;
  notes: string | null;
  created_at: string;
}

export interface OpticalOrder {
  id: string;
  branch_id: string;
  warehouse_id: string;
  order_number: string;
  order_type: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  patient_mrn: string | null;
  frame_name: string | null;
  lens_name: string | null;
  pair_count: number;
  subtotal_amount: number;
  discount_amount: number;
  total_amount: number;
  paid_amount: number;
  payment_status: string;
  status: string;
  job_number: string | null;
  workshop_stage: string | null;
  qc_status: string | null;
  expected_delivery_date: string | null;
  delivered_at: string | null;
  delivered_by_name: string | null;
  branch_name: string;
  warehouse_name: string;
  created_at: string;
}

export interface OpticalOrderPair {
  id: string;
  order_id: string;
  pair_index: number;
  prescription_id: string | null;
  frame_product_id: string | null;
  frame_name: string | null;
  frame_serial: string | null;
  frame_price: number;
  right_lens_product_id: string | null;
  left_lens_product_id: string | null;
  right_lens_name: string | null;
  left_lens_name: string | null;
  right_lens_price: number;
  left_lens_price: number;
  coating_charge: number;
  workshop_charge: number;
  pair_discount: number;
  pair_total: number;
  notes: string | null;
}

export interface OpticalPaymentRow {
  id: string;
  order_id: string;
  order_number: string;
  payment_type: string;
  amount: number;
  payment_method: string;
  reference_number: string | null;
  received_by_name: string | null;
  paid_at: string;
}

export interface OpticalCatalogProduct {
  id: string;
  sku: string;
  product_code: string;
  barcode: string | null;
  name: string;
  brand: string | null;
  manufacturer: string | null;
  category_name: string;
  category_domain: string;
  selling_price: number;
  wholesale_price: number;
  active_price: number;
  promo_price: number | null;
  standard_cost?: number;
  gross_profit?: number;
  margin_pct?: number;
  available_qty: number;
  total_org_qty: number;
  reorder_level: number;
  image_url: string | null;
  frame_type?: string | null;
  frame_shape?: string | null;
  frame_material?: string | null;
  frame_color?: string | null;
  gender_category?: string | null;
  frame_tier?: string | null;
  frame_size?: string | null;
  frame_warranty_months?: number | null;
  frame_serial_tracked?: number | null;
  lens_type?: string | null;
  lens_material?: string | null;
  lens_index?: string | null;
  lens_coating?: string | null;
  treatments_json?: string | null;
  diameter_mm?: number | null;
  sph_min?: number | null;
  sph_max?: number | null;
  cyl_min?: number | null;
  cyl_max?: number | null;
  is_custom_lab?: number | null;
  branch_stocks: Array<{
    warehouse_id: string;
    warehouse_name: string;
    branch_name: string;
    qty_on_hand: number;
    qty_reserved: number;
  }>;
}

export interface CashRegisterRow {
  id: string;
  branch_id: string;
  warehouse_id: string;
  branch_name: string;
  warehouse_name: string;
  register_code: string;
  register_name: string;
  status: 'OPEN' | 'CLOSED';
  opened_by_name: string;
  opened_at: string;
  opening_float: number;
  cash_total: number;
  card_total: number;
  mobile_total: number;
  telebirr_total: number;
  insurance_total: number;
  credit_total: number;
  refund_total: number;
  closed_by: string | null;
  closed_at: string | null;
  counted_cash: number | null;
  variance_amount: number | null;
}

export interface OpticalOverviewResponse {
  customers: OpticalCustomer[];
  prescriptions: OpticalPrescription[];
  orders: OpticalOrder[];
  pairs: OpticalOrderPair[];
  payments: OpticalPaymentRow[];
  canViewCosts: boolean;
}

export interface OpticalShiftSummaryRow {
  id: string;
  branch_id: string;
  branch_code: string;
  branch_name: string;
  warehouse_id: string;
  warehouse_code: string;
  warehouse_name: string;
  register_code: string;
  register_name: string;
  business_date: string;
  status: 'OPEN' | 'CLOSED';
  opened_by_name: string;
  opened_at: string;
  closed_by: string | null;
  closed_at: string | null;
  opening_float: number;
  cash_total: number;
  card_total: number;
  telebirr_total: number;
  mobile_total: number;
  insurance_total: number;
  credit_total: number;
  refund_total: number;
  non_cash_refund_total: number;
  credit_reversal_total: number;
  total_refunds: number;
  expected_cash: number;
  counted_cash: number | null;
  variance_amount: number | null;
  non_cash_collected: number;
  immediate_collected: number;
  gross_tendered: number;
  net_cash_collected: number;
  net_bank_digital_collected: number;
  net_shift_revenue: number;
  tx_count: number;
  order_count: number;
  refund_count: number;
  pos_sales_collected: number;
  deposit_collected: number;
  ar_settlement_collected: number;
  notes: string | null;
  reconciliation_status: 'OPEN_SHIFT' | 'BALANCED' | 'OVER' | 'SHORT';
}

export interface DailyOpticalReconciliationRow {
  business_date: string;
  branch_id: string;
  branch_code: string;
  branch_name: string;
  shift_count: number;
  open_shift_count: number;
  closed_shift_count: number;
  opening_float_total: number;
  cash_collected: number;
  card_collected: number;
  telebirr_collected: number;
  mobile_collected: number;
  insurance_collected: number;
  credit_charged: number;
  cash_refunds: number;
  non_cash_refunds: number;
  credit_reversals: number;
  total_refunds: number;
  expected_cash_total: number;
  counted_cash_total: number;
  cash_variance_total: number;
  net_cash_collected: number;
  net_non_cash_collected: number;
  net_collections_total: number;
  orders_count: number;
  gross_orders_billed: number;
  unassigned_register_amount: number;
  gl_posted_total: number | null;
  reconciliation_status: 'SHIFT_OPEN' | 'BALANCED' | 'VARIANCE_ALERT';
}

export interface OpticalReconciliationPaymentRow {
  id: string;
  order_id: string;
  order_number: string;
  customer_name: string;
  branch_id: string;
  branch_name: string;
  register_id: string | null;
  register_code: string | null;
  payment_type: string;
  payment_method: string;
  amount: number;
  reference_number: string | null;
  received_by_name: string | null;
  paid_at: string;
}

export interface OpticalShiftReconciliationResponse {
  filters: {
    dateFrom: string;
    dateTo: string;
    branchId: string;
    warehouseId: string;
    registerId: string;
    status: 'ALL' | 'OPEN' | 'CLOSED';
  };
  shifts: OpticalShiftSummaryRow[];
  dailyReconciliations: DailyOpticalReconciliationRow[];
  paymentTransactions: OpticalReconciliationPaymentRow[];
  totals: {
    shiftCount: number;
    openShiftCount: number;
    closedShiftCount: number;
    openingFloat: number;
    cashCollected: number;
    cardCollected: number;
    telebirrCollected: number;
    mobileCollected: number;
    insuranceCollected: number;
    creditCharged: number;
    cashRefunds: number;
    nonCashRefunds: number;
    creditReversals: number;
    totalRefunds: number;
    expectedCash: number;
    countedCash: number;
    cashVariance: number;
    netCashCollected: number;
    netNonCashCollected: number;
    netCollections: number;
    grossOrdersBilled: number;
    ordersCount: number;
  };
  canViewFinanceGl: boolean;
}

