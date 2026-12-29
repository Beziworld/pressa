/** Cookies that code of each purpose leaves on the address of the site, so that they can go together with the consent. */
const LEFT: Record<string, RegExp> = {
  statistics: /^(_ga$|_ga_|_gid$|_gat|_hj|_clck$|_clsk$|_pk_)/,
  marketing: /^(_gcl_|_fbp$|_fbc$|_ttp$|_tt_|li_fat_id$|__hs|hubspotutk$)/,
};
/** Mark by which the server knows what a visitor has agreed to measure. */
export const MARK = 'measure_ok';

export const cookiesOf = (purpose: string, names: string[]): string[] => names.filter((name) => LEFT[purpose]?.test(name));
/** The mark without purposes the visitor does not agree to. */
export const markAfter = (mark: string, choices: Record<string, boolean>): string =>
  mark
    .split('.')
    .filter((name) => choices[name])
    .join('.');
/** A cookie is removed only under the domain it was set for, which a page cannot read, so every possible one is tried. */
export const domainsOf = (host: string): string[] => {
  const parts = host.split('.');
  return ['', ...(/^[\d.]+$|:/.test(host) ? [] : parts.slice(0, -1).map((_, index) => `.${parts.slice(index).join('.')}`))];
};
