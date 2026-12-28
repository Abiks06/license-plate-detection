import { engine } from '../engine/client';
import type { FoundPlate, Mode } from '../engine/types';

export type ReadPhoto = { file: Blob; name: string; url: string; width: number; height: number; takenAt: number; plates: FoundPlate[]; ms: number };

/** Opens a photo the right way up, at most `limit` pixels on its long side, and reads it. */
export async function readPhoto(file: File, mode: Mode = 'still', limit = 3200): Promise<ReadPhoto> {
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`${file.name} can’t be opened as a photo. JPEG, PNG and WebP work everywhere.`);
  }
  const scale = Math.min(1, limit / Math.max(image.width, image.height));
  if (scale < 1) {
    const small = await createImageBitmap(image, { resizeWidth: Math.round(image.width * scale), resizeHeight: Math.round(image.height * scale), resizeQuality: 'high' });
    image.close();
    image = small;
  }
  const { width, height } = image;
  const { plates, timing } = await engine.read(image, mode);
  return { file, name: file.name, url: URL.createObjectURL(file), width, height, takenAt: file.lastModified || Date.now(), plates, ms: timing.total };
}
