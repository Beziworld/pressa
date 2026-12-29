import type { Plugin } from '@/core/plugins';

/** Tables the shop makes by itself, next to those of the core. */
export const TABLES: NonNullable<Plugin['tables']> = {
  // Prices from a number of pieces up. An empty group means everybody.
  tiers: {
    columns: { item_id: 'int', group_key: 'text', pieces: 'int', price: 'int' },
    index: ['item_id'],
  },
  // Gift cards that wait for the day the buyer has chosen.
  gifts: {
    columns: { order_id: 'int', line_id: 'int', send_on: 'text' },
    index: ['order_id'],
  },
  // Countings of the stock.
  counts: {
    columns: { name: 'text', user_id: 'int', created_at: 'date', closed_at: 'date' },
  },
  // What was found on the shelf, next to what should have been there at that moment. Lot 0 means pieces outside of any lot.
  count_rows: {
    columns: { count_id: 'int', item_id: 'int', lot_id: 'int', counted: 'int', expected: 'int', user_id: 'int', counted_at: 'date' },
    index: ['count_id'],
  },
};
