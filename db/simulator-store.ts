interface SnapshotRow {
  slot: "A" | "B";
  sequence: number;
  payload: string;
  checksum: string;
  saved_at: number;
}

export interface StoredSnapshot {
  state: unknown;
  slot: "A" | "B";
  sequence: number;
  savedAt: number;
  redundancyHealthy: boolean;
}

interface RuntimeEnv {
  DB: D1Database;
}

const createTableSql = `
  CREATE TABLE IF NOT EXISTS simulator_snapshots (
    slot TEXT PRIMARY KEY CHECK (slot IN ('A', 'B')),
    sequence INTEGER NOT NULL,
    payload TEXT NOT NULL,
    checksum TEXT NOT NULL,
    saved_at INTEGER NOT NULL
  )
`;

async function getBinding() {
  const { env } = await import("cloudflare:workers");
  const runtime = env as unknown as RuntimeEnv;
  if (!runtime.DB) throw new Error("本地持久化数据库未绑定");
  return runtime.DB;
}

async function ensureSchema(db: D1Database) {
  await db.prepare(createTableSql).run();
}

function checksum(payload: string, sequence: number) {
  let hash = 0x811c9dc5;
  const source = `${sequence}:${payload}`;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export async function loadLatestSnapshot(): Promise<StoredSnapshot | null> {
  const db = await getBinding();
  await ensureSchema(db);
  const result = await db
    .prepare(
      "SELECT slot, sequence, payload, checksum, saved_at FROM simulator_snapshots ORDER BY sequence DESC",
    )
    .all<SnapshotRow>();

  const valid = (result.results ?? []).filter(
    (row) => row.checksum === checksum(row.payload, row.sequence),
  );
  const latest = valid[0];
  if (!latest) return null;

  return {
    state: JSON.parse(latest.payload),
    slot: latest.slot,
    sequence: latest.sequence,
    savedAt: latest.saved_at,
    redundancyHealthy: valid.length >= 2,
  };
}

export async function saveSnapshot(state: unknown): Promise<StoredSnapshot> {
  const db = await getBinding();
  await ensureSchema(db);
  const latest = await db
    .prepare("SELECT COALESCE(MAX(sequence), 0) AS sequence FROM simulator_snapshots")
    .first<{ sequence: number }>();
  const sequence = Number(latest?.sequence ?? 0) + 1;
  const slot: "A" | "B" = sequence % 2 === 1 ? "A" : "B";
  const payload = JSON.stringify(state);
  const digest = checksum(payload, sequence);
  const savedAt = Date.now();

  await db
    .prepare(
      `INSERT INTO simulator_snapshots (slot, sequence, payload, checksum, saved_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(slot) DO UPDATE SET
         sequence = excluded.sequence,
         payload = excluded.payload,
         checksum = excluded.checksum,
         saved_at = excluded.saved_at`,
    )
    .bind(slot, sequence, payload, digest, savedAt)
    .run();

  const rows = await db
    .prepare("SELECT slot, sequence, payload, checksum, saved_at FROM simulator_snapshots")
    .all<SnapshotRow>();
  const validRows = (rows.results ?? []).filter(
    (row) => row.checksum === checksum(row.payload, row.sequence),
  );

  return {
    state,
    slot,
    sequence,
    savedAt,
    redundancyHealthy: validRows.length >= 2,
  };
}
