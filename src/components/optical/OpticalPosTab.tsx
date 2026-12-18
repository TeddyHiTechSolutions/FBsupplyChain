import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banknote,
  Barcode,
  Check,
  ClipboardList,
  Contact,
  CreditCard,
  DollarSign,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Glasses,
  Minus,
  MoreHorizontal,
  Package,
  Palette,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  UserCheck,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import { apiRequest } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { exportShiftZReportPdf, exportSingleShiftCsv } from '../../utils/opticalExport';
import type { PrintableDocumentData } from '../DocumentViewer';
import { OpticalProductArt } from './OpticalProductArt';
import type {
  CashRegisterRow,
  OpticalCatalogProduct,
  OpticalCustomer,
  OpticalPrescription,
  OpticalShiftReconciliationResponse,
  OpticalShiftSummaryRow,
} from './types';

type PaymentMethod = 'CASH' | 'CARD' | 'MOBILE' | 'TELEBIRR' | 'INSURANCE' | 'CREDIT';

interface CartItem {
  productId: string;
  sku: string;
  name: string;
  domain: string;
  unitPrice: number;
  qty: number;
  maxQty: number;
  notes?: string;
}

interface HeldCartRow {
  id: string;
  customer_id: string | null;
  customer_name: string;
  cart_json: string;
  discount_amount: number;
  notes: string | null;
  held_by_name: string;
  created_at: string;
}

const CATEGORY_TILES: Array<{
  domain: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { domain: 'ALL', label: 'All Items', icon: Sparkles },
  { domain: 'OPTICAL_FRAME', label: 'Frames', icon: Glasses },
  { domain: 'OPTICAL_SUNGLASSES', label: 'Sunglasses', icon: Sun },
  { domain: 'OPTICAL_LENS', label: 'Lenses', icon: Eye },
  { domain: 'OPTICAL_CONTACT', label: 'Contact Lenses', icon: Contact },
  { domain: 'OPTICAL_ACCESSORIES', label: 'Accessories', icon: Package },
  { domain: 'OPTICAL_READERS', label: 'Others', icon: MoreHorizontal },
];

const FRAME_COLOR_SWATCHES = [
  { name: 'Black', hex: '#111827' },
  { name: 'Tortoise', hex: '#6B3410' },
  { name: 'Navy Blue', hex: '#1D4ED8' },
  { name: 'Crimson', hex: '#DC2626' },
  { name: 'Rose', hex: '#F472B6' },
  { name: 'Champagne', hex: '#B8B2A6' },
  { name: 'Gunmetal', hex: '#64748B' },
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || 'OP';
}

