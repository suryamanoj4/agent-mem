export type SqlValue = string | number | bigint | null | Uint8Array;

export interface SqliteRunResult {
  readonly changes: number;
  readonly lastInsertRowid: number | bigint;
}

export interface SqliteStatement {
  run(...params: SqlValue[]): SqliteRunResult;
  get<T>(...params: SqlValue[]): T | undefined;
  all<T>(...params: SqlValue[]): T[];
}

export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

export interface SqliteDriver {
  open(path: string): Promise<SqliteDatabase>;
}

/** Node 22.5+ adapter. Bun hosts should provide a bun:sqlite driver instead. */
export class NodeSqliteDriver implements SqliteDriver {
  async open(path: string): Promise<SqliteDatabase> {
    const { DatabaseSync } = await import("node:sqlite");
    const database = new DatabaseSync(path);
    return {
      exec: (sql) => database.exec(sql),
      prepare: (sql) => {
        const statement = database.prepare(sql);
        return {
          run: (...params) => {
            const result = statement.run(...params);
            return {
              changes: Number(result.changes),
              lastInsertRowid: result.lastInsertRowid,
            };
          },
          get: <T>(...params: SqlValue[]) => statement.get(...params) as T | undefined,
          all: <T>(...params: SqlValue[]) => statement.all(...params) as T[],
        };
      },
      close: () => database.close(),
    };
  }
}
