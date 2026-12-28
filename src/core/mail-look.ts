import { applyFilters } from './hooks.ts';
import { findMedia, mediaUrl } from './media.ts';
import { option, siteAddress } from './options.ts';
import { escapeHtml } from './util.ts';

/** What makes a message look like the site. Plugins and the theme change it with the `mail.look` filter. */
export interface MailLook {
  /** Address of a picture; without it the name of the site is shown. */ logo: string;
  color: string;
  footer: string;
}

const FONT = "font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const channels = (color: string): number[] => {
  const hex = color.replace('#', '');
  return (hex.length < 6 ? [...hex.slice(0, 3)].map((digit) => digit + digit) : hex.match(/../g)!.slice(0, 3)).map((part) =>
    parseInt(part, 16),
  );
};
const light = (rgb: number[]): number =>
  rgb
    .map((value) => value / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
/** The colour itself, or its nearest darker shade that can be read on white. */
export function readable(color: string): string {
  let rgb = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) ? channels(color) : [33, 69, 214];
  while (1.05 / (light(rgb) + 0.05) < 4.5) rgb = rgb.map((value) => Math.floor(value * 0.92));
  return `#${rgb.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Puts the text of a message into the frame of the site. Mail programs know little of today's CSS,
 * so the frame is a table with styles written on each element. A whole document is left as it is.
 */
export async function dress(html: string): Promise<string> {
  if (/^\s*(<!doctype|<html)/i.test(html)) return html;
  const picture = await findMedia(option('mail_logo'));
  const absolute = (address: string): string => (address.startsWith('/') ? siteAddress() + address : address);
  const look = await applyFilters('mail.look', {
    logo: picture ? absolute(mediaUrl(picture)) : '',
    color: '',
    footer: option('mail_footer'),
  });
  const color = readable(look.color);
  const name = escapeHtml(option('site_title'));
  const body = html.replace(/<a (?![^>]*\bstyle=)/gi, `<a style="color:${color}" `);
  const footer = look.footer.trim() ? `${escapeHtml(look.footer.trim()).replace(/\r?\n/g, '<br>')}<br>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"></head><body style="margin:0;padding:0;background:#f3f4f6"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-top:4px solid ${color};border-radius:6px"><tr><td style="padding:26px 30px 0;${FONT};font-size:18px;font-weight:700;color:#16181d">${look.logo ? `<img src="${escapeHtml(look.logo)}" alt="${name}" height="44" style="display:block;height:44px;width:auto;max-width:100%;border:0">` : name}</td></tr><tr><td style="padding:10px 30px 26px;${FONT};font-size:16px;line-height:1.6;color:#16181d;overflow-wrap:anywhere">${body}</td></tr></table><p style="max-width:600px;margin:16px auto 0;${FONT};font-size:13px;line-height:1.5;color:#5b6170">${footer}<a href="${escapeHtml(siteAddress())}" style="color:#5b6170">${escapeHtml(siteAddress().replace(/^https?:\/\//, ''))}</a></p></td></tr></table></body></html>`;
}
