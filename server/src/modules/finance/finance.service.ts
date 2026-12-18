import { execute, newId, nextDocNumber, nowIso, queryOne } from '../../database/db.ts';
import { AppError } from '../../middleware/errorHandler.ts';

export interface JournalLineInput {
  accountCode: string;
  debit?: number;
  credit?: number;
  memo?: string;
}

export function postBalancedJournal(params: {
  organizationId: string;
  branchId: string;
  sourceModule: string;
  sourceId?: string | null;
  description: string;
  postedBy: string;
  lines: JournalLineInput[];
}): string {
  const totalDebit = params.lines.reduce((sum, l) => sum + Number((l.debit || 0).toFixed(2)), 0);
  const totalCredit = params.lines.reduce((sum, l) => sum + Number((l.credit || 0).toFixed(2)), 0);

  if (totalDebit <= 0 || Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new AppError(
      400,
      `Unbalanced accounting journal blocked: debit=${totalDebit.toFixed(2)} credit=${totalCredit.toFixed(2)}`,
      'UNBALANCED_JOURNAL',
    );
  }

  const entryId = newId('je');
  const entryNumber = nextDocNumber(params.organizationId, params.branchId, 'JE');

  execute(
    `INSERT INTO journal_entries (id, organization_id, branch_id, entry_number, source_module, source_id, description, posted_by, posted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entryId,
      params.organizationId,
      params.branchId,
      entryNumber,
      params.sourceModule,
      params.sourceId ?? null,
      params.description,
      params.postedBy,
      nowIso(),
    ],
  );

  for (const line of params.lines) {
    const debit = Number((line.debit || 0).toFixed(2));
    const credit = Number((line.credit || 0).toFixed(2));
    if (debit === 0 && credit === 0) continue;

    const acc = queryOne<{ id: string }>(
      `SELECT id FROM chart_of_accounts WHERE organization_id = ? AND code = ?`,
      [params.organizationId, line.accountCode],
    );
    if (!acc) {
      throw new AppError(400, `Chart of account code ${line.accountCode} not configured`, 'MISSING_COA');
    }

    execute(
      `INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit, credit, memo)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [newId('jel'), entryId, acc.id, debit, credit, line.memo ?? null],
    );
  }

  return entryId;
}
