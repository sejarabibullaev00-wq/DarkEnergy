import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  getStorageStatus,
  load,
  registerMigrations,
  remove,
  save,
  setStorageAdapter,
  type StorageLike,
} from './storage';

const RecordSchema = z.object({ version: z.literal(3), value: z.number() });
const Defaults = { version: 3 as const, value: 0 };

function makeAdapter(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const adapter: StorageLike = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => { values.delete(key); },
  };
  return { adapter, values };
}

describe('storage wrapper', () => {
  beforeEach(() => setStorageAdapter(makeAdapter().adapter));
  afterEach(() => {
    setStorageAdapter(undefined);
    vi.restoreAllMocks();
  });

  it('returns defaults for a missing record and reads a saved record', () => {
    const { values } = makeAdapter();
    const adapter: StorageLike = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => { values.delete(key); },
    };
    setStorageAdapter(adapter);

    expect(load('test:data', RecordSchema, Defaults)).toEqual(Defaults);
    expect(getStorageStatus()).toBe('persistent');
    save('test:data', { version: 3, value: 42 });
    expect(load('test:data', RecordSchema, Defaults)).toEqual({ version: 3, value: 42 });
  });

  it('backs up invalid JSON, warns, and returns defaults', () => {
    const { adapter, values } = makeAdapter({ 'test:data': '{invalid' });
    setStorageAdapter(adapter);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(load('test:data', RecordSchema, Defaults)).toEqual(Defaults);
    expect(values.get('test:data:backup')).toBe('{invalid');
    expect(warning).toHaveBeenCalled();
  });

  it('backs up valid JSON that fails the current Zod schema', () => {
    const raw = JSON.stringify({ version: 3, value: 'wrong' });
    const { adapter, values } = makeAdapter({ 'test:data': raw });
    setStorageAdapter(adapter);

    expect(load('test:data', RecordSchema, Defaults)).toEqual(Defaults);
    expect(values.get('test:data:backup')).toBe(raw);
  });

  it('keeps progress, settings, and editor records isolated', () => {
    const corruptProgress = '{broken';
    const { adapter, values } = makeAdapter({
      'darkenergy:progress': corruptProgress,
      'darkenergy:settings': JSON.stringify({ version: 3, value: 2 }),
      'darkenergy:editor': JSON.stringify({ version: 3, value: 3 }),
    });
    setStorageAdapter(adapter);

    expect(load('darkenergy:progress', RecordSchema, Defaults)).toEqual(Defaults);
    expect(load('darkenergy:settings', RecordSchema, Defaults)).toEqual({ version: 3, value: 2 });
    expect(load('darkenergy:editor', RecordSchema, Defaults)).toEqual({ version: 3, value: 3 });
    expect(values.get('darkenergy:progress:backup')).toBe(corruptProgress);
  });

  it('runs migrations sequentially and saves the current version', () => {
    const raw = JSON.stringify({ version: 1, value: 1 });
    const { adapter, values } = makeAdapter({ 'test:migrate': raw });
    setStorageAdapter(adapter);
    registerMigrations('test:migrate', {
      currentVersion: 3,
      migrations: {
        1: (record) => ({ ...record, value: Number(record.value) + 1 }),
        2: (record) => ({ ...record, value: Number(record.value) + 1 }),
      },
    });

    expect(load('test:migrate', RecordSchema, Defaults)).toEqual({ version: 3, value: 3 });
    expect(JSON.parse(values.get('test:migrate') ?? 'null')).toEqual({ version: 3, value: 3 });
  });

  it('backs up unknown versions and versions with a missing migration', () => {
    const unknown = JSON.stringify({ version: 4, value: 9 });
    const unmigratable = JSON.stringify({ version: 1, value: 9 });
    const { adapter, values } = makeAdapter({
      'test:future': unknown,
      'test:old': unmigratable,
    });
    setStorageAdapter(adapter);
    registerMigrations('test:old', { currentVersion: 3, migrations: {} });

    expect(load('test:future', RecordSchema, Defaults)).toEqual(Defaults);
    expect(load('test:old', RecordSchema, Defaults)).toEqual(Defaults);
    expect(values.get('test:future:backup')).toBe(unknown);
    expect(values.get('test:old:backup')).toBe(unmigratable);
  });

  it('uses memory after getItem throws and keeps later writes available', () => {
    const broken: StorageLike = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    setStorageAdapter(broken);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(load('test:data', RecordSchema, Defaults)).toEqual(Defaults);
    save('test:data', { version: 3, value: 8 });
    expect(load('test:data', RecordSchema, Defaults)).toEqual({ version: 3, value: 8 });
    expect(getStorageStatus()).toBe('memory');
  });

  it('keeps a quota-failed key in memory without hiding other keys', () => {
    const { adapter, values } = makeAdapter({
      'test:progress': JSON.stringify({ version: 3, value: 1 }),
      'test:settings': JSON.stringify({ version: 3, value: 2 }),
    });
    const quotaAdapter: StorageLike = {
      getItem: adapter.getItem,
      setItem: (key, value) => {
        if (key === 'test:progress') throw new Error('QuotaExceededError');
        adapter.setItem(key, value);
      },
      removeItem: adapter.removeItem,
    };
    setStorageAdapter(quotaAdapter);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    save('test:progress', { version: 3, value: 7 });
    expect(load('test:progress', RecordSchema, Defaults)).toEqual({ version: 3, value: 7 });
    expect(load('test:settings', RecordSchema, Defaults)).toEqual({ version: 3, value: 2 });
    expect(getStorageStatus()).toBe('memory');
    expect(values.get('test:progress')).toBe(JSON.stringify({ version: 3, value: 1 }));
  });

  it('does not let a backup write failure throw', () => {
    const adapter: StorageLike = {
      getItem: (key) => key === 'test:data' ? '{broken' : null,
      setItem: (key) => {
        if (key.endsWith(':backup')) throw new Error('quota');
      },
      removeItem: () => undefined,
    };
    setStorageAdapter(adapter);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(() => load('test:data', RecordSchema, Defaults)).not.toThrow();
    expect(getStorageStatus()).toBe('memory');
  });

  it('handles JSON.stringify failures without throwing', () => {
    const cyclic: { version: number; value: number; self?: unknown } = { version: 3, value: 1 };
    cyclic.self = cyclic;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(() => save('test:cyclic', cyclic)).not.toThrow();
    expect(load('test:cyclic', RecordSchema, Defaults)).toEqual(Defaults);
  });

  it('handles removeItem failures without throwing', () => {
    setStorageAdapter({
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => { throw new Error('blocked'); },
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(() => remove('test:data')).not.toThrow();
    expect(getStorageStatus()).toBe('memory');
  });

  it('falls back to memory when obtaining window.localStorage throws', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      get: () => { throw new Error('privacy mode'); },
    });
    setStorageAdapter(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      expect(load('test:data', RecordSchema, Defaults)).toEqual(Defaults);
      save('test:data', { version: 3, value: 5 });
      expect(load('test:data', RecordSchema, Defaults)).toEqual({ version: 3, value: 5 });
      expect(getStorageStatus()).toBe('memory');
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });
});
