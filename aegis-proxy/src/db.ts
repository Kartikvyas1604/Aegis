import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

/**
 * Persistent SQLite store (spec 4C1) — pending co-sign challenges, device
 * tokens and the audit timeline ALL survive server restarts. Nothing lives
 * only in memory; an in-memory wipe would be a zero-simulation violation.
 */

export type CoSignStatus = 'PENDING' | 'SIGNED' | 'EXECUTED' | 'REJECTED' | 'EXPIRED'

export interface CoSignRequestRow {
  id: string
  vault_pubkey: string
  target_mint: string
  quote_mint: string
  amount_in: string
  min_out: string
  nonce: string
  expires_at: number
  raw_128_hex: string
  failed_tx_sig: string
  risk_json: string
  status: CoSignStatus
  final_tx_sig: string | null
  secp256r1_sig_hex: string | null
  hardware_pubkey_hex: string | null
  created_at: string
  updated_at: string
}

export interface AuditEventRow {
  id: number
  vault_pubkey: string
  mode: 'autonomous' | 'blocked' | 'cosigned' | 'manual'
  tx_sig: string | null
  status: 'pending' | 'confirmed' | 'failed'
  reason: string | null
  balance_delta: string | null
  created_at: string
}

export interface DeviceTokenRow {
  vault_pubkey: string
  push_token: string
  push_kind: 'fcm' | 'expo'
  updated_at?: string
}

let db: Database.Database

export function openDatabase(url: string): Database.Database {
  const file = resolve(url.replace(/^file:/, ''))
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  db = new Database(file, file === ':memory:' ? {} : {})
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  migrate()
  return db
}

export function getDatabase(): Database.Database {
  if (!db) throw new Error('Database not opened — call openDatabase() first')
  return db
}

