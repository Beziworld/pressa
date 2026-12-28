import { plain } from '@/core/util';

export interface Input {
  label: string;
  type: string;
  required: boolean;
  options: string;
  show_if?: string;
  show_value?: string;
  formula?: string;
  consent?: string;
}
export interface OldForm {
  title: string;
  recipient: string;
  button: string;
  inputs: Input[];
  lost: string[];
}

const TYPES: Record<string, string> = {
  text: 'text',
  url: 'text',
  email: 'email',
  tel: 'tel',
  number: 'number',
  range: 'number',
  date: 'date',
  textarea: 'textarea',
  file: 'file',
  select: 'select',
  radio: 'select',
  checkbox: 'checkbox',
  acceptance: 'checkbox',
};
/** Parts that only guarded the old form; the forms here have their own protection. */
const GUARDS = /^(submit|captcha[cr]|recaptcha|turnstile|quiz|hidden|honeypot|count|response|step|group)$/;
const name = (value: string): string => {
  const words = value
    .replace(/^(your|field)-/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const tidy = (html: string): string =>
  plain(html.replace(/<br\s*\/?>/gi, ' '))
    .replace(/\s*(\*|\((required|optional|wymagane|opcjonalnie|erforderlich)\)|:)\s*$/gi, '')
    .replace(/\s*(\*|\((required|optional|wymagane|opcjonalnie|erforderlich)\)|:)\s*$/gi, '')
    .trim();
const quoted = (text: string): string[] =>
  [...text.matchAll(/"([^"]*)"|'([^']*)'/g)].map((match) => (match[1] ?? match[2]).split('|')[0].trim()).filter(Boolean);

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
    const before = tidy(
      template
        .slice(from, tag.index)
        .split(/<\/label>|<\/p>|\n\s*\n/i)
        .filter((part) => tidy(part))
        .at(-1) ?? '',
    );
    from = tag.index + whole.length;
    const values = quoted(data);
    if (kind === 'submit') {
      form.button = values[0] ?? '';
      continue;
    }
    if (GUARDS.test(kind)) continue;
    const label =
      before ||
      (/\bplaceholder\b|\bwatermark\b/.test(data) ? values[0] : '') ||
      name(
        data
          .replace(/["'].*$/s, '')
          .trim()
          .split(/\s+/)[0] ?? '',
      ) ||
      name(kind);
    const type = TYPES[kind];
    if (!type) {
      form.lost.push(`${label} [${kind}]`);
      continue;
    }
    if (kind === 'acceptance') form.inputs.push({ label: tidy(body) || label, type, required: !/\boptional\b/.test(data), options: '' });
    else if (kind === 'checkbox' && values.length > 1)
      form.inputs.push({ label, type: 'checkboxes', required: !!star, options: values.join('\n') });
    else
      form.inputs.push({
        label: kind === 'checkbox' && values[0] ? values[0] : label,
        type,
        required: !!star,
        options: type === 'select' ? values.join('\n') : '',
      });
  }
  return form;
}

export type Maker = 'contact-form-7' | 'wpforms' | 'gravity' | 'fluent' | 'elementor';
/** Reads an export file of WPForms, Gravity Forms or Fluent Forms and says which of them it is. Each form has the number short codes use. */
export function readForms(source: string): { maker: Maker; id: string; form: OldForm }[] {
  let data: any;
  try {
    data = JSON.parse(source.replace(/^\uFEFF/, ''));
  } catch {
    data = null;
  }
  const items: any[] = data && typeof data === 'object' ? Object.values(data).filter((item) => item && typeof item === 'object') : [];
  if (items.length && items.every((item) => 'form_fields' in item))
    return items.map((item) => ({ maker: 'fluent', id: String(item.id ?? ''), form: readFluentForm(item) }));
  if (items.length && !Array.isArray(data) && items.every((item) => Array.isArray(item.fields)))
    return items.map((item) => ({ maker: 'gravity', id: String(item.id ?? ''), form: readGravityForm(item) }));
  if (items.length && Array.isArray(data) && items.every((item) => 'fields' in item))
    return readWpForms(source).map((item) => ({ maker: 'wpforms', ...item }));
  throw new Error('To nie jest plik eksportu WPForms, Gravity Forms ani Fluent Forms.');
}
const address = (value: unknown): string => {
  const text = String(value ?? '')
    .split(',')[0]
    .trim();
  return /^[^\s@<>,;{}]+@[^\s@<>,;{}]+\.[^\s@<>,;{}]+$/.test(text) ? text : '';
};
const yes = (value: unknown): boolean => value === true || value === 1 || value === '1' || value === 'true';
/** Adds a field the same way for every maker: one box is a consent, several are a choice. */
function put(form: OldForm, type: string | undefined, kind: string, field: Input): void {
  if (!type) {
    form.lost.push(`${field.label} [${kind}]`);
    return;
  }
  const options = field.options.split('\n').filter(Boolean);
  const base = { ...field, type, options: ['select', 'checkboxes'].includes(type) ? field.options : '' };
  if (type !== 'checkbox') form.inputs.push(base);
  else if (options.length > 1) form.inputs.push({ ...base, type: 'checkboxes', options: field.options });
  else form.inputs.push({ ...base, label: options[0] || field.label });
}

export function readGravityForm(data: any): OldForm {
  const types: Record<string, string> = {
    ...TYPES,
    name: 'text',
    phone: 'tel',
    website: 'text',
    address: 'text',
    multiselect: 'checkboxes',
    fileupload: 'file',
    consent: 'consent',
    signature: 'signature',
    multi_choice: 'checkbox',
  };
  const notice = (Object.values(data?.notifications ?? {}) as any[]).find((item) => item?.toType !== 'field');
  const form: OldForm = {
    title: plain(String(data?.title ?? '')) || 'Gravity Forms',
    recipient: address(notice?.to),
    button: plain(String(data?.button?.text ?? '')),
    inputs: [],
    lost: [],
  };
  const labels = new Map<string, string>((data?.fields ?? []).map((field: any) => [String(field?.id), tidy(String(field?.label ?? ''))]));
  for (const field of data?.fields ?? []) {
    const kind = String(field?.type ?? '');
    if (GUARDS.test(kind) || ['html', 'page', 'password'].includes(kind) || yes(field.adminOnly)) continue;
    const label = tidy(String(field?.label ?? '')) || name(kind);
    if (kind === 'section') {
      form.lost.push(`${label} [section]`);
      continue;
    }
    // One rule about one field has a counterpart here; anything wider is named in the report.
    const rules: any[] = field.conditionalLogic?.rules ?? [];
    const simple =
      rules.length > 0 &&
      field.conditionalLogic.actionType === 'show' &&
      rules.every((rule) => rule.operator === 'is' && rule.fieldId === rules[0].fieldId) &&
      (rules.length === 1 || field.conditionalLogic.logicType === 'any');
    const depends = simple ? labels.get(String(rules[0].fieldId)) : '';
    if (rules.length && !depends) form.lost.push(`${label} [conditional logic]`);
    put(form, types[kind], kind, {
      label,
      type: '',
      required: yes(field.isRequired),
      options: (field.choices || [])
        .map((choice: any) => plain(String(choice?.text ?? '')))
        .filter(Boolean)
        .join('\n'),
      ...(kind === 'consent' ? { consent: tidy([field.checkboxLabel, field.description].filter(Boolean).join(' ')) } : {}),
      ...(depends
        ? {
            show_if: depends,
            show_value: rules
              .map((rule) => plain(String(rule.value ?? '')))
              .filter(Boolean)
              .join('\n'),
          }
        : {}),
    });
  }
  return form;
}

export function readFluentForm(data: any): OldForm {
  const types: Record<string, string> = {
    input_text: 'text',
    input_email: 'email',
    input_url: 'text',
    input_mask: 'text',
    input_number: 'number',
    rangeslider: 'number',
    ratings: 'select',
    phone: 'tel',
    textarea: 'textarea',
    input_date: 'date',
    select: 'select',
    select_country: 'text',
    input_radio: 'select',
    input_checkbox: 'checkbox',
    multi_select: 'checkboxes',
    input_file: 'file',
    input_image: 'file',
    terms_and_condition: 'consent',
    gdpr_agreement: 'consent',
    signature: 'signature',
  };
  const fields = typeof data?.form_fields === 'string' ? JSON.parse(data.form_fields) : (data?.form_fields ?? {});
  const notices = (data?.metas ?? [])
    .filter((meta: any) => meta?.meta_key === 'notifications')
    .map((meta: any) => {
      try {
        return typeof meta.value === 'string' ? JSON.parse(meta.value) : meta.value;
      } catch {
        return {};
      }
    });
  const form: OldForm = {
    title: plain(String(data?.title ?? '')) || 'Fluent Forms',
    recipient: address(notices[0]?.sendTo?.email),
    button: plain(String(fields.submitButton?.settings?.button_ui?.text ?? '')),
    inputs: [],
    lost: [],
  };
  const walk = (list: any[]): void => {
    for (const field of list) {
      const kind = String(field?.element ?? '');
      const settings = field?.settings ?? {};
      if (kind === 'container') {
        for (const column of field.columns ?? []) walk(Object.values(column?.fields ?? {}));
        continue;
      }
      if (kind === 'input_name' || kind === 'address') {
        walk(Object.values(field.fields ?? {}).filter((part: any) => part?.settings?.visible !== false));
        continue;
      }
      if (/^(input_hidden|custom_html|section_break|form_step|recaptcha|hcaptcha|turnstile|shortcode|input_password)$/.test(kind)) continue;
      const label = tidy(String(settings.label || settings.admin_field_label || '')) || name(String(field?.attributes?.name ?? kind));
      const choices: string[] = (settings.advanced_options ?? Object.values(field.options ?? {}).map((text) => ({ label: text })))
        .map((choice: any) => plain(String(choice?.label ?? '')))
        .filter(Boolean);
      put(form, types[kind], kind, {
        label,
        type: '',
        required: yes(settings.validation_rules?.required?.value),
        options: choices.join('\n'),
        ...(types[kind] === 'consent' ? { consent: tidy(String(settings.tnc_html ?? '')) } : {}),
      });
    }
  };
  walk(Object.values(fields.fields ?? {}));
  return form;
}

/** Finds the forms among the parts of a page built with Elementor. */
export function readElementorForms(source: string): { id: string; form: OldForm }[] {
  let tree: unknown;
  try {
    tree = JSON.parse(source);
  } catch {
    return [];
  }
  const found: { id: string; form: OldForm }[] = [];
  const types: Record<string, string> = { ...TYPES, upload: 'file', time: 'text' };
  const walk = (parts: unknown): void => {
    if (!Array.isArray(parts)) return;
    for (const part of parts) {
      if (part?.widgetType === 'form') {
        const settings = part.settings ?? {};
        const form: OldForm = {
          title: plain(String(settings.form_name ?? '')) || 'Elementor',
          recipient: address(settings.email_to),
          button: plain(String(settings.button_text ?? '')),
          inputs: [],
          lost: [],
        };
        for (const field of settings.form_fields ?? []) {
          // Elementor leaves out the kind of a plain text field, because it is the default.
          const kind = String(field?.field_type ?? 'text');
          if (GUARDS.test(kind) || ['html', 'recaptcha_v3', 'password'].includes(kind)) continue;
          const label = tidy(String(field.field_label || field.placeholder || '')) || name(String(field.custom_id ?? kind));
          put(form, types[kind], kind, {
            label,
            type: '',
            required: yes(field.required),
            options: String(field.field_options ?? '')
              .split('\n')
              .map((line) => plain(line.split('|')[0]))
              .filter(Boolean)
              .join('\n'),
            ...(kind === 'acceptance' && field.acceptance_text ? { options: tidy(String(field.acceptance_text)) } : {}),
          });
        }
        found.push({ id: String(part.id ?? found.length), form });
      }
      walk(part?.elements);
    }
  };
  walk(tree);
  return found;
}

/** Reads the file WPForms exports: a list of forms, each with the number short codes use. */
export function readWpForms(source: string): { id: string; form: OldForm }[] {
  let list: unknown;
  try {
    list = JSON.parse(source.replace(/^\uFEFF/, ''));
  } catch {
    list = null;
  }
  if (!Array.isArray(list) || !list.every((item) => item && typeof item === 'object' && 'fields' in item))
    throw new Error('To nie jest plik eksportu WPForms.');
  return list.map((item) => ({ id: String(item.id ?? ''), form: readWpForm(item) }));
}
export function readWpForm(data: any): OldForm {
  const types: Record<string, string> = {
    ...TYPES,
    name: 'text',
    phone: 'tel',
    'date-time': 'date',
    'number-slider': 'number',
    'file-upload': 'file',
    'gdpr-checkbox': 'checkbox',
  };
  const form: OldForm = {
    title: plain(String(data?.settings?.form_title ?? '')) || 'WPForms',
    recipient: '',
    button: plain(String(data?.settings?.submit_text ?? '')),
    inputs: [],
    lost: [],
  };
  const recipient = String((Object.values(data?.settings?.notifications ?? {})[0] as any)?.email ?? '').trim();
  if (/^[^\s@<>,;{}]+@[^\s@<>,;{}]+\.[^\s@<>,;{}]+$/.test(recipient)) form.recipient = recipient;
  for (const field of Object.values(data?.fields ?? {}) as any[]) {
    const label = tidy(String(field?.label ?? '')) || name(String(field?.type ?? ''));
    if (GUARDS.test(field?.type) || ['divider', 'html', 'content', 'pagebreak', 'layout'].includes(field?.type)) continue;
    const type = types[field?.type];
    if (!type) {
      form.lost.push(`${label} [${field?.type}]`);
      continue;
    }
    const choices = Object.values(field.choices ?? {})
      .map((choice: any) => plain(String(choice?.label ?? '')))
      .filter(Boolean);
    const required = field.required === '1' || field.required === true;
    if (type === 'checkbox' && choices.length > 1) form.inputs.push({ label, type: 'checkboxes', required, options: choices.join('\n') });
    else
      form.inputs.push({
        label: type === 'checkbox' && choices[0] ? choices[0] : label,
        type,
        required,
        options: type === 'select' ? choices.join('\n') : '',
      });
  }
  return form;
}
