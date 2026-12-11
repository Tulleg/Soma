import { drizzle } from "drizzle-orm/expo-sqlite";
import * as SQLite from "expo-sqlite";

import { ensureDatabaseSchema } from "./migrations";
import { schema } from "./schema";
import { seedDatabase, type AppDatabase, type SeedResult } from "./seed";

const DATABASE_NAME = "yoga_app.db";

let sqliteInstance: SQLite.SQLiteDatabase | null = null;
let drizzleInstance: AppDatabase | null = null;
let initialized = false;

function getNativeSqlite(): SQLite.SQLiteDatabase {
  if (!sqliteInstance) {
    sqliteInstance = SQLite.openDatabaseSync(DATABASE_NAME);
  }
  return sqliteInstance;
}

export function getDatabase(): AppDatabase {
  if (!drizzleInstance) {
    drizzleInstance = drizzle(getNativeSqlite(), { schema });
  }
  return drizzleInstance;
}

/**
 * Initialisiert und verifiziert das SQLite-Schema (idempotent, repariert
 * inkompatible Alt-Tabellen automatisch) und führt beim App-Start
 * den Zod-validierten Seeder für Wissensdatenbank & Default-Timer-Presets aus.
 */
export function initializeDatabase(): SeedResult | null {
  const nativeDb = getNativeSqlite();
  const db = getDatabase();

  if (initialized) {
    return null;
  }

  ensureDatabaseSchema(nativeDb);

  const result = seedDatabase(db);
  initialized = true;
  return result;
}
