import { getMeta, setMeta } from './db';
import {
  PHOTO_LAYOUT_KEY,
  PHOTO_LAYOUT_UPDATED_EVENT,
  sanitizePhotoLayouts,
} from './photo-layout';
import type { PhotoLayoutEntry } from './photo-layout';

function notifyPhotoLayoutUpdated(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(PHOTO_LAYOUT_UPDATED_EVENT));
}

export async function loadPhotoLayouts(): Promise<PhotoLayoutEntry[]> {
  try {
    const raw = await getMeta<unknown>(PHOTO_LAYOUT_KEY);
    return sanitizePhotoLayouts(raw);
  } catch {
    return [];
  }
}

export async function savePhotoLayouts(entries: PhotoLayoutEntry[], notify = true): Promise<void> {
  const clean = sanitizePhotoLayouts(entries);
  await setMeta(PHOTO_LAYOUT_KEY, clean);
  if (notify) notifyPhotoLayoutUpdated();
}

export async function readPhotoLayoutBackup(): Promise<PhotoLayoutEntry[]> {
  return loadPhotoLayouts();
}

export async function restorePhotoLayoutBackup(value: unknown): Promise<void> {
  const clean = sanitizePhotoLayouts(value);
  await setMeta(PHOTO_LAYOUT_KEY, clean);
  notifyPhotoLayoutUpdated();
}
