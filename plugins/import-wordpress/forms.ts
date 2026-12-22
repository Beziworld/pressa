import { plain } from '@/core/util';

export interface Input { label: string; type: string; required: boolean; options: string }
export interface OldForm { title: string; recipient: string; button: string; inputs: Input[]; lost: string[] }

const TYPES: Record<string, string> = { text: 'text', url: 'text', email: 'email', tel: 'tel', number: 'number', range: 'number', date: 'date', textarea: 'textarea', select: 'select', radio: 'select', checkbox: 'checkbox', acceptance: 'checkbox' };
/** Parts that only guarded the old form; the forms here have their own protection. */
const GUARDS = /^(submit|captcha[cr]|recaptcha|turnstile|quiz|hidden|honeypot|count|response|step|group)$/;
const name = (value: string): string => { const words = value.replace(/^(your|field)-/, '').replace(/[-_]+/g, ' ').trim(); return words.charAt(0).toUpperCase() + words.slice(1); };
const tidy = (html: string): string => plain(html.replace(/<br\s*\/?>/gi, ' ')).replace(/\s*(\*|\((required|optional|wymagane|opcjonalnie|erforderlich)\)|:)\s*$/gi, '').replace(/\s*(\*|\((required|optional|wymagane|opcjonalnie|erforderlich)\)|:)\s*$/gi, '').trim();
const quoted = (text: string): string[] => [...text.matchAll(/"([^"]*)"|'([^']*)'/g)].map((match) => (match[1] ?? match[2]).split('|')[0].trim()).filter(Boolean);

/** Reads the template of a form made with Contact Form 7. */
export function readContactForm(title: string, template: string, mail: string): OldForm {
  const form: OldForm = { title, recipient: '', button: '', inputs: [], lost: [] };
  const recipient = /s:9:"recipient";s:\d+:"([^"]*)"/.exec(mail)?.[1]?.trim() ?? '';
  if (/^[^\s@<>,;[\]]+@[^\s@<>,;[\]]+\.[^\s@<>,;[\]]+$/.test(recipient)) form.recipient = recipient;
  let from = 0;
  for (const tag of template.matchAll(/\[([a-z_]+)(\*?)(?:\s+([^\]]*))?\](?:([\s\S]*?)\[\/\1\])?/gi)) {
    const [whole, rawKind, star, data = '', body = ''] = tag;
    const kind = rawKind.toLowerCase();
    // The words between the previous field and this one name it.
    const before = tidy(template.slice(from, tag.index).split(/<\/label>|<\/p>|\n\s*\n/i).filter((part) => tidy(part)).at(-1) ?? '');
    from = tag.index + whole.length;
    const values = quoted(data);
    if (kind === 'submit') { form.button = values[0] ?? ''; continue; }
    if (GUARDS.test(kind)) continue;
    const label = before || (/\bplaceholder\b|\bwatermark\b/.test(data) ? values[0] : '') || name(data.replace(/["'].*$/s, '').trim().split(/\s+/)[0] ?? '') || name(kind);
    const type = TYPES[kind];
    if (!type) { form.lost.push(`${label} [${kind}]`); continue; }
    if (kind === 'acceptance') form.inputs.push({ label: tidy(body) || label, type, required: !/\boptional\b/.test(data), options: '' });
    else if (kind === 'checkbox' && values.length > 1) for (const value of values.slice(0, 12)) form.inputs.push({ label: `${label}: ${value}`, type, required: false, options: '' });
    else form.inputs.push({ label: kind === 'checkbox' && values[0] ? values[0] : label, type, required: !!star, options: type === 'select' ? values.join('\n') : '' });
  }
  return form;
}

/** Reads a form made with WPForms, which keeps it as JSON. */
export function readWpForm(title: string, source: string): OldForm | null {
  let data: any;
  try { data = JSON.parse(source); } catch { return null; }
  const types: Record<string, string> = { ...TYPES, name: 'text', phone: 'tel', 'date-time': 'date', 'number-slider': 'number', 'gdpr-checkbox': 'checkbox' };
  const form: OldForm = { title: plain(String(data?.settings?.form_title ?? '')) || title, recipient: '', button: plain(String(data?.settings?.submit_text ?? '')), inputs: [], lost: [] };
  const recipient = String((Object.values(data?.settings?.notifications ?? {})[0] as any)?.email ?? '').trim();
  if (/^[^\s@<>,;{}]+@[^\s@<>,;{}]+\.[^\s@<>,;{}]+$/.test(recipient)) form.recipient = recipient;
  for (const field of Object.values(data?.fields ?? {}) as any[]) {
    const label = tidy(String(field?.label ?? '')) || name(String(field?.type ?? ''));
    if (GUARDS.test(field?.type) || ['divider', 'html', 'content', 'pagebreak', 'layout'].includes(field?.type)) continue;
    const type = types[field?.type];
    if (!type) { form.lost.push(`${label} [${field?.type}]`); continue; }
    const choices = Object.values(field.choices ?? {}).map((choice: any) => plain(String(choice?.label ?? ''))).filter(Boolean);
    const required = field.required === '1' || field.required === true;
    if (type === 'checkbox' && choices.length > 1) for (const choice of choices.slice(0, 12)) form.inputs.push({ label: `${label}: ${choice}`, type, required: false, options: '' });
    else form.inputs.push({ label: type === 'checkbox' && choices[0] ? choices[0] : label, type, required, options: type === 'select' ? choices.join('\n') : '' });
  }
  return form;
}
