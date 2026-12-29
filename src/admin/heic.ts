import { t } from './t';

/** Photographs of iPhones. Browsers other than Safari cannot show them, and neither can people who visit the site. */
export const isHeic = (file: File): boolean => /^image\/hei[cf]/.test(file.type) || /\.(heic|heif)$/i.test(file.name);

interface Decoded {
  get_width(): number;
  get_height(): number;
  is_primary?(): boolean;
  display(target: ImageData, done: (made: ImageData | null) => void): void;
  free?(): void;
}
/** The decoder weighs two megabytes, so it comes only with the first such photograph. */
async function unpack(file: File): Promise<HTMLCanvasElement> {
  const { default: start } = (await import('libheif-js/libheif-wasm/libheif-bundle.mjs')) as {
    default: (settings?: object) => { HeifDecoder: new () => { decode(bytes: ArrayBuffer): Decoded[] } } | Promise<any>;
  };
  const library = await start();
  const pictures = new library.HeifDecoder().decode(await file.arrayBuffer()) as Decoded[];
  const picture = pictures.find((item) => item.is_primary?.()) ?? pictures[0];
  if (!picture) throw new Error('empty');
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: picture.get_width(), height: picture.get_height() });
  const context = canvas.getContext('2d')!;
  const target = context.createImageData(canvas.width, canvas.height);
  await new Promise<void>((resolve, reject) => {
    picture.display(target, (made) => (made ? resolve() : reject(new Error('display'))));
  });
  context.putImageData(target, 0, 0);
  for (const item of pictures) item.free?.();
  return canvas;
}
async function open(file: File): Promise<HTMLCanvasElement> {
  const picture = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!picture) return unpack(file);
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: picture.width, height: picture.height });
  canvas.getContext('2d')!.drawImage(picture, 0, 0);
  picture.close();
  return canvas;
}
/** The same photograph as a JPEG, which every browser and program opens. */
export async function fromHeic(file: File): Promise<File> {
  try {
    const canvas = await open(file);
    const made = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', 0.92);
    });
    if (!made) throw new Error('empty');
    return new File([made], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg', lastModified: file.lastModified });
  } catch {
    throw new Error(t('Nie udało się odczytać zdjęcia HEIC. Zapisz je w telefonie jako JPEG i dodaj ponownie.'));
  }
}
