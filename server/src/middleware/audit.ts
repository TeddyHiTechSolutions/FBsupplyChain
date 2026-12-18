import { execute, newId, nowIso } from '../database/db.ts';

export function recordAudit(params: {
  organizationId: string;
  branchId?: string | null;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}): void {
  try {
    execute(
      `INSERT INTO audit_logs (id, organization_id, branch_id, user_id, action, entity_type, entity_id, details_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId('aud'),
        params.organizationId,
        params.branchId ?? null,
        params.userId ?? null,
        params.action,
        params.entityType,
        params.entityId ?? null,
        params.details ? JSON.stringify(params.details) : null,
        params.ipAddress ?? null,
        nowIso(),
      ],
    );
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}
