import type { Database } from "bun:sqlite";

export class KvStore {
  constructor(private readonly db: Database) {}

  set(namespace: string, key: string, value: unknown): void {
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO kv_entries (namespace, key, value_json, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(namespace, key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(namespace, key, JSON.stringify(value), now);
  }

  get<T = unknown>(namespace: string, key: string): T | null {
    const row = this.db
      .query<{ value_json: string }, [string, string]>(
        "SELECT value_json FROM kv_entries WHERE namespace = ?1 AND key = ?2"
      )
      .get(namespace, key);
    if (!row) {
      return null;
    }
    return JSON.parse(row.value_json) as T;
  }

  delete(namespace: string, key: string): boolean {
    const result = this.db
      .query("DELETE FROM kv_entries WHERE namespace = ?1 AND key = ?2")
      .run(namespace, key);
    return result.changes > 0;
  }

  list(namespace: string): Record<string, unknown> {
    const rows = this.db
      .query<{ key: string; value_json: string }, [string]>(
        "SELECT key, value_json FROM kv_entries WHERE namespace = ?1 ORDER BY key ASC"
      )
      .all(namespace);
    const out: Record<string, unknown> = {};
    for (const row of rows) {
      out[row.key] = JSON.parse(row.value_json);
    }
    return out;
  }
}
