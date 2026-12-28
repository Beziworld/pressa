import type { Dialect } from './db.ts';

/** Tables whose rows keep their identity when they move between installations. */
export const PORTABLE = ['posts', 'terms', 'media', 'menus'] as const;

/** All tables, in the order in which foreign keys allow them to be created. */
export const TABLES = ['options', 'users', 'sessions', 'password_resets', 'posts', 'post_meta', 'revisions', 'terms', 'term_links', 'media_folders', 'media', 'identities', 'sso_marks', 'scim_groups', 'scim_members', 'comments', 'reactions', 'co_authors', 'menus', 'field_groups', 'plugin_records', 'two_factor', 'login_challenges', 'activity', 'faults', 'api_tokens', 'schedule', 'mail_log', 'outbox', 'outer_links', 'ai_usage', 'bot_visits', 'editorial_notes', 'vitals', 'redirects', 'not_found', 'links', 'drafts', 'presence', 'live_docs', 'live_updates', 'live_people', 'share_links', 'planned_changes', 'search_words', 'search_state', 'searches', 'media_texts', 'jobs', 'spam_words', 'spam_marks', 'spam_log', 'passkeys', 'passkey_challenges', 'shop_items', 'shop_prices', 'shop_carts', 'shop_orders', 'shop_lines', 'shop_moves', 'shop_events', 'shop_payments', 'shop_refunds', 'shop_codes', 'shop_cases', 'shop_series', 'shop_invoices', 'shop_parcels', 'shop_points', 'shop_features', 'shop_reviews', 'shop_watch', 'shop_price_changes', 'shop_vouchers', 'shop_voucher_moves', 'shop_loyalty', 'shop_loyalty_moves', 'shop_firms', 'shop_members', 'shop_group_prices', 'shop_offers', 'shop_lots', 'shop_subscriptions', 'bk_dates', 'bk_sources', 'bk_bookings', 'bk_holds', 'bk_counts', 'bk_calendars', 'bk_sent', 'mb_access', 'mb_seats', 'mb_codes', 'mb_progress', 'mb_works', 'mb_papers', 'mb_files', 'nl_people', 'nl_lists', 'nl_links', 'nl_issues', 'nl_sends', 'nl_hits', 'st_events', 'st_sums', 'st_notes', 'st_search', 'approvals', 'hub_sites', 'packages', 'api_events', 'field_facts', 'fact_state', 'push_devices', 'doc_access', 'doc_folders', 'doc_visits', 'live_authors', 'doc_writers', 'moments', 'note_marks', 'blocks', 'pc_plays', 'nr_live', 'hd_votes', 'hd_tickets', 'hd_messages', 'hd_incidents', 'hd_checks', 'gv_gifts', 'gv_plans', 'gv_costs', 'gv_helpers', 'gv_shifts', 'gv_signups', 'gv_members', 'shop_links', 'shop_payouts', 'rs_orders', 'pf_picks', 'option_log', 'news', 'pulse', 'api_repeats'];

/** SQL, or the name of a change that needs more than SQL; `db.ts` holds those. */
export type Step = string | { run: 'identify' | 'mailLog' | 'seo' };

/**
 * Schema steps for a dialect; every step is applied once. Append new steps at the end.
 * Long text columns carry no defaults, because MySQL does not accept them.
 */
