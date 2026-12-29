import { fits } from '../box/package.ts';
import { language } from './i18n.ts';
import { option } from './options.ts';

/** Versions of a packaged plugin that are known to be harmful or to have a serious flaw, as the catalogue names them. */
export interface BadVersion {
  slug: string;
  /** A range such as `<1.4.2` or `>=2.0 <2.0.3`. */
  versions: string;
  /** Key of the author; without it the entry is about every author of a plugin with this name. */
  key?: string;
  /** What is wrong, by language. English is the one everybody gets when theirs is missing. */
  reason: Record<string, string>;
  /** Page with the details. */
  url?: string;
}
const RANGE = /^[<>=\d.\s]{1,60}$/;
/** Leaves only entries that can be understood, so a broken line does not take the others away. */
export const readBad = (list: unknown): BadVersion[] =>
  (Array.isArray(list) ? list : []).filter(
    (item): item is BadVersion =>
      !!item &&
      typeof item.slug === 'string' &&
      typeof item.versions === 'string' &&
      RANGE.test(item.versions) &&
      !!item.reason &&
      typeof item.reason === 'object' &&
      typeof item.reason.en === 'string' &&
      (item.url === undefined || /^https:\/\//.test(String(item.url))),
  );
/** The entry about a version, from the list read last; it works also when the catalogue is out of reach. */
export const badVersion = (slug: string, version: string, key: string): BadVersion | undefined =>
  option<BadVersion[]>('packages_bad', []).find(
    (item) => item.slug === slug && (!item.key || item.key === key) && fits(version, item.versions),
  );
export const badReason = (item: BadVersion): string => item.reason[language()] ?? item.reason.en;
