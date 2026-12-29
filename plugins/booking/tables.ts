import type { Plugin } from '@/core/plugins';

/** Tables the plugin makes by itself, next to those of the core. */
export const TABLES: NonNullable<Plugin['tables']> = {
  // Hours in which nothing can be booked. A source of 0 means everybody; nights have an entry and the number of a room.
  blocks: {
    columns: { source_id: 'int', post_id: 'int', unit: 'int', start_at: 'date', end_at: 'date', note: 'text', created_at: 'date' },
    index: ['end_at'],
  },
  // Calendars of other sites where the same rooms are offered.
  rooms: {
    columns: { post_id: 'int', unit: 'int', secret: 'long', note: 'text', read_at: 'date', created_at: 'date' },
    index: ['post_id'],
  },
  // Passes for a number of visits, and codes that lower the price.
  codes: {
    columns: {
      code: 'text',
      kind: 'text',
      name: 'text',
      value: 'int',
      total: 'int',
      used: 'int',
      posts: 'long',
      until: 'text',
      email: 'text',
      source: 'text',
      active: 'int',
      created_at: 'date',
    },
    index: ['code', 'source'],
  },
};
