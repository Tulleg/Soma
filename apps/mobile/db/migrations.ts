import {
  CREATE_TABLES_SQL,
  CURRENT_SCHEMA_VERSION,
  EXPECTED_TABLE_SPECS,
  type AppTableName,
  type ExpectedTableSpec,
} from "./schema";

export interface SqlRunner {
  execSync(sql: string): void;
  getAllSync<T>(sql: string): T[];
}

interface TableInfoRow {
  name: string;
  pk: number;
}

interface UserVersionRow {
  user_version: number;
}

export interface SchemaEnsureResult {
  previousVersion: number;
  currentVersion: number;
  rebuiltTables: AppTableName[];
}

/**
 * Reihenfolge beim Entfernen veralteter/inkompatibler Tabellen:
 * Kind-Tabellen mit Foreign Keys (`progressions`) vor Eltern-Tabellen (`exercises`).
 */
const TABLE_DROP_ORDER: readonly AppTableName[] = [
  "progressions",
  "exercises",
  "course_templates",
  "user_profile",
  "user_plans",
  "active_session_state",
  "custom_timer_presets",
  "session_logs",
];

function matchesTableSpec(
  rows: readonly TableInfoRow[],
  expected: ExpectedTableSpec
): boolean {
  if (rows.length !== expected.columns.length) {
    return false;
  }

  const actualColumns = new Set(rows.map((row) => row.name));
  const hasAllColumns = expected.columns.every((column) =>
    actualColumns.has(column)
  );
  if (!hasAllColumns) {
    return false;
  }

  const primaryKeyColumns = rows
    .filter((row) => row.pk > 0)
    .map((row) => row.name);

  return (
    primaryKeyColumns.length === 1 &&
    primaryKeyColumns[0] === expected.primaryKey
  );
}

/**
 * Stellt sicher, dass alle 8 Tabellen gemäß DATA_CONTRACT.md exakt existieren.
 *
 * - Bestehende Tabellen mit passendem Schema bleiben vollständig erhalten
 *   (Nutzerdaten wie eigene Presets oder aktive Sessions gehen nicht verloren).
 * - Veraltete oder inkompatible Tabellen aus älteren App-/Expo-Go-Versionen
 *   (z. B. `exercises` ohne `goals_json`) werden atomar neu aufgebaut.
 * - Setzt `PRAGMA user_version` auf `CURRENT_SCHEMA_VERSION` und aktiviert
 *   `PRAGMA foreign_keys = ON`.
 */
export function ensureDatabaseSchema(runner: SqlRunner): SchemaEnsureResult {
  const versionRows = runner.getAllSync<UserVersionRow>("PRAGMA user_version;");
  const previousVersion = versionRows[0]?.user_version ?? 0;

  const mismatchedTables = new Set<AppTableName>();

  for (const tableName of TABLE_DROP_ORDER) {
    const tableInfo = runner.getAllSync<TableInfoRow>(
      `PRAGMA table_info("${tableName}");`
    );

    if (tableInfo.length === 0) {
      // Tabelle existiert noch nicht und wird über CREATE_TABLES_SQL angelegt.
      continue;
    }

    if (!matchesTableSpec(tableInfo, EXPECTED_TABLE_SPECS[tableName])) {
      mismatchedTables.add(tableName);
    }
  }

  // `progressions` referenziert `exercises(exercise_id)`: Wenn `exercises`
  // neu aufgebaut wird, muss `progressions` ebenfalls neu erzeugt werden.
  if (mismatchedTables.has("exercises")) {
    mismatchedTables.add("progressions");
  }

  const rebuiltTables = TABLE_DROP_ORDER.filter((tableName) =>
    mismatchedTables.has(tableName)
  );

  // SQLite erlaubt das Ändern von `PRAGMA foreign_keys` nur außerhalb einer Transaktion.
  runner.execSync("PRAGMA foreign_keys = OFF;");
  try {
    runner.execSync("BEGIN IMMEDIATE;");
    try {
      for (const tableName of rebuiltTables) {
        runner.execSync(`DROP TABLE IF EXISTS "${tableName}";`);
      }

      for (const statement of CREATE_TABLES_SQL) {
        runner.execSync(statement);
      }

      runner.execSync(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION};`);
      runner.execSync("COMMIT;");
    } catch (error) {
      try {
        runner.execSync("ROLLBACK;");
      } catch {
        // SQLite kann die Transaktion bei bestimmten Fehlern bereits zurückgerollt haben.
      }
      throw error;
    }
  } finally {
    runner.execSync("PRAGMA foreign_keys = ON;");
  }

  return {
    previousVersion,
    currentVersion: CURRENT_SCHEMA_VERSION,
    rebuiltTables,
  };
}