function migrate(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cosign_requests (
      id TEXT PRIMARY KEY,
      vault_pubkey TEXT NOT NULL,
      target_mint TEXT NOT NULL,
      quote_mint TEXT NOT NULL,
      amount_in TEXT NOT NULL,
      min_out TEXT NOT NULL,
      nonce TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      raw_128_hex TEXT NOT NULL,
      failed_tx_sig TEXT NOT NULL,
      risk_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      final_tx_sig TEXT,
      secp256r1_sig_hex TEXT,
      hardware_pubkey_hex TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_cosign_vault_status ON cosign_requests(vault_pubkey, status);
    CREATE TABLE IF NOT EXISTS device_tokens (
      vault_pubkey TEXT PRIMARY KEY,
      push_token TEXT NOT NULL,
      push_kind TEXT NOT NULL CHECK (push_kind IN ('fcm','expo')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vault_pubkey TEXT NOT NULL,
      mode TEXT NOT NULL,
      tx_sig TEXT,
      status TEXT NOT NULL,
      reason TEXT,
      balance_delta TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_vault ON audit_events(vault_pubkey, created_at);
  `)
}

// ---------------------------------------------------------------------------
// Co-sign requests
// ---------------------------------------------------------------------------

export function insertCoSignRequest(row: Omit<CoSignRequestRow, 'id' | 'status' | 'final_tx_sig' | 'secp256r1_sig_hex' | 'hardware_pubkey_hex' | 'created_at' | 'updated_at'> & { id: string }): CoSignRequestRow {
  const stmt = db.prepare(`
    INSERT INTO cosign_requests (id, vault_pubkey, target_mint, quote_mint, amount_in, min_out, nonce, expires_at, raw_128_hex, failed_tx_sig, risk_json, status)
    VALUES (@id, @vault_pubkey, @target_mint, @quote_mint, @amount_in, @min_out, @nonce, @expires_at, @raw_128_hex, @failed_tx_sig, @risk_json, 'PENDING')
  `)
  stmt.run(row)
  return getCoSignRequest(row.id)!
}

export function getCoSignRequest(id: string): CoSignRequestRow | undefined {
  return db.prepare('SELECT * FROM cosign_requests WHERE id = ?').get(id) as CoSignRequestRow | undefined
}

export function listPendingCoSigns(vaultPubkey: string): CoSignRequestRow[] {
  return db
    .prepare(
      `SELECT * FROM cosign_requests WHERE vault_pubkey = ? AND status = 'PENDING' AND expires_at > ? ORDER BY created_at DESC`,
    )
    .all(vaultPubkey, Math.floor(Date.now() / 1000)) as CoSignRequestRow[]
}

export function updateCoSignStatus(id: string, status: CoSignStatus, extra: Partial<Pick<CoSignRequestRow, 'final_tx_sig' | 'secp256r1_sig_hex' | 'hardware_pubkey_hex'>> = {}): CoSignRequestRow | undefined {
  const stmt = db.prepare(`
    UPDATE cosign_requests
    SET status = @status,
        final_tx_sig = COALESCE(@final_tx_sig, final_tx_sig),
        secp256r1_sig_hex = COALESCE(@secp256r1_sig_hex, secp256r1_sig_hex),
        hardware_pubkey_hex = COALESCE(@hardware_pubkey_hex, hardware_pubkey_hex),
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id = @id
  `)
  stmt.run({
    id,
    status,
    final_tx_sig: extra.final_tx_sig ?? null,
    secp256r1_sig_hex: extra.secp256r1_sig_hex ?? null,
    hardware_pubkey_hex: extra.hardware_pubkey_hex ?? null,
  })
  return getCoSignRequest(id)
}

/** Expires stale PENDING rows — run on an interval and on read paths. */
export function expireStaleCoSigns(): number {
  const res = db
    .prepare(
      `UPDATE cosign_requests SET status = 'EXPIRED', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE status = 'PENDING' AND expires_at <= ?`,
    )
    .run(Math.floor(Date.now() / 1000))
  return res.changes
}

// ---------------------------------------------------------------------------
// Audit events
// ---------------------------------------------------------------------------

export function insertAuditEvent(row: Omit<AuditEventRow, 'id' | 'created_at'>): AuditEventRow {
  const stmt = db.prepare(`
    INSERT INTO audit_events (vault_pubkey, mode, tx_sig, status, reason, balance_delta)
    VALUES (@vault_pubkey, @mode, @tx_sig, @status, @reason, @balance_delta)
  `)
  const info = stmt.run(row)
  return getAuditEvent(Number(info.lastInsertRowid))!
}

export function getAuditEvent(id: number): AuditEventRow | undefined {
  return db.prepare('SELECT * FROM audit_events WHERE id = ?').get(id) as AuditEventRow | undefined
}

export function listAuditEvents(vaultPubkey: string, limit = 50): AuditEventRow[] {
  return db
    .prepare('SELECT * FROM audit_events WHERE vault_pubkey = ? ORDER BY id DESC LIMIT ?')
    .all(vaultPubkey, limit) as AuditEventRow[]
}

export function countBlockedEvents(vaultPubkey: string): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM audit_events WHERE vault_pubkey = ? AND mode = 'blocked'`)
    .get(vaultPubkey) as { n: number }
  return row.n
}

// ---------------------------------------------------------------------------
// Device push tokens
// ---------------------------------------------------------------------------

export function upsertDeviceToken(row: DeviceTokenRow): void {
  db.prepare(`
    INSERT INTO device_tokens (vault_pubkey, push_token, push_kind, updated_at)
    VALUES (@vault_pubkey, @push_token, @push_kind, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    ON CONFLICT(vault_pubkey) DO UPDATE SET
      push_token = excluded.push_token,
      push_kind = excluded.push_kind,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  `).run(row)
}

export function getDeviceToken(vaultPubkey: string): DeviceTokenRow | undefined {
  return db.prepare('SELECT * FROM device_tokens WHERE vault_pubkey = ?').get(vaultPubkey) as DeviceTokenRow | undefined
}