export function OpticalPosTab({
  customers,
  prescriptions = [],
  onPrintDoc,
}: {
  customers: OpticalCustomer[];
  prescriptions?: OpticalPrescription[];
  onPrintDoc: (doc: PrintableDocumentData) => void;
}) {
  const { orgSummary, selectedWarehouseId, user } = useAuth();
  const qc = useQueryClient();
  const searchRef = useRef<HTMLInputElement>(null);
  const currency = orgSummary?.organization?.currency || 'USD';

  const opticalWarehouses = useMemo(() => {
    const all = orgSummary?.warehouses || [];
    const shops = all.filter((w) => w.warehouse_type === 'OPTICAL_SHOP' || w.code === 'WE-PHM');
    return shops.length > 0 ? shops : all;
  }, [orgSummary]);

  const [warehouseId, setWarehouseId] = useState(() => {
    if (selectedWarehouseId && opticalWarehouses.some((w) => w.id === selectedWarehouseId)) {
      return selectedWarehouseId;
    }
    return opticalWarehouses[0]?.id || '';
  });
  const [priceTier, setPriceTier] = useState<'RETAIL' | 'INSURANCE' | 'WHOLESALE'>('RETAIL');
  const [domainFilter, setDomainFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  // Cart & Configuration State
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedFrameColor, setSelectedFrameColor] = useState<string>('Black');
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [taxRate, setTaxRate] = useState<number>(0);
  const [discountApprovedBy, setDiscountApprovedBy] = useState('');
  const [activeHoldId, setActiveHoldId] = useState<string | null>(null);
  const [orderNotes, setOrderNotes] = useState('');

  // Customer, Prescription & Payment State
  const [customerMode, setCustomerMode] = useState<'REGISTERED' | 'WALK_IN'>('REGISTERED');
  const [customerId, setCustomerId] = useState(customers[0]?.id || '');
  const [walkInName, setWalkInName] = useState('Walk-In Optical Patient');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [selectedRxId, setSelectedRxId] = useState<string | null>(null);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');

  // Single vs Split Tender State
  const [splitMode, setSplitMode] = useState(false);
  const [primaryMethod, setPrimaryMethod] = useState<PaymentMethod>('CASH');
  const [primaryRef, setPrimaryRef] = useState('');
  const [payments, setPayments] = useState<Array<{ method: PaymentMethod; amount: number; referenceNumber: string }>>([
    { method: 'CASH', amount: 0, referenceNumber: '' },
  ]);

  // Modals & Last Receipt
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [showRxModal, setShowRxModal] = useState(false);
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [showHoldsModal, setShowHoldsModal] = useState(false);
  const [lastReceiptDoc, setLastReceiptDoc] = useState<PrintableDocumentData | null>(null);

  // Register Shift State
  const [openRegCode, setOpenRegCode] = useState('REG-OPT-02');
  const [openRegName, setOpenRegName] = useState('Optical Dispensary Till #2');
  const [openFloat, setOpenFloat] = useState(200);
  const [countedCash, setCountedCash] = useState(0);
  const [lastClosedShiftId, setLastClosedShiftId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const effectiveWarehouseId = warehouseId || opticalWarehouses[0]?.id || '';

  // Load full shop catalog for fast filtering + Lens Options & Services lookup
  const catalogAll = useQuery({
    queryKey: ['optical-pos-catalog-all', effectiveWarehouseId, priceTier],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (effectiveWarehouseId) qs.set('warehouseId', effectiveWarehouseId);
      qs.set('priceTier', priceTier);
      return apiRequest<{ products: OpticalCatalogProduct[] }>(`/api/optical/catalog?${qs.toString()}`);
    },
    enabled: Boolean(effectiveWarehouseId),
  });

  const registers = useQuery({
    queryKey: ['optical-registers'],
    queryFn: () => apiRequest<{ registers: CashRegisterRow[] }>('/api/optical/registers'),
  });

  const shiftRec = useQuery({
    queryKey: ['optical-shift-reconciliation', 'pos', effectiveWarehouseId],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (effectiveWarehouseId) qs.set('warehouseId', effectiveWarehouseId);
      return apiRequest<OpticalShiftReconciliationResponse>(`/api/optical/shifts/reconciliation?${qs.toString()}`);
    },
    enabled: Boolean(effectiveWarehouseId),
  });

  const holds = useQuery({
    queryKey: ['optical-holds'],
    queryFn: () => apiRequest<{ holds: HeldCartRow[] }>('/api/optical/holds'),
  });

  const activeRegister = useMemo(() => {
    const openRegs = (registers.data?.registers || []).filter((r) => r.status === 'OPEN');
    return openRegs.find((r) => r.warehouse_id === effectiveWarehouseId) || openRegs[0] || null;
  }, [registers.data, effectiveWarehouseId]);

  const activeShiftSummary: OpticalShiftSummaryRow | null = useMemo(() => {
    if (!activeRegister || !shiftRec.data) return null;
    return shiftRec.data.shifts.find((s) => s.id === activeRegister.id) || null;
  }, [activeRegister, shiftRec.data]);

  const lastClosedShift: OpticalShiftSummaryRow | null = useMemo(() => {
    if (!lastClosedShiftId || !shiftRec.data) return null;
    return shiftRec.data.shifts.find((s) => s.id === lastClosedShiftId) || null;
  }, [lastClosedShiftId, shiftRec.data]);

  const allProducts = catalogAll.data?.products || [];

  // Grid Products (excluding service-only SKUs from main grid unless searching)
  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allProducts.filter((p) => {
      const isServiceSku = p.sku.startsWith('OPT-SRV-');
      if (isServiceSku && !q && domainFilter === 'ALL') return false;
      if (domainFilter !== 'ALL' && p.category_domain !== domainFilter) return false;
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.product_code.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)) ||
          (p.brand && p.brand.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [allProducts, domainFilter, search]);

  const lensProducts = useMemo(
    () => allProducts.filter((p) => p.category_domain === 'OPTICAL_LENS'),
    [allProducts],
  );

  const serviceProducts = useMemo(
    () => allProducts.filter((p) => p.sku.startsWith('OPT-SRV-') || p.name.toLowerCase().includes('adjustment') || p.name.toLowerCase().includes('cleaning')),
    [allProducts],
  );

  const activeCustomer = useMemo(
    () => customers.find((c) => c.id === (customerId || customers[0]?.id)) || null,
    [customers, customerId],
  );

  const activeRx = useMemo(
    () => prescriptions.find((r) => r.id === selectedRxId) || null,
    [prescriptions, selectedRxId],
  );

  // Totals Math
  const subtotal = useMemo(
    () => Number(cart.reduce((s, i) => s + i.unitPrice * i.qty, 0).toFixed(2)),
    [cart],
  );
  const discountAmount = useMemo(
    () => Number((subtotal * (discountPercent / 100)).toFixed(2)),
    [subtotal, discountPercent],
  );
  const netAfterDiscount = Math.max(0, Number((subtotal - discountAmount).toFixed(2)));
  const taxAmount = useMemo(
    () => Number((netAfterDiscount * (taxRate / 100)).toFixed(2)),
    [netAfterDiscount, taxRate],
  );
  const totalDue = Number((netAfterDiscount + taxAmount).toFixed(2));

  const needsSupervisorOverride =
    discountPercent > 10.0001 &&
    !user?.isSuperAdmin &&
    !user?.permissions?.includes('*') &&
    !user?.permissions?.includes('optical:discount_approve');

  const effectivePayments = useMemo(() => {
    if (!splitMode) {
      return totalDue > 0 ? [{ method: primaryMethod, amount: totalDue, referenceNumber: primaryRef }] : [];
    }
    return payments.filter((p) => p.amount > 0);
  }, [splitMode, primaryMethod, primaryRef, totalDue, payments]);

  const tenderTotal = Number(effectivePayments.reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2));
  const balanceRemaining = Number(Math.max(0, totalDue - tenderTotal).toFixed(2));

  const addProductToCart = (prod: OpticalCatalogProduct, customNotes?: string) => {
    if (prod.available_qty <= 0) {
      setMsg({ type: 'err', text: `Out of stock in selected shop for ${prod.name}.` });
      return;
    }
    const defaultNote =
      customNotes ||
      (prod.category_domain === 'OPTICAL_FRAME' || prod.category_domain === 'OPTICAL_SUNGLASSES'
        ? `${selectedFrameColor}${prod.frame_size ? ` / ${prod.frame_size}` : ''}`
        : prod.lens_coating || prod.brand || undefined);

    setCart((prev) => {
      const idx = prev.findIndex((x) => x.productId === prod.id);
      if (idx >= 0) {
        const nextQty = Math.min(prod.available_qty, prev[idx].qty + 1);
        const copy = [...prev];
        copy[idx] = { ...copy[idx], qty: nextQty, maxQty: prod.available_qty };
        return copy;
      }
      return [
        ...prev,
        {
          productId: prod.id,
          sku: prod.sku,
          name: prod.name,
          domain: prod.category_domain,
          unitPrice: prod.active_price,
          qty: 1,
          maxQty: prod.available_qty,
          notes: defaultNote,
        },
      ];
    });
    setMsg(null);
  };

  const selectLensOption = (lensProd: OpticalCatalogProduct) => {
    if (lensProd.available_qty <= 0) {
      setMsg({ type: 'err', text: `${lensProd.name} is out of stock in the selected shop.` });
      return;
    }
    setCart((prev) => {
      const withoutLenses = prev.filter((item) => item.domain !== 'OPTICAL_LENS');
      return [
        ...withoutLenses,
        {
          productId: lensProd.id,
          sku: lensProd.sku,
          name: lensProd.name,
          domain: lensProd.category_domain,
          unitPrice: lensProd.active_price,
          qty: 1,
          maxQty: lensProd.available_qty,
          notes: lensProd.lens_coating || 'Clear AR',
        },
      ];
    });
  };

  const toggleServiceItem = (srv: OpticalCatalogProduct) => {
    const exists = cart.some((c) => c.productId === srv.id);
    if (exists) {
      setCart((prev) => prev.filter((c) => c.productId !== srv.id));
    } else {
      addProductToCart(srv, 'Optical Service');
    }
  };

  const applyFrameColor = (colorName: string) => {
    setSelectedFrameColor(colorName);
    setCart((prev) =>
      prev.map((item) =>
        item.domain === 'OPTICAL_FRAME' || item.domain === 'OPTICAL_SUNGLASSES'
          ? { ...item, notes: `${colorName}${item.notes?.includes('/') ? ` /${item.notes.split('/')[1]}` : ''}` }
          : item,
      ),
    );
  };

  const triggerBarcodeScan = () => {
    const code = search.trim().toLowerCase();
    if (!code) {
      searchRef.current?.focus();
      setMsg({ type: 'ok', text: 'Barcode scanner active — type or scan a frame/lens barcode or SKU and press Enter.' });
      return;
    }
    const match = allProducts.find(
      (p) => (p.barcode && p.barcode.toLowerCase() === code) || p.sku.toLowerCase() === code || p.product_code.toLowerCase() === code,
    );
    if (match) {
      addProductToCart(match);
      setSearch('');
      setMsg({ type: 'ok', text: `Added ${match.name} (${match.sku}) via barcode scan.` });
    } else {
      setMsg({ type: 'err', text: `No optical product matched barcode/SKU "${search}".` });
    }
  };

  const startNewSale = () => {
    setCart([]);
    setDiscountPercent(0);
    setTaxRate(0);
    setDiscountApprovedBy('');
    setActiveHoldId(null);
    setOrderNotes('');
    setPrimaryRef('');
    setPayments([{ method: 'CASH', amount: 0, referenceNumber: '' }]);
    setMsg({ type: 'ok', text: 'Started a fresh Optical POS sale.' });
  };

  const holdMutation = useMutation({
    mutationFn: () => {
      const custName =
        customerMode === 'WALK_IN'
          ? walkInName || 'Walk-In'
          : activeCustomer?.full_name || 'Customer';
      return apiRequest('/api/optical/holds', {
        method: 'POST',
        body: {
          warehouseId: effectiveWarehouseId,
          customerId: customerMode === 'REGISTERED' ? customerId || customers[0]?.id : null,
          customerName: custName,
          cart,
          discountAmount,
          notes: orderNotes || undefined,
        },
      });
    },
    onSuccess: () => {
      setCart([]);
      setDiscountPercent(0);
      setOrderNotes('');
      setActiveHoldId(null);
      setMsg({ type: 'ok', text: 'Sale saved to Held Carts. You can resume it anytime.' });
      void qc.invalidateQueries({ queryKey: ['optical-holds'] });
    },
    onError: (e: Error) => setMsg({ type: 'err', text: e.message }),
  });

  const checkoutMutation = useMutation({
    mutationFn: () =>
      apiRequest<{
        orderNumber: string;
        customerName: string;
        subtotal: number;
        discountAmount: number;
        taxRate?: number;
        taxAmount?: number;
        totalAmount: number;
        paidAmount: number;
        lines: Array<{ name: string; qty: number; unitPrice: number; lineTotal: number }>;
      }>('/api/optical/pos/checkout', {
        method: 'POST',
        body: {
          warehouseId: effectiveWarehouseId,
          registerId: activeRegister?.id,
          customerId: customerMode === 'REGISTERED' ? customerId || customers[0]?.id : null,
          walkInName: customerMode === 'WALK_IN' ? walkInName : undefined,
          walkInPhone: customerMode === 'WALK_IN' ? walkInPhone : undefined,
          priceTier,
          discountAmount,
          discountApprovedBy: discountApprovedBy || undefined,
          taxRate,
          holdId: activeHoldId || undefined,
          notes: [orderNotes, activeRx ? `Rx ${activeRx.rx_number || activeRx.id.slice(-6)} (${activeRx.prescribed_by})` : '']
            .filter(Boolean)
            .join(' | ') || undefined,
          items: cart.map((i) => ({ productId: i.productId, qty: i.qty, notes: i.notes })),
          payments: effectivePayments.map((p) => ({
            method: p.method,
            amount: Number(p.amount),
            referenceNumber: p.referenceNumber || undefined,
          })),
        },
      }),
    onSuccess: (res) => {
      const whName = opticalWarehouses.find((w) => w.id === effectiveWarehouseId)?.name || 'Optical Shop';
      const usedPayments = effectivePayments
        .map((p) => `${p.method} ${currency} ${Number(p.amount).toFixed(2)}${p.referenceNumber ? ` (${p.referenceNumber})` : ''}`)
        .join(' + ');

      const receiptDoc: PrintableDocumentData = {
        docType: 'OPTICAL SHOP POS RECEIPT',
        docNumber: res.orderNumber,
        date: new Date().toISOString(),
        branchName: whName,
        partyLabel: 'Customer',
        partyValue: res.customerName,
        supportsThermal: true,
        initialFormat: 'THERMAL',
        preparedBy: user?.fullName || 'Optical Officer',
        metaLines: [
          { label: 'Tender', value: usedPayments },
          ...(res.discountAmount > 0 ? [{ label: 'Discount', value: `-${currency} ${res.discountAmount.toFixed(2)}` }] : []),
          ...(res.taxAmount && res.taxAmount > 0 ? [{ label: `Tax (${res.taxRate || 0}%)`, value: `${currency} ${res.taxAmount.toFixed(2)}` }] : []),
          ...(activeRx ? [{ label: 'Optical Rx', value: `${activeRx.rx_number || activeRx.id.slice(-6)} · ${activeRx.prescribed_by}` }] : []),
        ],
        columns: ['Item', 'Qty', 'Unit Price', 'Line Total'],
        rows: res.lines.map((l) => [l.name, l.qty, `${currency} ${l.unitPrice.toFixed(2)}`, `${currency} ${l.lineTotal.toFixed(2)}`]),
        totalLabel: `Paid ${currency} ${res.paidAmount.toFixed(2)} / Total`,
        totalValue: `${currency} ${res.totalAmount.toFixed(2)}`,
      };

      setLastReceiptDoc(receiptDoc);
      onPrintDoc(receiptDoc);

      setCart([]);
      setDiscountPercent(0);
      setDiscountApprovedBy('');
      setActiveHoldId(null);
      setPrimaryRef('');
      setPayments([{ method: 'CASH', amount: 0, referenceNumber: '' }]);
      setMsg({ type: 'ok', text: `Optical sale ${res.orderNumber} completed (${currency} ${res.totalAmount.toFixed(2)}).` });

      void qc.invalidateQueries({ queryKey: ['optical-pos-catalog-all'] });
      void qc.invalidateQueries({ queryKey: ['optical-overview'] });
      void qc.invalidateQueries({ queryKey: ['optical-registers'] });
      void qc.invalidateQueries({ queryKey: ['optical-shift-reconciliation'] });
      void qc.invalidateQueries({ queryKey: ['optical-holds'] });
      void qc.invalidateQueries({ queryKey: ['optical-dashboard'] });
    },
    onError: (e: Error) => setMsg({ type: 'err', text: e.message }),
  });

  const openRegMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/optical/registers', {
        method: 'POST',
        body: { warehouseId: effectiveWarehouseId, registerCode: openRegCode, registerName: openRegName, openingFloat: Number(openFloat) },
      }),
    onSuccess: () => {
      setShowRegisterModal(false);
      setLastClosedShiftId(null);
      setMsg({ type: 'ok', text: `Cash register ${openRegCode.toUpperCase()} opened with ${currency} ${Number(openFloat).toFixed(2)} float.` });
      void qc.invalidateQueries({ queryKey: ['optical-registers'] });
      void qc.invalidateQueries({ queryKey: ['optical-shift-reconciliation'] });
    },
    onError: (e: Error) => setMsg({ type: 'err', text: e.message }),
  });

  const closeRegMutation = useMutation({
    mutationFn: (regId: string) =>
      apiRequest<{ id: string; variance: number; expectedCash: number }>(`/api/optical/registers/${regId}/close`, {
        method: 'POST',
        body: { countedCash: Number(countedCash) },
      }),
    onSuccess: (res) => {
      setShowRegisterModal(false);
      setLastClosedShiftId(res.id);
      setMsg({ type: 'ok', text: `Register shift closed. Expected Cash: ${currency} ${res.expectedCash.toFixed(2)} · Variance: ${currency} ${res.variance.toFixed(2)}` });
      void qc.invalidateQueries({ queryKey: ['optical-registers'] });
      void qc.invalidateQueries({ queryKey: ['optical-shift-reconciliation'] });
    },
    onError: (e: Error) => setMsg({ type: 'err', text: e.message }),
  });

  const handlePrintAction = () => {
    if (cart.length > 0) {
      const whName = opticalWarehouses.find((w) => w.id === effectiveWarehouseId)?.name || 'Optical Shop';
      onPrintDoc({
        docType: 'OPTICAL PROFORMA / DRAFT QUOTE',
        docNumber: 'DRAFT-POS',
        date: new Date().toISOString(),
        branchName: whName,
        partyLabel: 'Customer',
        partyValue: customerMode === 'WALK_IN' ? walkInName : activeCustomer?.full_name || 'Customer',
        supportsThermal: true,
        initialFormat: 'THERMAL',
        preparedBy: user?.fullName || 'Optical Officer',
        metaLines: [
          ...(discountAmount > 0 ? [{ label: 'Discount', value: `-${currency} ${discountAmount.toFixed(2)}` }] : []),
          ...(taxAmount > 0 ? [{ label: `Tax (${taxRate}%)`, value: `${currency} ${taxAmount.toFixed(2)}` }] : []),
        ],
        columns: ['Item', 'Qty', 'Unit Price', 'Total'],
        rows: cart.map((l) => [l.name, l.qty, `${currency} ${l.unitPrice.toFixed(2)}`, `${currency} ${(l.qty * l.unitPrice).toFixed(2)}`]),
        totalLabel: 'Estimated Total',
        totalValue: `${currency} ${totalDue.toFixed(2)}`,
      });
    } else if (lastReceiptDoc) {
      onPrintDoc(lastReceiptDoc);
    } else {
      setMsg({ type: 'err', text: 'Add items to Current Sale or complete a sale first to print a receipt.' });
    }
  };

  // Keyboard shortcuts: F2 Customer, F3 Prescription, F5 New Sale, F6 Print Receipt, F7 Complete Sale
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        setShowCustomerModal(true);
      } else if (e.key === 'F3') {
        e.preventDefault();
        setShowRxModal(true);
      } else if (e.key === 'F5') {
        e.preventDefault();
        startNewSale();
      } else if (e.key === 'F6') {
        e.preventDefault();
        handlePrintAction();
      } else if (e.key === 'F7') {
        e.preventDefault();
        if (cart.length > 0 && tenderTotal > 0 && !checkoutMutation.isPending) {
          checkoutMutation.mutate();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const orgName = orgSummary?.organization.name || 'Eye Hospital Group';
  const preparedBy = user?.fullName || 'Optical Cashier';
  const exportShiftCsvById = (shift: OpticalShiftSummaryRow) => {
    const tx = (shiftRec.data?.paymentTransactions || []).filter((p) => p.register_id === shift.id);
    exportSingleShiftCsv(shift, tx, orgName);
  };
  const exportShiftPdfById = (shift: OpticalShiftSummaryRow) => {
    const tx = (shiftRec.data?.paymentTransactions || []).filter((p) => p.register_id === shift.id);
    exportShiftZReportPdf(shift, tx, { orgName, preparedBy });
  };

  const latestSaleLabel = lastReceiptDoc ? lastReceiptDoc.docNumber : activeRegister ? activeRegister.register_code : 'DRAFT';

  const filteredCustomers = useMemo(() => {
    const q = customerSearchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.patient_mrn && c.patient_mrn.toLowerCase().includes(q)),
    );
  }, [customers, customerSearchQuery]);

  return (
    <div className="bg-[#F4F5F7] rounded-xl border border-slate-200 p-3 sm:p-4 space-y-3.5">
      {/* Top Action Toolbar matching Reference Image */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Search Input */}
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') triggerBarcodeScan();
            }}
            placeholder="Search frame, lens or barcode..."
            className="w-full h-11 bg-white border border-slate-200 rounded-xl pl-10 pr-8 text-sm text-slate-900 placeholder:text-slate-400 shadow-2xs focus:outline-none focus:border-[#C8102E]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Scan Barcode */}
        <button
          type="button"
          onClick={triggerBarcodeScan}
          className="h-11 px-3.5 bg-white border border-slate-200 hover:border-[#C8102E] rounded-xl flex items-center gap-2 text-xs font-bold text-slate-800 shadow-2xs whitespace-nowrap transition-colors"
        >
          <Barcode className="w-5 h-5 text-slate-700" />
          <span className="text-left leading-tight">
            Scan
            <br />
            Barcode
          </span>
        </button>

        {/* Customer (F2) */}
        <button
          type="button"
          onClick={() => setShowCustomerModal(true)}
          className="h-11 px-4 bg-[#C8102E] hover:bg-[#A60D26] text-white rounded-xl flex items-center gap-2 text-xs font-bold shadow-xs whitespace-nowrap transition-colors"
        >
          <UserPlus className="w-4 h-4" />
          <span className="text-left leading-tight">
            Customer
            <br />
            (F2)
          </span>
        </button>

        {/* Prescription (F3) */}
        <button
          type="button"
          onClick={() => setShowRxModal(true)}
          className={`h-11 px-4 rounded-xl border flex items-center gap-2 text-xs font-bold shadow-2xs whitespace-nowrap transition-colors ${
            activeRx
              ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
              : 'bg-[#EAEEF6] hover:bg-[#DCE3F0] border-slate-200 text-[#0F2764]'
          }`}
        >
          <ClipboardList className="w-4 h-4" />
          <span className="text-left leading-tight">
            {activeRx ? `Rx: ${activeRx.rx_number || 'Attached'}` : 'Prescription'}
            <br />
            (F3)
          </span>
        </button>

        {/* New Sale (F5) */}
        <button
          type="button"
          onClick={startNewSale}
          className="h-11 px-4 bg-[#0F2764] hover:bg-[#0A1B47] text-white rounded-xl flex items-center gap-2 text-xs font-bold shadow-xs whitespace-nowrap transition-colors"
        >
          <ShoppingCart className="w-4 h-4" />
          <span className="text-left leading-tight">
            New Sale
            <br />
            (F5)
          </span>
        </button>
      </div>

      {/* Sub-Bar: Shop Warehouse, Price Tier, Register Shift & Held Carts */}
      <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Optical POS Warehouse"
            value={effectiveWarehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 font-semibold text-slate-800"
          >
            {opticalWarehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Price Tier"
            value={priceTier}
            onChange={(e) => setPriceTier(e.target.value as 'RETAIL' | 'INSURANCE' | 'WHOLESALE')}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 font-semibold text-slate-800"
          >
            <option value="RETAIL">Retail Pricing</option>
            <option value="INSURANCE">Insurance Tariff</option>
            <option value="WHOLESALE">Wholesale Tier</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(holds.data?.holds.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => setShowHoldsModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-amber-50 border border-amber-200 rounded-lg text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              <PlayCircle className="w-3.5 h-3.5" />
              Held Carts ({holds.data?.holds.length})
            </button>
          )}

          {activeRegister ? (
            <div className="px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center gap-2">
              <span className="font-mono font-bold">{activeRegister.register_code}</span>
              <span>OPEN · {currency} {(activeRegister.opening_float + activeRegister.cash_total - activeRegister.refund_total).toFixed(2)}</span>
              <button
                type="button"
                onClick={() => {
                  setCountedCash(Number((activeRegister.opening_float + activeRegister.cash_total - activeRegister.refund_total).toFixed(2)));
                  setShowRegisterModal(true);
                }}
                className="underline font-bold text-emerald-800"
              >
                Shift / Close
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowRegisterModal(true)}
              className="px-3 py-1.5 bg-amber-600 text-white text-xs font-semibold rounded-lg hover:bg-amber-700"
            >
              Open Cash Register
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium flex flex-wrap items-center justify-between gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{msg.text}</span>
          <div className="flex items-center gap-2">
            {lastClosedShift && (
              <>
                <button
                  type="button"
                  onClick={() => exportShiftCsvById(lastClosedShift)}
                  className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-emerald-300 rounded text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100"
                >
                  <FileSpreadsheet className="w-3 h-3" /> Shift CSV
                </button>
                <button
                  type="button"
                  onClick={() => exportShiftPdfById(lastClosedShift)}
                  className="inline-flex items-center gap-1 px-2 py-1 bg-slate-900 text-white rounded text-[11px] font-semibold hover:bg-slate-800"
                >
                  <FileText className="w-3 h-3" /> Shift PDF
                </button>
              </>
            )}
            <button type="button" onClick={() => setMsg(null)} aria-label="Dismiss alert">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* MAIN SPLIT-SCREEN WORKSPACE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT / CENTER AREA (7 cols): Category Tiles + 4-Col Grid + Lens/Colors/Services + Customer & Payment */}
        <div className="lg:col-span-7 space-y-3.5">
          {/* Category Filter Tile Bar */}
          <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
            {CATEGORY_TILES.map((cat) => {
              const Icon = cat.icon;
              const active = domainFilter === cat.domain;
              return (
                <button
                  key={cat.domain}
                  type="button"
                  onClick={() => setDomainFilter(cat.domain)}
                  className={`flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-xl border text-[11px] font-bold transition-all ${
                    active
                      ? 'bg-[#C8102E] text-white border-[#C8102E] shadow-sm'
                      : 'bg-white text-[#0F2764] border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${active ? 'text-white' : 'text-[#0F2764]'}`} />
                  <span className="truncate max-w-full">{cat.label}</span>
                </button>
              );
            })}
          </div>

          {/* 4-Column Product Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
            {visibleProducts.map((p) => {
              const inCart = cart.find((c) => c.productId === p.id);
              const outOfStock = p.available_qty <= 0;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addProductToCart(p)}
                  className={`relative bg-white rounded-xl p-3 text-center flex flex-col justify-between transition-all shadow-2xs ${
                    outOfStock
                      ? 'border border-slate-200 opacity-55 cursor-not-allowed'
                      : inCart
                      ? 'border-2 border-[#C8102E] ring-1 ring-[#C8102E]/15'
                      : 'border border-slate-200 hover:border-[#C8102E]/60 hover:shadow-sm'
                  }`}
                >
                  {inCart && (
                    <span className="absolute top-2 right-2 w-5 h-5 rounded-full bg-[#C8102E] text-white flex items-center justify-center text-[10px] font-bold shadow-xs">
                      {inCart.qty}
                    </span>
                  )}

                  <OpticalProductArt
                    name={p.name}
                    sku={p.sku}
                    domain={p.category_domain}
                    frameShape={p.frame_shape}
                    frameType={p.frame_type}
                    frameColor={
                      inCart && (p.category_domain === 'OPTICAL_FRAME' || p.category_domain === 'OPTICAL_SUNGLASSES')
                        ? selectedFrameColor
                        : p.frame_color
                    }
                    brand={p.brand}
                  />

                  <div className="mt-1.5 space-y-1">
                    <div className="text-xs font-bold text-slate-900 line-clamp-2 leading-snug min-h-[32px]">
                      {p.name}
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      {outOfStock ? 'Out of Stock' : `${p.available_qty} in stock`}
                    </div>
                    <div className="text-sm font-extrabold text-[#C8102E] font-mono tabular-nums">
                      {currency} {p.active_price.toFixed(2)}
                    </div>
                  </div>
                </button>
              );
            })}

            {visibleProducts.length === 0 && (
              <div className="col-span-full bg-white border border-dashed border-slate-300 rounded-xl py-10 text-center text-xs text-slate-500">
                No optical products matched your filter in this shop.
              </div>
            )}
          </div>

          {/* Lower Configuration Panels: Lens Options + Frame Colors + Services */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {/* Lens Options Card */}
            <div className="md:col-span-6 bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#0F2764] border-b border-slate-100 pb-2">
                <Eye className="w-4 h-4 text-blue-600" />
                <span>Lens Options</span>
              </div>
              <div className="space-y-1.5">
                {lensProducts.slice(0, 5).map((lens) => {
                  const selected = cart.some((c) => c.productId === lens.id);
                  return (
                    <button
                      key={lens.id}
                      type="button"
                      disabled={lens.available_qty <= 0}
                      onClick={() => selectLensOption(lens)}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors ${
                        selected ? 'bg-blue-50/70 text-[#0F2764] font-semibold' : 'hover:bg-slate-50 text-slate-800'
                      } disabled:opacity-45`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            selected ? 'border-blue-700' : 'border-slate-300'
                          }`}
                        >
                          {selected && <span className="w-2 h-2 rounded-full bg-blue-700" />}
                        </span>
                        <span className="truncate">{lens.lens_type || lens.name}</span>
                      </span>
                      <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                        {currency} {lens.active_price.toFixed(0)}
                      </span>
                    </button>
                  );
                })}
                {lensProducts.length === 0 && (
                  <div className="text-[11px] text-slate-400 py-2">No stock lenses configured in this warehouse.</div>
                )}
              </div>
            </div>

            {/* Frame Colors & Services Column */}
            <div className="md:col-span-6 space-y-3">
              {/* Frame Colors Card */}
              <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs space-y-2.5">
                <div className="flex items-center justify-between text-xs font-bold text-[#0F2764]">
                  <span className="flex items-center gap-2">
                    <Palette className="w-4 h-4 text-blue-700" />
                    <span>Frame Colors</span>
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">{selectedFrameColor}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {FRAME_COLOR_SWATCHES.map((swatch) => {
                    const active = selectedFrameColor === swatch.name;
                    return (
                      <button
                        key={swatch.name}
                        type="button"
                        onClick={() => applyFrameColor(swatch.name)}
                        title={swatch.name}
                        aria-label={`Select frame color ${swatch.name}`}
                        style={{ backgroundColor: swatch.hex }}
                        className={`w-7 h-7 rounded-full transition-transform flex items-center justify-center ${
                          active ? 'ring-2 ring-offset-2 ring-[#C8102E] scale-110' : 'hover:scale-105'
                        }`}
                      >
                        {active && <Check className="w-3.5 h-3.5 text-white drop-shadow" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Services Card */}
              <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0F2764] border-b border-slate-100 pb-1.5">
                  <Wrench className="w-4 h-4 text-blue-700" />
                  <span>Services</span>
                </div>
                <div className="space-y-1.5">
                  {serviceProducts.map((srv) => {
                    const checked = cart.some((c) => c.productId === srv.id);
                    return (
                      <label
                        key={srv.id}
                        className="flex items-center justify-between gap-2 text-xs cursor-pointer py-1 px-1 rounded hover:bg-slate-50"
                      >
                        <span className="flex items-center gap-2 text-slate-800 font-medium">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleServiceItem(srv)}
                            className="rounded border-slate-300 text-[#C8102E] focus:ring-[#C8102E]"
                          />
                          <span>{srv.name.replace(' & Nosepad Fitting', '').replace(' & Frame Cleaning', '')}</span>
                        </span>
                        <span className="font-mono font-bold text-slate-900 tabular-nums">
                          {currency} {srv.active_price.toFixed(0)}
                        </span>
                      </label>
                    );
                  })}
                  {serviceProducts.length === 0 && (
                    <div className="text-[11px] text-slate-400">No optical adjustment services listed.</div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Row: Customer Informations + Payment Method */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {/* Customer Informations Card */}
            <div className="md:col-span-5 bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#0F2764]">
                <UserCheck className="w-4 h-4 text-blue-600" />
                <span>Customer Informations</span>
              </div>
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#0F2764] to-blue-600 text-white font-bold text-sm flex items-center justify-center shrink-0">
                    {getInitials(customerMode === 'WALK_IN' ? walkInName : activeCustomer?.full_name || 'Walk-In')}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {customerMode === 'WALK_IN' ? walkInName : activeCustomer?.full_name || 'Select Customer'}
                    </div>
                    <div className="text-[11px] text-slate-600 font-mono truncate">
                      {customerMode === 'WALK_IN' ? walkInPhone || 'Walk-In Counter' : activeCustomer?.phone || '—'}
                    </div>
                    {customerMode === 'REGISTERED' && activeCustomer?.credit_authorized ? (
                      <div className="text-[10px] text-emerald-700 font-mono">
                        Credit Avail: {currency} {(activeCustomer.credit_limit - activeCustomer.credit_balance).toFixed(0)}
                      </div>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCustomerModal(true)}
                  className="px-3 py-1.5 bg-[#0B57D0] hover:bg-[#0947AF] text-white text-xs font-bold rounded-lg shrink-0 transition-colors"
                >
                  Change
                </button>
              </div>
            </div>

            {/* Payment Method Card */}
            <div className="md:col-span-7 bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-xs font-bold text-[#0F2764]">
                  <CreditCard className="w-4 h-4 text-[#0F2764]" />
                  <span>Payment Method</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (!splitMode) {
                      setPayments([
                        { method: primaryMethod, amount: totalDue, referenceNumber: primaryRef },
                      ]);
                    }
                    setSplitMode((v) => !v);
                  }}
                  className={`text-[11px] font-bold px-2 py-0.5 rounded border transition-colors ${
                    splitMode ? 'bg-[#0F2764] text-white border-[#0F2764]' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {splitMode ? 'Single Tender' : '+ Split Tender'}
                </button>
              </div>

              {!splitMode ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-5 gap-1.5">
                    {[
                      { id: 'CASH' as const, label: 'Cash', icon: Banknote, color: 'text-[#C8102E]' },
                      { id: 'CARD' as const, label: 'Card', icon: CreditCard, color: 'text-[#0B57D0]' },
                      { id: 'TELEBIRR' as const, label: 'Telebirr', icon: Smartphone, color: 'text-amber-600' },
                      { id: 'MOBILE' as const, label: 'Mobile', icon: Smartphone, color: 'text-blue-700' },
                      { id: 'CREDIT' as const, label: 'Credit', icon: FileCheck2, color: 'text-slate-700' },
                    ].map((pm) => {
                      const Icon = pm.icon;
                      const active = primaryMethod === pm.id;
                      return (
                        <button
                          key={pm.id}
                          type="button"
                          onClick={() => setPrimaryMethod(pm.id)}
                          className={`relative flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border text-[11px] font-bold transition-all ${
                            active
                              ? 'border-2 border-[#C8102E] bg-rose-50/30 text-slate-900 shadow-2xs'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          {active && <span className="absolute top-1 left-1 w-1.5 h-1.5 rounded-full bg-[#C8102E]" />}
                          <Icon className={`w-4 h-4 ${pm.color}`} />
                          <span className="truncate max-w-full">{pm.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  {primaryMethod !== 'CASH' && (
                    <input
                      type="text"
                      value={primaryRef}
                      onChange={(e) => setPrimaryRef(e.target.value)}
                      placeholder={
                        primaryMethod === 'TELEBIRR'
                          ? 'Telebirr Transaction Reference #'
                          : primaryMethod === 'CREDIT'
                          ? 'Credit Authorization Note (optional)'
                          : 'POS Card / Mobile Approval Ref #'
                      }
                      className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-[#C8102E]"
                    />
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {payments.map((pay, idx) => (
                    <div key={idx} className="flex items-center gap-1.5 text-xs">
                      <select
                        value={pay.method}
                        onChange={(e) => {
                          const next = [...payments];
                          next[idx] = { ...next[idx], method: e.target.value as PaymentMethod };
                          setPayments(next);
                        }}
                        className="border border-slate-200 rounded-lg px-2 py-1 bg-white font-semibold"
                      >
                        <option value="CASH">Cash</option>
                        <option value="CARD">Card</option>
                        <option value="TELEBIRR">Telebirr</option>
                        <option value="MOBILE">Mobile</option>
                        <option value="INSURANCE">Insurance</option>
                        <option value="CREDIT">Credit</option>
                      </select>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={pay.amount}
                        onChange={(e) => {
                          const next = [...payments];
                          next[idx] = { ...next[idx], amount: Number(e.target.value) };
                          setPayments(next);
                        }}
                        className="w-24 border border-slate-200 rounded-lg px-2 py-1 text-right font-mono"
                      />
                      {pay.method !== 'CASH' && (
                        <input
                          value={pay.referenceNumber}
                          onChange={(e) => {
                            const next = [...payments];
                            next[idx] = { ...next[idx], referenceNumber: e.target.value };
                            setPayments(next);
                          }}
                          placeholder="Ref #"
                          className="flex-1 min-w-0 border border-slate-200 rounded-lg px-2 py-1 font-mono text-[11px]"
                        />
                      )}
                      {payments.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setPayments((p) => p.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-rose-600 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  <div className="flex items-center justify-between text-[11px] pt-1">
                    <button
                      type="button"
                      onClick={() => setPayments((p) => [...p, { method: 'TELEBIRR', amount: balanceRemaining, referenceNumber: '' }])}
                      className="text-blue-700 font-bold hover:underline"
                    >
                      + Add Payment Line
                    </button>
                    <span className="font-mono text-slate-600">
                      Tendered: <strong>{currency} {tenderTotal.toFixed(2)}</strong> · Rem: <strong>{currency} {balanceRemaining.toFixed(2)}</strong>
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT PANEL (5 cols): Current Sale + Print Receipt (F6) + Complete Sale (F7) */}
        <div className="lg:col-span-5 lg:sticky lg:top-4 space-y-3">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            {/* Crimson Header */}
            <div className="bg-[#C8102E] px-4 py-3 flex items-center justify-between text-white">
              <div className="flex items-center gap-2 min-w-0">
                <ShoppingCart className="w-5 h-5 shrink-0" />
                <h2 className="text-base font-bold tracking-tight truncate">Current Sale ({latestSaleLabel})</h2>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => holdMutation.mutate()}
                    disabled={holdMutation.isPending}
                    title="Hold / Save Draft Cart"
                    className="p-1.5 rounded-lg text-white/90 hover:bg-white/15 transition-colors"
                  >
                    <PauseCircle className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={startNewSale}
                  disabled={cart.length === 0}
                  title="Clear Current Sale"
                  aria-label="Clear Cart"
                  className="p-1.5 rounded-lg text-white/90 hover:bg-white/15 disabled:opacity-40 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Line Items Table (# | Item | Qty | Unit Price | Total | Del) */}
            <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F8F9FA] text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 pl-3 pr-1 text-left font-semibold w-6">#</th>
                    <th className="py-2.5 px-1.5 text-left font-semibold">Item</th>
                    <th className="py-2.5 px-1.5 text-center font-semibold w-24">Qty</th>
                    <th className="py-2.5 px-1.5 text-right font-semibold">Unit Price</th>
                    <th className="py-2.5 px-1.5 text-right font-semibold">Total</th>
                    <th className="py-2.5 pl-1 pr-3 w-7" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cart.map((item, idx) => (
                    <tr key={item.productId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pl-3 pr-1 align-top text-slate-500 font-mono">{idx + 1}</td>
                      <td className="py-2.5 px-1.5 align-top">
                        <div className="font-semibold text-slate-900 leading-snug">{item.name}</div>
                        {item.notes && <div className="text-[11px] text-slate-500">{item.notes}</div>}
                      </td>
                      <td className="py-2 px-1.5 align-top">
                        <div className="inline-flex items-center border border-slate-200 bg-[#F8F9FA] rounded-lg px-0.5 py-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev
                                  .map((x) => (x.productId === item.productId ? { ...x, qty: x.qty - 1 } : x))
                                  .filter((x) => x.qty > 0),
                              )
                            }
                            className="w-6 h-6 flex items-center justify-center text-slate-700 hover:bg-white rounded"
                            aria-label={`Decrease ${item.name} qty`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-6 text-center font-mono font-bold text-slate-900 tabular-nums">{item.qty}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((x) =>
                                  x.productId === item.productId ? { ...x, qty: Math.min(x.maxQty, x.qty + 1) } : x,
                                ),
                              )
                            }
                            className="w-6 h-6 flex items-center justify-center text-slate-700 hover:bg-white rounded"
                            aria-label={`Increase ${item.name} qty`}
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5 px-1.5 align-top text-right font-mono tabular-nums text-slate-700">
                        {item.unitPrice.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-1.5 align-top text-right font-mono font-bold tabular-nums text-slate-900">
                        {(item.qty * item.unitPrice).toFixed(2)}
                      </td>
                      <td className="py-2.5 pl-1 pr-3 align-top text-right">
                        <button
                          type="button"
                          onClick={() => setCart((prev) => prev.filter((x) => x.productId !== item.productId))}
                          className="text-rose-500 hover:text-rose-700 p-0.5"
                          aria-label={`Remove ${item.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}

                  {cart.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 px-4 text-center text-slate-400">
                        <Glasses className="w-8 h-8 mx-auto mb-1.5 text-slate-300" />
                        <div className="text-xs font-medium text-slate-500">Current Sale is empty</div>
                        <div className="text-[11px] mt-0.5">Select frames, sunglasses, lenses, or services on the left.</div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Subtotal / Discount / Tax Summary Block */}
            <div className="bg-[#F8F9FA] border-t border-slate-200 px-4 py-3 space-y-2 text-xs">
              <div className="flex items-center justify-between text-slate-800">
                <span className="font-semibold">Subtotal</span>
                <span className="font-mono font-bold tabular-nums">
                  {currency} {subtotal.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between text-slate-800">
                <div className="flex items-center gap-3">
                  <span className="font-semibold">Discount</span>
                  <select
                    value={discountPercent}
                    onChange={(e) => setDiscountPercent(Number(e.target.value))}
                    aria-label="Optical Discount Percent"
                    className="bg-white border border-slate-300 rounded-md px-2 py-1 text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#C8102E]"
                  >
                    <option value={0}>0%</option>
                    <option value={5}>5%</option>
                    <option value={10}>10%</option>
                    <option value={15}>15%</option>
                    <option value={20}>20%</option>
                  </select>
                </div>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {discountAmount > 0 ? `-${currency} ${discountAmount.toFixed(2)}` : `${currency} 0.00`}
                </span>
              </div>

              {needsSupervisorOverride && (
                <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg space-y-1">
                  <div className="text-[11px] font-semibold text-amber-900">
                    Discount {discountPercent}% exceeds 10% cashier limit
                  </div>
                  <input
                    value={discountApprovedBy}
                    onChange={(e) => setDiscountApprovedBy(e.target.value)}
                    placeholder="Enter Supervisor Approval Name / Code"
                    className="w-full px-2 py-1 text-xs border border-amber-300 rounded bg-white"
                  />
                </div>
              )}

              <div className="flex items-center justify-between text-slate-800">
                <div className="flex items-center gap-3">
                  <span className="font-semibold">Tax</span>
                  <select
                    value={taxRate}
                    onChange={(e) => setTaxRate(Number(e.target.value))}
                    aria-label="Optical Tax Rate"
                    className="bg-white border border-slate-300 rounded-md px-2 py-1 text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#C8102E]"
                  >
                    <option value={0}>0%</option>
                    <option value={15}>15% VAT</option>
                  </select>
                </div>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {currency} {taxAmount.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Soft Blush Total Amount Banner */}
            <div className="bg-[#FFF1F2] border-t border-rose-100 px-4 py-3.5 flex items-center justify-between">
              <span className="text-base font-bold text-[#0F2764]">Total Amount</span>
              <span className="text-2xl font-extrabold text-[#C8102E] font-mono tabular-nums">
                {currency} {totalDue.toFixed(2)}
              </span>
            </div>
          </div>

          {/* Two Prominent Action Buttons (Print Receipt F6 + Complete Sale F7) */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handlePrintAction}
              className="w-full bg-[#C8102E] hover:bg-[#A60D26] text-white font-bold text-sm py-3 rounded-xl flex items-center justify-center gap-2 shadow-sm transition-colors"
            >
              <Printer className="w-4 h-4" />
              Print Receipt (F6)
            </button>

            <button
              type="button"
              disabled={cart.length === 0 || checkoutMutation.isPending || tenderTotal <= 0}
              onClick={() => checkoutMutation.mutate()}
              className="w-full bg-[#109848] hover:bg-[#0D7E3B] disabled:opacity-45 text-white font-bold text-sm py-3.5 rounded-xl flex items-center justify-center gap-2 shadow-sm transition-colors"
            >
              <Check className="w-5 h-5 stroke-[2.5]" />
              {checkoutMutation.isPending ? 'Processing Sale...' : 'Complete Sale (F7)'}
            </button>
          </div>
        </div>
      </div>

      {/* CUSTOMER SELECTOR MODAL (F2 / Change) */}
      {showCustomerModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#C8102E]" />
                Select Optical Customer (F2)
              </h3>
              <button type="button" onClick={() => setShowCustomerModal(false)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 overflow-y-auto">
              <div className="flex items-center gap-2">
                <input
                  value={customerSearchQuery}
                  onChange={(e) => setCustomerSearchQuery(e.target.value)}
                  placeholder="Search customer by name, phone, or MRN..."
                  className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-[#C8102E]"
                />
                <button
                  type="button"
                  onClick={() => {
                    setCustomerMode('WALK_IN');
                    setShowCustomerModal(false);
                  }}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Walk-In
                </button>
              </div>
              {customerMode === 'WALK_IN' && (
                <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                  <input
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                    placeholder="Walk-In Customer Name"
                    className="border border-slate-300 rounded px-2 py-1 bg-white"
                  />
                  <input
                    value={walkInPhone}
                    onChange={(e) => setWalkInPhone(e.target.value)}
                    placeholder="Phone (optional)"
                    className="border border-slate-300 rounded px-2 py-1 bg-white font-mono"
                  />
                </div>
              )}
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {filteredCustomers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setCustomerMode('REGISTERED');
                      setCustomerId(c.id);
                      setShowCustomerModal(false);
                    }}
                    className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between text-xs hover:bg-slate-50 ${
                      customerMode === 'REGISTERED' && activeCustomer?.id === c.id ? 'bg-rose-50/70' : ''
                    }`}
                  >
                    <div>
                      <div className="font-bold text-slate-900">{c.full_name}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {c.patient_mrn || 'Walk-in/Retail'} · {c.phone}
                      </div>
                    </div>
                    <div className="text-right text-[11px]">
                      <div className="text-slate-700 font-semibold">{c.insurance_provider || 'Self-Pay'}</div>
                      {c.credit_authorized ? (
                        <div className="text-emerald-700 font-mono">Credit {currency} {(c.credit_limit - c.credit_balance).toFixed(0)}</div>
                      ) : null}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* OPTICAL PRESCRIPTION VIEWER MODAL (F3) */}
      {showRxModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-[#0F2764]" />
                Attach Optical Prescription (F3)
              </h3>
              <button type="button" onClick={() => setShowRxModal(false)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 overflow-y-auto text-xs">
              {prescriptions.map((rx) => {
                let eyes: Record<string, { sph?: string; cyl?: string; axis?: string; add?: string }> = {};
                try {
                  eyes = JSON.parse(rx.eyes_json);
                } catch {
                  eyes = {};
                }
                const attached = selectedRxId === rx.id;
                return (
                  <div key={rx.id} className={`border rounded-xl p-3 space-y-2 ${attached ? 'border-[#C8102E] bg-rose-50/30' : 'border-slate-200'}`}>
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-mono font-bold text-slate-900">{rx.rx_number || rx.id.slice(-8)}</span>
                        <span className="mx-1.5 text-slate-300">|</span>
                        <span className="font-semibold text-slate-800">{rx.customer_name}</span>
                        <span className="ml-2 text-slate-500">by {rx.prescribed_by}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRxId(attached ? null : rx.id);
                          if (!attached && rx.customer_id) {
                            setCustomerMode('REGISTERED');
                            setCustomerId(rx.customer_id);
                          }
                          setShowRxModal(false);
                        }}
                        className={`px-3 py-1 rounded-lg font-bold ${
                          attached ? 'bg-slate-200 text-slate-800' : 'bg-[#0F2764] text-white'
                        }`}
                      >
                        {attached ? 'Detach' : 'Attach to Sale'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 font-mono text-[11px] bg-slate-50 rounded-lg p-2">
                      <div>
                        <strong>OD:</strong> SPH {eyes.OD?.sph ?? '0.00'} · CYL {eyes.OD?.cyl ?? '0.00'} · AX {eyes.OD?.axis ?? '—'} · ADD {eyes.OD?.add ?? '—'}
                      </div>
                      <div>
                        <strong>OS:</strong> SPH {eyes.OS?.sph ?? '0.00'} · CYL {eyes.OS?.cyl ?? '0.00'} · AX {eyes.OS?.axis ?? '—'} · ADD {eyes.OS?.add ?? '—'}
                      </div>
                    </div>
                  </div>
                );
              })}
              {prescriptions.length === 0 && (
                <div className="text-center py-8 text-slate-500">No optical prescriptions found. Create one in Customers & Rx.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* HELD CARTS MODAL */}
      {showHoldsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900">Resume Held Cart</h3>
              <button type="button" onClick={() => setShowHoldsModal(false)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2 max-h-80 overflow-y-auto text-xs">
              {(holds.data?.holds || []).map((h) => (
                <div key={h.id} className="border border-slate-200 rounded-lg p-3 flex items-center justify-between">
                  <div>
                    <div className="font-bold text-slate-900">{h.customer_name}</div>
                    <div className="text-[11px] text-slate-500">Held by {h.held_by_name} · {h.created_at.slice(0, 16).replace('T', ' ')}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCart(JSON.parse(h.cart_json) as CartItem[]);
                      setOrderNotes(h.notes || '');
                      setActiveHoldId(h.id);
                      if (h.customer_id) {
                        setCustomerMode('REGISTERED');
                        setCustomerId(h.customer_id);
                      }
                      setShowHoldsModal(false);
                      setMsg({ type: 'ok', text: `Resumed held cart for ${h.customer_name}.` });
                    }}
                    className="px-3 py-1.5 bg-[#0F2764] text-white rounded-lg font-bold"
                  >
                    Resume
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* CASH REGISTER SHIFT MODAL */}
      {showRegisterModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <DollarSign className="w-4 h-4 text-[#C8102E]" />
                {activeRegister ? `Cash Register Shift · ${activeRegister.register_code}` : 'Open Optical Cash Register'}
              </h3>
              <button type="button" onClick={() => setShowRegisterModal(false)} className="text-xs text-slate-500 hover:text-slate-800">
                Close
              </button>
            </div>

            {activeRegister ? (
              <div className="space-y-3 text-xs">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 font-mono">
                  <div className="flex justify-between"><span>Opening Float:</span><span>{currency} {activeRegister.opening_float.toFixed(2)}</span></div>
                  <div className="flex justify-between"><span>Cash Sales:</span><span>{currency} {activeRegister.cash_total.toFixed(2)}</span></div>
                  <div className="flex justify-between"><span>Card / Bank:</span><span>{currency} {activeRegister.card_total.toFixed(2)}</span></div>
                  <div className="flex justify-between"><span>Telebirr:</span><span>{currency} {activeRegister.telebirr_total.toFixed(2)}</span></div>
                  <div className="flex justify-between"><span>Mobile / Insurance:</span><span>{currency} {(activeRegister.mobile_total + activeRegister.insurance_total).toFixed(2)}</span></div>
                  <div className="flex justify-between"><span>Customer Credit:</span><span>{currency} {activeRegister.credit_total.toFixed(2)}</span></div>
                  <div className="flex justify-between text-rose-700"><span>Cash Refunds:</span><span>-{currency} {activeRegister.refund_total.toFixed(2)}</span></div>
                </div>
                {activeShiftSummary && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => exportShiftCsvById(activeShiftSummary)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-slate-300 rounded-lg font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" /> Shift CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => exportShiftPdfById(activeShiftSummary)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-slate-300 rounded-lg font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <FileText className="w-3.5 h-3.5" /> Shift Z-Report PDF
                    </button>
                  </div>
                )}
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Counted Drawer Cash ({currency})</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={countedCash}
                    onChange={(e) => setCountedCash(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => closeRegMutation.mutate(activeRegister.id)}
                  className="w-full px-4 py-2 bg-slate-900 text-white font-semibold rounded-lg hover:bg-slate-800"
                >
                  Close Shift & Reconcile Drawer
                </button>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <input
                  value={openRegCode}
                  onChange={(e) => setOpenRegCode(e.target.value)}
                  placeholder="Register Code (e.g., REG-OPT-02)"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
                <input
                  value={openRegName}
                  onChange={(e) => setOpenRegName(e.target.value)}
                  placeholder="Register Name"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Opening Cash Float ({currency})</label>
                  <input
                    type="number"
                    min={0}
                    value={openFloat}
                    onChange={(e) => setOpenFloat(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => openRegMutation.mutate()}
                  className="w-full px-4 py-2 bg-[#C8102E] text-white font-semibold rounded-lg hover:bg-[#A60D26]"
                >
                  Open Cash Register Shift
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
