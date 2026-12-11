import { z } from 'zod';

export const STORAGE_KEYS = {
  progress: 'darkenergy:progress',
  settings: 'darkenergy:settings',
  editor: 'darkenergy:editor',
} as const;

export const STORAGE_VERSION = 3;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type StorageStatus = 'persistent' | 'memory';
export type StorageMigration = (record: Readonly<Record<string, unknown>>) => unknown;

export interface StorageMigrationConfig {
  currentVersion: number;
  /** Each function migrates the record from the numbered version to the next one. */
  migrations: Readonly<Record<number, StorageMigration>>;
}

const RecordSchema = z.record(z.string(), z.unknown());
const VersionSchema = z.number().int().positive();
const memory = new Map<string, string>();
const memoryOnlyKeys = new Set<string>();
const migrationsByKey = new Map<string, StorageMigrationConfig>();

let injectedAdapter: StorageLike | undefined;
let memoryOnlySession = false;

const memoryAdapter: StorageLike = {
  getItem(key) {
    return memory.get(key) ?? null;
  },
  setItem(key, value) {
    memory.set(key, value);
  },
  removeItem(key) {
    memory.delete(key);
  },
};

function warn(message: string, error?: unknown): void {
  try {
    if (error === undefined) console.warn(`[storage] ${message}`);
    else console.warn(`[storage] ${message}`, error);
  } catch {
    // Logging must never interrupt the game.
  }
}

function enterMemoryMode(message: string, error?: unknown): void {
  memoryOnlySession = true;
  warn(message, error);
}

function getPersistentAdapter(): StorageLike | null {
  if (memoryOnlySession) return null;
  if (injectedAdapter) return injectedAdapter;

  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch (error) {
    enterMemoryMode('localStorage недоступен; сохранение будет временным.', error);
    return null;
  }
}

function readRawValue(key: string): string | null {
  if (memory.has(key)) return memory.get(key) ?? null;
  if (memoryOnlySession || memoryOnlyKeys.has(key)) return null;

  const adapter = getPersistentAdapter();
  if (!adapter) {
    memoryOnlySession = true;
    return memory.get(key) ?? null;
  }

  try {
    const value = adapter.getItem(key);
    if (value === null || typeof value === 'string') return value;
    enterMemoryMode(`Хранилище вернуло некорректное значение для «${key}».`);
    return memory.get(key) ?? null;
  } catch (error) {
    enterMemoryMode(`Не удалось прочитать «${key}»; включено временное хранилище.`, error);
    return memory.get(key) ?? null;
  }
}

function writeRawValue(key: string, value: string): void {
  if (memoryOnlySession || memoryOnlyKeys.has(key)) {
    memory.set(key, value);
    return;
  }

  const adapter = getPersistentAdapter();
  if (!adapter) {
    memoryOnlySession = true;
    memory.set(key, value);
    return;
  }

  try {
    adapter.setItem(key, value);
    memory.delete(key);
  } catch (error) {
    // Keep the failure local to this key so a full editor draft cannot hide progress/settings.
    memoryOnlyKeys.add(key);
    memory.set(key, value);
    warn(`Не удалось записать «${key}»; значение доступно только до закрытия вкладки.`, error);
  }
}

function removeRawValue(key: string): void {
  memory.delete(key);

  if (memoryOnlySession) return;
  const adapter = getPersistentAdapter();
  if (!adapter) {
    memoryOnlySession = true;
    return;
  }

  try {
    adapter.removeItem(key);
    memoryOnlyKeys.delete(key);
  } catch (error) {
    memoryOnlyKeys.add(key);
    enterMemoryMode(`Не удалось удалить «${key}» из постоянного хранилища.`, error);
  }
}

function parseVersionedRecord(value: unknown): (Record<string, unknown> & { version: number }) | null {
  const object = RecordSchema.safeParse(value);
  if (!object.success) return null;

  const version = VersionSchema.safeParse(object.data.version);
  if (!version.success) return null;

  return { ...object.data, version: version.data };
}

function currentVersionFor(key: string, fallbackVersion: number): number {
  return migrationsByKey.get(key)?.currentVersion ?? fallbackVersion;
}

function validatedDefaults<T>(schema: z.ZodType<T>, defaults: T): T {
  try {
    const parsed = schema.safeParse(defaults);
    if (parsed.success) return parsed.data;
    warn('Переданные значения по умолчанию не проходят схему.');
  } catch (error) {
    warn('Не удалось проверить значения по умолчанию.', error);
  }
  return defaults;
}

