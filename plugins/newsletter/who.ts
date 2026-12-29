import { count } from '@/core/db';
import { isActive } from '@/core/plugins';

/**
 * Who of the people on the chosen lists gets a letter. What a person opened is known only of those who
 * agreed to be counted by name, so conditions about reading never cover anybody else.
 */
export interface Who {
  /** What the person does with letters. */ reads?: '' | 'opened' | 'clicked' | 'silent' | 'fresh' | 'old';
  /** Span of `reads` in days. */ days?: number;
  /** What the person bought in the shop. */ buys?: '' | 'bought' | 'not' | 'never';
  /** Span of `buys` in days, 0 for ever. */ since?: number;
  /** Only purchases with this product. */ product?: number;
  /** Only purchases for at least this much, in the smallest unit. */ least?: number;
  /** Language of the person. */ language?: string;
  /** Languages somebody else gets the letter in. */ except?: string[];
}
const ago = (days: number): string => new Date(Date.now() - days * 864e5).toISOString();
/** Orders that came to nothing are no purchases. */
const UNSOLD = "'cancelled', 'refunded', 'new', 'held'";

/** Conditions for the row `p` of a person. */
export function chosen(who: Who = {}): { where: string; values: (string | number)[] } {
  const [where, values]: [string[], (string | number)[]] = [[], []];
  const add = (text: string, ...more: (string | number)[]): void => {
    where.push(text);
    values.push(...more);
  };
  const days = Math.max(1, Number(who.days) || 90);
  const read = (column: string): string => `EXISTS (SELECT 1 FROM {nl_sends} h WHERE h.person_id = p.id AND h.${column} >= ?)`;
  if (who.reads === 'opened') add(`p.track = 1 AND ${read('opened_at')}`, ago(days));
  else if (who.reads === 'clicked') add(`p.track = 1 AND ${read('clicked_at')}`, ago(days));
  else if (who.reads === 'silent') add(`p.track = 1 AND ${read('sent_at')} AND NOT ${read('opened_at')}`, ago(days), ago(days));
  else if (who.reads === 'fresh') add('COALESCE(p.confirmed_at, p.created_at) >= ?', ago(days));
  else if (who.reads === 'old') add('COALESCE(p.confirmed_at, p.created_at) < ?', ago(days));
  if (who.buys) {
    const terms = ['LOWER(o.email) = LOWER(p.email)', `o.status NOT IN (${UNSOLD})`];
    const more: (string | number)[] = [];
    if (who.buys !== 'never' && who.since) {
      terms.push('o.created_at >= ?');
      more.push(ago(Number(who.since)));
    }
    if (who.product) {
      terms.push('EXISTS (SELECT 1 FROM {shop_lines} n WHERE n.order_id = o.id AND n.post_id = ?)');
      more.push(Number(who.product));
    }
    if (who.least) {
      terms.push('o.total >= ?');
      more.push(Number(who.least));
    }
    add(`${who.buys === 'bought' ? '' : 'NOT '}EXISTS (SELECT 1 FROM {shop_orders} o WHERE ${terms.join(' AND ')})`, ...more);
  }
  if (who.language) add('p.language = ?', who.language);
  if (who.except?.length) add(`p.language NOT IN (${who.except.map(() => '?').join(', ')})`, ...who.except);
  return { where: where.length ? ` AND ${where.join(' AND ')}` : '', values };
}
const FROM = '{nl_people} p JOIN {nl_links} l ON l.person_id = p.id WHERE';
export const audience = (lists: number[], who?: Who): { from: string; values: (string | number)[] } => {
  const { where, values } = chosen(who);
  return {
    from: `${FROM} p.status = 'active' AND l.list_id IN (${lists.map(() => '?').join(', ')})${where}`,
    values: [...lists, ...values],
  };
};
export const countAudience = async (lists: number[], who?: Who): Promise<number> => {
  if (!lists.length) return 0;
  const { from, values } = audience(lists, who);
  return count(`SELECT COUNT(DISTINCT p.id) FROM ${from}`, ...values);
};
export const hasShop = (): boolean => isActive('shop');
