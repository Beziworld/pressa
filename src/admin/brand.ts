import { darkAccent } from '@/core/look';
import { isColor, mix, readable } from '@/core/colors';
import { findMedia, mediaUrl } from '@/core/media';
import { option } from '@/core/options';

/** Colours of the panel of an agency, counted from one colour for both modes. */
export function panelStyle(): string | undefined {
  const color = option('panel_color');
  if (!isColor(color)) return undefined;
  const pale = darkAccent({ accent: color });
  const both = (light: string, dark: string): string => `light-dark(${light},${dark})`;
  return Object.entries({
    '--accent': both(color, pale),
    '--accent-deep': both(mix(color, '#000000', 0.82), mix(pale, '#ffffff', 0.8)),
    '--on-accent': both(readable(color), readable(pale)),
    '--accent-soft': both(mix(color, '#ffffff', 0.12), mix(color, '#12151c', 0.35)),
    '--fill': both(color, color),
    '--fill-deep': both(mix(color, '#000000', 0.82), mix(color, '#000000', 0.82)),
  })
    .map(([name, value]) => `${name}:${value}`)
    .join(';');
}
export const panelLogo = async (): Promise<string> => {
  const media = await findMedia(option('panel_logo'));
  return media ? mediaUrl(media, 'thumbnail') : '/favicon.svg';
};
