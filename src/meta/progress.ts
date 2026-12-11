import { readRaw, writeRaw } from './storage';

const STORAGE_KEY = 'badland-clone-progress-v1';

export interface Progress {
  unlocked: string[];
  eggs: Record<string, number>;
}

const DEFAULT_PROGRESS: Progress = {
  unlocked: ['level-01'],
  eggs: {},
};

export function loadProgress(): Progress {
  try {
    const raw = readRaw(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PROGRESS };
    return { ...DEFAULT_PROGRESS, ...(JSON.parse(raw) as Partial<Progress>) };
  } catch {
    return { ...DEFAULT_PROGRESS };
  }
}

export function saveProgress(progress: Progress): void {
  try {
    const serialized = JSON.stringify(progress);
    if (typeof serialized === 'string') writeRaw(STORAGE_KEY, serialized);
  } catch (error) {
    console.warn('[progress] Не удалось сериализовать прогресс.', error);
  }
}
