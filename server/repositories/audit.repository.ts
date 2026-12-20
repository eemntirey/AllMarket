import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getDatabasePool } from '../database';

export type AuditEvent = {
  tenantId?: number | null;
  userId?: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
};

export async function writeAuditEvent(event: AuditEvent): Promise<void> {
  await getDatabasePool().query<ResultSetHeader>(
    `INSERT INTO audit_logs
     (tenant_id, user_id, action, entity_type, entity_id, ip_address, user_agent, metadata)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      event.tenantId ?? null,
      event.userId ?? null,
      event.action,
      event.entityType,
      event.entityId == null ? null : String(event.entityId),
      event.ipAddress ?? null,
      event.userAgent ?? null,
      JSON.stringify(event.metadata ?? {}),
    ]
  );
}

export async function listAuditEvents(limit = 100): Promise<RowDataPacket[]> {
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    `SELECT id, tenant_id, user_id, action, entity_type, entity_id,
            ip_address, user_agent, metadata, created_at
     FROM audit_logs
     ORDER BY created_at DESC, id DESC
     LIMIT ?`,
    [safeLimit]
  );
  return rows;
}
