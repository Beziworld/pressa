/** The typeface of printed documents, regular and bold, kept inside of the application. */
export const fonts = async (): Promise<Buffer[]> =>
  (await Promise.all([import('./pdf-fonts/onest-regular.ttf?inline'), import('./pdf-fonts/onest-bold.ttf?inline')])).map((file) =>
    Buffer.from(file.default.split(',')[1], 'base64'),
  );
