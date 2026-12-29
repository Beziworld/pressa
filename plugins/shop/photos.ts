import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { dataDir } from '@/core/db';
import { writeWholeSync } from '@/core/whole-file';

const NAME = /^[a-f0-9]{32}\.webp$/;
export const isPhoto = (name: string): boolean => NAME.test(name);
/** How many pictures somebody may add at once. */
export const PHOTOS = 4;
const HEAVY = 12 * 1048576;
export const photosFrom = (form: FormData): File[] =>
  form.getAll('photos').filter((file): file is File => file instanceof File && file.size > 0);

/** Pictures from customers. They lie among the uploads, so backups hold them, but only the shop shows them. */
export function photoStore(name: string): {
  store: (files: File[]) => Promise<string[]>;
  read: (name: string) => Buffer | null;
  drop: (names: string[]) => void;
} {
  const folder = (): string => {
    const place = dataDir('uploads', 'private', name);
    if (!existsSync(place)) mkdirSync(place, { recursive: true, mode: 0o700 });
    return place;
  };
  return {
    /** Draws pictures anew: smaller, and without the place and the camera hidden inside. */
    async store(files) {
      const ready: Buffer[] = [];
      for (const file of files.slice(0, PHOTOS)) {
        if (file.size > HEAVY) throw new Error('To zdjęcie jest za duże. Najwyżej 12 MB.');
        try {
          ready.push(
            await sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 60_000_000 })
              .rotate()
              .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
              .webp({ quality: 80 })
              .toBuffer(),
          );
        } catch {
          throw new Error('Tego zdjęcia nie da się odczytać. Dodaj JPG, PNG albo WebP.');
        }
      }
      return ready.map((bytes) => {
        const file = `${randomBytes(16).toString('hex')}.webp`;
        writeWholeSync(path.join(folder(), file), bytes, 0o600);
        return file;
      });
    },
    read(file) {
      const place = path.join(folder(), file);
      return isPhoto(file) && existsSync(place) ? readFileSync(place) : null;
    },
    drop(names) {
      for (const file of names) if (isPhoto(file)) rmSync(path.join(folder(), file), { force: true });
    },
  };
}
