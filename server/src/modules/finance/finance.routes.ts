import { Router } from 'express';
import { z } from 'zod';
import { execute, newId, nextDocNumber, nowIso, queryAll, queryOne, withTransaction } from '../../database/db.ts';
import { assertBranchAccess, requireAuth, requirePermission } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { postBalancedJournal } from './finance.service.ts';

const router = Router();
router.use(requireAuth);

router.get('/overview', requirePermission('finance:read'), (req, res) => {
  const orgId = req.auth!.organizationId;
  const accounts = queryAll(
    `SELECT coa.*,
            COALESCE((SELECT SUM(jel.debit) FROM journal_entry_lines jel JOIN journal_entries je ON je.id = jel.journal_entry_id WHERE jel.account_id = coa.id), 0) AS total_debit,
            COALESCE((SELECT SUM(jel.credit) FROM journal_entry_lines jel JOIN journal_entries je ON je.id = jel.journal_entry_id WHERE jel.account_id = coa.id), 0) AS total_credit
     FROM chart_of_accounts coa
     WHERE coa.organization_id = ?
     ORDER BY coa.code`,
    [orgId],
  );

  const journals = queryAll(
    `SELECT je.*, b.name AS branch_name,
            COALESCE((SELECT SUM(debit) FROM journal_entry_lines WHERE journal_entry_id = je.id), 0) AS total_debit,
            COALESCE((SELECT SUM(credit) FROM journal_entry_lines WHERE journal_entry_id = je.id), 0) AS total_credit
     FROM journal_entries je
     JOIN branches b ON b.id = je.branch_id
     WHERE je.organization_id = ?
     ORDER BY je.posted_at DESC LIMIT 80`,
    [orgId],
  );

  const payables = queryAll(
    `SELECT pi.*, s.name AS supplier_name, po.po_number, b.name AS branch_name
     FROM purchase_invoices pi
     JOIN suppliers s ON s.id = pi.supplier_id
     JOIN purchase_orders po ON po.id = pi.purchase_order_id
     JOIN branches b ON b.id = pi.branch_id
     WHERE pi.organization_id = ?
     ORDER BY pi.created_at DESC`,
    [orgId],
  );

  const receivables = queryAll(
    `SELECT oo.id, oo.order_number, oo.total_amount, oo.paid_amount, (oo.total_amount - oo.paid_amount) AS balance_due,
            oo.payment_status, c.full_name AS customer_name, b.name AS branch_name
     FROM optical_orders oo
     JOIN optical_customers c ON c.id = oo.customer_id
     JOIN branches b ON b.id = oo.branch_id
     WHERE oo.organization_id = ? AND oo.total_amount > oo.paid_amount
     ORDER BY oo.created_at DESC`,
    [orgId],
  );

  const branchPnl = queryAll(
    `SELECT b.id AS branch_id, b.name AS branch_name,
            COALESCE((SELECT SUM(ps.total_amount) FROM pharmacy_sales ps WHERE ps.branch_id = b.id AND ps.status = 'COMPLETED'), 0) AS pharmacy_revenue,
            COALESCE((SELECT SUM(oo.total_amount) FROM optical_orders oo WHERE oo.branch_id = b.id), 0) AS optical_revenue,
            COALESCE((SELECT SUM(sb.qty_on_hand * sb.avg_unit_cost) FROM stock_balances sb WHERE sb.branch_id = b.id), 0) AS inventory_value,
            COALESCE((SELECT SUM(ex.amount) FROM expenses ex WHERE ex.branch_id = b.id), 0) AS operating_expenses
     FROM branches b
     WHERE b.organization_id = ?`,
    [orgId],
  );

  const expenses = queryAll(
    `SELECT e.*, b.name AS branch_name FROM expenses e JOIN branches b ON b.id = e.branch_id WHERE e.organization_id = ? ORDER BY e.recorded_at DESC`,
    [orgId],
  );

  res.json({ accounts, journals, payables, receivables, branchPnl, expenses });
});

const paySupplierSchema = z.object({
  invoiceId: z.string().min(3),
  amount: z.number().positive(),
  paymentMethod: z.enum(['BANK_TRANSFER', 'CHECK', 'CASH']).default('BANK_TRANSFER'),
});

router.post('/supplier-payments', requirePermission('finance:write'), (req, res, next) => {
  try {
    const body = paySupplierSchema.parse(req.body);
    const orgId = req.auth!.organizationId;
    const inv = queryOne<{ id: string; branch_id: string; supplier_id: string; invoice_number: string; total_amount: number; paid_amount: number }>(
      `SELECT * FROM purchase_invoices WHERE id = ? AND organization_id = ?`,
      [body.invoiceId, orgId],
    );
    if (!inv) throw new AppError(404, 'Supplier invoice not found', 'NOT_FOUND');

    const due = Number((inv.total_amount - inv.paid_amount).toFixed(2));
    if (body.amount > due + 0.01) throw new AppError(400, `Payment exceeds amount due (${due})`, 'OVERPAYMENT');

    withTransaction(() => {
      const payNum = nextDocNumber(orgId, inv.branch_id, 'SPAY');
      const newPaid = Number((inv.paid_amount + body.amount).toFixed(2));
      const status = newPaid >= inv.total_amount - 0.01 ? 'PAID' : 'PARTIAL';

      execute(`UPDATE purchase_invoices SET paid_amount = ?, status = ? WHERE id = ?`, [newPaid, status, inv.id]);
      execute(
        `INSERT INTO supplier_payments (id, organization_id, branch_id, invoice_id, supplier_id, payment_number, amount, payment_method, paid_by, paid_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [newId('spay'), orgId, inv.branch_id, inv.id, inv.supplier_id, payNum, body.amount, body.paymentMethod, req.auth!.userId, nowIso()],
      );

      postBalancedJournal({
        organizationId: orgId,
        branchId: inv.branch_id,
        sourceModule: 'SUPPLIER_PAYMENT',
        sourceId: inv.id,
        description: `Supplier Payment ${payNum} (${inv.invoice_number})`,
        postedBy: req.auth!.userId,
        lines: [
          { accountCode: '2100', debit: body.amount, memo: `AP settlement ${inv.invoice_number}` },
          { accountCode: body.paymentMethod === 'CASH' ? '1100' : '1120', credit: body.amount, memo: `Payment ${payNum}` },
        ],
      });
    });

    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

const expenseSchema = z.object({
  branchId: z.string().min(3),
  category: z.string().min(2),
  amount: z.number().positive(),
  description: z.string().min(3),
});

router.post('/expenses', requirePermission('finance:write'), (req, res, next) => {
  try {
    const body = expenseSchema.parse(req.body);
    assertBranchAccess(req.auth!, body.branchId);
    const orgId = req.auth!.organizationId;

    withTransaction(() => {
      const id = newId('exp');
      const expNum = nextDocNumber(orgId, body.branchId, 'EXP');
      execute(
        `INSERT INTO expenses (id, organization_id, branch_id, expense_number, category, amount, description, recorded_by, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, orgId, body.branchId, expNum, body.category, body.amount, body.description, req.auth!.userId, nowIso()],
      );

      postBalancedJournal({
        organizationId: orgId,
        branchId: body.branchId,
        sourceModule: 'OPERATING_EXPENSE',
        sourceId: id,
        description: `Expense ${expNum}: ${body.description}`,
        postedBy: req.auth!.userId,
        lines: [
          { accountCode: '5200', debit: body.amount, memo: body.category },
          { accountCode: '1120', credit: body.amount, memo: `Paid ${expNum}` },
        ],
      });
    });

    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
