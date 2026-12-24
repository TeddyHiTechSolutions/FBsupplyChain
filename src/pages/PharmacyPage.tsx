import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  Barcode,
  Bell,
  Calendar,
  Check,
  ClipboardCheck,
  Clock,
  CreditCard,
  FileCheck2,
  FilePlus2,
  FileText,
  History,
  Lock,
  Minus,
  Pencil,
  Pill,
  Plus,
  Printer,
  Search,
  ShieldPlus,
  ShoppingCart,
  Smartphone,
  Trash2,
  Unlock,
  User,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { DocumentViewer, type PrintableDocumentData } from '../components/DocumentViewer';
import { MedicinePackageArt } from '../components/pharmacy/MedicinePackageArt';

interface PatientRecord {
  id: string;
  branch_id: string;
  mrn: string;
  card_barcode: string | null;
  full_name: string;
  phone: string;
  date_of_birth: string | null;
  allergies: string | null;
  insurance_provider: string | null;
  insurance_policy_no: string | null;
  credit_authorized: number;
  credit_limit: number;
  credit_balance: number;
}

interface PrescriptionItem {
  id: string;
  prescription_id: string;
  product_id: string;
  product_name: string;
  generic_name: string | null;
  sku: string;
  barcode: string | null;
  selling_price: number;
  issue_uom: string;
  eye_designation: 'OD' | 'OS' | 'OU' | 'N/A';
  dosage_instructions: string;
  qty_prescribed: number;
  qty_dispensed: number;
  validated: number;
}

interface PrescriptionRecord {
  id: string;
  rx_number: string;
  patient_id: string | null;
  patient_name: string;
  patient_mrn: string | null;
  visit_type: 'OUTPATIENT' | 'INPATIENT';
  prescriber_name: string;
  prescriber_license: string | null;
  prescriber_verified: number;
  prescribed_at: string;
  expires_at: string | null;
  status: 'PENDING' | 'VALIDATED' | 'PARTIALLY_DISPENSED' | 'DISPENSED' | 'CANCELLED';
  validated_by: string | null;
  validated_at: string | null;
  notes: string | null;
  items: PrescriptionItem[];
}

interface MedicineBatch {
  id: string;
  batchNumber: string;
  expiryDate: string | null;
  isExpired: boolean;
  qtyOnHand: number;
  qtyReserved: number;
  qtyAvailable: number;
  locationCode: string | null;
  unitCost: number;
}

interface MedicineRecord {
  id: string;
  product_code: string;
  sku: string;
  barcode: string | null;
  name: string;
  generic_name: string | null;
  manufacturer: string | null;
  brand: string | null;
  issue_uom: string;
  selling_price: number;
  storage_condition: string | null;
  image_url: string | null;
  category_domain: string;
  category_name: string;
  qty_on_hand: number;
  qty_reserved: number;
  qty_available: number;
  batches: MedicineBatch[];
}

interface CartReservation {
  id: string;
  batchNumber: string;
  expiryDate: string | null;
  qty: number;
}

interface CartLine {
  key: string;
  productId: string;
  name: string;
  sku: string;
  unitPrice: number;
  qty: number;
  eyeDesignation: 'OD' | 'OS' | 'OU' | 'N/A';
  dosageInstructions: string;
  prescriptionItemId?: string;
  reservations: CartReservation[];
}

interface PharmacyOverview {
  sales: Array<{
    id: string;
    sale_number: string;
    patient_id: string | null;
    prescription_id: string | null;
    patient_name: string;
    patient_mrn: string | null;
    visit_type: string;
    prescriber_name: string | null;
    payment_method: string;
    payment_reference: string | null;
    credit_authorized_by: string | null;
    amount_tendered: number;
    change_due: number;
    subtotal_amount?: number;
    discount_percent?: number;
    discount_amount?: number;
    tax_rate?: number;
    tax_amount?: number;
    total_amount: number;
    status: string;
    pharmacist_name: string | null;
    counseling_notes: string | null;
    is_walk_in: number;
    warehouse_name: string;
    branch_name: string;
    created_at: string;
  }>;
  saleItems: Array<{
    id: string;
    sale_id: string;
    product_name: string;
    batch_number: string | null;
    expiry_date: string | null;
    eye_designation: string | null;
    dosage_instructions: string | null;
    qty: number;
    unit_price: number;
    line_total: number;
  }>;
  reconciliation: Array<{ payment_method: string; tx_count: number; gross_amount: number }>;
  cashbook: Array<{
    id: string;
    entry_number: string;
    entry_type: string;
    payment_method: string;
    cash_in: number;
    cash_out: number;
    reference: string | null;
    recorded_by_name: string | null;
    warehouse_name: string;
    created_at: string;
  }>;
}

interface PatientHistoryResponse {
  patient: { id: string; full_name: string; mrn: string; allergies: string | null };
  history: Array<{
    id: string;
    sale_number: string;
    dispensed_at: string;
    visit_type: string;
    prescriber_name: string | null;
    payment_method: string;
    sale_status: string;
    pharmacist_name: string | null;
    warehouse_name: string;
    product_name: string;
    sku: string;
    eye_designation: string | null;
    dosage_instructions: string | null;
    batch_number: string | null;
    expiry_date: string | null;
    qty: number;
    qty_returned: number;
    line_total: number;
  }>;
}

type PaymentMethod = 'CASH' | 'CARD' | 'MOBILE' | 'INSURANCE' | 'CREDIT';
type PaymentTileKey = 'CASH' | 'CARD' | 'TELEBIRR' | 'MOBILE' | 'INSURANCE' | 'CREDIT';
type PosCategoryKey = 'ALL' | 'ANTIBIOTICS' | 'ANALGESICS' | 'EYE_CARE' | 'VITAMINS' | 'OTHERS';
type PageViewMode = 'POS' | 'RECEIPTS' | 'CASHBOOK' | 'MED_HISTORY';

const POS_CATEGORIES: Array<{ key: PosCategoryKey; label: string }> = [
  { key: 'ALL', label: 'All Items' },
  { key: 'ANTIBIOTICS', label: 'Antibiotics' },
  { key: 'ANALGESICS', label: 'Analgesics' },
  { key: 'EYE_CARE', label: 'Eye Care' },
  { key: 'VITAMINS', label: 'Vitamins' },
  { key: 'OTHERS', label: 'Others' },
];

function classifyMedicine(med: MedicineRecord): PosCategoryKey {
  const hay = `${med.category_name || ''} ${med.name} ${med.generic_name || ''}`.toLowerCase();
  if (hay.includes('eye') || hay.includes('tears') || hay.includes('latanoprost') || hay.includes('timolol') || hay.includes('prednisolone') || hay.includes('ointment') || med.category_domain === 'OPTICAL_CONTACT') {
    if (hay.includes('moxifloxacin') || hay.includes('erythromycin')) return 'EYE_CARE';
    return 'EYE_CARE';
  }
  if (hay.includes('antibiotic') || hay.includes('amoxicillin') || hay.includes('ciprofloxacin')) {
    return 'ANTIBIOTICS';
  }
  if (hay.includes('analgesic') || hay.includes('paracetamol') || hay.includes('panadol') || hay.includes('aspirin')) {
    return 'ANALGESICS';
  }
  if (hay.includes('vitamin') || hay.includes('lutein') || hay.includes('ocuvite') || hay.includes('ascorbic')) {
    return 'VITAMINS';
  }
  return 'OTHERS';
}

function TelebirrEmblem() {
  return (
    <svg viewBox="0 0 28 28" className="w-6 h-6" aria-hidden="true">
      <circle cx="14" cy="14" r="12" fill="#EFF6FF" />
      <path d="M14 4 L15.5 9.5 L14 11 L12.5 9.5 Z" fill="#F59E0B" />
      <path d="M23 11 L17.5 13 L16 11.5 L17.5 9.5 Z" fill="#0EA5E9" />
      <path d="M20 22 L15.5 17.5 L16 15.5 L18.5 16 Z" fill="#F59E0B" />
      <path d="M8 22 L12 17.5 L11.5 15.5 L9.5 16 Z" fill="#0EA5E9" />
      <path d="M5 11 L10.5 13 L12 11.5 L10.5 9.5 Z" fill="#2563EB" />
      <circle cx="14" cy="14" r="3.5" fill="#0284C7" />
    </svg>
  );
}

