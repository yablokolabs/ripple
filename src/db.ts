import relate from "@relate/relate";

export type Row = Record<string, any>;
export const { Database } = relate;
export type Db = ReturnType<typeof Database.open>;
export type Conn = ReturnType<Db["connect"]>;

/** Open a store. Read-only by default so a judge's run never dirties the repo. */
export function open(path: string, writable = false): { db: Db; conn: Conn } {
  const db = Database.open(path, writable ? {} : { readOnly: true });
  return { db, conn: db.connect() };
}

export function rows(conn: Conn, q: string, params: Row = {}): Row[] {
  return conn.query(q, params).rows as Row[];
}