function backupAndReturnDefaults<T>(
  key: string,
  raw: string,
  defaults: T,
  reason: string,
  error?: unknown,
): T {
  warn(`Запись «${key}» повреждена (${reason}); использованы значения по умолчанию.`, error);
  writeRawValue(`${key}:backup`, raw);
  return defaults;
}

/** Load a versioned record, run its migration chain, then validate the current shape with Zod. */
export function load<T extends { version: number }>(
  key: string,
  schema: z.ZodType<T>,
  defaults: T,
): T {
  const safeDefaults = validatedDefaults(schema, defaults);
  const raw = readRawValue(key);
  if (raw === null) return safeDefaults;

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (error) {
    return backupAndReturnDefaults(key, raw, safeDefaults, 'ошибка JSON.parse', error);
  }

  const parsedRecord = parseVersionedRecord(parsedJson);
  if (!parsedRecord) {
    return backupAndReturnDefaults(key, raw, safeDefaults, 'нет корректного поля version');
  }

  const targetVersion = currentVersionFor(key, safeDefaults.version);
  let record: Record<string, unknown> & { version: number } = parsedRecord;
  let migrated = false;

  if (record.version > targetVersion) {
    return backupAndReturnDefaults(key, raw, safeDefaults, `неизвестная версия ${record.version}`);
  }

  while (record.version < targetVersion) {
    const version = record.version;
    const migration = migrationsByKey.get(key)?.migrations[version];
    if (!migration) {
      return backupAndReturnDefaults(key, raw, safeDefaults, `нет миграции v${version} → v${version + 1}`);
    }

    try {
      const result = RecordSchema.safeParse(migration(record));
      if (!result.success) {
        return backupAndReturnDefaults(key, raw, safeDefaults, `ошибка миграции v${version} → v${version + 1}`);
      }
      record = { ...result.data, version: version + 1 };
      migrated = true;
    } catch (error) {
      return backupAndReturnDefaults(key, raw, safeDefaults, `ошибка миграции v${version} → v${version + 1}`, error);
    }
  }

  const result = schema.safeParse(record);
  if (!result.success) {
    return backupAndReturnDefaults(key, raw, safeDefaults, 'текущая Zod-схема не совпала', result.error);
  }

  if (migrated) save(key, result.data);
  return result.data;
}

/** Save a current versioned record. Validation of the domain shape belongs to the caller's schema. */
export function save<T extends { version: number }>(key: string, data: T): void {
  const record = parseVersionedRecord(data);
  if (!record) {
    warn(`Не удалось сохранить «${key}»: запись должна содержать положительную целую version.`);
    return;
  }

  const targetVersion = currentVersionFor(key, record.version);
  if (record.version !== targetVersion) {
    warn(`Не удалось сохранить «${key}»: ожидалась версия ${targetVersion}, получена ${record.version}.`);
    return;
  }

  try {
    const serialized = JSON.stringify(record);
    if (typeof serialized !== 'string') {
      warn(`Не удалось сериализовать «${key}».`);
      return;
    }
    writeRawValue(key, serialized);
  } catch (error) {
    warn(`Не удалось сериализовать «${key}».`, error);
  }
}

/** Register one key's sequential version migrations (for example 1: v1→v2, 2: v2→v3). */
export function registerMigrations(key: string, config: StorageMigrationConfig): void {
  if (!Number.isInteger(config.currentVersion) || config.currentVersion < 1) {
    warn(`Некорректная целевая версия миграций для «${key}».`);
    migrationsByKey.delete(key);
    return;
  }
  migrationsByKey.set(key, config);
}

/** Remove only the specified storage key. Related settings/editor keys are left untouched. */
export function remove(key: string): void {
  removeRawValue(key);
}

/** Exposes persistent versus tab-memory status for UI such as Settings. */
export function getStorageStatus(): StorageStatus {
  if (memoryOnlySession || memoryOnlyKeys.size > 0) return 'memory';
  return getPersistentAdapter() ? 'persistent' : 'memory';
}

/** Test seam and legacy bridge: browser storage access remains confined to this module. */
export function setStorageAdapter(adapter: StorageLike | undefined): void {
  injectedAdapter = adapter;
  memory.clear();
  memoryOnlyKeys.clear();
  memoryOnlySession = false;
}

/** Read/write support for the pre-#14 progress module while it is migrated in the next stage. */
export function readRaw(key: string): string | null {
  return readRawValue(key);
}

export function writeRaw(key: string, value: string): void {
  writeRawValue(key, value);
}