export function PharmacyPage() {
  const { user, orgSummary } = useAuth();
  const qc = useQueryClient();
  const medSearchRef = useRef<HTMLInputElement>(null);

  const currency = orgSummary?.organization?.currency || 'USD';
  const phmWarehouses = useMemo(() => {
    const all = orgSummary?.warehouses || [];
    const phm = all.filter((w) => w.warehouse_type === 'PHARMACY');
    return phm.length > 0 ? phm : all;
  }, [orgSummary]);
  const [selectedWhId, setSelectedWhId] = useState('');
  const activeWhId = selectedWhId || phmWarehouses[0]?.id || '';
  const activeWh = phmWarehouses.find((w) => w.id === activeWhId) || phmWarehouses[0];

  const [viewMode, setViewMode] = useState<PageViewMode>('POS');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintableDocumentData | null>(null);
  const [lastReceiptDoc, setLastReceiptDoc] = useState<PrintableDocumentData | null>(null);

  // Patient Identification & Modals
  const [patientQuery, setPatientQuery] = useState('');
  const [selectedPatient, setSelectedPatient] = useState<PatientRecord | null>(null);
  const [isWalkIn, setIsWalkIn] = useState(false);
  const [walkInName, setWalkInName] = useState('Walk-In Customer');
  const [visitType, setVisitType] = useState<'OUTPATIENT' | 'INPATIENT'>('OUTPATIENT');
  const [showPatientModal, setShowPatientModal] = useState(false);
  const [showNewPatient, setShowNewPatient] = useState(false);
  const [newPatForm, setNewPatForm] = useState({
    fullName: '',
    phone: '',
    allergies: 'None reported',
    insuranceProvider: '',
    creditAuthorized: false,
    creditLimit: 250,
  });

  // Prescription Validation & Creation Modal
  const [selectedRxId, setSelectedRxId] = useState<string | null>(null);
  const [showRxModal, setShowRxModal] = useState(false);
  const [showCreateRx, setShowCreateRx] = useState(false);
  const [newRxForm, setNewRxForm] = useState({
    prescriberName: 'Dr. Clara Mensah, MD',
    prescriberLicense: 'MD-OPH-4410',
    productId: '',
    eyeDesignation: 'OU' as 'OD' | 'OS' | 'OU' | 'N/A',
    dosageInstructions: 'Instill 1 drop twice daily (BID)',
    qtyPrescribed: 1,
    notes: '',
  });

  // Medicine Search, Category & Batch Inspector
  const [medQuery, setMedQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<PosCategoryKey>('ALL');
  const [inspectMedId, setInspectMedId] = useState<string | null>(null);

  // Dispensing Cart & FEFO Reservations
  const [cart, setCart] = useState<CartLine[]>([]);

  // Payment & Checkout
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [taxRate, setTaxRate] = useState<number>(0);
  const [paymentTile, setPaymentTile] = useState<PaymentTileKey>('CASH');
  const [paymentRef, setPaymentRef] = useState('');
  const [creditAuthBy, setCreditAuthBy] = useState('');
  const [amountTendered, setAmountTendered] = useState<string>('');
  const [counselingNotes, setCounselingNotes] = useState('');

  const paymentMethod: PaymentMethod = paymentTile === 'TELEBIRR' ? 'MOBILE' : paymentTile;

  const overview = useQuery({
    queryKey: ['pharmacy-overview', activeWhId],
    queryFn: () => apiRequest<PharmacyOverview>(`/api/pharmacy/overview${activeWhId ? `?warehouseId=${activeWhId}` : ''}`),
    enabled: Boolean(activeWhId),
  });

  const patientsQuery = useQuery({
    queryKey: ['pharmacy-patients', patientQuery],
    queryFn: () => apiRequest<{ patients: PatientRecord[] }>(`/api/pharmacy/patients?q=${encodeURIComponent(patientQuery)}`),
  });

  const prescriptionsQuery = useQuery({
    queryKey: ['pharmacy-prescriptions', selectedPatient?.id || 'ALL'],
    queryFn: () =>
      apiRequest<{ prescriptions: PrescriptionRecord[] }>(
        `/api/pharmacy/prescriptions${selectedPatient ? `?patientId=${selectedPatient.id}` : ''}`,
      ),
  });

  const medicinesQuery = useQuery({
    queryKey: ['pharmacy-medicines', activeWhId, medQuery],
    queryFn: () =>
      apiRequest<{ medicines: MedicineRecord[] }>(
        `/api/pharmacy/medicines?warehouseId=${activeWhId}&q=${encodeURIComponent(medQuery)}`,
      ),
    enabled: Boolean(activeWhId),
  });

  const patientHistoryQuery = useQuery({
    queryKey: ['pharmacy-patient-history', selectedPatient?.id],
    queryFn: () => apiRequest<PatientHistoryResponse>(`/api/pharmacy/patients/${selectedPatient!.id}/history`),
    enabled: Boolean(selectedPatient?.id),
  });

  const selectedRx = useMemo(
    () => prescriptionsQuery.data?.prescriptions.find((r) => r.id === selectedRxId) || null,
    [prescriptionsQuery.data, selectedRxId],
  );

  const inspectedMed = useMemo(
    () => medicinesQuery.data?.medicines.find((m) => m.id === inspectMedId) || null,
    [medicinesQuery.data, inspectMedId],
  );

  const filteredMedicines = useMemo(() => {
    const meds = medicinesQuery.data?.medicines || [];
    if (activeCategory === 'ALL') return meds;
    return meds.filter((m) => classifyMedicine(m) === activeCategory);
  }, [medicinesQuery.data, activeCategory]);

  // Auto-select first patient if none selected and not walk-in
  useEffect(() => {
    if (!selectedPatient && !isWalkIn && patientsQuery.data?.patients.length) {
      setSelectedPatient(patientsQuery.data.patients[0]);
    }
  }, [patientsQuery.data, selectedPatient, isWalkIn]);

  // Default product selection for New Rx modal
  useEffect(() => {
    if (!newRxForm.productId && medicinesQuery.data?.medicines.length) {
      setNewRxForm((prev) => ({ ...prev, productId: medicinesQuery.data!.medicines[0].id }));
    }
  }, [medicinesQuery.data, newRxForm.productId]);

  const subtotalAmount = useMemo(
    () => Number(cart.reduce((s, item) => s + item.qty * item.unitPrice, 0).toFixed(2)),
    [cart],
  );

  const discountAmount = useMemo(
    () => Number((subtotalAmount * (discountPercent / 100)).toFixed(2)),
    [subtotalAmount, discountPercent],
  );

  const netSubtotal = useMemo(
    () => Math.max(0, Number((subtotalAmount - discountAmount).toFixed(2))),
    [subtotalAmount, discountAmount],
  );

  const taxAmount = useMemo(
    () => Number((netSubtotal * (taxRate / 100)).toFixed(2)),
    [netSubtotal, taxRate],
  );

  const netTotal = useMemo(
    () => Number((netSubtotal + taxAmount).toFixed(2)),
    [netSubtotal, taxAmount],
  );

  const changeDue = useMemo(() => {
    if (paymentMethod !== 'CASH') return 0;
    const tendered = Number(amountTendered || 0);
    return tendered > netTotal ? Number((tendered - netTotal).toFixed(2)) : 0;
  }, [paymentMethod, amountTendered, netTotal]);

  const registerPatient = useMutation({
    mutationFn: () =>
      apiRequest<{ patient: PatientRecord }>('/api/pharmacy/patients', {
        method: 'POST',
        body: {
          branchId: activeWh?.branch_id || orgSummary?.branches[0]?.id,
          fullName: newPatForm.fullName,
          phone: newPatForm.phone,
          allergies: newPatForm.allergies,
          insuranceProvider: newPatForm.insuranceProvider || undefined,
          creditAuthorized: newPatForm.creditAuthorized,
          creditLimit: newPatForm.creditAuthorized ? Number(newPatForm.creditLimit) : 0,
        },
      }),
    onSuccess: (res) => {
      setSelectedPatient(res.patient);
      setIsWalkIn(false);
      setShowNewPatient(false);
      setShowPatientModal(false);
      setNewPatForm({ fullName: '', phone: '', allergies: 'None reported', insuranceProvider: '', creditAuthorized: false, creditLimit: 250 });
      setBanner({ type: 'ok', text: `Patient ${res.patient.full_name} registered (${res.patient.mrn} · Card ${res.patient.card_barcode}).` });
      void qc.invalidateQueries({ queryKey: ['pharmacy-patients'] });
    },
    onError: (e: Error) => setBanner({ type: 'err', text: e.message }),
  });

  const createRxMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ id: string; rxNumber: string }>('/api/pharmacy/prescriptions', {
        method: 'POST',
        body: {
          branchId: activeWh?.branch_id || orgSummary?.branches[0]?.id,
          patientId: !isWalkIn && selectedPatient ? selectedPatient.id : undefined,
          patientName: !isWalkIn && selectedPatient ? selectedPatient.full_name : walkInName || 'Walk-In Customer',
          patientMrn: !isWalkIn && selectedPatient ? selectedPatient.mrn : undefined,
          visitType,
          prescriberName: newRxForm.prescriberName,
          prescriberLicense: newRxForm.prescriberLicense,
          notes: newRxForm.notes || undefined,
          items: [
            {
              productId: newRxForm.productId,
              eyeDesignation: newRxForm.eyeDesignation,
              dosageInstructions: newRxForm.dosageInstructions,
              qtyPrescribed: Number(newRxForm.qtyPrescribed) || 1,
            },
          ],
        },
      }),
    onSuccess: (res) => {
      setShowCreateRx(false);
      setBanner({ type: 'ok', text: `Prescription ${res.rxNumber} created. Validate prescriber to load into Current Sale.` });
      void qc.invalidateQueries({ queryKey: ['pharmacy-prescriptions'] });
    },
    onError: (e: Error) => setBanner({ type: 'err', text: e.message }),
  });

  const validateRx = useMutation({
    mutationFn: (rxId: string) =>
      apiRequest<{ id: string; status: string; validatedBy: string }>(`/api/pharmacy/prescriptions/${rxId}/validate`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (res, rxId) => {
      setBanner({ type: 'ok', text: `Prescription validated by ${res.validatedBy}. Ready to load into Current Sale.` });
      setSelectedRxId(rxId);
      void qc.invalidateQueries({ queryKey: ['pharmacy-prescriptions'] });
    },
    onError: (e: Error) => setBanner({ type: 'err', text: e.message }),
  });

  const reserveLineMutation = useMutation({
    mutationFn: async (line: CartLine) => {
      const res = await apiRequest<{ reservations: CartReservation[] }>('/api/pharmacy/reservations', {
        method: 'POST',
        body: {
          warehouseId: activeWhId,
          productId: line.productId,
          qty: line.qty,
          patientId: selectedPatient?.id,
          prescriptionId: selectedRxId || undefined,
        },
      });
      return { lineKey: line.key, reservations: res.reservations };
    },
    onSuccess: ({ lineKey, reservations }) => {
      setCart((prev) =>
        prev.map((l) => (l.key === lineKey ? { ...l, reservations: [...l.reservations, ...reservations] } : l)),
      );
      setBanner({
        type: 'ok',
        text: `FEFO Batch reserved: ${reservations.map((r) => `${r.batchNumber} (×${r.qty}, exp ${r.expiryDate?.slice(0, 10) || 'N/A'})`).join(', ')}`,
      });
      void qc.invalidateQueries({ queryKey: ['pharmacy-medicines'] });
    },
    onError: (e: Error) => setBanner({ type: 'err', text: e.message }),
  });

  const releaseLineReservation = useMutation({
    mutationFn: async ({ lineKey, reservationId }: { lineKey: string; reservationId: string }) => {
      await apiRequest(`/api/pharmacy/reservations/${reservationId}`, { method: 'DELETE' });
      return { lineKey, reservationId };
    },
    onSuccess: ({ lineKey, reservationId }) => {
      setCart((prev) =>
        prev.map((l) =>
          l.key === lineKey ? { ...l, reservations: l.reservations.filter((r) => r.id !== reservationId) } : l,
        ),
      );
      void qc.invalidateQueries({ queryKey: ['pharmacy-medicines'] });
    },
    onError: (e: Error) => setBanner({ type: 'err', text: e.message }),
  });

  async function clearCartAndReservations() {
    const allReservationIds = cart.flatMap((l) => l.reservations.map((r) => r.id));
    setCart([]);
    setSelectedRxId(null);
    setDiscountPercent(0);
    setTaxRate(0);
    setAmountTendered('');
    if (allReservationIds.length > 0) {
      await Promise.allSettled(
        allReservationIds.map((id) => apiRequest(`/api/pharmacy/reservations/${id}`, { method: 'DELETE' })),
      );
      void qc.invalidateQueries({ queryKey: ['pharmacy-medicines'] });
    }
  }

  const checkoutMutation = useMutation({
    mutationFn: () => {
      const effectivePatientName = isWalkIn
        ? walkInName.trim() || 'Walk-In Customer'
        : selectedPatient?.full_name || 'Walk-In Customer';
      const effectiveRef =
        paymentRef.trim() || (paymentTile === 'TELEBIRR' ? 'Telebirr Mobile Wallet' : undefined);
      return apiRequest<{
        id: string;
        saleNumber: string;
        subtotalAmount: number;
        discountPercent: number;
        discountAmount: number;
        taxRate: number;
        taxAmount: number;
        totalAmount: number;
        changeDue: number;
        dispensedByName: string;
        allocatedBatches: Array<{ productId: string; batchNumber: string; expiryDate: string | null; qty: number }>;
      }>('/api/pharmacy/sales', {
        method: 'POST',
        body: {
          warehouseId: activeWhId,
          patientId: !isWalkIn && selectedPatient ? selectedPatient.id : undefined,
          isWalkIn: isWalkIn || !selectedPatient,
          patientName: effectivePatientName,
          patientMrn: !isWalkIn && selectedPatient ? selectedPatient.mrn : undefined,
          prescriptionId: selectedRxId || undefined,
          visitType,
          prescriberName: selectedRx?.prescriber_name,
          paymentMethod,
          paymentReference: effectiveRef,
          creditAuthorizedBy: paymentMethod === 'CREDIT' ? creditAuthBy.trim() : undefined,
          amountTendered: paymentMethod === 'CASH' && amountTendered ? Number(amountTendered) : undefined,
          discountPercent,
          taxRate,
          counselingNotes: counselingNotes.trim() || undefined,
          items: cart.map((l) => ({
            productId: l.productId,
            qty: l.qty,
            prescriptionItemId: l.prescriptionItemId,
            eyeDesignation: l.eyeDesignation,
            dosageInstructions: l.dosageInstructions || undefined,
            reservationIds: l.reservations.map((r) => r.id),
          })),
        },
      });
    },
    onSuccess: (res) => {
      const snapshotCart = [...cart];
      const patLabel = isWalkIn || !selectedPatient
        ? `${walkInName || 'Walk-In Customer'} (WALK-IN)`
        : `${selectedPatient.full_name} (${visitType}${selectedPatient.mrn ? ` · ${selectedPatient.mrn}` : ''})`;
      const methodLabel = paymentTile === 'TELEBIRR' ? 'TELEBIRR' : paymentMethod;

      setBanner({
        type: 'ok',
        text: `Dispensed ${res.saleNumber} (${currency} ${res.totalAmount.toFixed(2)}) via FEFO: ${res.allocatedBatches.map((b) => `${b.batchNumber} ×${b.qty}`).join(', ')}`,
      });

      const doc: PrintableDocumentData = {
        docType: 'PHARMACY DISPENSING RECEIPT',
        docNumber: res.saleNumber,
        date: new Date().toISOString(),
        branchName: activeWh?.name || 'Ophthalmic Pharmacy',
        partyLabel: 'Patient Details',
        partyValue: patLabel,
        notes: counselingNotes || 'Administer ophthalmic drops as directed; wash hands before instillation.',
        supportsThermal: true,
        initialFormat: 'THERMAL',
        preparedBy: res.dispensedByName,
        approvedBy: selectedRx?.prescriber_name || 'OTC / Pharmacist Review',
        metaLines: [
          { label: 'Pharmacist', value: res.dispensedByName },
          ...(selectedRx ? [{ label: 'Rx / Prescriber', value: `${selectedRx.rx_number} (${selectedRx.prescriber_name})` }] : []),
          { label: 'Payment', value: `${methodLabel}${paymentRef ? ` (${paymentRef})` : ''}` },
          ...(res.discountAmount > 0 ? [{ label: 'Discount', value: `${res.discountPercent}% (-${currency} ${res.discountAmount.toFixed(2)})` }] : []),
          ...(res.taxAmount > 0 ? [{ label: `Tax (${res.taxRate}%)`, value: `${currency} ${res.taxAmount.toFixed(2)}` }] : []),
          ...(paymentMethod === 'CASH' && res.changeDue > 0 ? [{ label: 'Change Due', value: `${currency} ${res.changeDue.toFixed(2)}` }] : []),
          ...(paymentMethod === 'CREDIT' && creditAuthBy ? [{ label: 'Credit Auth', value: creditAuthBy }] : []),
        ],
        columns: ['Medication', 'Eye / Dosage', 'Batch(es)', 'Qty', 'Total'],
        rows: snapshotCart.map((line) => {
          const lineBatches = res.allocatedBatches
            .filter((b) => b.productId === line.productId)
            .map((b) => `${b.batchNumber}(${b.qty}${b.expiryDate ? `, ${b.expiryDate.slice(0, 7)}` : ''})`)
            .join(', ');
          return [
            line.name,
            `${line.eyeDesignation}${line.dosageInstructions ? ` · ${line.dosageInstructions}` : ''}`,
            lineBatches || 'FEFO',
            line.qty,
            `${currency} ${(line.qty * line.unitPrice).toFixed(2)}`,
          ];
        }),
        totalLabel: `Total Paid (${methodLabel})`,
        totalValue: `${currency} ${res.totalAmount.toFixed(2)}`,
      };
      setLastReceiptDoc(doc);
      setPrintDoc(doc);

      setCart([]);
      setSelectedRxId(null);
      setDiscountPercent(0);
      setTaxRate(0);
      setPaymentRef('');
      setCreditAuthBy('');
      setAmountTendered('');
      setCounselingNotes('');

      void qc.invalidateQueries({ queryKey: ['pharmacy-overview'] });
      void qc.invalidateQueries({ queryKey: ['pharmacy-medicines'] });
      void qc.invalidateQueries({ queryKey: ['pharmacy-prescriptions'] });
      void qc.invalidateQueries({ queryKey: ['pharmacy-patients'] });
      void qc.invalidateQueries({ queryKey: ['pharmacy-patient-history'] });
    },
    onError: (e: Error) => setBanner({ type: 'err', text: e.message }),
  });

  const refundSale = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/pharmacy/sales/${id}/return`, { method: 'POST', body: {} }),
    onSuccess: () => {
      setBanner({ type: 'ok', text: 'Pharmacy sale refunded; stock, cashbook, Rx qty, and GL reversed.' });
      void qc.invalidateQueries({ queryKey: ['pharmacy-overview'] });
      void qc.invalidateQueries({ queryKey: ['pharmacy-medicines'] });
      void qc.invalidateQueries({ queryKey: ['pharmacy-prescriptions'] });
      void qc.invalidateQueries({ queryKey: ['pharmacy-patient-history'] });
    },
    onError: (e: Error) => setBanner({ type: 'err', text: e.message }),
  });

  function addMedicineToCart(med: MedicineRecord, custom?: Partial<CartLine>) {
    if (med.qty_available <= 0) {
      setBanner({ type: 'err', text: `No eligible non-expired stock available for ${med.name} in ${activeWh?.name}.` });
      return;
    }
    setCart((prev) => {
      const existingIdx = prev.findIndex(
        (l) => l.productId === med.id && l.prescriptionItemId === custom?.prescriptionItemId,
      );
      if (existingIdx >= 0 && !custom?.prescriptionItemId) {
        return prev.map((l, idx) =>
          idx === existingIdx
            ? {
                ...l,
                qty: Math.min(med.qty_available + l.reservations.reduce((s, r) => s + r.qty, 0), l.qty + 1),
              }
            : l,
        );
      }
      if (existingIdx >= 0) return prev;
      return [
        ...prev,
        {
          key: `${med.id}_${custom?.prescriptionItemId || Date.now()}`,
          productId: med.id,
          name: med.name,
          sku: med.sku,
          unitPrice: med.selling_price,
          qty: custom?.qty ?? 1,
          eyeDesignation: custom?.eyeDesignation ?? 'OU',
          dosageInstructions: custom?.dosageInstructions ?? 'Use as directed by physician',
          prescriptionItemId: custom?.prescriptionItemId,
          reservations: [],
        },
      ];
    });
  }

  function removeCartLine(line: CartLine) {
    const resIds = line.reservations.map((r) => r.id);
    setCart((prev) => prev.filter((x) => x.key !== line.key));
    resIds.forEach((rid) => {
      void releaseLineReservation.mutateAsync({ lineKey: line.key, reservationId: rid });
    });
  }

  function decrementOrRemoveLine(line: CartLine) {
    if (line.qty <= 1) {
      removeCartLine(line);
    } else {
      setCart((prev) => prev.map((x) => (x.key === line.key ? { ...x, qty: Math.max(1, x.qty - 1) } : x)));
    }
  }

  function incrementLine(line: CartLine) {
    const med = medicinesQuery.data?.medicines.find((m) => m.id === line.productId);
    const maxAvail = med ? med.qty_available + line.reservations.reduce((s, r) => s + r.qty, 0) : 999;
    setCart((prev) => prev.map((x) => (x.key === line.key ? { ...x, qty: Math.min(maxAvail, x.qty + 1) } : x)));
  }

  function loadPrescriptionToCart(rx: PrescriptionRecord) {
    if (rx.status === 'PENDING' && !rx.prescriber_verified) {
      setBanner({ type: 'err', text: `Validate prescription ${rx.rx_number} first before loading into Current Sale.` });
      return;
    }
    const meds = medicinesQuery.data?.medicines || [];
    const nextCart: CartLine[] = [];
    for (const item of rx.items) {
      const remaining = Math.max(0, item.qty_prescribed - item.qty_dispensed);
      if (remaining <= 0) continue;
      const med = meds.find((m) => m.id === item.product_id);
      nextCart.push({
        key: `${item.product_id}_${item.id}`,
        productId: item.product_id,
        name: item.product_name,
        sku: item.sku,
        unitPrice: med?.selling_price ?? item.selling_price,
        qty: remaining,
        eyeDesignation: item.eye_designation,
        dosageInstructions: item.dosage_instructions,
        prescriptionItemId: item.id,
        reservations: [],
      });
    }
    if (nextCart.length === 0) {
      setBanner({ type: 'err', text: `All items on ${rx.rx_number} have already been dispensed.` });
      return;
    }
    setSelectedRxId(rx.id);
    setVisitType(rx.visit_type);
    setCart(nextCart);
    setShowRxModal(false);
    setBanner({ type: 'ok', text: `Loaded ${nextCart.length} prescribed item(s) from ${rx.rx_number} (${rx.prescriber_name}).` });
  }

  function handlePatientCardEnter(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    const term = patientQuery.trim().toUpperCase();
    if (!term) return;
    const exact = patientsQuery.data?.patients.find(
      (p) => p.card_barcode?.toUpperCase() === term || p.mrn.toUpperCase() === term,
    );
    if (exact) {
      setSelectedPatient(exact);
      setIsWalkIn(false);
      setShowPatientModal(false);
      setBanner({ type: 'ok', text: `Patient card verified: ${exact.full_name} (${exact.mrn})` });
    }
  }

  function triggerBarcodeScan() {
    const term = medQuery.trim().toUpperCase();
    if (!term) {
      medSearchRef.current?.focus();
      setBanner({ type: 'ok', text: 'Scanner ready — enter or scan medicine barcode, SKU, or batch number.' });
      return;
    }
    const exact = medicinesQuery.data?.medicines.find(
      (m) =>
        m.barcode?.toUpperCase() === term ||
        m.sku.toUpperCase() === term ||
        m.batches.some((b) => b.batchNumber.toUpperCase() === term && !b.isExpired),
    );
    if (exact) {
      addMedicineToCart(exact);
      setMedQuery('');
      setBanner({ type: 'ok', text: `Scanned ${exact.name} (${exact.barcode || exact.sku}) into Current Sale.` });
    } else {
      setBanner({ type: 'err', text: `No active medicine matched barcode/batch "${medQuery.trim()}".` });
    }
  }

  function openSaleReceipt(s: PharmacyOverview['sales'][number], initialFormat: 'A4' | 'THERMAL') {
    const lines = (overview.data?.saleItems || []).filter((i) => i.sale_id === s.id);
    setPrintDoc({
      docType: 'PHARMACY DISPENSING RECEIPT',
      docNumber: s.sale_number,
      date: s.created_at,
      branchName: `${s.branch_name} — ${s.warehouse_name}`,
      partyLabel: 'Patient Details',
      partyValue: `${s.patient_name} (${s.is_walk_in ? 'WALK-IN' : s.visit_type}${s.patient_mrn ? ` · ${s.patient_mrn}` : ''})`,
      notes: s.counseling_notes || 'Follow prescribed ophthalmic drop schedule.',
      supportsThermal: true,
      initialFormat,
      preparedBy: s.pharmacist_name || 'Ophthalmic Pharmacist',
      approvedBy: s.prescriber_name || 'OTC / Pharmacist Review',
      metaLines: [
        { label: 'Pharmacist', value: s.pharmacist_name || 'Pharmacist' },
        ...(s.prescriber_name ? [{ label: 'Prescriber', value: s.prescriber_name }] : []),
        { label: 'Tender', value: `${s.payment_method}${s.payment_reference ? ` · ${s.payment_reference}` : ''}` },
        ...(s.discount_amount && s.discount_amount > 0
          ? [{ label: 'Discount', value: `${s.discount_percent || 0}% (-${currency} ${s.discount_amount.toFixed(2)})` }]
          : []),
        ...(s.tax_amount && s.tax_amount > 0
          ? [{ label: `Tax (${s.tax_rate || 0}%)`, value: `${currency} ${s.tax_amount.toFixed(2)}` }]
          : []),
        ...(s.credit_authorized_by ? [{ label: 'Credit Auth', value: s.credit_authorized_by }] : []),
        ...(s.change_due > 0 ? [{ label: 'Change Due', value: `${currency} ${s.change_due.toFixed(2)}` }] : []),
      ],
      columns: ['Medication', 'Eye / Dosage', 'Batch / Expiry', 'Qty', 'Total'],
      rows: lines.map((l) => [
        l.product_name,
        `${l.eye_designation || 'N/A'}${l.dosage_instructions ? ` · ${l.dosage_instructions}` : ''}`,
        `${l.batch_number || '—'}${l.expiry_date ? ` (exp ${l.expiry_date.slice(0, 7)})` : ''}`,
        l.qty,
        `${currency} ${l.line_total.toFixed(2)}`,
      ]),
      totalLabel: `Paid (${s.payment_method})`,
      totalValue: `${currency} ${s.total_amount.toFixed(2)}`,
    });
  }

  function handlePrintReceiptShortcut() {
    if (lastReceiptDoc) {
      setPrintDoc(lastReceiptDoc);
      return;
    }
    if (cart.length > 0) {
      const patLabel = isWalkIn || !selectedPatient
        ? `${walkInName || 'Walk-In Customer'} (WALK-IN)`
        : `${selectedPatient.full_name} (${visitType}${selectedPatient.mrn ? ` · ${selectedPatient.mrn}` : ''})`;
      setPrintDoc({
        docType: 'PHARMACY PROFORMA RECEIPT',
        docNumber: draftOrderLabel,
        date: new Date().toISOString(),
        branchName: activeWh?.name || 'Ophthalmic Pharmacy',
        partyLabel: 'Patient Details',
        partyValue: patLabel,
        notes: counselingNotes || 'Draft dispensing preview — finalize sale to allocate FEFO batches.',
        supportsThermal: true,
        initialFormat: 'THERMAL',
        preparedBy: user?.fullName || 'Ophthalmic Pharmacist',
        approvedBy: selectedRx?.prescriber_name || 'Pending Sale Completion',
        metaLines: [
          { label: 'Payment', value: paymentTile },
          ...(discountAmount > 0 ? [{ label: 'Discount', value: `${discountPercent}% (-${currency} ${discountAmount.toFixed(2)})` }] : []),
          ...(taxAmount > 0 ? [{ label: `Tax (${taxRate}%)`, value: `${currency} ${taxAmount.toFixed(2)}` }] : []),
        ],
        columns: ['Medication', 'Eye / Dosage', 'FEFO Hold', 'Qty', 'Total'],
        rows: cart.map((line) => [
          line.name,
          `${line.eyeDesignation} · ${line.dosageInstructions}`,
          line.reservations.map((r) => `${r.batchNumber}(${r.qty})`).join(', ') || 'Auto FEFO',
          line.qty,
          `${currency} ${(line.qty * line.unitPrice).toFixed(2)}`,
        ]),
        totalLabel: 'Estimated Total',
        totalValue: `${currency} ${netTotal.toFixed(2)}`,
      });
      return;
    }
    if (overview.data?.sales?.[0]) {
      openSaleReceipt(overview.data.sales[0], 'THERMAL');
    } else {
      setBanner({ type: 'err', text: 'Add items to Current Sale or complete a transaction first to print a receipt.' });
    }
  }

  const actionableRxCount = useMemo(
    () =>
      (prescriptionsQuery.data?.prescriptions || []).filter((r) =>
        ['PENDING', 'VALIDATED', 'PARTIALLY_DISPENSED'].includes(r.status),
      ).length,
    [prescriptionsQuery.data],
  );

  // Keyboard Shortcuts F1 - F7 matching toolbar & buttons
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewMode !== 'POS') return;
      if (e.key === 'F1') {
        e.preventDefault();
        triggerBarcodeScan();
      } else if (e.key === 'F2') {
        e.preventDefault();
        medSearchRef.current?.focus();
      } else if (e.key === 'F3') {
        e.preventDefault();
        setShowPatientModal(true);
      } else if (e.key === 'F4') {
        e.preventDefault();
        setShowCreateRx(true);
        setShowRxModal(true);
      } else if (e.key === 'F5') {
        e.preventDefault();
        void clearCartAndReservations();
      } else if (e.key === 'F6') {
        e.preventDefault();
        handlePrintReceiptShortcut();
      } else if (e.key === 'F7') {
        e.preventDefault();
        if (cart.length > 0 && !checkoutMutation.isPending && (isWalkIn || selectedPatient)) {
          checkoutMutation.mutate();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const creditRemaining = selectedPatient
    ? Math.max(0, selectedPatient.credit_limit - selectedPatient.credit_balance)
    : 0;

  const latestSaleNum = overview.data?.sales?.[0]?.sale_number;
  const draftOrderLabel = selectedRx
    ? selectedRx.rx_number
    : latestSaleNum
    ? latestSaleNum.replace(/^PHM-/, 'F')
    : 'F021266';

  const nowDateLabel = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const nowTimeLabel = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  const canCompleteSale =
    cart.length > 0 &&
    !checkoutMutation.isPending &&
    (isWalkIn || Boolean(selectedPatient)) &&
    !(paymentMethod === 'CREDIT' && !creditAuthBy.trim());

  return (
    <div className="bg-[#F4F6FA] -m-4 lg:-m-6 p-3 sm:p-4 lg:p-5 min-h-[calc(100vh-3.5rem)] space-y-3">
      {/* 1. TOP HEADER BAR */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
            <Pill className="w-6 h-6 text-[#C8102E] -rotate-45" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-extrabold text-[#0F2764] tracking-tight truncate">
              Pharmacy Point of Sale (POS)
            </h1>
            <p className="text-xs font-semibold text-[#1E3A8A]/80 truncate">
              Fast &bull; Accurate &bull; Reliable
            </p>
          </div>
        </div>

        {/* Module Navigation + Warehouse + Date/Time + Rx Alerts */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
            {[
              { id: 'POS' as const, label: 'POS Terminal', icon: Pill },
              { id: 'RECEIPTS' as const, label: 'Receipts', icon: FileText },
              { id: 'CASHBOOK' as const, label: 'Cashbook', icon: Wallet },
              { id: 'MED_HISTORY' as const, label: 'Med History', icon: History },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewMode(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                    active ? 'bg-[#C8102E] text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <select
            value={activeWhId}
            onChange={(e) => {
              setSelectedWhId(e.target.value);
              void clearCartAndReservations();
            }}
            aria-label="Pharmacy Warehouse"
            className="h-9 text-xs border border-slate-200 rounded-lg px-2.5 bg-white font-semibold text-[#0F2764] focus:outline-none focus:border-[#C8102E]"
          >
            {phmWarehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>

          <div className="hidden xl:flex items-center gap-2 text-xs font-semibold text-[#0F2764]">
            <span className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-slate-200 bg-white whitespace-nowrap">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              {nowDateLabel}
            </span>
            <span className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-slate-200 bg-white font-mono tabular-nums whitespace-nowrap">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              {nowTimeLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowCreateRx(false);
              setShowRxModal(true);
            }}
            title="Pending Prescriptions & Clinical Alerts"
            aria-label="Open pending prescriptions"
            className="relative w-9 h-9 rounded-full bg-[#EEF2F9] hover:bg-slate-200 text-[#0F2764] flex items-center justify-center transition-colors shrink-0"
          >
            <Bell className="w-4 h-4" />
            {actionableRxCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#C8102E] text-white text-[10px] font-bold flex items-center justify-center">
                {actionableRxCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 2. ACTION TOOLBAR STRIP (5 prominent F1-F5 shortcut buttons matching reference) */}
      {viewMode === 'POS' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          <button
            type="button"
            onClick={triggerBarcodeScan}
            className="bg-[#C8102E] hover:bg-[#A60D26] text-white rounded-xl px-4 py-2.5 flex items-center justify-center gap-2.5 shadow-2xs transition-colors"
          >
            <Barcode className="w-5 h-5 shrink-0" />
            <div className="text-left leading-tight">
              <div className="text-xs font-extrabold whitespace-nowrap">Scan Barcode</div>
              <div className="text-[11px] font-semibold text-white/90">Barcode (F1)</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => medSearchRef.current?.focus()}
            className="bg-[#EBF0F9] hover:bg-[#DFE7F5] text-[#0F2764] border border-slate-200/80 rounded-xl px-4 py-2.5 flex items-center justify-center gap-2.5 transition-colors"
          >
            <Search className="w-4 h-4 text-[#0F2764] shrink-0" />
            <div className="text-left leading-tight">
              <div className="text-xs font-bold whitespace-nowrap">Search Item</div>
              <div className="text-[11px] font-semibold text-slate-600">(F2)</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setShowPatientModal(true)}
            className="bg-[#EBF0F9] hover:bg-[#DFE7F5] text-[#0F2764] border border-slate-200/80 rounded-xl px-4 py-2.5 flex items-center justify-center gap-2.5 transition-colors"
          >
            <User className="w-4 h-4 text-[#1D4ED8] shrink-0" />
            <div className="text-left leading-tight">
              <div className="text-xs font-bold whitespace-nowrap">Select Patient</div>
              <div className="text-[11px] font-semibold text-slate-600">(F3)</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowCreateRx(true);
              setShowRxModal(true);
            }}
            className={`border rounded-xl px-4 py-2.5 flex items-center justify-center gap-2.5 transition-colors ${
              selectedRx
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-[#EBF0F9] hover:bg-[#DFE7F5] text-[#0F2764] border-slate-200/80'
            }`}
          >
            <ClipboardCheck className="w-4 h-4 text-[#1D4ED8] shrink-0" />
            <div className="text-left leading-tight min-w-0">
              <div className="text-xs font-bold whitespace-nowrap truncate">
                {selectedRx ? `Rx: ${selectedRx.rx_number}` : 'New Prescription'}
              </div>
              <div className="text-[11px] font-semibold text-slate-600">
                {selectedRx ? `${actionableRxCount} open` : '(F4)'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => void clearCartAndReservations()}
            className="col-span-2 sm:col-span-1 bg-[#0F2764] hover:bg-[#0A1C4A] text-white rounded-xl px-4 py-2.5 flex items-center justify-center gap-2.5 shadow-2xs transition-colors"
          >
            <FilePlus2 className="w-5 h-5 shrink-0" />
            <div className="text-left leading-tight">
              <div className="text-xs font-extrabold whitespace-nowrap">New Sale</div>
              <div className="text-[11px] font-semibold text-white/85">(F5)</div>
            </div>
          </button>
        </div>
      )}

      {banner && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-medium border flex items-center justify-between gap-2 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="p-0.5 hover:opacity-75" aria-label="Dismiss message">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {viewMode === 'POS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
          {/* LEFT PANEL: Search + 6 Category Tabs + 5-Column Medicine Grid + Patient Info & Payment Cards */}
          <div className="lg:col-span-7 space-y-3">
            {/* Search Bar */}
            <div className="relative">
              <Search className="w-4 h-4 text-[#0F2764] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={medSearchRef}
                type="text"
                value={medQuery}
                onChange={(e) => setMedQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') triggerBarcodeScan();
                }}
                placeholder="Search medicine by name, generic or barcode..."
                className="w-full h-10 bg-white border border-slate-200 rounded-xl pl-10 pr-9 text-sm text-slate-900 placeholder:text-slate-400 shadow-2xs focus:outline-none focus:border-[#C8102E]"
              />
              {medQuery && (
                <button
                  type="button"
                  onClick={() => setMedQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Category Tabs (6 clean horizontal tabs matching reference) */}
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {POS_CATEGORIES.map((cat) => {
                const active = activeCategory === cat.key;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setActiveCategory(cat.key)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap border transition-colors shrink-0 ${
                      active
                        ? 'bg-[#C8102E] text-white border-[#C8102E] shadow-2xs'
                        : 'bg-[#EBF0F9] text-[#0F2764] border-slate-200/80 hover:bg-[#DFE7F5]'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            {/* 5-Column Medicine Card Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5">
              {filteredMedicines.map((med) => {
                const cartMatch = cart.find((c) => c.productId === med.id);
                const isSelected = Boolean(cartMatch);
                const outOfStock = med.qty_available <= 0;

                return (
                  <div
                    key={med.id}
                    onClick={() => {
                      if (!outOfStock) addMedicineToCart(med);
                    }}
                    role="button"
                    tabIndex={outOfStock ? -1 : 0}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && !outOfStock) {
                        e.preventDefault();
                        addMedicineToCart(med);
                      }
                    }}
                    className={`relative bg-white rounded-xl p-2.5 flex flex-col justify-between transition-all shadow-2xs text-center ${
                      outOfStock ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer hover:-translate-y-0.5'
                    } ${
                      isSelected
                        ? 'border-2 border-[#C8102E] ring-1 ring-[#C8102E]/15'
                        : 'border border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 min-h-[18px]">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setInspectMedId(med.id);
                        }}
                        className="text-[10px] font-semibold text-slate-400 hover:text-[#0F2764] transition-colors"
                        title="Inspect FEFO Batches & Expiry Dates"
                      >
                        Lots ({med.batches.length})
                      </button>
                      {isSelected ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#C8102E] text-white text-[10px] font-bold">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                          {cartMatch?.qty}
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono text-slate-400">{med.qty_available}</span>
                      )}
                    </div>

                    <MedicinePackageArt
                      name={med.name}
                      brand={med.brand}
                      categoryName={med.category_name}
                      categoryDomain={med.category_domain}
                      issueUom={med.issue_uom}
                      sku={med.sku}
                      imageUrl={med.image_url}
                    />

                    <div className="mt-1 space-y-1">
                      <h3 className="text-[12px] font-bold text-[#0F2764] leading-tight line-clamp-2 min-h-[30px]">
                        {med.name}
                      </h3>
                      <div className="text-xs font-extrabold text-[#C8102E] font-mono tabular-nums">
                        {outOfStock ? 'Out of stock' : `${currency} ${med.selling_price.toFixed(2)}`}
                      </div>
                    </div>
                  </div>
                );
              })}

              {filteredMedicines.length === 0 && (
                <div className="col-span-full bg-white border border-dashed border-slate-300 rounded-xl py-10 text-center text-sm text-slate-500">
                  No medicines match the current search or category filter in {activeWh?.name || 'selected warehouse'}.
                </div>
              )}
            </div>

            {/* Bottom Row: Patient Information + Payment Method Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Patient Information Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs flex flex-col justify-between space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#0F2764]">
                    <Users className="w-4 h-4 text-[#1D4ED8]" />
                    Patient Information
                  </div>
                  {!isWalkIn && selectedPatient?.allergies && !selectedPatient.allergies.toLowerCase().includes('none') && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">
                      <AlertTriangle className="w-2.5 h-2.5" /> {selectedPatient.allergies}
                    </span>
                  )}
                </div>

                <div className="bg-[#EEF4FC] border border-[#DCE7F7] rounded-xl p-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-full bg-white border border-blue-200 flex items-center justify-center text-[#1D4ED8] shrink-0">
                      <User className="w-6 h-6" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold text-[#0F2764] truncate">
                        {isWalkIn ? `${walkInName} (Walk-In)` : selectedPatient?.full_name || 'Select Patient'}
                      </div>
                      <div className="text-[11px] text-slate-600 truncate">
                        <span className="font-semibold text-[#0F2764]">Patient ID:</span>{' '}
                        <span className="font-mono">{isWalkIn ? 'WALK-IN' : selectedPatient?.mrn || '—'}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 truncate">
                        <span className="font-semibold text-[#0F2764]">Phone:</span>{' '}
                        <span className="font-mono">{isWalkIn ? 'Counter OTC' : selectedPatient?.phone || '—'}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowPatientModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-[#0F2764] text-xs font-bold text-[#0F2764] shrink-0 shadow-2xs transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Change
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-500 font-medium">
                    RPh: <strong className="text-[#0F2764]">{user?.fullName || 'On Duty'}</strong>
                  </span>
                  <div className="inline-flex items-center gap-1 bg-slate-100 rounded-lg p-0.5">
                    {(['OUTPATIENT', 'INPATIENT'] as const).map((vt) => (
                      <button
                        key={vt}
                        type="button"
                        onClick={() => setVisitType(vt)}
                        className={`px-2 py-0.5 rounded-md font-bold transition-colors ${
                          visitType === vt ? 'bg-white text-[#0F2764] shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {vt === 'OUTPATIENT' ? 'OPD' : 'IPD'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Payment Method Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#0F2764]">
                    <Wallet className="w-4 h-4 text-[#0F2764]" />
                    Payment Method
                  </div>
                  <div className="flex items-center gap-1">
                    {([
                      { id: 'INSURANCE' as const, label: 'Insurance', icon: ShieldPlus },
                      { id: 'CREDIT' as const, label: 'Credit', icon: FileCheck2 },
                    ]).map((extra) => {
                      const Icon = extra.icon;
                      const active = paymentTile === extra.id;
                      return (
                        <button
                          key={extra.id}
                          type="button"
                          onClick={() => {
                            setPaymentTile(extra.id);
                            if (extra.id === 'INSURANCE' && selectedPatient?.insurance_policy_no && !paymentRef) {
                              setPaymentRef(`${selectedPatient.insurance_provider || ''} ${selectedPatient.insurance_policy_no}`.trim());
                            }
                          }}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold border transition-colors ${
                            active
                              ? 'bg-[#C8102E] text-white border-[#C8102E]'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          <Icon className="w-3 h-3" />
                          {extra.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 4 Main Payment Tiles matching reference: Cash, Card, Telebirr, Mobile Money */}
                <div className="grid grid-cols-4 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentTile('CASH')}
                    className={`flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-xl border text-[11px] font-bold transition-all ${
                      paymentTile === 'CASH'
                        ? 'border-2 border-[#C8102E] bg-rose-50/40 text-[#0F2764]'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <Banknote className="w-5 h-5 text-[#C8102E]" />
                    <span>Cash</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPaymentTile('CARD')}
                    className={`flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-xl border text-[11px] font-bold transition-all ${
                      paymentTile === 'CARD'
                        ? 'border-2 border-[#C8102E] bg-rose-50/40 text-[#0F2764]'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <CreditCard className="w-5 h-5 text-[#1D4ED8]" />
                    <span>Card</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPaymentTile('TELEBIRR')}
                    className={`flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-xl border text-[11px] font-bold transition-all ${
                      paymentTile === 'TELEBIRR'
                        ? 'border-2 border-[#C8102E] bg-rose-50/40 text-[#0F2764]'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <TelebirrEmblem />
                    <span>Telebirr</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPaymentTile('MOBILE')}
                    className={`flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 rounded-xl border text-[11px] font-bold transition-all ${
                      paymentTile === 'MOBILE'
                        ? 'border-2 border-[#C8102E] bg-rose-50/40 text-[#0F2764]'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <Smartphone className="w-5 h-5 text-[#1D4ED8]" />
                    <span className="leading-none">Mobile</span>
                  </button>
                </div>

                {/* Contextual Tender Input */}
                {paymentMethod === 'CASH' && (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <input
                      type="number"
                      step="0.01"
                      value={amountTendered}
                      onChange={(e) => setAmountTendered(e.target.value)}
                      placeholder={`Tendered (${netTotal.toFixed(2)})`}
                      className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 font-mono text-xs focus:outline-none focus:border-[#C8102E]"
                    />
                    <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between">
                      <span className="text-[11px] text-slate-500">Change</span>
                      <span className="font-mono font-bold text-[#0F2764]">{currency} {changeDue.toFixed(2)}</span>
                    </div>
                  </div>
                )}

                {(paymentMethod === 'CARD' || paymentMethod === 'MOBILE' || paymentMethod === 'INSURANCE') && (
                  <input
                    type="text"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder={
                      paymentMethod === 'INSURANCE'
                        ? 'Insurance Claim / Policy Auth #'
                        : paymentTile === 'TELEBIRR'
                        ? 'Telebirr Transaction Reference #'
                        : paymentMethod === 'MOBILE'
                        ? 'Mobile Money Reference #'
                        : 'Card Approval / Last 4 Digits'
                    }
                    className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-[#C8102E]"
                  />
                )}

                {paymentMethod === 'CREDIT' && (
                  <div className="space-y-1">
                    <input
                      type="text"
                      value={creditAuthBy}
                      onChange={(e) => setCreditAuthBy(e.target.value)}
                      placeholder="Required: Authorizing Doctor / Finance Officer"
                      className="w-full border border-amber-300 bg-amber-50/40 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-[#C8102E]"
                    />
                    {selectedPatient && !isWalkIn && (
                      <div className="text-[11px] flex items-center justify-between text-slate-600 px-0.5">
                        <span>{selectedPatient.credit_authorized ? 'Credit Authorized' : 'Credit Denied'}</span>
                        <span className="font-mono font-bold">Avail: {currency} {creditRemaining.toFixed(2)}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* RIGHT PANEL: "Current Sale" Table, Totals & Print / Complete Sale Buttons */}
          <div className="lg:col-span-5 lg:sticky lg:top-4 space-y-3">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              {/* Crimson Header */}
              <div className="bg-[#C8102E] px-4 py-2.5 flex items-center justify-between text-white">
                <div className="flex items-center gap-2 min-w-0">
                  <ShoppingCart className="w-4 h-4 shrink-0" />
                  <h2 className="text-sm font-extrabold tracking-tight whitespace-nowrap">
                    Current Sale ({draftOrderLabel})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => void clearCartAndReservations()}
                  disabled={cart.length === 0}
                  title="Clear Current Sale & Release FEFO Holds"
                  aria-label="Clear Cart"
                  className="p-1 rounded-lg text-white/90 hover:bg-white/15 disabled:opacity-40 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {/* Line Items Table (# | Item | Qty | Unit Price | Total | Del) */}
              <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8FAFC] text-[#0F2764] border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="py-2 pl-3.5 pr-1 text-left font-bold w-6">#</th>
                      <th className="py-2 px-1 text-left font-bold">Item</th>
                      <th className="py-2 px-1 text-center font-bold w-24">Qty</th>
                      <th className="py-2 px-1 text-right font-bold">Unit Price</th>
                      <th className="py-2 px-1.5 text-right font-bold">Total</th>
                      <th className="py-2 pr-3 pl-1 w-7" aria-label="Remove" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cart.map((line, index) => {
                      const lineTotal = line.qty * line.unitPrice;
                      const reservedQty = line.reservations.reduce((s, r) => s + r.qty, 0);
                      return (
                        <tr key={line.key} className="hover:bg-slate-50/70">
                          <td className="py-2.5 pl-3.5 pr-1 align-top text-slate-500 font-mono">{index + 1}</td>
                          <td className="py-2.5 px-1 align-top">
                            <div className="font-bold text-[#0F2764] leading-snug">{line.name}</div>
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              <select
                                value={line.eyeDesignation}
                                onChange={(e) =>
                                  setCart((prev) =>
                                    prev.map((l) =>
                                      l.key === line.key
                                        ? { ...l, eyeDesignation: e.target.value as CartLine['eyeDesignation'] }
                                        : l,
                                    ),
                                  )
                                }
                                aria-label={`Eye designation for ${line.name}`}
                                className="text-[10px] font-bold border border-slate-200 rounded px-1 py-0.5 bg-white text-slate-700"
                              >
                                <option value="OD">OD</option>
                                <option value="OS">OS</option>
                                <option value="OU">OU</option>
                                <option value="N/A">N/A</option>
                              </select>
                              <input
                                type="text"
                                value={line.dosageInstructions}
                                onChange={(e) =>
                                  setCart((prev) =>
                                    prev.map((l) =>
                                      l.key === line.key ? { ...l, dosageInstructions: e.target.value } : l,
                                    ),
                                  )
                                }
                                placeholder="Sig / dosage..."
                                className="text-[10px] border border-slate-200 rounded px-1.5 py-0.5 bg-white text-slate-700 w-24"
                              />
                              {reservedQty === 0 ? (
                                <button
                                  type="button"
                                  onClick={() => reserveLineMutation.mutate(line)}
                                  disabled={reserveLineMutation.isPending}
                                  title="Lock earliest non-expired FEFO batch"
                                  className="inline-flex items-center gap-0.5 text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200"
                                >
                                  <Lock className="w-2.5 h-2.5" /> FEFO
                                </button>
                              ) : (
                                line.reservations.map((r) => (
                                  <button
                                    key={r.id}
                                    type="button"
                                    onClick={() => releaseLineReservation.mutate({ lineKey: line.key, reservationId: r.id })}
                                    title="Release FEFO hold"
                                    className="inline-flex items-center gap-0.5 text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded"
                                  >
                                    <Unlock className="w-2.5 h-2.5" />
                                    {r.batchNumber}×{r.qty}
                                  </button>
                                ))
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-1 align-top text-center">
                            <div className="inline-flex items-center border border-slate-200 bg-white rounded-md">
                              <button
                                type="button"
                                onClick={() => decrementOrRemoveLine(line)}
                                className="w-6 h-6 flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-l-md"
                                aria-label={`Decrease ${line.name} quantity`}
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="w-6 text-center font-mono font-bold text-[#0F2764] tabular-nums">
                                {line.qty}
                              </span>
                              <button
                                type="button"
                                onClick={() => incrementLine(line)}
                                className="w-6 h-6 flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-r-md"
                                aria-label={`Increase ${line.name} quantity`}
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                          <td className="py-2.5 px-1 align-top text-right font-mono tabular-nums text-slate-700">
                            {line.unitPrice.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-1.5 align-top text-right font-mono font-bold tabular-nums text-[#0F2764]">
                            {lineTotal.toFixed(2)}
                          </td>
                          <td className="py-2 pr-3 pl-1 align-top text-right">
                            <button
                              type="button"
                              onClick={() => removeCartLine(line)}
                              className="p-1 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded"
                              aria-label={`Remove ${line.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}

                    {cart.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-10 px-4 text-center text-slate-400">
                          <ShoppingCart className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                          <div className="text-xs font-semibold text-slate-500">Current Sale is empty</div>
                          <div className="text-[11px] mt-0.5">Click any medicine card, scan a barcode (F1), or load a Rx (F4).</div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Subtotal / Discount / Tax Summary */}
              <div className="bg-white border-t border-slate-200 px-4 py-3 space-y-2 text-xs">
                <div className="flex items-center justify-between text-[#0F2764]">
                  <span className="font-bold">Subtotal</span>
                  <span className="font-mono font-extrabold tabular-nums">
                    {currency} {subtotalAmount.toFixed(2)}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[#0F2764]">
                  <div className="flex items-center gap-3">
                    <span className="font-bold">Discount</span>
                    <div className="inline-flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={discountPercent}
                        onChange={(e) => setDiscountPercent(Math.min(50, Math.max(0, Number(e.target.value) || 0)))}
                        aria-label="Discount percentage"
                        className="w-16 border border-slate-300 rounded-md px-2 py-1 font-mono text-xs font-bold text-[#0F2764] focus:outline-none focus:border-[#C8102E]"
                      />
                      <span className="font-bold text-slate-500">%</span>
                    </div>
                  </div>
                  <span className="font-mono font-bold tabular-nums">
                    {discountAmount > 0 ? `-${currency} ${discountAmount.toFixed(2)}` : `${currency} 0.00`}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[#0F2764]">
                  <div className="flex items-center gap-2">
                    <span className="font-bold">Tax</span>
                    <button
                      type="button"
                      onClick={() => setTaxRate((prev) => (prev === 0 ? 15 : 0))}
                      className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700"
                    >
                      {taxRate}%
                    </button>
                  </div>
                  <span className="font-mono font-bold tabular-nums">
                    {currency} {taxAmount.toFixed(2)}
                  </span>
                </div>

                <input
                  type="text"
                  value={counselingNotes}
                  onChange={(e) => setCounselingNotes(e.target.value)}
                  placeholder="Counseling / Sig note for receipt..."
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] focus:outline-none focus:border-[#C8102E]"
                />
              </div>

              {/* Blush Pink Total Amount Banner matching reference */}
              <div className="bg-[#FFF1F2] border-t border-rose-100 px-4 py-3 flex items-center justify-between">
                <span className="text-base font-extrabold text-[#0F2764]">Total Amount</span>
                <span className="text-xl font-extrabold text-[#C8102E] font-mono tabular-nums">
                  {currency} {netTotal.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Stacked Print Receipt (F6) & Complete Sale (F7) Buttons */}
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handlePrintReceiptShortcut}
                className="w-full bg-[#C8102E] hover:bg-[#A60D26] text-white font-extrabold text-sm py-3 rounded-xl flex items-center justify-center gap-2 shadow-sm transition-colors"
              >
                <Printer className="w-4 h-4" />
                Print Receipt (F6)
              </button>

              <button
                type="button"
                disabled={!canCompleteSale}
                onClick={() => checkoutMutation.mutate()}
                className="w-full bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-45 text-white font-extrabold text-sm py-3 rounded-xl flex items-center justify-center gap-2 shadow-sm transition-colors"
              >
                <Check className="w-4 h-4 stroke-[3]" />
                {checkoutMutation.isPending ? 'Dispensing via FEFO...' : 'Complete Sale (F7)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RECEIPTS LEDGER VIEW */}
      {viewMode === 'RECEIPTS' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#0F2764]">Dispensing Sales & Receipts ({activeWh?.name})</h2>
            <span className="text-xs text-slate-500">Thermal 80mm / A4 reprints & full-batch returns</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Receipt #</th>
                  <th className="py-2.5 px-4 font-semibold">Patient</th>
                  <th className="py-2.5 px-4 font-semibold">Pharmacist</th>
                  <th className="py-2.5 px-4 font-semibold">Method</th>
                  <th className="py-2.5 px-4 font-semibold">Discount</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Total</th>
                  <th className="py-2.5 px-4 font-semibold">Status</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(overview.data?.sales || []).map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono font-bold text-slate-900">{s.sale_number}</td>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900">{s.patient_name}</div>
                      <div className="text-[11px] text-slate-500">{s.is_walk_in ? 'Walk-In' : `${s.visit_type} · ${s.patient_mrn || '—'}`}</div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{s.pharmacist_name || '—'}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-700">{s.payment_method}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">
                      {s.discount_amount && s.discount_amount > 0 ? `${s.discount_percent || 0}% (-${s.discount_amount.toFixed(2)})` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">
                      {currency} {s.total_amount.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          s.status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openSaleReceipt(s, 'THERMAL')}
                        className="text-slate-700 hover:text-slate-950 font-semibold"
                      >
                        Thermal
                      </button>
                      <button
                        type="button"
                        onClick={() => openSaleReceipt(s, 'A4')}
                        className="text-indigo-700 hover:text-indigo-900 font-semibold"
                      >
                        A4
                      </button>
                      {s.status === 'COMPLETED' && (
                        <button
                          type="button"
                          onClick={() => refundSale.mutate(s.id)}
                          disabled={refundSale.isPending}
                          className="text-rose-700 hover:text-rose-900 font-semibold"
                        >
                          Refund
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {(!overview.data?.sales || overview.data.sales.length === 0) && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No pharmacy dispensing receipts recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CASHBOOK & SHIFT RECONCILIATION VIEW */}
      {viewMode === 'CASHBOOK' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {(['CASH', 'CARD', 'MOBILE', 'INSURANCE', 'CREDIT'] as PaymentMethod[]).map((m) => {
              const row = overview.data?.reconciliation.find((r) => r.payment_method === m);
              return (
                <div key={m} className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs">
                  <div className="text-[11px] font-bold text-slate-500">{m}</div>
                  <div className="text-lg font-extrabold text-[#0F2764] font-mono tabular-nums mt-1">
                    {currency} {(row?.gross_amount || 0).toFixed(2)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{row?.tx_count || 0} tx(s)</div>
                </div>
              );
            })}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            <div className="px-4 py-3 border-b border-slate-200 font-bold text-sm text-[#0F2764]">
              Pharmacy Cashbook Entries
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Entry #</th>
                    <th className="py-2.5 px-4 font-semibold">Type</th>
                    <th className="py-2.5 px-4 font-semibold">Method</th>
                    <th className="py-2.5 px-4 font-semibold">Reference</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Cash In</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Cash Out</th>
                    <th className="py-2.5 px-4 font-semibold">Recorded By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview.data?.cashbook || []).map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-900">{c.entry_number}</td>
                      <td className="py-2.5 px-4 font-semibold text-slate-700">{c.entry_type}</td>
                      <td className="py-2.5 px-4 text-slate-700">{c.payment_method}</td>
                      <td className="py-2.5 px-4 text-slate-600">{c.reference || '—'}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-emerald-700 font-bold">
                        {c.cash_in > 0 ? `+${c.cash_in.toFixed(2)}` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-rose-700 font-bold">
                        {c.cash_out > 0 ? `-${c.cash_out.toFixed(2)}` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{c.recorded_by_name || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* PATIENT MEDICATION HISTORY VIEW */}
      {viewMode === 'MED_HISTORY' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F2764]">
                Patient Medication History {selectedPatient ? `— ${selectedPatient.full_name} (${selectedPatient.mrn})` : ''}
              </h2>
              {selectedPatient?.allergies && (
                <p className="text-xs text-slate-500 mt-0.5">Allergies: {selectedPatient.allergies}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowPatientModal(true)}
              className="text-xs font-semibold text-[#C8102E] hover:underline"
            >
              Switch Patient
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Date / Receipt</th>
                  <th className="py-2.5 px-4 font-semibold">Medication</th>
                  <th className="py-2.5 px-4 font-semibold">Eye & Sig</th>
                  <th className="py-2.5 px-4 font-semibold">Batch / Expiry</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Qty</th>
                  <th className="py-2.5 px-4 font-semibold">Prescriber</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(patientHistoryQuery.data?.history || []).map((h) => (
                  <tr key={h.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4">
                      <div className="font-mono font-bold text-slate-900">{h.sale_number}</div>
                      <div className="text-[11px] text-slate-500">{h.dispensed_at.slice(0, 10)}</div>
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900">{h.product_name}</div>
                      <div className="text-[11px] text-slate-500">{h.sku}</div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">
                      <span className="font-bold">{h.eye_designation || 'N/A'}</span>
                      {h.dosage_instructions ? ` · ${h.dosage_instructions}` : ''}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">
                      {h.batch_number || '—'} {h.expiry_date ? `(exp ${h.expiry_date.slice(0, 10)})` : ''}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">{h.qty}</td>
                    <td className="py-2.5 px-4 text-slate-700">{h.prescriber_name || 'OTC'}</td>
                  </tr>
                ))}
                {(!patientHistoryQuery.data?.history || patientHistoryQuery.data.history.length === 0) && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No medication history recorded for the selected patient yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PATIENT IDENTIFICATION & CARD SCAN MODAL */}
      {showPatientModal && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#C8102E]" />
                <h3 className="text-sm font-bold text-[#0F2764]">Patient Identification & Card Lookup</h3>
              </div>
              <button type="button" onClick={() => setShowPatientModal(false)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={patientQuery}
                    onChange={(e) => setPatientQuery(e.target.value)}
                    onKeyDown={handlePatientCardEnter}
                    placeholder="Search MRN, patient name, phone, or scan card (Enter)..."
                    className="w-full border border-slate-300 rounded-lg pl-8 pr-3 py-2 text-xs focus:outline-none focus:border-[#C8102E]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsWalkIn(true);
                    setSelectedPatient(null);
                    setSelectedRxId(null);
                    setShowPatientModal(false);
                  }}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Walk-In Customer
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewPatient((v) => !v)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#C8102E] text-white text-xs font-semibold hover:bg-[#A60D26]"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  New Patient
                </button>
              </div>

              {isWalkIn && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-700">Walk-In Name:</span>
                  <input
                    type="text"
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                    className="flex-1 border border-slate-300 rounded px-2 py-1 text-xs"
                  />
                </div>
              )}

              {showNewPatient && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    registerPatient.mutate();
                  }}
                  className="bg-slate-50 border border-slate-200 rounded-lg p-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs"
                >
                  <input
                    required
                    value={newPatForm.fullName}
                    onChange={(e) => setNewPatForm((p) => ({ ...p, fullName: e.target.value }))}
                    placeholder="Patient Full Name *"
                    className="border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                  />
                  <input
                    required
                    value={newPatForm.phone}
                    onChange={(e) => setNewPatForm((p) => ({ ...p, phone: e.target.value }))}
                    placeholder="Phone Number *"
                    className="border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                  />
                  <input
                    value={newPatForm.allergies}
                    onChange={(e) => setNewPatForm((p) => ({ ...p, allergies: e.target.value }))}
                    placeholder="Known Allergies"
                    className="border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                  />
                  <input
                    value={newPatForm.insuranceProvider}
                    onChange={(e) => setNewPatForm((p) => ({ ...p, insuranceProvider: e.target.value }))}
                    placeholder="Insurance Provider (optional)"
                    className="border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                  />
                  <div className="sm:col-span-2 flex items-center justify-between pt-1">
                    <label className="inline-flex items-center gap-1.5 text-slate-700">
                      <input
                        type="checkbox"
                        checked={newPatForm.creditAuthorized}
                        onChange={(e) => setNewPatForm((p) => ({ ...p, creditAuthorized: e.target.checked }))}
                      />
                      Credit Authorized (Limit {currency} {newPatForm.creditLimit})
                    </label>
                    <button
                      type="submit"
                      disabled={registerPatient.isPending}
                      className="px-3 py-1.5 rounded bg-[#0F2764] text-white font-semibold"
                    >
                      {registerPatient.isPending ? 'Saving...' : 'Register Patient'}
                    </button>
                  </div>
                </form>
              )}

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {(patientsQuery.data?.patients || []).map((pat) => (
                  <button
                    key={pat.id}
                    type="button"
                    onClick={() => {
                      setSelectedPatient(pat);
                      setIsWalkIn(false);
                      setShowPatientModal(false);
                    }}
                    className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 ${
                      !isWalkIn && selectedPatient?.id === pat.id ? 'bg-rose-50/60' : ''
                    }`}
                  >
                    <div>
                      <div className="font-bold text-[#0F2764]">{pat.full_name}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {pat.mrn} {pat.card_barcode ? `· ${pat.card_barcode}` : ''} · {pat.phone}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">Allergies: {pat.allergies || 'None'}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[11px] font-semibold text-slate-700">{pat.insurance_provider || 'Self-Pay'}</div>
                      {pat.credit_authorized ? (
                        <div className="text-[10px] text-emerald-700 font-mono">
                          Credit Limit {currency} {pat.credit_limit}
                        </div>
                      ) : null}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PRESCRIPTION VALIDATION, CREATION & LOADING MODAL */}
      {showRxModal && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-[#1D4ED8]" />
                <h3 className="text-sm font-bold text-[#0F2764]">
                  Clinical Prescriptions {selectedPatient && !isWalkIn ? `for ${selectedPatient.full_name}` : ''}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateRx((v) => !v)}
                  className="px-2.5 py-1 rounded-lg bg-[#0F2764] text-white text-xs font-semibold hover:bg-[#0A1C4A]"
                >
                  {showCreateRx ? 'Hide New Rx' : '+ New Rx'}
                </button>
                <button type="button" onClick={() => setShowRxModal(false)} className="text-slate-500 hover:text-slate-800">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto">
              {showCreateRx && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createRxMutation.mutate();
                  }}
                  className="bg-[#EEF4FC] border border-[#DCE7F7] rounded-xl p-3.5 space-y-2.5 text-xs"
                >
                  <div className="font-bold text-[#0F2764]">Issue New Clinical Prescription</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      required
                      value={newRxForm.prescriberName}
                      onChange={(e) => setNewRxForm((p) => ({ ...p, prescriberName: e.target.value }))}
                      placeholder="Prescriber Name *"
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                    />
                    <input
                      required
                      value={newRxForm.prescriberLicense}
                      onChange={(e) => setNewRxForm((p) => ({ ...p, prescriberLicense: e.target.value }))}
                      placeholder="Medical License # *"
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                    />
                    <select
                      required
                      value={newRxForm.productId}
                      onChange={(e) => setNewRxForm((p) => ({ ...p, productId: e.target.value }))}
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                    >
                      {(medicinesQuery.data?.medicines || []).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.qty_available} avail)
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-2">
                      <select
                        value={newRxForm.eyeDesignation}
                        onChange={(e) =>
                          setNewRxForm((p) => ({ ...p, eyeDesignation: e.target.value as 'OD' | 'OS' | 'OU' | 'N/A' }))
                        }
                        className="border border-slate-300 rounded-lg px-2 py-1.5 bg-white font-semibold"
                      >
                        <option value="OD">OD</option>
                        <option value="OS">OS</option>
                        <option value="OU">OU</option>
                        <option value="N/A">N/A</option>
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={newRxForm.qtyPrescribed}
                        onChange={(e) => setNewRxForm((p) => ({ ...p, qtyPrescribed: Number(e.target.value) || 1 }))}
                        className="w-20 border border-slate-300 rounded-lg px-2 py-1.5 bg-white font-mono"
                      />
                    </div>
                  </div>
                  <input
                    required
                    value={newRxForm.dosageInstructions}
                    onChange={(e) => setNewRxForm((p) => ({ ...p, dosageInstructions: e.target.value }))}
                    placeholder="Dosage / Sig Instructions *"
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={createRxMutation.isPending || !newRxForm.productId}
                      className="px-3.5 py-1.5 rounded-lg bg-[#C8102E] hover:bg-[#A60D26] text-white font-bold"
                    >
                      {createRxMutation.isPending ? 'Saving Rx...' : 'Save Prescription'}
                    </button>
                  </div>
                </form>
              )}

              {(prescriptionsQuery.data?.prescriptions || []).map((rx) => (
                <div key={rx.id} className="border border-slate-200 rounded-xl p-3.5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-[#0F2764]">{rx.rx_number}</span>
                      <span className="mx-1.5 text-slate-300">|</span>
                      <span className="font-semibold text-slate-800">{rx.prescriber_name}</span>
                      {rx.prescriber_license && (
                        <span className="ml-1.5 text-[11px] font-mono text-slate-500">({rx.prescriber_license})</span>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                        rx.status === 'VALIDATED' || rx.status === 'DISPENSED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {rx.status}
                    </span>
                  </div>

                  {rx.notes && <div className="text-[11px] text-slate-600 bg-slate-50 rounded px-2.5 py-1.5">{rx.notes}</div>}

                  <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
                    {rx.items.map((item) => (
                      <div key={item.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-slate-900">{item.product_name}</span>
                          <span className="ml-1.5 text-[11px] text-indigo-700 font-bold">({item.eye_designation})</span>
                          <div className="text-[11px] text-slate-500">{item.dosage_instructions}</div>
                        </div>
                        <div className="font-mono text-[11px] font-semibold text-slate-700 shrink-0">
                          {item.qty_dispensed}/{item.qty_prescribed} {item.issue_uom}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    {rx.status === 'PENDING' && !rx.prescriber_verified ? (
                      <button
                        type="button"
                        onClick={() => validateRx.mutate(rx.id)}
                        disabled={validateRx.isPending}
                        className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
                      >
                        Validate & Verify Prescriber
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={rx.status === 'DISPENSED' || (rx.status === 'PENDING' && !rx.prescriber_verified)}
                      onClick={() => loadPrescriptionToCart(rx)}
                      className="px-3 py-1.5 rounded-lg bg-[#C8102E] hover:bg-[#A60D26] disabled:opacity-45 text-white font-semibold"
                    >
                      Load into Current Sale
                    </button>
                  </div>
                </div>
              ))}
              {(!prescriptionsQuery.data?.prescriptions || prescriptionsQuery.data.prescriptions.length === 0) && (
                <div className="text-center py-8 text-xs text-slate-500">
                  No prescriptions found for this patient.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* FEFO BATCH & EXPIRY INSPECTOR MODAL */}
      {inspectedMed && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-sm font-bold text-[#0F2764]">{inspectedMed.name}</h3>
                <p className="text-[11px] text-slate-500">
                  {inspectedMed.sku} · Storage: {inspectedMed.storage_condition || 'Standard'} · FEFO Order
                </p>
              </div>
              <button type="button" onClick={() => setInspectMedId(null)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2.5 font-semibold">Batch #</th>
                    <th className="py-2 px-2.5 font-semibold">Expiry</th>
                    <th className="py-2 px-2.5 font-semibold text-right">Avail Qty</th>
                    <th className="py-2 px-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inspectedMed.batches.map((b, idx) => (
                    <tr key={b.id}>
                      <td className="py-2 px-2.5 font-mono font-bold text-slate-900">{b.batchNumber}</td>
                      <td className="py-2 px-2.5 font-mono text-slate-700">{b.expiryDate?.slice(0, 10) || 'N/A'}</td>
                      <td className="py-2 px-2.5 text-right font-mono font-bold text-slate-900">{b.qtyAvailable}</td>
                      <td className="py-2 px-2.5">
                        {b.isExpired ? (
                          <span className="text-[10px] font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">EXPIRED (BLOCKED)</span>
                        ) : idx === inspectedMed.batches.findIndex((x) => !x.isExpired && x.qtyAvailable > 0) ? (
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">FEFO NEXT</span>
                        ) : (
                          <span className="text-[10px] font-medium text-slate-600">Eligible</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {inspectedMed.batches.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-500">
                        No active batches stocked in {activeWh?.name}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <DocumentViewer doc={printDoc} onClose={() => setPrintDoc(null)} />
    </div>
  );
}