export function schema(dialect: Dialect): Step[][] {
  const mysql = dialect === 'mysql';
  const postgres = dialect === 'postgres';
  const id = mysql ? 'INT NOT NULL AUTO_INCREMENT PRIMARY KEY' : postgres ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ref = mysql ? 'INT' : 'INTEGER';
  // Logins, addresses and slugs compare without regard to letter case on every database.
  const key = mysql ? 'VARCHAR(191)' : postgres ? 'CITEXT' : 'TEXT COLLATE NOCASE';
  const short = mysql ? 'VARCHAR(500)' : 'TEXT';
  const long = mysql ? 'LONGTEXT' : 'TEXT';
  const date = mysql ? 'VARCHAR(30)' : 'TEXT';
  const end = mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci' : '';
  const table = (name: string, columns: string[]): string => `CREATE TABLE IF NOT EXISTS {${name}} (${columns.join(', ')})${end}`;
  const foreign = (column: string, target: string, rule: 'CASCADE' | 'SET NULL'): string => `FOREIGN KEY (${column}) REFERENCES {${target}} (id) ON DELETE ${rule}`;
  const index = (name: string, target: string, columns: string): string => `CREATE INDEX {${name}} ON {${target}} (${columns})`;

  return [
    [
      ...(postgres ? ['CREATE EXTENSION IF NOT EXISTS citext'] : []),
      table('options', [`name ${key} NOT NULL PRIMARY KEY`, `value ${long} NOT NULL`]),
      table('users', [`id ${id}`, `login ${key} NOT NULL UNIQUE`, `email ${key} NOT NULL UNIQUE`, `name ${short} NOT NULL`, `slug ${key} NOT NULL UNIQUE`, `password ${short} NOT NULL`, `role ${key} NOT NULL`, `bio ${long} NOT NULL`, `avatar_id ${ref} NULL`, `created_at ${date} NOT NULL`]),
      table('sessions', [`token ${key} NOT NULL PRIMARY KEY`, `user_id ${ref} NOT NULL`, `expires_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      table('password_resets', [`token ${key} NOT NULL PRIMARY KEY`, `user_id ${ref} NOT NULL`, `expires_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      table('posts', [
        `id ${id}`, `type ${key} NOT NULL`, `status ${key} NOT NULL`, `title ${short} NOT NULL`, `slug ${key} NOT NULL`, `content ${long} NOT NULL`, `excerpt ${long} NOT NULL`,
        `author_id ${ref} NULL`, `parent_id ${ref} NULL`, `position ${ref} NOT NULL DEFAULT 0`, `featured_id ${ref} NULL`, `comments_open ${ref} NOT NULL DEFAULT 1`, `sticky ${ref} NOT NULL DEFAULT 0`,
        `password ${short} NULL`, `template ${key} NULL`, `published_at ${date} NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`,
        foreign('author_id', 'users', 'SET NULL'), foreign('parent_id', 'posts', 'SET NULL'),
      ]),
      index('posts_listing', 'posts', mysql ? 'type(60), status(20), published_at' : 'type, status, published_at'),
      index('posts_slug', 'posts', 'slug'),
      table('post_meta', [`post_id ${ref} NOT NULL`, `name ${key} NOT NULL`, `value ${long} NOT NULL`, 'PRIMARY KEY (post_id, name)', foreign('post_id', 'posts', 'CASCADE')]),
      table('revisions', [`id ${id}`, `post_id ${ref} NOT NULL`, `author_id ${ref} NULL`, `title ${short} NOT NULL`, `content ${long} NOT NULL`, `excerpt ${long} NOT NULL`, `meta ${long} NOT NULL`, `created_at ${date} NOT NULL`, foreign('post_id', 'posts', 'CASCADE')]),
      index('revisions_post', 'revisions', 'post_id'),
      table('terms', [`id ${id}`, `taxonomy ${mysql ? 'VARCHAR(60)' : key} NOT NULL`, `name ${short} NOT NULL`, `slug ${key} NOT NULL`, `description ${long} NOT NULL`, `parent_id ${ref} NULL`, 'UNIQUE (taxonomy, slug)', foreign('parent_id', 'terms', 'SET NULL')]),
      table('term_links', [`post_id ${ref} NOT NULL`, `term_id ${ref} NOT NULL`, 'PRIMARY KEY (post_id, term_id)', foreign('post_id', 'posts', 'CASCADE'), foreign('term_id', 'terms', 'CASCADE')]),
      table('media', [`id ${id}`, `file ${key} NOT NULL UNIQUE`, `name ${short} NOT NULL`, `mime ${key} NOT NULL`, `bytes ${ref} NOT NULL`, `width ${ref} NULL`, `height ${ref} NULL`, `alt ${short} NOT NULL`, `title ${short} NOT NULL`, `caption ${long} NOT NULL`, `source_url ${long} NULL`, `user_id ${ref} NULL`, `created_at ${date} NOT NULL`]),
      table('comments', [`id ${id}`, `post_id ${ref} NOT NULL`, `parent_id ${ref} NULL`, `user_id ${ref} NULL`, `author ${short} NOT NULL`, `email ${key} NOT NULL`, `url ${short} NOT NULL`, `content ${long} NOT NULL`, `status ${key} NOT NULL`, `created_at ${date} NOT NULL`, foreign('post_id', 'posts', 'CASCADE'), foreign('parent_id', 'comments', 'CASCADE')]),
      index('comments_status', 'comments', 'status'),
      table('menus', [`id ${id}`, `name ${short} NOT NULL`, `items ${long} NOT NULL`]),
      table('field_groups', [`id ${id}`, `name ${key} NOT NULL UNIQUE`, `title ${short} NOT NULL`, `active ${ref} NOT NULL DEFAULT 1`, `position ${ref} NOT NULL DEFAULT 0`, `location ${long} NOT NULL`, `fields ${long} NOT NULL`]),
      table('plugin_records', [`id ${id}`, `plugin ${mysql ? 'VARCHAR(60)' : key} NOT NULL`, `kind ${mysql ? 'VARCHAR(60)' : key} NOT NULL`, `ref ${key} NOT NULL DEFAULT ''`, `data ${long} NOT NULL`, `created_at ${date} NOT NULL`]),
      index('plugin_records_lookup', 'plugin_records', mysql ? 'plugin, kind, ref(100)' : 'plugin, kind, ref'),
    ],
    [
      table('two_factor', [`user_id ${ref} NOT NULL PRIMARY KEY`, `secret ${short} NOT NULL`, `confirmed ${ref} NOT NULL DEFAULT 0`, `last_step ${ref} NOT NULL DEFAULT 0`, `recovery ${long} NOT NULL`, `failures ${ref} NOT NULL DEFAULT 0`, `locked_until ${date} NULL`, foreign('user_id', 'users', 'CASCADE')]),
      table('login_challenges', [`token ${key} NOT NULL PRIMARY KEY`, `user_id ${ref} NOT NULL`, `remember ${ref} NOT NULL DEFAULT 0`, `expires_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
    ],
    [
      table('activity', [`id ${id}`, `user_id ${ref} NULL`, `name ${short} NOT NULL`, `text ${short} NOT NULL`, `path ${short} NOT NULL`, `address ${key} NOT NULL`, `created_at ${date} NOT NULL`]),
      index('activity_time', 'activity', 'created_at'),
      table('api_tokens', [`id ${id}`, `user_id ${ref} NOT NULL`, `name ${short} NOT NULL`, `token ${key} NOT NULL UNIQUE`, `writes ${ref} NOT NULL DEFAULT 0`, `used_at ${date} NULL`, `expires_at ${date} NULL`, `created_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      table('schedule', [`name ${key} NOT NULL PRIMARY KEY`, `slot ${date} NOT NULL`, `locked_until ${date} NULL`, `started_at ${date} NULL`, `duration ${ref} NOT NULL DEFAULT 0`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL DEFAULT ''`, `output ${long} NOT NULL`, `runs ${ref} NOT NULL DEFAULT 0`, `failures ${ref} NOT NULL DEFAULT 0`]),
      `ALTER TABLE {sessions} ADD COLUMN agent ${mysql ? short : 'TEXT'} NOT NULL DEFAULT ''`,
      `ALTER TABLE {sessions} ADD COLUMN address ${mysql || postgres ? key : 'TEXT'} NOT NULL DEFAULT ''`,
      `ALTER TABLE {sessions} ADD COLUMN created_at ${date} NOT NULL DEFAULT ''`,
      `ALTER TABLE {users} ADD COLUMN language ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL DEFAULT ''`,
      ...['posts', 'terms'].flatMap((name) => [
        `ALTER TABLE {${name}} ADD COLUMN language ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL DEFAULT ''`,
        `ALTER TABLE {${name}} ADD COLUMN translation ${ref} NULL`,
        index(`${name}_translation`, name, 'translation'),
      ]),
    ],
    [
      ...PORTABLE.map((name) => `ALTER TABLE {${name}} ADD COLUMN uuid ${mysql ? 'VARCHAR(36)' : 'TEXT'} NOT NULL DEFAULT ''`),
      { run: 'identify' as const },
      ...PORTABLE.map((name) => `CREATE UNIQUE INDEX {${name}_uuid} ON {${name}} (uuid)`),
      table('media_folders', [`id ${id}`, `name ${short} NOT NULL`, `parent_id ${ref} NULL`, `created_at ${date} NOT NULL`, foreign('parent_id', 'media_folders', 'SET NULL')]),
      `ALTER TABLE {media} ADD COLUMN folder_id ${ref} NULL`,
      `ALTER TABLE {media} ADD COLUMN trashed_at ${date} NULL`,
      index('media_folder', 'media', 'folder_id'),
      `ALTER TABLE {comments} ADD COLUMN trashed_at ${date} NULL`,
      `ALTER TABLE {comments} ADD COLUMN visitor ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL DEFAULT ''`,
      table('mail_log', [`id ${id}`, `recipient ${key} NOT NULL`, `subject ${short} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `error ${long} NOT NULL`, `body ${long} NOT NULL`, `attempts ${ref} NOT NULL DEFAULT 0`, `next_at ${date} NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`]),
      index('mail_log_status', 'mail_log', 'status'),
      { run: 'mailLog' as const },
      // The moment these comments went to the trash is unknown, so their time starts now.
      `UPDATE {comments} SET trashed_at = '${new Date().toISOString()}' WHERE status = 'trash'`,
    ],
    [
      table('ai_usage', [`id ${id}`, `user_id ${ref} NULL`, `name ${short} NOT NULL`, `subject ${short} NOT NULL`, `language ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`, `model ${short} NOT NULL`, `characters ${ref} NOT NULL`, `input_tokens ${ref} NOT NULL`, `output_tokens ${ref} NOT NULL`, `created_at ${date} NOT NULL`]),
      index('ai_usage_time', 'ai_usage', 'created_at'),
    ],
    [
      table('editorial_notes', [`id ${id}`, `post_id ${ref} NOT NULL`, `parent_id ${ref} NULL`, `user_id ${ref} NULL`, `content ${long} NOT NULL`, `mentions ${short} NOT NULL`, `resolved_at ${date} NULL`, `created_at ${date} NOT NULL`, foreign('post_id', 'posts', 'CASCADE'), foreign('parent_id', 'editorial_notes', 'CASCADE'), foreign('user_id', 'users', 'SET NULL')]),
      index('editorial_notes_post', 'editorial_notes', 'post_id'),
      table('vitals', [`id ${id}`, `path ${key} NOT NULL`, `metric ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `value ${ref} NOT NULL`, `created_at ${date} NOT NULL`]),
      index('vitals_time', 'vitals', 'created_at'),
    ],
    [
      table('redirects', [`id ${id}`, `source ${key} NOT NULL UNIQUE`, `target ${short} NOT NULL`, `code ${ref} NOT NULL`, `auto ${ref} NOT NULL DEFAULT 0`, `hits ${ref} NOT NULL DEFAULT 0`, `used_at ${date} NULL`, `created_at ${date} NOT NULL`]),
      table('not_found', [`path ${key} NOT NULL PRIMARY KEY`, `hits ${ref} NOT NULL`, `last_at ${date} NOT NULL`]),
      table('links', [`post_id ${ref} NOT NULL`, `target_id ${ref} NULL`, `url ${short} NOT NULL`, `state ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, foreign('post_id', 'posts', 'CASCADE'), foreign('target_id', 'posts', 'SET NULL')]),
      index('links_post', 'links', 'post_id'),
      index('links_target', 'links', 'target_id'),
      `ALTER TABLE {terms} ADD COLUMN seo ${long} NULL`,
      { run: 'seo' as const },
    ],
    [
      // Published entries always carry a date, so lists can be ordered by the column itself.
      "UPDATE {posts} SET published_at = created_at WHERE published_at IS NULL AND status IN ('publish', 'future')",
      // Holds everything lists choose and count by, so they do not read whole texts of entries.
      index('posts_order', 'posts', 'type, status, published_at, language, sticky, id'),
      `DROP INDEX {posts_listing}${mysql ? ' ON {posts}' : ''}`,
      index('term_links_term', 'term_links', 'term_id, post_id'),
      index('comments_post', 'comments', 'post_id, status'),
      index('post_meta_name', 'post_meta', 'name'),
    ],
    [
      // Every save raises the number, so a save that started from an older one is noticed.
      `ALTER TABLE {posts} ADD COLUMN version ${ref} NOT NULL DEFAULT 1`,
      `ALTER TABLE {posts} ADD COLUMN editor_id ${ref} NULL`,
      `ALTER TABLE {revisions} ADD COLUMN version ${ref} NOT NULL DEFAULT 0`,
      `ALTER TABLE {revisions} ADD COLUMN settings ${long} NULL`,
      table('drafts', [`id ${id}`, `user_id ${ref} NOT NULL`, `place ${mysql ? 'VARCHAR(100)' : 'TEXT'} NOT NULL`, `post_id ${ref} NULL`, `version ${ref} NOT NULL DEFAULT 0`, `data ${long} NOT NULL`, `updated_at ${date} NOT NULL`, 'UNIQUE (user_id, place)', foreign('user_id', 'users', 'CASCADE'), foreign('post_id', 'posts', 'CASCADE')]),
      table('presence', [`post_id ${ref} NOT NULL`, `user_id ${ref} NOT NULL`, `seen_at ${date} NOT NULL`, `changed_at ${date} NULL`, 'PRIMARY KEY (post_id, user_id)', foreign('post_id', 'posts', 'CASCADE'), foreign('user_id', 'users', 'CASCADE')]),
    ],
    [
      // One row for each entry written together: `epoch` changes whenever everybody has to start from the stored text again.
      table('live_docs', [`post_id ${ref} NOT NULL PRIMARY KEY`, `epoch ${ref} NOT NULL`, `seq ${ref} NOT NULL DEFAULT 0`, `saved_seq ${ref} NOT NULL DEFAULT 0`, `version ${ref} NOT NULL`, `build ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL`, foreign('post_id', 'posts', 'CASCADE')]),
      table('live_updates', [`post_id ${ref} NOT NULL`, `seq ${ref} NOT NULL`, `data ${long} NOT NULL`, `user_id ${ref} NULL`, `created_at ${date} NOT NULL`, 'PRIMARY KEY (post_id, seq)', foreign('post_id', 'posts', 'CASCADE'), foreign('user_id', 'users', 'SET NULL')]),
      table('live_people', [`post_id ${ref} NOT NULL`, `client ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `user_id ${ref} NOT NULL`, `state ${long} NOT NULL`, `seen_at ${date} NOT NULL`, 'PRIMARY KEY (post_id, client)', foreign('post_id', 'posts', 'CASCADE'), foreign('user_id', 'users', 'CASCADE')]),
    ],
    [
      // The words a remark is about, kept for the time when they are no longer in the text.
      `ALTER TABLE {editorial_notes} ADD COLUMN quote ${long} NULL`,
    ],
    [
      // The text with marks of remarks and suggestions, when it differs from what visitors get.
      `ALTER TABLE {posts} ADD COLUMN working ${long} NULL`,
    ],
    [
      table('share_links', [`id ${id}`, `post_id ${ref} NOT NULL`, `user_id ${ref} NULL`, `token ${key} NOT NULL UNIQUE`, `created_at ${date} NOT NULL`, `expires_at ${date} NOT NULL`, `opened ${ref} NOT NULL DEFAULT 0`, `opened_at ${date} NULL`, foreign('post_id', 'posts', 'CASCADE'), foreign('user_id', 'users', 'SET NULL')]),
    ],
    [
      table('planned_changes', [`post_id ${ref} NOT NULL PRIMARY KEY`, `user_id ${ref} NOT NULL`, `version ${ref} NOT NULL`, `revision ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `data ${long} NOT NULL`, `due_at ${date} NOT NULL`, `error ${short} NOT NULL`, `created_at ${date} NOT NULL`, foreign('post_id', 'posts', 'CASCADE'), foreign('user_id', 'users', 'CASCADE')]),
    ],
    [
      // Words compare letter by letter, so two of them never meet in one row.
      table('search_words', [`post_id ${ref} NOT NULL`, `word ${mysql ? 'VARCHAR(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin' : 'TEXT'} NOT NULL`, `weight ${ref} NOT NULL`, 'PRIMARY KEY (post_id, word)', foreign('post_id', 'posts', 'CASCADE')]),
      index('search_words_word', 'search_words', 'word, post_id'),
      table('search_state', [`post_id ${ref} NOT NULL PRIMARY KEY`, `version ${ref} NOT NULL`, `rules ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, foreign('post_id', 'posts', 'CASCADE')]),
      table('searches', [`query ${key} NOT NULL PRIMARY KEY`, `hits ${ref} NOT NULL`, `found ${ref} NOT NULL`, `last_at ${date} NOT NULL`]),
    ],
    [
      // What a file says, kept because reading it again takes time.
      table('media_texts', [`media_id ${ref} NOT NULL PRIMARY KEY`, `text ${long} NOT NULL`, foreign('media_id', 'media', 'CASCADE')]),
    ],
    [
      // Moment when a published entry goes off the site by itself.
      `ALTER TABLE {posts} ADD COLUMN expires_at ${date} NULL`,
      table('jobs', [`id ${id}`, `kind ${key} NOT NULL`, `owner ${key} NOT NULL`, `label ${short} NOT NULL`, `data ${long} NOT NULL`, `state ${long} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `done ${ref} NOT NULL`, `total ${ref} NOT NULL`, `attempts ${ref} NOT NULL`, `note ${long} NOT NULL`, `user_id ${ref} NULL`, `run_at ${date} NOT NULL`, `locked_until ${date} NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`, foreign('user_id', 'users', 'SET NULL')]),
      index('jobs_status', 'jobs', 'status, run_at'),
    ],
    [
      // How often a sign was seen in spam and in good messages. Signs are keyed hashes, so nobody reads messages out of them.
      table('spam_words', [`word ${mysql ? 'VARCHAR(24)' : 'TEXT'} NOT NULL PRIMARY KEY`, `spam ${ref} NOT NULL`, `good ${ref} NOT NULL`]),
      // Used puzzles, and messages the filter has already learned from.
      table('spam_marks', [`name ${key} NOT NULL PRIMARY KEY`, `value ${key} NOT NULL`, `created_at ${date} NOT NULL`]),
      table('spam_log', [`id ${id}`, `ref ${key} NOT NULL`, `reasons ${short} NOT NULL`, `created_at ${date} NOT NULL`]),
      index('spam_log_ref', 'spam_log', 'ref'),
      index('spam_log_time', 'spam_log', 'created_at'),
    ],
    [
      // The point of a picture that stays in sight when it is cut, in percent.
      `ALTER TABLE {media} ADD COLUMN focus_x ${ref} NULL`,
      `ALTER TABLE {media} ADD COLUMN focus_y ${ref} NULL`,
      `ALTER TABLE {media} ADD COLUMN credit ${short} NULL`,
      `ALTER TABLE {media} ADD COLUMN license ${short} NULL`,
      // Who may open the file: everybody when empty, `members` or `link`.
      `ALTER TABLE {media} ADD COLUMN access ${mysql ? 'VARCHAR(20)' : 'TEXT'} NULL`,
    ],
    [
      // `mark` is the hash of the name of a key, short enough to be unique in every database.
      table('passkeys', [`id ${id}`, `user_id ${ref} NOT NULL`, `mark ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL UNIQUE`, `credential ${long} NOT NULL`, `public_key ${long} NOT NULL`, `algorithm ${ref} NOT NULL`, `counter ${date} NOT NULL`, `name ${short} NOT NULL`, `created_at ${date} NOT NULL`, `used_at ${date} NULL`, foreign('user_id', 'users', 'CASCADE')]),
      table('passkey_challenges', [`token ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL PRIMARY KEY`, `user_id ${ref} NULL`, `expires_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
    ],
    [
      // When the file reached the outside storage; empty when it lies only on this server.
      `ALTER TABLE {media} ADD COLUMN stored_at ${date} NULL`,
    ],
    [
      // Money is kept in the smallest unit of the currency, as whole numbers. An empty `stock` means that nobody counts the pieces.
      table('shop_items', [`id ${id}`, `post_id ${ref} NOT NULL`, `code ${key} NOT NULL`, `name ${short} NOT NULL`, `sku ${key} NOT NULL`, `ean ${key} NOT NULL`, `price ${ref} NOT NULL`, `sale_price ${ref} NULL`, `sale_from ${date} NOT NULL`, `sale_to ${date} NOT NULL`, `rate ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `stock ${ref} NULL`, `low_stock ${ref} NOT NULL`, `weight ${ref} NOT NULL`, `image_id ${ref} NULL`, `active ${ref} NOT NULL`, `position ${ref} NOT NULL`, 'UNIQUE (post_id, code)', foreign('post_id', 'posts', 'CASCADE')]),
      table('shop_prices', [`id ${id}`, `item_id ${ref} NOT NULL`, `price ${ref} NOT NULL`, `since ${date} NOT NULL`, foreign('item_id', 'shop_items', 'CASCADE')]),
      index('shop_prices_item', 'shop_prices', 'item_id'),
      table('shop_carts', [`id ${id}`, `token ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL UNIQUE`, `user_id ${ref} NULL`, `data ${long} NOT NULL`, `updated_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      // `place_key` comes with the form of the checkout, so one form never makes two orders.
      table('shop_orders', [`id ${id}`, `number ${key} NOT NULL`, `token ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL UNIQUE`, `place_key ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL UNIQUE`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `email ${key} NOT NULL`, `user_id ${ref} NULL`, `currency ${mysql ? 'VARCHAR(3)' : 'TEXT'} NOT NULL`, `items_total ${ref} NOT NULL`, `shipping_total ${ref} NOT NULL`, `total ${ref} NOT NULL`, `payment ${key} NOT NULL`, `shipping ${key} NOT NULL`, `data ${long} NOT NULL`, `visitor ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `paid_at ${date} NULL`, `expires_at ${date} NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`, foreign('user_id', 'users', 'SET NULL')]),
      index('shop_orders_status', 'shop_orders', 'status, expires_at'),
      index('shop_orders_email', 'shop_orders', 'email'),
      table('shop_lines', [`id ${id}`, `order_id ${ref} NOT NULL`, `item_id ${ref} NULL`, `post_id ${ref} NULL`, `name ${short} NOT NULL`, `sku ${key} NOT NULL`, `quantity ${ref} NOT NULL`, `price ${ref} NOT NULL`, `total ${ref} NOT NULL`, `rate ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `counted ${ref} NOT NULL`, foreign('order_id', 'shop_orders', 'CASCADE'), foreign('item_id', 'shop_items', 'SET NULL'), foreign('post_id', 'posts', 'SET NULL')]),
      index('shop_lines_order', 'shop_lines', 'order_id'),
      table('shop_moves', [`id ${id}`, `item_id ${ref} NOT NULL`, `change_by ${ref} NOT NULL`, `after_stock ${ref} NULL`, `reason ${short} NOT NULL`, `order_id ${ref} NULL`, `user_id ${ref} NULL`, `created_at ${date} NOT NULL`, foreign('item_id', 'shop_items', 'CASCADE'), foreign('order_id', 'shop_orders', 'SET NULL'), foreign('user_id', 'users', 'SET NULL')]),
      index('shop_moves_item', 'shop_moves', 'item_id'),
      table('shop_events', [`id ${id}`, `order_id ${ref} NOT NULL`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `text ${long} NOT NULL`, `user_id ${ref} NULL`, `created_at ${date} NOT NULL`, foreign('order_id', 'shop_orders', 'CASCADE'), foreign('user_id', 'users', 'SET NULL')]),
      index('shop_events_order', 'shop_events', 'order_id'),
    ],
    [
      // Every attempt to pay has a name of its own, which the operator repeats in its reports.
      table('shop_payments', [`id ${id}`, `order_id ${ref} NOT NULL`, `operator ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `reference ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL UNIQUE`, `outside_id ${key} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `amount ${ref} NOT NULL`, `currency ${mysql ? 'VARCHAR(3)' : 'TEXT'} NOT NULL`, `refunded ${ref} NOT NULL`, `checked_at ${date} NULL`, `created_at ${date} NOT NULL`, foreign('order_id', 'shop_orders', 'CASCADE')]),
      index('shop_payments_order', 'shop_payments', 'order_id'),
      index('shop_payments_status', 'shop_payments', 'status, created_at'),
      table('shop_refunds', [`id ${id}`, `payment_id ${ref} NOT NULL`, `amount ${ref} NOT NULL`, `reference ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL UNIQUE`, `outside_id ${key} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `note ${short} NOT NULL`, `user_id ${ref} NULL`, `created_at ${date} NOT NULL`, foreign('payment_id', 'shop_payments', 'CASCADE'), foreign('user_id', 'users', 'SET NULL')]),
      index('shop_refunds_payment', 'shop_refunds', 'payment_id'),
    ],
    [
      // `total` of a line is what was paid for it, after `discount`.
      `ALTER TABLE {shop_lines} ADD COLUMN discount ${ref} NOT NULL DEFAULT 0`,
      `ALTER TABLE {shop_orders} ADD COLUMN discount_total ${ref} NOT NULL DEFAULT 0`,
      `ALTER TABLE {shop_orders} ADD COLUMN code ${mysql ? 'VARCHAR(40)' : 'TEXT'} NULL`,
      table('shop_codes', [`code ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL PRIMARY KEY`, `used ${ref} NOT NULL`]),
      // Withdrawals from a contract, returns and complaints. `sent_at` is empty until the customer confirms.
      table('shop_cases', [`id ${id}`, `order_id ${ref} NOT NULL`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `data ${long} NOT NULL`, `stocked ${ref} NOT NULL`, `sent_at ${date} NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`, foreign('order_id', 'shop_orders', 'CASCADE')]),
      index('shop_cases_order', 'shop_cases', 'order_id'),
      index('shop_cases_status', 'shop_cases', 'status, sent_at'),
    ],
    [
      table('shop_series', [`name ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL PRIMARY KEY`, `last ${ref} NOT NULL`]),
      // The law keeps these longer than orders, so they stay when an order goes. `xml` is exactly what KSeF gets.
      table('shop_invoices', [`id ${id}`, `order_id ${ref} NULL`, `parent_id ${ref} NULL`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `number ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL UNIQUE`, `make_key ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL UNIQUE`, `issued_on ${date} NOT NULL`, `total ${ref} NOT NULL`, `data ${long} NOT NULL`, `xml ${long} NULL`, `hash ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL`, `ksef_env ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `ksef_status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `ksef_number ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL`, `ksef_session ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL`, `ksef_reference ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL`, `ksef_error ${long} NOT NULL`, `ksef_tries ${ref} NOT NULL`, `ksef_next ${date} NULL`, `upo ${long} NULL`, `mailed_at ${date} NULL`, `user_id ${ref} NULL`, `created_at ${date} NOT NULL`, foreign('order_id', 'shop_orders', 'SET NULL'), foreign('user_id', 'users', 'SET NULL')]),
      index('shop_invoices_order', 'shop_invoices', 'order_id'),
      index('shop_invoices_day', 'shop_invoices', 'issued_on'),
      index('shop_invoices_ksef', 'shop_invoices', 'ksef_status, ksef_next'),
    ],
    [
      table('shop_parcels', [`id ${id}`, `order_id ${ref} NOT NULL`, `carrier ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `make_key ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL UNIQUE`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `outside_id ${key} NOT NULL`, `tracking ${key} NOT NULL`, `pickup ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL`, `data ${long} NOT NULL`, `label ${long} NULL`, `checked_at ${date} NULL`, `user_id ${ref} NULL`, `created_at ${date} NOT NULL`, foreign('order_id', 'shop_orders', 'CASCADE'), foreign('user_id', 'users', 'SET NULL')]),
      index('shop_parcels_order', 'shop_parcels', 'order_id'),
      index('shop_parcels_status', 'shop_parcels', 'status, checked_at'),
      // Lists of pickup points that a carrier gives only as a whole.
      table('shop_points', [`carrier ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `code ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `name ${short} NOT NULL`, `street ${short} NOT NULL`, `city ${key} NOT NULL`, `postcode ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `lat ${mysql ? 'DOUBLE' : postgres ? 'DOUBLE PRECISION' : 'REAL'} NOT NULL`, `lon ${mysql ? 'DOUBLE' : postgres ? 'DOUBLE PRECISION' : 'REAL'} NOT NULL`, `about ${short} NOT NULL`, `updated_at ${date} NOT NULL`, 'PRIMARY KEY (carrier, code)']),
      index('shop_points_place', 'shop_points', 'carrier, postcode'),
    ],
    [
      table('shop_features', [`id ${id}`, `post_id ${ref} NOT NULL`, `name ${mysql ? 'VARCHAR(100)' : 'TEXT'} NOT NULL`, `name_key ${mysql ? 'VARCHAR(100)' : 'TEXT'} NOT NULL`, `value ${mysql ? 'VARCHAR(100)' : 'TEXT'} NOT NULL`, `value_key ${mysql ? 'VARCHAR(100)' : 'TEXT'} NOT NULL`, foreign('post_id', 'posts', 'CASCADE')]),
      index('shop_features_post', 'shop_features', 'post_id, name_key, value_key'),
      index('shop_features_value', 'shop_features', 'name_key, value_key, post_id'),
      table('shop_reviews', [`id ${id}`, `post_id ${ref} NOT NULL`, `order_id ${ref} NULL`, `make_key ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL UNIQUE`, `author ${short} NOT NULL`, `email ${key} NOT NULL`, `rating ${ref} NOT NULL`, `text ${long} NOT NULL`, `photos ${long} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `verified ${ref} NOT NULL`, `reply ${long} NOT NULL`, `created_at ${date} NOT NULL`, foreign('post_id', 'posts', 'CASCADE'), foreign('order_id', 'shop_orders', 'SET NULL')]),
      index('shop_reviews_post', 'shop_reviews', 'post_id, status'),
      table('shop_watch', [`id ${id}`, `item_id ${ref} NOT NULL`, `email ${key} NOT NULL`, `language ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `created_at ${date} NOT NULL`, foreign('item_id', 'shop_items', 'CASCADE')]),
      index('shop_watch_item', 'shop_watch', 'item_id, email'),
    ],
    [
      // `cost` is what one piece cost the shop when it was sold, without tax; `picked` counts pieces taken off the shelf.
      `ALTER TABLE {shop_lines} ADD COLUMN cost ${ref} NULL`,
      `ALTER TABLE {shop_lines} ADD COLUMN picked ${ref} NOT NULL DEFAULT 0`,
      `ALTER TABLE {shop_items} ADD COLUMN cost ${ref} NULL`,
      table('shop_price_changes', [`id ${id}`, `label ${short} NOT NULL`, `steps ${long} NOT NULL`, `user_id ${ref} NULL`, `undone_at ${date} NULL`, `created_at ${date} NOT NULL`, foreign('user_id', 'users', 'SET NULL')]),
    ],
    [
      // `parts` are the things inside of a set, `custom` what the customer has asked for; both as JSON.
      `ALTER TABLE {shop_lines} ADD COLUMN parts ${long} NULL`,
      `ALTER TABLE {shop_lines} ADD COLUMN custom ${long} NULL`,
      `ALTER TABLE {shop_orders} ADD COLUMN voucher_id ${ref} NULL`,
      `ALTER TABLE {shop_orders} ADD COLUMN voucher_total ${ref} NOT NULL DEFAULT 0`,
      `ALTER TABLE {shop_orders} ADD COLUMN points_used ${ref} NOT NULL DEFAULT 0`,
      table('shop_vouchers', [`id ${id}`, `code ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL UNIQUE`, `make_key ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL UNIQUE`, `amount ${ref} NOT NULL`, `balance ${ref} NOT NULL`, `order_id ${ref} NULL`, `email ${key} NOT NULL`, `expires_on ${date} NOT NULL`, `note ${short} NOT NULL`, `created_at ${date} NOT NULL`, foreign('order_id', 'shop_orders', 'SET NULL')]),
      table('shop_voucher_moves', [`id ${id}`, `voucher_id ${ref} NOT NULL`, `order_id ${ref} NULL`, `change_by ${ref} NOT NULL`, `created_at ${date} NOT NULL`, foreign('voucher_id', 'shop_vouchers', 'CASCADE'), foreign('order_id', 'shop_orders', 'SET NULL')]),
      index('shop_voucher_moves_order', 'shop_voucher_moves', 'order_id'),
      table('shop_loyalty', [`id ${id}`, `user_id ${ref} NOT NULL UNIQUE`, `points ${ref} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      table('shop_loyalty_moves', [`id ${id}`, `user_id ${ref} NOT NULL`, `order_id ${ref} NULL`, `change_by ${ref} NOT NULL`, `make_key ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL UNIQUE`, `created_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE'), foreign('order_id', 'shop_orders', 'SET NULL')]),
    ],
    [
      // Companies that buy: `credit` is how much they may owe, `days` how long.
      table('shop_firms', [`id ${id}`, `name ${short} NOT NULL`, `nip ${mysql ? 'VARCHAR(30)' : 'TEXT'} NOT NULL`, `street ${short} NOT NULL`, `city ${short} NOT NULL`, `group_key ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `credit ${ref} NOT NULL`, `days ${ref} NOT NULL`, `note ${short} NOT NULL`, `created_at ${date} NOT NULL`]),
      table('shop_members', [`id ${id}`, `user_id ${ref} NOT NULL UNIQUE`, `firm_id ${ref} NOT NULL`, `approver ${ref} NOT NULL`, `most ${ref} NULL`, foreign('user_id', 'users', 'CASCADE'), foreign('firm_id', 'shop_firms', 'CASCADE')]),
      table('shop_group_prices', [`id ${id}`, `group_key ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `item_id ${ref} NOT NULL`, `price ${ref} NOT NULL`, foreign('item_id', 'shop_items', 'CASCADE')]),
      index('shop_group_prices_group', 'shop_group_prices', 'group_key, item_id'),
      table('shop_offers', [`id ${id}`, `email ${key} NOT NULL`, `user_id ${ref} NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `data ${long} NOT NULL`, `valid_to ${date} NOT NULL`, `created_at ${date} NOT NULL`, foreign('user_id', 'users', 'SET NULL')]),
      `ALTER TABLE {shop_orders} ADD COLUMN firm_id ${ref} NULL`,
      index('shop_orders_firm', 'shop_orders', 'firm_id'),
    ],
    [
      // Pieces by place and batch. `expired` marks a lot already taken off the pieces for sale.
      table('shop_lots', [`id ${id}`, `item_id ${ref} NOT NULL`, `place ${mysql ? 'VARCHAR(100)' : 'TEXT'} NOT NULL`, `batch ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL`, `expires_on ${date} NOT NULL`, `quantity ${ref} NOT NULL`, `expired ${ref} NOT NULL DEFAULT 0`, foreign('item_id', 'shop_items', 'CASCADE')]),
      index('shop_lots_item', 'shop_lots', 'item_id'),
      `ALTER TABLE {shop_moves} ADD COLUMN lot_id ${ref} NULL`,
    ],
    [
      // Without these a list sorted by sales reads every line of every order for each product.
      index('shop_lines_post', 'shop_lines', 'post_id, order_id'),
      index('shop_lines_item', 'shop_lines', 'item_id'),
      index('shop_moves_order', 'shop_moves', 'order_id, item_id'),
      index('shop_orders_created', 'shop_orders', 'created_at'),
      index('shop_orders_user', 'shop_orders', 'user_id'),
      // What other systems know about the shop. `ref` is an order, an invoice or an item, `known` the stock they were told last.
      table('shop_links', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(150)' : 'TEXT'} NOT NULL UNIQUE`, `target ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `ref ${ref} NOT NULL`, `outside_id ${key} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `known ${ref} NULL`, `tries ${ref} NOT NULL DEFAULT 0`, `note ${short} NOT NULL`, `next_at ${date} NOT NULL`, `created_at ${date} NOT NULL`]),
      index('shop_links_work', 'shop_links', 'target, kind, status, next_at'),
      index('shop_links_ref', 'shop_links', 'target, kind, ref'),
      // Money an operator has sent to the bank account. `problems` tell what does not agree with the shop.
      table('shop_payouts', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(150)' : 'TEXT'} NOT NULL UNIQUE`, `operator ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `outside_id ${short} NOT NULL`, `amount ${ref} NOT NULL`, `fee ${ref} NOT NULL`, `currency ${mysql ? 'VARCHAR(3)' : 'TEXT'} NOT NULL`, `arrived_on ${date} NOT NULL`, `problems ${long} NOT NULL`, `created_at ${date} NOT NULL`]),
      `ALTER TABLE {shop_payments} ADD COLUMN payout_id ${ref} NULL`,
      // Things people get again and again. `told_on` is the delivery they have been told about, `tries` the unpaid ones in a row.
      table('shop_subscriptions', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL UNIQUE`, `user_id ${ref} NULL`, `email ${key} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `every ${mysql ? 'VARCHAR(5)' : 'TEXT'} NOT NULL`, `next_on ${date} NOT NULL`, `told_on ${date} NOT NULL`, `order_id ${ref} NOT NULL`, `last_order_id ${ref} NOT NULL`, `tries ${ref} NOT NULL`, `data ${long} NOT NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`, foreign('user_id', 'users', 'SET NULL'), foreign('order_id', 'shop_orders', 'CASCADE')]),
      index('shop_subscriptions_day', 'shop_subscriptions', 'status, next_on'),
      index('shop_subscriptions_last', 'shop_subscriptions', 'last_order_id'),
    ],
    [
      `ALTER TABLE {posts} ADD COLUMN closed ${mysql ? 'VARCHAR(500)' : 'TEXT'} NOT NULL DEFAULT ''`,
      // Moments are kept in UTC as text of one length, so they compare as they are.
      table('bk_dates', [`id ${id}`, `post_id ${ref} NOT NULL`, `start_at ${date} NOT NULL`, `end_at ${date} NOT NULL`, foreign('post_id', 'posts', 'CASCADE')]),
      index('bk_dates_start', 'bk_dates', 'start_at'),
      index('bk_dates_post', 'bk_dates', 'post_id, start_at'),
      // People, rooms and equipment that a visit may take up.
      table('bk_sources', [`id ${id}`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `name ${short} NOT NULL`, `active ${ref} NOT NULL DEFAULT 1`, `data ${long} NOT NULL`, `created_at ${date} NOT NULL`]),
      // 'post_id' has no rule on purpose: a booking outlives the page it was made on.
      table('bk_bookings', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL UNIQUE`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `post_id ${ref} NOT NULL`, `source_id ${ref} NULL`, `start_at ${date} NOT NULL`, `end_at ${date} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `people ${ref} NOT NULL`, `ticket ${short} NOT NULL`, `name ${short} NOT NULL`, `email ${key} NOT NULL`, `phone ${short} NOT NULL`, `price ${ref} NOT NULL`, `order_id ${ref} NULL`, `series ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `came ${ref} NOT NULL DEFAULT 0`, `reminded ${ref} NOT NULL DEFAULT 0`, `expires_at ${date} NULL`, `data ${long} NOT NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`]),
      index('bk_bookings_start', 'bk_bookings', 'start_at, status'),
      index('bk_bookings_post', 'bk_bookings', 'post_id, start_at, status'),
      index('bk_bookings_order', 'bk_bookings', 'order_id'),
      index('bk_bookings_email', 'bk_bookings', 'email'),
      // One row for each piece of time of a person, a room or a thing. Two bookings can never hold the same one, whatever the program does.
      table('bk_holds', [`slot ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL PRIMARY KEY`, `booking_id ${ref} NULL`, `outside ${ref} NULL`]),
      index('bk_holds_booking', 'bk_holds', 'booking_id'),
      index('bk_holds_outside', 'bk_holds', 'outside'),
      // Places taken where more people come at once.
      table('bk_counts', [`name ${mysql ? 'VARCHAR(120)' : 'TEXT'} NOT NULL PRIMARY KEY`, `used ${ref} NOT NULL`]),
      // Calendars of people elsewhere. 'busy' is what stands there, without titles.
      table('bk_calendars', [`id ${id}`, `source_id ${ref} NOT NULL`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `secret ${long} NOT NULL`, `busy ${long} NOT NULL`, `note ${short} NOT NULL`, `read_at ${date} NULL`, `created_at ${date} NOT NULL`, foreign('source_id', 'bk_sources', 'CASCADE')]),
      table('bk_sent', [`id ${id}`, `booking_id ${ref} NOT NULL`, `calendar_id ${ref} NOT NULL`, `outside_id ${short} NOT NULL`, `mark ${short} NOT NULL`, foreign('calendar_id', 'bk_calendars', 'CASCADE')]),
      index('bk_sent_booking', 'bk_sent', 'booking_id, calendar_id'),
    ],
    [
      // What a person may read: a plan or a course, until a moment or for good. `ref` is the entry that describes it.
      table('mb_access', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL UNIQUE`, `user_id ${ref} NOT NULL`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `ref ${ref} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `until ${date} NULL`, `renew ${ref} NOT NULL`, `every ${mysql ? 'VARCHAR(5)' : 'TEXT'} NOT NULL`, `price ${ref} NOT NULL`, `seats ${ref} NOT NULL`, `next_ref ${ref} NULL`, `order_id ${ref} NULL`, `last_order_id ${ref} NULL`, `told_on ${date} NOT NULL`, `source ${short} NOT NULL`, `payment ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      index('mb_access_user', 'mb_access', 'user_id, kind, ref'),
      index('mb_access_until', 'mb_access', 'status, until'),
      index('mb_access_order', 'mb_access', 'last_order_id'),
      table('mb_seats', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(191)' : 'TEXT'} NOT NULL UNIQUE`, `access_id ${ref} NOT NULL`, `email ${key} NOT NULL`, `user_id ${ref} NULL`, `created_at ${date} NOT NULL`, foreign('access_id', 'mb_access', 'CASCADE'), foreign('user_id', 'users', 'CASCADE')]),
      index('mb_seats_user', 'mb_seats', 'user_id'),
      table('mb_codes', [`id ${id}`, `code ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL UNIQUE`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `ref ${ref} NOT NULL`, `days ${ref} NOT NULL`, `most ${ref} NOT NULL`, `used ${ref} NOT NULL`, `ends_on ${date} NOT NULL`, `label ${short} NOT NULL`, `created_at ${date} NOT NULL`]),
      table('mb_progress', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL UNIQUE`, `user_id ${ref} NOT NULL`, `lesson_id ${ref} NOT NULL`, `course_id ${ref} NOT NULL`, `done_at ${date} NULL`, `score ${ref} NULL`, `tries ${ref} NOT NULL`, `place ${ref} NOT NULL`, `updated_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      index('mb_progress_course', 'mb_progress', 'course_id, user_id'),
      table('mb_works', [`id ${id}`, `user_id ${ref} NOT NULL`, `lesson_id ${ref} NOT NULL`, `course_id ${ref} NOT NULL`, `text ${long} NOT NULL`, `file ${short} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `answer ${long} NOT NULL`, `created_at ${date} NOT NULL`, `checked_at ${date} NULL`, foreign('user_id', 'users', 'CASCADE')]),
      index('mb_works_lesson', 'mb_works', 'lesson_id, user_id'),
      table('mb_papers', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL UNIQUE`, `user_id ${ref} NOT NULL`, `course_id ${ref} NOT NULL`, `code ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL UNIQUE`, `name ${short} NOT NULL`, `title ${short} NOT NULL`, `made_on ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      table('mb_files', [`id ${id}`, `user_id ${ref} NULL`, `plan_id ${ref} NULL`, `name ${short} NOT NULL`, `file ${short} NOT NULL`, `bytes ${ref} NOT NULL`, `created_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      index('mb_files_user', 'mb_files', 'user_id'),
    ],
    [
      // Readers of newsletters. `track` is their own consent to being counted by name, `hour` the time of day they read at.
      table('nl_people', [`id ${id}`, `email ${key} NOT NULL UNIQUE`, `name ${short} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `track ${ref} NOT NULL DEFAULT 0`, `hour ${ref} NULL`, `language ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `source ${short} NOT NULL`, `consent ${long} NOT NULL`, `misses ${ref} NOT NULL DEFAULT 0`, `asked_at ${date} NULL`, `confirmed_at ${date} NULL`, `left_at ${date} NULL`, `created_at ${date} NOT NULL`]),
      index('nl_people_status', 'nl_people', 'status'),
      table('nl_lists', [`id ${id}`, `name ${short} NOT NULL`, `about ${short} NOT NULL`, `open ${ref} NOT NULL`, `created_at ${date} NOT NULL`]),
      table('nl_links', [`person_id ${ref} NOT NULL`, `list_id ${ref} NOT NULL`, `joined_at ${date} NOT NULL`, `PRIMARY KEY (person_id, list_id)`, foreign('person_id', 'nl_people', 'CASCADE'), foreign('list_id', 'nl_lists', 'CASCADE')]),
      index('nl_links_list', 'nl_links', 'list_id'),
      table('nl_issues', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL UNIQUE`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `post_id ${ref} NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `subject ${short} NOT NULL`, `second ${short} NOT NULL`, `html ${long} NOT NULL`, `text ${long} NOT NULL`, `links ${long} NOT NULL`, `data ${long} NOT NULL`, `starts_at ${date} NOT NULL`, `picked_at ${date} NULL`, `winner ${ref} NOT NULL DEFAULT 0`, `note ${short} NOT NULL`, `created_at ${date} NOT NULL`, `ended_at ${date} NULL`]),
      index('nl_issues_status', 'nl_issues', 'status, starts_at'),
      table('nl_sends', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL UNIQUE`, `issue_id ${ref} NOT NULL`, `person_id ${ref} NULL`, `version ${ref} NOT NULL`, `status ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `due_at ${date} NOT NULL`, `tries ${ref} NOT NULL DEFAULT 0`, `error ${short} NOT NULL`, `sent_at ${date} NULL`, `opened_at ${date} NULL`, `clicked_at ${date} NULL`, foreign('issue_id', 'nl_issues', 'CASCADE'), foreign('person_id', 'nl_people', 'SET NULL')]),
      index('nl_sends_due', 'nl_sends', 'status, due_at'),
      index('nl_sends_issue', 'nl_sends', 'issue_id, status, version'),
      index('nl_sends_person', 'nl_sends', 'person_id'),
      // Sums without names: how often a letter was opened and each of its links used.
      table('nl_hits', [`name ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL PRIMARY KEY`, `issue_id ${ref} NOT NULL`, `version ${ref} NOT NULL`, `link ${ref} NOT NULL`, `hits ${ref} NOT NULL`, foreign('issue_id', 'nl_issues', 'CASCADE')]),
    ],
    [
      // What happened on the site, without anything that leads to a person: `who` comes from a secret that is thrown away every day.
      table('st_events', [`id ${id}`, `day ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `at ${date} NOT NULL`, `who ${mysql ? 'VARCHAR(24)' : 'TEXT'} NOT NULL`, `kind ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `path ${short} NOT NULL`, `post_id ${ref} NULL`, `source ${short} NOT NULL`, `campaign ${short} NOT NULL`, `device ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `country ${mysql ? 'VARCHAR(2)' : 'TEXT'} NOT NULL`, `name ${short} NOT NULL`, `value ${ref} NOT NULL`]),
      index('st_events_day', 'st_events', 'day, kind'),
      index('st_events_at', 'st_events', 'at'),
      index('st_events_who', 'st_events', 'who, at'),
      // Sums of finished days. They stay for good and hold what was brought from other programs.
      table('st_sums', [`make_key ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL PRIMARY KEY`, `day ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `part ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`, `name ${short} NOT NULL`, `views ${ref} NOT NULL`, `people ${ref} NOT NULL`, `value ${ref} NOT NULL`, `origin ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`]),
      index('st_sums_day', 'st_sums', 'part, day'),
      table('st_notes', [`id ${id}`, `day ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `text ${short} NOT NULL`, `created_at ${date} NOT NULL`]),
      table('st_search', [`make_key ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL PRIMARY KEY`, `month ${mysql ? 'VARCHAR(7)' : 'TEXT'} NOT NULL`, `path ${short} NOT NULL`, `query ${short} NOT NULL`, `clicks ${ref} NOT NULL`, `shown ${ref} NOT NULL`, `place ${ref} NOT NULL`]),
      index('st_search_month', 'st_search', 'month'),
    ],
    [
      // Consents to an entry before it goes live; `mark` names the version of the text they were given to.
      table('approvals', [`id ${id}`, `post_id ${ref} NOT NULL`, `mark ${mysql ? 'VARCHAR(64)' : 'TEXT'} NOT NULL`, `step ${ref} NOT NULL`, `user_id ${ref} NOT NULL`, `created_at ${date} NOT NULL`, 'UNIQUE (post_id, mark, step)', foreign('post_id', 'posts', 'CASCADE')]),
    ],
    [
      table('hub_sites', [`id ${id}`, `name ${short} NOT NULL`, `url ${key} NOT NULL UNIQUE`, `secret ${short} NOT NULL`, `group_name ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL`, `status ${mysql ? 'MEDIUMTEXT' : 'TEXT'} NOT NULL`, `seen_at ${date} NULL`, `fails ${ref} NOT NULL`, `down_since ${date} NULL`, `problem ${short} NOT NULL`, `created_at ${date} NOT NULL`]),
    ],
    [
      // Files of plugins installed in the panel, kept here so that a backup and another server have them too.
      table('packages', [`slug ${key} NOT NULL PRIMARY KEY`, `version ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `archive ${mysql ? 'LONGTEXT' : 'TEXT'} NOT NULL`, `previous ${mysql ? 'LONGTEXT' : 'TEXT'} NULL`, `installed_at ${date} NOT NULL`]),
    ],
    [
      table('api_events', [`id ${id}`, `name ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `data ${long} NOT NULL`, `created_at ${date} NOT NULL`]),
      index('api_events_date', 'api_events', 'created_at'),
    ],
    [
      // Values of custom fields in a form that can be searched; made again from `post_meta` whenever needed. `single` keeps unique values unique.
      table('field_facts', [`id ${id}`, `post_id ${ref} NOT NULL`, `name ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL`, `word ${key} NULL`, `number ${mysql ? 'DOUBLE' : postgres ? 'DOUBLE PRECISION' : 'REAL'} NULL`, `single ${mysql ? 'VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin' : 'TEXT'} NULL UNIQUE`, foreign('post_id', 'posts', 'CASCADE')]),
      index('field_facts_post', 'field_facts', 'post_id, name'),
      index('field_facts_word', 'field_facts', 'name, word'),
      index('field_facts_number', 'field_facts', 'name, number'),
      table('fact_state', [`post_id ${ref} NOT NULL PRIMARY KEY`, `rules ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, foreign('post_id', 'posts', 'CASCADE')]),
    ],
    [
      // Phones and computers whose owners want notifications of the panel. The address comes from the browser and leads to its service.
      table('push_devices', [`id ${id}`, `user_id ${ref} NOT NULL`, `endpoint ${mysql ? 'VARCHAR(700) CHARACTER SET ascii COLLATE ascii_bin' : 'TEXT'} NOT NULL`, `p256dh ${short} NOT NULL`, `auth ${short} NOT NULL`, `name ${short} NOT NULL`, `created_at ${date} NOT NULL`, `seen_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      index('push_devices_user', 'push_devices', 'user_id'),
    ],
    [
      // What the picture is like: the lowest quality nobody can tell from the original, a blurred drawing of a few bytes, and the size from before it was slimmed.
      `ALTER TABLE {media} ADD COLUMN quality ${ref} NULL`,
      `ALTER TABLE {media} ADD COLUMN outline ${mysql ? 'VARCHAR(700)' : 'TEXT'} NULL`,
      `ALTER TABLE {media} ADD COLUMN original_bytes ${ref} NULL`,
    ],
    [
      // Recently changed entries on the dashboard and in lists, without reading the texts of all of them.
      index('posts_updated', 'posts', 'updated_at, id'),
      index('posts_waiting', 'posts', mysql ? 'status(20), updated_at' : 'status, updated_at'),
    ],
    [
      // What programs that read the site have asked for each day, and how long the server worked for them; the empty name stands for people.
      table('bot_visits', [`id ${id}`, `day ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `name ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL`, `kind ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `requests ${ref} NOT NULL`, `refused ${ref} NOT NULL`, `ms ${ref} NOT NULL`, 'UNIQUE (day, name)']),
    ],
    [
      // Whether the author of a comment wants to hear about answers, whether the answer has been told about, and what readers think of it.
      `ALTER TABLE {comments} ADD COLUMN notify ${ref} NOT NULL DEFAULT 0`,
      `ALTER TABLE {comments} ADD COLUMN told ${ref} NOT NULL DEFAULT 0`,
      `ALTER TABLE {comments} ADD COLUMN edited_at ${date} NULL`,
      `ALTER TABLE {comments} ADD COLUMN reports ${ref} NOT NULL DEFAULT 0`,
      `ALTER TABLE {comments} ADD COLUMN cleared ${ref} NOT NULL DEFAULT 0`,
      // Answers from before this step are old news.
      'UPDATE {comments} SET told = 1',
      table('reactions', [`id ${id}`, `post_id ${ref} NOT NULL`, `name ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `visitor ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `created_at ${date} NOT NULL`, foreign('post_id', 'posts', 'CASCADE')]),
      index('reactions_post', 'reactions', 'post_id, name'),
      table('co_authors', [`id ${id}`, `post_id ${ref} NOT NULL`, `user_id ${ref} NOT NULL`, foreign('post_id', 'posts', 'CASCADE'), foreign('user_id', 'users', 'CASCADE')]),
      index('co_authors_user', 'co_authors', 'user_id, post_id'),
      `ALTER TABLE {users} ADD COLUMN job ${mysql ? "VARCHAR(190) NOT NULL DEFAULT ''" : "TEXT NOT NULL DEFAULT ''"}`,
      `ALTER TABLE {users} ADD COLUMN links ${mysql ? 'VARCHAR(2000)' : 'TEXT'} NULL`,
    ],
    [
      // Accounts kept by a company: who a person is in its system, what is known about the sign-in, and groups that decide about roles.
      `ALTER TABLE {users} ADD COLUMN disabled ${ref} NOT NULL DEFAULT 0`,
      `ALTER TABLE {users} ADD COLUMN password_at ${date} NULL`,
      `ALTER TABLE {users} ADD COLUMN external_id ${short} NULL`,
      `ALTER TABLE {sessions} ADD COLUMN provider ${mysql ? 'VARCHAR(40)' : 'TEXT'} NULL`,
      `ALTER TABLE {sessions} ADD COLUMN seen_at ${date} NULL`,
      table('identities', [`id ${id}`, `provider ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `subject ${mysql ? 'VARCHAR(190) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin' : 'TEXT'} NOT NULL`, `user_id ${ref} NOT NULL`, `renew ${mysql ? 'MEDIUMTEXT' : 'TEXT'} NULL`, `checked_at ${date} NULL`, `confirmed_at ${date} NULL`, `created_at ${date} NOT NULL`, `seen_at ${date} NOT NULL`, 'UNIQUE (provider, subject)', foreign('user_id', 'users', 'CASCADE')]),
      index('identities_user', 'identities', 'user_id'),
      table('sso_marks', [`id ${id}`, `mark ${mysql ? 'VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin' : 'TEXT'} NOT NULL UNIQUE`, `data ${long} NOT NULL`, `expires_at ${date} NOT NULL`]),
      table('scim_groups', [`id ${id}`, `name ${mysql ? 'VARCHAR(190)' : 'TEXT'} NOT NULL UNIQUE`, `external_id ${short} NULL`, `created_at ${date} NOT NULL`]),
      table('scim_members', [`id ${id}`, `group_id ${ref} NOT NULL`, `user_id ${ref} NOT NULL`, 'UNIQUE (group_id, user_id)', foreign('group_id', 'scim_groups', 'CASCADE'), foreign('user_id', 'users', 'CASCADE')]),
      // A seal joins every entry of the log with the one before it, so a change of an old one shows.
      `ALTER TABLE {activity} ADD COLUMN seal ${mysql ? 'VARCHAR(64)' : 'TEXT'} NULL`,
    ],
    [
      // Faults of the application for the owner of the site, each of them once.
      table('faults', [`id ${id}`, `mark ${mysql ? 'VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin' : 'TEXT'} NOT NULL UNIQUE`, `area ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `message ${mysql ? 'VARCHAR(500)' : 'TEXT'} NOT NULL`, `detail ${long} NOT NULL`, `total ${ref} NOT NULL`, `first_at ${date} NOT NULL`, `last_at ${date} NOT NULL`]),
    ],
    [
      // Messages to other systems, kept until the other side has taken them.
      table('outbox', [`id ${id}`, `channel ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL`, `owner ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL`, `label ${short} NOT NULL`, `data ${long} NOT NULL`, `status ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `attempts ${ref} NOT NULL`, `note ${mysql ? 'VARCHAR(500)' : 'TEXT'} NOT NULL`, `next_at ${date} NOT NULL`, `created_at ${date} NOT NULL`]),
      index('outbox_next', 'outbox', 'status, next_at'),
    ],
    [
      // Links to other sites with the result of the last check.
      table('outer_links', [`id ${id}`, `url ${mysql ? 'VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin' : 'TEXT'} NOT NULL`, `state ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `status ${ref} NOT NULL`, `note ${short} NOT NULL`, `fails ${ref} NOT NULL`, `checked_at ${date} NULL`, `next_at ${date} NOT NULL`]),
      index('outer_links_next', 'outer_links', 'next_at'),
    ],
    [
      // Gifts, regular giving, what the money was spent on, volunteers and members of an organisation.
      table('gv_gifts', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL UNIQUE`, `post_id ${ref} NULL`, `plan_id ${ref} NULL`, `member_id ${ref} NULL`, `order_id ${ref} NULL`, `kind ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `status ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`, `amount ${ref} NOT NULL`, `name ${short} NOT NULL`, `email ${short} NOT NULL`, `shown ${short} NOT NULL`, `message ${short} NOT NULL`, `way ${short} NOT NULL`, `paid_on ${mysql ? 'VARCHAR(10)' : 'TEXT'} NULL`, `year ${ref} NULL`, `number ${ref} NULL`, `receipt ${mysql ? 'VARCHAR(20)' : 'TEXT'} NULL`, `told ${ref} NOT NULL`, `data ${long} NOT NULL`, `created_at ${date} NOT NULL`, 'UNIQUE (year, number)']),
      index('gv_gifts_post', 'gv_gifts', 'post_id, status'),
      index('gv_gifts_email', 'gv_gifts', 'email'),
      table('gv_plans', [`id ${id}`, `first_gift ${ref} NOT NULL UNIQUE`, `last_gift ${ref} NOT NULL`, `post_id ${ref} NULL`, `member_id ${ref} NULL`, `status ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `every ${mysql ? 'VARCHAR(5)' : 'TEXT'} NOT NULL`, `amount ${ref} NOT NULL`, `email ${short} NOT NULL`, `way ${mysql ? 'VARCHAR(60)' : 'TEXT'} NOT NULL`, `next_on ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `told_on ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `tries ${ref} NOT NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`]),
      index('gv_plans_next', 'gv_plans', 'status, next_on'),
      table('gv_costs', [`id ${id}`, `post_id ${ref} NULL`, `day ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `title ${short} NOT NULL`, `amount ${ref} NOT NULL`, `document ${short} NOT NULL`, `created_at ${date} NOT NULL`]),
      index('gv_costs_post', 'gv_costs', 'post_id, day'),
      table('gv_helpers', [`id ${id}`, `name ${short} NOT NULL`, `email ${key} NOT NULL UNIQUE`, `phone ${short} NOT NULL`, `status ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `note ${short} NOT NULL`, `agreed_on ${mysql ? 'VARCHAR(10)' : 'TEXT'} NULL`, `created_at ${date} NOT NULL`]),
      table('gv_shifts', [`id ${id}`, `post_id ${ref} NULL`, `title ${short} NOT NULL`, `place ${short} NOT NULL`, `about ${mysql ? 'VARCHAR(500)' : 'TEXT'} NOT NULL`, `start_at ${date} NOT NULL`, `end_at ${date} NOT NULL`, `need ${ref} NOT NULL`, `created_at ${date} NOT NULL`]),
      index('gv_shifts_start', 'gv_shifts', 'start_at'),
      table('gv_signups', [`id ${id}`, `shift_id ${ref} NOT NULL`, `helper_id ${ref} NOT NULL`, `status ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `minutes ${ref} NOT NULL`, `reminded ${ref} NOT NULL`, `created_at ${date} NOT NULL`, 'UNIQUE (shift_id, helper_id)', foreign('shift_id', 'gv_shifts', 'CASCADE'), foreign('helper_id', 'gv_helpers', 'CASCADE')]),
      table('gv_members', [`id ${id}`, `number ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `name ${short} NOT NULL`, `email ${key} NOT NULL UNIQUE`, `status ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `fee ${ref} NOT NULL`, `every ${mysql ? 'VARCHAR(5)' : 'TEXT'} NOT NULL`, `since ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `paid_until ${mysql ? 'VARCHAR(10)' : 'TEXT'} NULL`, `told_on ${mysql ? 'VARCHAR(11)' : 'TEXT'} NOT NULL`, `note ${long} NOT NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`]),
    ],
    [
      // Help centre: opinions about articles, requests of customers with their history, and the state of services.
      table('hd_votes', [`id ${id}`, `post_id ${ref} NOT NULL`, `visitor ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `good ${ref} NOT NULL`, `comment ${mysql ? 'VARCHAR(1000)' : 'TEXT'} NOT NULL`, `created_at ${date} NOT NULL`, 'UNIQUE (post_id, visitor)', foreign('post_id', 'posts', 'CASCADE')]),
      table('hd_tickets', [`id ${id}`, `make_key ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL UNIQUE`, `subject ${short} NOT NULL`, `name ${short} NOT NULL`, `email ${key} NOT NULL`, `user_id ${ref} NULL`, `status ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `urgent ${ref} NOT NULL`, `assignee_id ${ref} NULL`, `topic ${short} NOT NULL`, `language ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `origin ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `rating ${ref} NULL`, `created_at ${date} NOT NULL`, `updated_at ${date} NOT NULL`, `answered_at ${date} NULL`, foreign('user_id', 'users', 'SET NULL'), foreign('assignee_id', 'users', 'SET NULL')]),
      index('hd_tickets_status', 'hd_tickets', 'status, updated_at'),
      index('hd_tickets_email', 'hd_tickets', 'email'),
      table('hd_messages', [`id ${id}`, `ticket_id ${ref} NOT NULL`, `kind ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `author ${short} NOT NULL`, `user_id ${ref} NULL`, `text ${long} NOT NULL`, `files ${long} NOT NULL`, `outside_id ${mysql ? 'VARCHAR(190) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin' : 'TEXT'} NULL UNIQUE`, `created_at ${date} NOT NULL`, foreign('ticket_id', 'hd_tickets', 'CASCADE'), foreign('user_id', 'users', 'SET NULL')]),
      index('hd_messages_ticket', 'hd_messages', 'ticket_id'),
      table('hd_incidents', [`id ${id}`, `title ${short} NOT NULL`, `state ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`, `impact ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`, `services ${mysql ? 'VARCHAR(1000)' : 'TEXT'} NOT NULL`, `updates ${long} NOT NULL`, `started_at ${date} NOT NULL`, `ended_at ${date} NULL`]),
      table('hd_checks', [`id ${id}`, `service ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL`, `day ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `good ${ref} NOT NULL`, `bad ${ref} NOT NULL`, `failing ${ref} NOT NULL`, 'UNIQUE (service, day)']),
    ],
    [
      // Reports from a place where something is going on, minute after minute.
      table('nr_live', [`id ${id}`, `post_id ${ref} NOT NULL`, `title ${short} NOT NULL`, `html ${long} NOT NULL`, `strong ${ref} NOT NULL`, `author ${short} NOT NULL`, `at ${date} NOT NULL`, `changed_at ${date} NOT NULL`, `gone ${ref} NOT NULL`, foreign('post_id', 'posts', 'CASCADE')]),
      index('nr_live_post', 'nr_live', 'post_id, at'),
    ],
    [
      // Plays of episodes: sums of a day for each program, without anything about people.
      table('pc_plays', [`id ${id}`, `day ${mysql ? 'VARCHAR(10)' : 'TEXT'} NOT NULL`, `post_id ${ref} NOT NULL`, `app ${mysql ? 'VARCHAR(40)' : 'TEXT'} NOT NULL`, `plays ${ref} NOT NULL`, 'UNIQUE (day, post_id, app)', foreign('post_id', 'posts', 'CASCADE')]),
    ],
    [
      // Addresses turned away, or only noted while a rule is on trial, with the reason.
      table('blocks', [`id ${id}`, `address ${mysql ? 'VARCHAR(80)' : 'TEXT'} NOT NULL`, `rule ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `trial ${ref} NOT NULL`, `detail ${mysql ? 'VARCHAR(500)' : 'TEXT'} NOT NULL`, `hits ${ref} NOT NULL`, `known ${ref} NOT NULL`, `first_at ${date} NOT NULL`, `until_at ${date} NOT NULL`, `lifted_at ${date} NULL`]),
      index('blocks_until', 'blocks', 'until_at'),
      index('blocks_address', 'blocks', 'address, rule'),
    ],
    [
      // Who may do what in one entry, beside the permissions of their role; `asked` waits for a decision.
      table('doc_access', [`post_id ${ref} NOT NULL`, `user_id ${ref} NOT NULL`, `role ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`, `state ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`, `note ${short} NOT NULL`, `by_id ${ref} NULL`, `created_at ${date} NOT NULL`, 'PRIMARY KEY (post_id, user_id)', foreign('post_id', 'posts', 'CASCADE'), foreign('user_id', 'users', 'CASCADE'), foreign('by_id', 'users', 'SET NULL')]),
      index('doc_access_user', 'doc_access', 'user_id, state'),
      // Folders are private: everybody arranges documents for themselves.
      table('doc_folders', [`id ${id}`, `user_id ${ref} NOT NULL`, `name ${short} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      table('doc_visits', [`post_id ${ref} NOT NULL`, `user_id ${ref} NOT NULL`, `seen_at ${date} NOT NULL`, `starred ${ref} NOT NULL`, `folder_id ${ref} NULL`, 'PRIMARY KEY (post_id, user_id)', foreign('post_id', 'posts', 'CASCADE'), foreign('user_id', 'users', 'CASCADE'), foreign('folder_id', 'doc_folders', 'SET NULL')]),
      index('doc_visits_user', 'doc_visits', 'user_id, seen_at'),
      // Each window writes under a number of its own; the first person to use it keeps it.
      table('live_authors', [`post_id ${ref} NOT NULL`, `epoch ${ref} NOT NULL`, `client ${mysql ? 'VARCHAR(20)' : 'TEXT'} NOT NULL`, `user_id ${ref} NULL`, 'PRIMARY KEY (post_id, epoch, client)', foreign('post_id', 'posts', 'CASCADE'), foreign('user_id', 'users', 'CASCADE')]),
      // Who wrote which words of the present text, as pairs of a person and a number of words.
      table('doc_writers', [`post_id ${ref} NOT NULL PRIMARY KEY`, `version ${ref} NOT NULL`, `runs ${long} NOT NULL`, foreign('post_id', 'posts', 'CASCADE')]),
      `ALTER TABLE {revisions} ADD COLUMN writers ${long} NULL`,
      // States of a text kept between saves, by themselves or under a name.
      table('moments', [`id ${id}`, `post_id ${ref} NOT NULL`, `user_id ${ref} NULL`, `name ${short} NOT NULL`, `title ${short} NOT NULL`, `content ${long} NOT NULL`, `writers ${long} NOT NULL`, `created_at ${date} NOT NULL`, foreign('post_id', 'posts', 'CASCADE'), foreign('user_id', 'users', 'SET NULL')]),
      index('moments_post', 'moments', 'post_id, created_at'),
      table('note_marks', [`note_id ${ref} NOT NULL`, `user_id ${ref} NOT NULL`, `mark ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`, 'PRIMARY KEY (note_id, user_id, mark)', foreign('note_id', 'editorial_notes', 'CASCADE'), foreign('user_id', 'users', 'CASCADE')]),
      `ALTER TABLE {editorial_notes} ADD COLUMN assigned_to ${ref} NULL`,
      `ALTER TABLE {editorial_notes} ADD COLUMN suggestion ${mysql ? 'VARCHAR(40)' : 'TEXT'} NULL`,
      `ALTER TABLE {editorial_notes} ADD COLUMN guest ${mysql ? 'VARCHAR(120)' : 'TEXT'} NULL`,
      `ALTER TABLE {share_links} ADD COLUMN password ${mysql ? 'VARCHAR(255)' : 'TEXT'} NULL`,
      `ALTER TABLE {share_links} ADD COLUMN role ${mysql ? 'VARCHAR(12)' : 'TEXT'} NULL`,
    ],
    [
      // Meals ordered to take away or to be delivered.
      table('rs_orders', [`id ${id}`, `make_key ${key} NOT NULL UNIQUE`, `status ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`, `kind ${mysql ? 'VARCHAR(12)' : 'TEXT'} NOT NULL`, `name ${short} NOT NULL`, `phone ${short} NOT NULL`, `email ${short} NOT NULL`, `ready_at ${date} NOT NULL`, `total ${ref} NOT NULL`, `data ${long} NOT NULL`, `order_id ${ref} NULL`, `created_at ${date} NOT NULL`, `changed_at ${date} NOT NULL`]),
      index('rs_orders_ready', 'rs_orders', 'ready_at'),
      // Photographs a client has chosen from a gallery.
      table('pf_picks', [`post_id ${ref} NOT NULL PRIMARY KEY`, `data ${long} NOT NULL`, `sent_at ${date} NULL`, `updated_at ${date} NOT NULL`, foreign('post_id', 'posts', 'CASCADE')]),
    ],
    [
      // Who has changed which setting, from what and to what.
      table('option_log', [`id ${id}`, `name ${key} NOT NULL`, `before_value ${long} NULL`, `after_value ${long} NULL`, `user_id ${ref} NULL`, `created_at ${date} NOT NULL`, foreign('user_id', 'users', 'SET NULL')]),
      index('option_log_name', 'option_log', 'name, id'),
      // What the site has to say to people who work on it, whether or not it also goes by e-mail.
      table('news', [`id ${id}`, `user_id ${ref} NOT NULL`, `topic ${key} NOT NULL`, `title ${long} NOT NULL`, `body ${long} NOT NULL`, `url ${long} NOT NULL`, `way ${key} NOT NULL`, `read_at ${date} NULL`, `created_at ${date} NOT NULL`, foreign('user_id', 'users', 'CASCADE')]),
      index('news_user', 'news', 'user_id, id'),
    ],
    [
      // Requests, faults, time and memory of each hour, apart for each version.
      `CREATE TABLE IF NOT EXISTS {pulse} (hour ${key} NOT NULL, version ${key} NOT NULL, requests INTEGER NOT NULL, faults INTEGER NOT NULL, spent ${mysql || postgres ? 'BIGINT' : 'INTEGER'} NOT NULL, slow INTEGER NOT NULL, memory INTEGER NOT NULL, PRIMARY KEY (hour, version))`,
    ],
    [
      // Answers to requests that may be sent again under the same name.
      `CREATE TABLE IF NOT EXISTS {api_repeats} (mark ${key} NOT NULL PRIMARY KEY, content ${key} NOT NULL, status INTEGER NOT NULL, answer ${long} NOT NULL, created_at ${date} NOT NULL)`,
    ],
    [
      // The front page and archives in their own order, so a far page of them is read and not sorted.
      index('posts_front', 'posts', 'type, status, sticky, published_at, id, language'),
    ],
  ];
}
