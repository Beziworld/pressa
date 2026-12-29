import { globSync, readFileSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { reach, startSite } from './site.ts';

/**
 * Who gets what, asked of a built and running site as every kind of person:
 *
 *   npm run build && node scripts/roles.ts
 *
 * The tables below say what is expected. The lists of screens, addresses and actions come from the
 * files in `src/pages` and from the plugins themselves, so anything that is not in a table fails
 * the check until somebody decides who may have it. What counts is the answer: its status, no word
 * of a hidden entry in it, and a database that stays the same when somebody was refused.
 */

/* Expectations */

/**
 * One letter for each kind of person: Administrator, Editor, aUthor, Contributor, Reviewer,
 * Member (a customer with a paid plan), Subscriber, Pass (somebody who looks around with a link)
 * and Guest, who is not signed in.
 */
const EVERYBODY = 'AEUCRMSPG';
const SIGNED_IN = 'AEUCRMS';
const NOBODY = '';
/** Addresses of a screen below /admin, who may open it, and who may use each of its actions. `{…}` stands for the number of an entry made for the check. */
type Screen = [addresses: string[], open: string, actions?: Record<string, string>];
const SCREENS: Record<string, Screen> = {
  '[...missing]': [['nothing-here'], NOBODY],
  accessibility: [['accessibility'], 'AE', { AE: 'scan statement' }],
  activity: [['activity'], 'A', { A: 'check' }],
  approvals: [['approvals'], 'AEUCR', { [NOBODY]: 'approve back' }],
  // Everybody else sees the sheet on which access is asked for.
  'ask/[id]': [['ask/{private}'], 'AER', { [SIGNED_IN]: 'ask' }],
  'beside/[id]/all': [['beside/{open}/all'], 'AE', { AE: 'save' }],
  'beside/[id]': [['beside/{translation}'], 'AE', { AE: 'save propose current' }],
  bots: [['bots'], 'A', { A: 'undo' }],
  calendar: [['calendar'], 'AEUCP', { AE: 'move' }],
  changes: [['changes'], 'A', { A: 'undo' }],
  comments: [['comments', 'comments?status=pending'], 'AE', { AE: 'bulk reply correct' }],
  connect: [['connect'], SIGNED_IN, { [SIGNED_IN]: 'allow refuse' }],
  company: [['company'], 'A', { A: 'save remove only scim token token-off' }],
  'content/[type]/[id]': [
    ['content/post/{private}', 'content/post/{draft}', 'content/page/{page}'],
    'AERP',
    { AE: 'save publish plan unplan hold trash translate become restore' },
  ],
  'content/[type]/import': [['content/post/import', 'content/page/import'], 'AE', { AE: 'file try start undo' }],
  'content/[type]/index': [['content/post'], 'AEUCP', { AE: 'bulk quick place save trash', AEUC: 'keep forget' }],
  copy: [['copy'], 'A', { A: 'make drop bring repository fetch compare live' }],
  customize: [['customize'], 'AP', { A: 'save reset restore' }],
  docs: [['docs', 'docs?shelf=all'], 'AEUCR', { AEUC: 'new bring template trash', AEUCR: 'folder star put folder-drop' }],
  faults: [['faults'], 'A', { A: 'drop clear' }],
  'fields/[id]': [['fields/new'], 'A', { A: 'save' }],
  'fields/index': [['fields'], 'A', { A: 'delete' }],
  figma: [['figma'], 'A', { A: 'read save' }],
  fonts: [['fonts'], 'A', { A: 'save remove' }],
  guest: [['guest'], 'A', { A: 'invite end' }],
  hub: [['hub'], 'A', { A: 'make end' }],
  index: [[''], `${SIGNED_IN}P`, { A: 'clear', AEUC: 'draft', [SIGNED_IN]: 'arrange arrange-back' }],
  install: [['install'], EVERYBODY, { [NOBODY]: 'database take site' }],
  keys: [['keys'], 'A', { A: 'remove' }],
  login: [['login'], EVERYBODY, { [EVERYBODY]: 'logout login passkey code back' }],
  'mail/[id]': [['mail/{mail}'], 'A'],
  'mail/index': [['mail'], 'A', { A: 'test resend check' }],
  'manual/[...slug]': [['manual', 'manual/api'], `${SIGNED_IN}P`],
  'media/[id]': [['media/{file}'], 'AEUP', { AE: 'save crop turn link replace original trash restore delete' }],
  'media/index': [
    ['media'],
    'AEUP',
    { AE: 'move bulk trash restore delete folder-add folder-save folder-move folder-delete', AEU: 'upload' },
  ],
  'my-menu': [['my-menu'], SIGNED_IN, { [SIGNED_IN]: 'up down hide show reset' }],
  menus: [['menus?id=1'], 'AEP', { AE: 'save hold delete' }],
  multilingual: [['multilingual'], 'A', { A: 'export import machine' }],
  news: [['news'], 'AEUC', { AEUC: 'open read again all ways' }],
  outbox: [['outbox'], 'A', { A: 'again drop unhook' }],
  parts: [['parts'], 'AP', { A: 'create' }],
  'plugins/[slug]': [['plugins/smtp', 'plugins/backup', 'plugins/shop'], 'A', { A: 'save' }],
  'plugins/index': [['plugins'], 'A', { A: 'on off mute unmute back remove bar read purge' }],
  'plugins/install': [['plugins/install'], 'A', { A: 'file take install source closed wait' }],
  pulse: [['pulse'], 'A', { A: 'database repair key key-off' }],
  register: [['register'], EVERYBODY, { [NOBODY]: 'register confirm' }],
  releases: [['releases'], 'AE', { AE: 'add rename publish withdraw take go plan unplan look undo drop' }],
  report: [['report'], 'A', { A: 'send' }],
  reset: [['reset'], EVERYBODY, { [EVERYBODY]: 'request change' }],
  rest: [['rest'], 'A'],
  'roles/[role]': [['roles/editor', 'roles/new'], 'A', { A: 'save reset delete' }],
  'roles/index': [['roles'], 'A'],
  schedule: [['schedule'], 'A', { A: 'run pause stop repeat resume' }],
  scripts: [['scripts'], 'A', { A: 'allow refuse withdraw trial full off' }],
  searches: [['searches'], 'AE', { AE: 'pins clear' }],
  security: [
    ['security'],
    SIGNED_IN,
    { [SIGNED_IN]: 'enable end-session end-others add-token add-passkey remove-passkey remove-token renew disable' },
  ],
  'seo/[section]': [
    ['overview', 'bulk', 'phrases', 'links', 'facts', 'redirects', 'settings'].map((name) => `seo/${name}`),
    'AEP',
    { AE: 'settings bulk propose redirect-save redirect-delete redirect-bring forget reindex outer joinings facts rate' },
  ],
  server: [['server'], 'A', { A: 'try move offer offer-off check watch' }],
  'settings/[section]': [
    [
      'general',
      'maintenance',
      'languages',
      'api',
      'security',
      'reading',
      'approval',
      'panel',
      'writing',
      'discussion',
      'spam',
      'retention',
      'mail',
      'ai',
      'bots',
      'speed',
      'pictures',
      'media',
      'permalinks',
    ].map((name) => `settings/${name}`),
    'A',
    { A: 'save store-try store-return' },
  ],
  shield: [['shield'], 'A', { A: 'save lift trust' }],
  sources: [['sources'], 'A', { A: 'save now remove' }],
  speed: [
    ['speed'],
    'A',
    { A: 'weigh clear drop warm litespeed-on litespeed-off cloudflare-on cloudflare-off look savings slim prepare bring forget slow' },
  ],
  start: [['start'], 'A', { A: 'make' }],
  sure: [['sure'], SIGNED_IN, { [SIGNED_IN]: 'confirm passkey' }],
  'terms/[taxonomy]': [['terms/category', 'terms/tag'], 'AEP', { AE: 'save merge delete' }],
  themes: [['themes'], 'AP', { A: 'activate back drop older remove' }],
  'themes/install': [['themes/install'], 'A', { A: 'file take install' }],
  tools: [['tools'], 'A', { A: 'export erase images revisions safe freeze thaw policy files trash contacts' }],
  transfer: [['transfer'], 'A', { A: 'config-export config-compare config-import content-export content-plan content-import test live' }],
  translations: [['translations'], 'A', { A: 'propose save import' }],
  types: [['types'], 'A', { A: 'save' }],
  undo: [['undo'], SIGNED_IN, { A: 'undo' }],
  updates: [['updates'], 'A', { A: 'check back trial install upgrade stay reconsider save' }],
  'users/[id]': [['users/{boss}', 'users/{other}', 'users/new'], 'A', { A: 'device-off save invite power two-factor-off join delete' }],
  'users/index': [['users'], 'A'],
  'versions/[id]': [['versions/{private}', 'versions/{draft}'], 'AER', { AE: 'restore piece name copy' }],
  widgets: [['widgets'], 'AP', { A: 'save' }],
  'x/[plugin]/[screen]': [[], NOBODY],
};
/** The sheet of a new entry and lists of other types have expectations of their own. */
const MORE_SCREENS: Screen[] = [
  [['content/post/new'], 'AEUCP'],
  [['content/page/new', 'content/page'], 'AEP'],
  [['versions/{trashed}'], 'AE'],
  [['content/post/{trashed}'], 'AEP'],
];

/** Screens of official plugins. One permission opens a screen together with everything on it. */
const PLUGIN_SCREENS: Record<string, string> = {
  'bip/requests': 'AE',
  'booking/grid': 'A',
  'booking/codes': 'A',
  'crm/state': 'A',
  'directory/changes': 'AE',
  'giving/bank': 'A',
  'giving/letters': 'A',
  'insert-code/snippets': 'A',
  'members/letters': 'A',
  'members/numbers': 'A',
  'messengers/channels': 'A',
  'office/questions': 'AE',
  'restaurant/kitchen': 'A',
  'school/plans': 'AE',
  'shop/counting': 'A',
  'shop/sheets': 'A',
  'social/posts': 'AEUC',
  'backup/list': 'A',
  'bip/check': 'A',
  'booking/bookings': 'A',
  'booking/door': 'A',
  'booking/shares': 'A',
  'booking/sources': 'A',
  'consent/log': 'A',
  'consent/scan': 'A',
  'forms/entries': 'AE',
  'giving/costs': 'A',
  'giving/donors': 'A',
  'giving/gifts': 'A',
  'giving/helpers': 'A',
  'giving/members': 'A',
  'import-shop/move': 'A',
  'import-wordpress/import': 'A',
  'limit-login/log': 'A',
  'members/codes': 'A',
  'members/files': 'A',
  'members/members': 'A',
  'members/students': 'A',
  'newsletter/issues': 'A',
  'newsletter/people': 'A',
  'newsroom/bar': 'A',
  'newsroom/front': 'A',
  'newsroom/live': 'A',
  'newsroom/pay': 'A',
  'newsroom/print': 'A',
  'podcast/shows': 'A',
  'proofs/picks': 'AE',
  'restaurant/orders': 'A',
  'shop-markets/markets': 'A',
  'shop-office/office': 'A',
  'shop/cases': 'A',
  'shop/firms': 'A',
  'shop/invoices': 'A',
  'shop/offers': 'A',
  'shop/orders': 'A',
  'shop/packing': 'A',
  'shop/parcels': 'A',
  'shop/payouts': 'A',
  'shop/prices': 'A',
  'shop/reports': 'A',
  'shop/reviews': 'A',
  'shop/stock': 'A',
  'shop/subscriptions': 'A',
  'shop/vouchers': 'A',
  'sites/sites': 'A',
  'stats/mine': 'AEUC',
  'stats/stats': 'A',
  'support/opinions': 'A',
  'support/status': 'A',
  'support/tickets': 'A',
  'webhooks/in': 'A',
  'webhooks/log': 'A',
};
/** Actions that take over the site or its data, so an open session is not enough and the password is asked for again. */
const WITH_PASSWORD: Record<string, string> = {
  server: 'move offer',
  company: 'save remove only scim token',
  'users/{other}': 'delete',
  'roles/editor': 'save reset delete',
  plugins: 'on off purge remove back',
  'plugins/install': 'install source closed wait',
  hub: 'make',
  scripts: 'allow trial off',
  shield: 'save',
  copy: 'bring live repository',
  changes: 'undo',
  pulse: 'key repair',
  'plugins/backup': 'save',
  'plugins/limit-login': 'save',
  'plugins/smtp': 'save',
  themes: 'activate back older remove',
  'themes/install': 'install',
  'settings/security': 'save',
  transfer: 'config-import content-import test',
  tools: 'export erase safe freeze thaw',
  updates: 'install',
  'x/shop/orders': 'refund',
  'x/backup/list': 'remove piece trust lock unlock',
  'x/sites/sites': 'update share drop',
};
/** Addresses of plugins below /pressa that belong to people who run the site. All others answer everybody, each with a check of its own. */
const PLUGIN_STAFF: Record<string, string> = {
  'booking/export.csv': 'A',
  'consent/export': 'A',
  'members/students': 'A',
  'shop/counting.csv': 'A',
  'shop/goods': 'A',
  'shop/labels': 'A',
  'shop/orders.csv': 'A',
  'shop/stock.csv': 'A',
  'shop/tiers.csv': 'A',
  'support/typing': 'A',
  'backup/download': 'A',
  'booking/joined': 'A',
  'forms/export': 'AE',
  'forms/file': 'AE',
  'giving/csv': 'A',
  'newsletter/export': 'A',
  'newsroom/live': 'A',
  'newsroom/pay': 'A',
  'newsroom/issue': 'A',
  'shop-office/epp': 'A',
  'shop/custom': 'A',
  'shop/invoices': 'A',
  'shop/report': 'A',
  'shop/label': 'A',
  'stats/joined': 'A',
};
const PLUGIN_PUBLIC = [
  'bip/rejestr-zmian.csv',
  'bip/request',
  'booking/price',
  'booking/ticket.pdf',
  'club/matches.ics',
  'directory/edit',
  'directory/key',
  'directory/message',
  'estate/card',
  'forms/step',
  'google-place/show',
  'office/ask',
  'podcast/key',
  'proofs/pay',
  'school/wzor.csv',
  'shop/again',
  'shop/balance',
  'shop/guarantee',
  'stats/contact',
  'support/watch',
  'booking/book',
  'booking/calendar.ics',
  'booking/change',
  'consent/save',
  'directory/join',
  'directory/star',
  'forms/draft',
  'forms/send',
  'giving/fee',
  'giving/give',
  'giving/help',
  'giving/hours',
  'giving/leave',
  'giving/member',
  'giving/paper',
  'giving/pay',
  'giving/plan',
  'giving/year',
  'giving/yes',
  'members/buy',
  'members/change',
  'members/check',
  'members/code',
  'members/done',
  'members/file',
  'members/free',
  'members/paper',
  'members/progress',
  'members/quiz',
  'members/work',
  'newsletter/go',
  'newsletter/join',
  'newsletter/open',
  'newsletter/settings',
  'newsroom/feed',
  'people/card',
  'podcast/chapters/*',
  'podcast/cover/*',
  'podcast/feed/*',
  'podcast/film/*',
  'podcast/play/*',
  'podcast/transcript/*',
  'proofs/files',
  'proofs/pick',
  'restaurant/order',
  'shop/add',
  'shop/case',
  'shop/change',
  'shop/code',
  'shop/compare',
  'shop/confirm',
  'shop/consent',
  'shop/feed',
  'shop/file',
  'shop/find',
  'shop/firm',
  'shop/invoice',
  'shop/nip',
  'shop/offer',
  'shop/order',
  'shop/pay',
  'shop/photo',
  'shop/points',
  'shop/quick',
  'shop/quote',
  'shop/remind',
  'shop/resume',
  'shop/review',
  'shop/subscription',
  'shop/town',
  'shop/watch',
  'shop/wish',
  'stats/data',
  'stats/live',
  'support/ask',
  'support/changes',
  'support/close',
  'support/file',
  'support/open',
  'support/rate',
  'support/reply',
  'support/suggest',
  'support/vote',
];
/** Addresses that take data from other servers, so a foreign origin is no reason to refuse; each checks a signature or a key. */
const PLUGIN_FOREIGN = [
  'giving/quiet',
  'members/quiet',
  'support/watch-off',
  'support/watch-on',
  'newsletter/confirm',
  'newsletter/leave',
  'newsletter/reports',
  'shop/notify',
  'sites/run',
  'webhooks/in',
];

/** What a script file answers: method, address, who gets it and the fields sent. `key` marks an address that takes a signature or a key and knows nothing of accounts. The last value is the answer to those let in where there is nothing to give them, such as an entry that does not exist. */
type Endpoint = [method: 'GET' | 'POST', address: string, who: string, fields?: Record<string, string>, answer?: number];
const ENDPOINTS: Record<string, Endpoint[] | 'key'> = {
  'admin/api/[name]': [
    ['GET', '/admin/api/activity', 'A'],
    ['GET', '/admin/api/locate?q=', 'AEUC', {}, 404],
    ['GET', '/admin/api/media', 'AEUCP'],
    ['GET', '/admin/api/part?id=abcdefghijkl', 'AEU'],
    ['GET', '/admin/api/find?q=tajne', `${SIGNED_IN}P`],
    ['GET', '/admin/api/library', 'AEUCP'],
    ['GET', '/admin/api/chosen?ids={private}', 'AEUCP'],
    ['GET', '/admin/api/terms?q=ta', 'AEUCP'],
    ['GET', '/admin/api/posts?q=tajne', 'AEUCP'],
    ['GET', '/admin/api/posts?q=tajne&kind=page', 'AEUCP'],
    ['GET', '/admin/api/patterns', 'AEUCP'],
    ['POST', '/admin/api/media', 'AEU'],
    ['POST', '/admin/api/part', 'AEU'],
    ['POST', '/admin/api/describe', 'AE', { id: '{file}' }],
    ['POST', '/admin/api/writing', 'AE', { type: 'post', what: 'summary', html: '<p>x</p>' }],
    ['POST', '/admin/api/seo', 'AEUC', { type: 'post', action: 'used', phrase: 'tajne' }],
    ['POST', '/admin/api/seo', 'AE', { post: '{private}', action: 'used', phrase: 'tajne' }],
    ['POST', '/admin/api/notes', 'AER', { post: '{private}', action: 'list' }],
    ['POST', '/admin/api/notes', 'AER', { post: '{draft}', action: 'add', text: 'Uwaga' }],
    ['POST', '/admin/api/editing', 'AER', { place: 'post/{private}/0123456789' }],
    ['POST', '/admin/api/editing', 'AE', { place: 'page/new-0-pl/0123456789', draft: '[]' }],
    ['POST', '/admin/api/share', 'AE', { post: '{private}', action: 'people' }],
    ['POST', '/admin/api/share', 'AE', { post: '{draft}', action: 'create', days: '1' }],
    ['POST', '/admin/api/pattern', 'AE', { title: 'Wzór', html: '<p>x</p>' }],
    ['POST', '/admin/api/pattern-text', 'AEUC', { id: '0' }, 404],
    ['POST', '/admin/api/keys', SIGNED_IN, { keys: '{}' }],
    ['POST', '/admin/api/spelling', 'AEUC', { texts: '[]' }, 502],
    ['POST', '/admin/api/push', SIGNED_IN, {}, 502],
    ['POST', '/admin/api/notice', SIGNED_IN, { plugin: 'x' }],
    ['POST', '/admin/api/block', 'AEUCRP', { name: 'latest-posts', data: '{}' }],
    ['POST', '/admin/api/customize', 'A', { theme: '{theme}' }],
    ['POST', '/admin/api/customize-phone', 'A', { theme: '{theme}' }],
  ],
  'admin/api/live': [
    ['POST', '/admin/api/live', 'AER', { post: '{private}', message: '{}' }],
    ['POST', '/admin/api/live', 'AE', { post: '{private}', action: 'merge', base: '', mine: '', theirs: '' }],
    ['POST', '/admin/api/live', 'AE', { post: '{draft}', action: 'moment', title: 'x', html: '<p>x</p>' }],
  ],
  'admin/media/zip': [['POST', '/admin/media/zip', 'AEU', { 'ids[]': '{file}' }]],
  'admin/pins': [['POST', '/admin/pins', SIGNED_IN, { rows: '20' }]],
  'admin/seo/redirects.csv': [['GET', '/admin/seo/redirects.csv', 'AE']],
  'admin/themes/export': [['POST', '/admin/themes/export', 'A', { name: 'Podmiana' }]],
  'admin/api/plain': [['POST', '/admin/api/plain', 'A']],
  'admin/api/wordpress': [['POST', '/admin/api/wordpress', 'A']],
  'admin/app-icon': [['GET', '/admin/app-icon', SIGNED_IN]],
  'admin/app.webmanifest': [['GET', '/admin/app.webmanifest', SIGNED_IN]],
  'admin/sw.js': [['GET', '/admin/sw.js', EVERYBODY]],
  'admin/passkey': [['POST', '/admin/passkey', EVERYBODY]],
  'admin/command': [['POST', '/admin/command', SIGNED_IN, { id: 'nothing' }]],
  'admin/open/[id]': [['GET', '/admin/open/{private}', 'AE']],
  'admin/docs/[id].[format]': [
    ['GET', '/admin/docs/{private}.docx', 'AER'],
    ['GET', '/admin/docs/{draft}.pdf', 'AER'],
    ['GET', '/admin/docs/{trashed}.docx', NOBODY],
  ],
  'admin/content/[type]/export.csv': [
    ['GET', '/admin/content/post/export.csv', 'AEUC'],
    ['GET', '/admin/content/page/export.csv', 'AE'],
  ],
  'api/graphql': [['GET', '/api/graphql?query={site{title}}', EVERYBODY]],
  'api/mcp': 'key',
  'api/oauth/register': 'key',
  'api/oauth/token': 'key',
  'api/oauth/revoke': 'key',
  'api/scim/v2/[...path]': 'key',
  'pressa/config': 'key',
  'pressa/copy': 'key',
  'pressa/deploy': 'key',
  'pressa/hub': 'key',
  'pressa/litespeed': 'key',
  'pressa/move': 'key',
  'api/v1/[...path]': [
    ['GET', '/api/v1', EVERYBODY],
    ['GET', '/api/v1/content/post', EVERYBODY],
  ],
  feed: [['GET', '/feed', EVERYBODY]],
  '[...path]/feed': [
    ['GET', '/nic-takiego/feed', NOBODY],
    ['GET', '/tajne-prywatne/feed', NOBODY],
  ],
  'llms.txt': [['GET', '/llms.txt', EVERYBODY]],
  'robots.txt': [['GET', '/robots.txt', EVERYBODY]],
  'sitemap.xml': [['GET', '/sitemap.xml', EVERYBODY]],
  'sitemap-[part].xml': [['GET', '/sitemap-1.xml', EVERYBODY, {}, 404]],
  'pressa/[...path]': [
    ['GET', '/pressa/nothing-here', NOBODY],
    ['GET', '/pressa/schedule?task=list', NOBODY],
    ['POST', '/pressa/schedule', NOBODY],
  ],
  'pressa/comment': [
    ['GET', '/pressa/comment?stop=x', NOBODY],
    ['POST', '/pressa/comment', NOBODY, { comment: '999' }],
  ],
  'pressa/hello': [['GET', '/pressa/hello?word=x', EVERYBODY]],
  'pressa/live': [['GET', '/pressa/live?path=/&part=x', EVERYBODY]],
  'pressa/poll': [
    ['GET', '/pressa/poll?id=x', NOBODY],
    ['POST', '/pressa/poll', NOBODY, { poll: 'x' }],
  ],
  'pressa/poster': [['GET', '/pressa/poster?film=youtube:abc', NOBODY]],
  'pressa/reaction': [['POST', '/pressa/reaction', NOBODY, { post: '{private}', name: 'like' }]],
  'pressa/reply/[key]': [
    ['GET', '/pressa/reply/x', NOBODY],
    ['POST', '/pressa/reply/x', NOBODY, { text: 'x' }],
  ],
  'pressa/scripts': [['POST', '/pressa/scripts', EVERYBODY]],
  'pressa/search': [['GET', '/pressa/search?q=tajne', EVERYBODY]],
  'pressa/seen': [['POST', '/pressa/seen', EVERYBODY]],
  'pressa/share/[token]': [
    ['GET', '/pressa/share/x', EVERYBODY],
    ['GET', '/pressa/share/view?id={private}', EVERYBODY],
    ['POST', '/pressa/share/x', EVERYBODY, { password: 'x' }, 403],
  ],
  'pressa/sso/[id]/[step]': [
    ['GET', '/pressa/sso/none/start', NOBODY],
    ['POST', '/pressa/sso/none/acs', NOBODY],
  ],
  'pressa/theme/[slug]/[stamp]/[...file]': [['GET', '/pressa/theme/none/x/style.css', NOBODY]],
  'pressa/vitals': [['POST', '/pressa/vitals', EVERYBODY]],
  'uploads/[...file]': [
    ['GET', '/uploads/{upload}', EVERYBODY],
    ['GET', '/uploads/{closed}', SIGNED_IN],
    ['GET', '/uploads/nothing.txt', NOBODY],
  ],
};
/** Pages of the site itself: they answer everybody and never show a hidden entry. */
const PAGES: Record<string, string[]> = {
  '[...path]': ['/', '/?s=tajne', '/?preview={private}', '/?p={private}', '/?shared={private}', '/tajne-prywatne/'],
  '500': [],
  'pressa/works': ['/pressa/works'],
};

/** What an account may do through the API, once its role may connect. The same table holds for REST, GraphQL and assistants. */
const API: Record<string, string> = {
  'read a published entry': 'AEUCRMSG',
  'read a private entry': 'AE',
  'read a draft of somebody else': 'AE',
  'read an entry for a plan': 'AEUCRMSG',
  'list drafts': 'AEUC',
  'list private entries': 'AEUC',
  'list files': 'AEU',
  'list folders': 'AEU',
  'add an entry': 'AEUC',
  'add a page': 'AE',
  'change an entry of somebody else': 'AE',
  'publish a draft of somebody else': 'AE',
  'delete an entry of somebody else': 'AE',
  'read subscriptions of programs': 'A',
  'add a subscription of a program': 'A',
  'list comments': 'AE',
  'moderate a comment': 'AE',
};

/* The site and its people */

let failed = 0;
let passed = 0;
const fail = (name: string, more: unknown = ''): void => {
  failed++;
  console.log('FAIL', name, String(more).slice(0, 400));
};
const check = (name: string, good: boolean, more: unknown = ''): void => {
  if (good) passed++;
  else fail(name, more);
};
const site = await startSite('roles');
const B = site.base;
const db = new DatabaseSync(path.join(site.folder, 'pressa.db'), { readOnly: true });
const row = <T = any>(sql: string, ...values: (string | number)[]): T | undefined => db.prepare(sql).get(...values) as T | undefined;

/** Screens, addresses and types that plugins add, taken from the plugins the way the server takes them. */
interface Registry {
  screens: { plugin: string; slug: string; capability?: string; actions?: Record<string, unknown> }[];
  routes: string[];
  foreign: string[];
  caps: Record<string, string[]>;
  plugins: string[];
}
async function readRegistry(): Promise<Registry> {
  process.env.DATA_DIR = path.resolve('.bench/roles-registry');
  registerHooks({
    resolve: (name, context, next) =>
      name.startsWith('@/')
        ? next(pathToFileURL(path.resolve('src', /\.(ts|json|css)$/.test(name) ? name.slice(2) : `${name.slice(2)}.ts`)).href, context)
        : /^\.{1,2}\//.test(name) && !/\.\w+$/.test(name) && !context.parentURL?.includes('/node_modules/')
          ? next(`${name}.ts`, context)
          : next(name, context),
    load: (url, context, next) =>
      /\.css|\?raw/.test(url)
        ? { format: 'module', source: 'export default ""', shortCircuit: true }
        : next(url, url.endsWith('.json') ? { ...context, importAttributes: { type: 'json' } } : context),
  });
  const load = (file: string): Promise<any> => import(pathToFileURL(path.resolve(file)).href);
  const [{ declareNeeds }, { apiFor, screens }, { roles }] = [
    await load('src/core/permissions.ts'),
    await load('src/core/plugins.ts'),
    await load('src/core/roles.ts'),
  ];
  const plugins: string[] = [];
  for (const file of globSync('plugins/*/plugin.ts').sort()) {
    const { default: plugin } = await load(file);
    declareNeeds(plugin.slug, plugin.needs);
    plugin.register(apiFor(plugin.slug));
    plugins.push(plugin.slug);
  }
  const { routes, foreign } = (globalThis as unknown as { __pressaPlugins: { routes: Map<string, unknown>; foreign: Set<string> } })
    .__pressaPlugins;
  const found = {
    screens: [...screens()],
    routes: [...routes.keys()].filter((name) => !foreign.has(name)).sort(),
    foreign: [...foreign].sort(),
    caps: Object.fromEntries(Object.entries(roles() as Record<string, { caps: string[] }>).map(([name, role]) => [name, role.caps])),
    plugins,
  };
  rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  return found;
}
const registry = await readRegistry();

type Person = string;
const jar: Record<Person, string> = { G: '' };
const BROWSER = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36',
  'Accept-Language': 'pl',
  Accept: 'text/html,*/*',
};
interface Answer {
  status: number;
  to: string;
  text: string;
  cookies: string[];
}
const ask = async (who: Person, address: string, init: RequestInit = {}, cookie = jar[who]): Promise<Answer> => {
  const answer = await reach(B + address, {
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
    ...init,
    headers: { ...BROWSER, Origin: B, ...(cookie ? { cookie } : {}), ...(init.headers as Record<string, string>) },
  }).catch((error) => {
    throw new Error(`${who} ${init.method ?? 'GET'} ${address}: ${error.cause ?? error}. ${site.said().slice(-1500)}`);
  });
  return {
    status: answer.status,
    to: answer.headers.get('location') ?? '',
    text: Buffer.from(await answer.arrayBuffer()).toString('utf8'),
    cookies: answer.headers.getSetCookie().map((item) => item.split(';')[0]),
  };
};
type Values = Record<string, string | string[]>;
const form = (values: Values, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
  body: new URLSearchParams(Object.entries(values).flatMap(([name, value]) => [value].flat().map((item) => [name, item]))),
});
/** Asks many things at once, but not all of them, so the check measures access and not patience. */
async function together<T>(list: T[], work: (item: T) => Promise<void>, lanes = 16): Promise<void> {
  const left = [...list];
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      for (let item = left.shift(); item !== undefined; item = left.shift()) await work(item);
    }),
  );
}

/** Tables that change by themselves: when somebody was last seen, visits, what runs by the clock, and the log, which also notes that nothing was changed. */
const RESTLESS =
  /_(sessions|doc_visits|task_runs|schedule|vitals|bots|bot_visits|visits|suspects|rest|jobs|faults|live_people|activity|st_events|search_words|search_state)$/;
const tables = (): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    .map((item) => item.name)
    .filter((name) => !name.startsWith('sqlite_') && !name.includes('_fts') && !RESTLESS.test(name));
const snapshot = (): Map<string, string> =>
  new Map(
    tables().map((name) => [
      name,
      JSON.stringify(db.prepare(`SELECT * FROM "${name}"${name === 'pr_options' ? " WHERE name <> 'activity_last'" : ''}`).all()),
    ]),
  );
const changed = (before: Map<string, string>): string => {
  const now = snapshot();
  return [...now]
    .filter(([name, text]) => before.get(name) !== text)
    .map(([name, text]) => {
      const old = before.get(name) ?? '';
      let at = 0;
      while (at < text.length && text[at] === old[at]) at++;
      return `${name}: …${text.slice(Math.max(0, at - 60), at + 120)}`;
    })
    .join(' | ');
};

const said = (answer: Answer): string =>
  `${answer.status} ${answer.to} ${(/class="notice[^>]*>([\s\S]{0,400})/.exec(answer.text)?.[1] ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 200)}`;
async function signIn(who: Person, login: string, password: string): Promise<void> {
  const answer = await ask('G', '/admin/login', form({ _action: 'login', login, password }));
  jar[who] = answer.cookies.filter((item) => /^pressa_(session|sure)=/.test(item)).join('; ');
  if (!jar[who].includes('pressa_session')) throw new Error(`${login} was not let in: ${said(answer)}`);
}
const without = (cookie: string): string =>
  cookie
    .split('; ')
    .filter((item) => !item.startsWith('pressa_sure='))
    .join('; ');
async function must(who: Person, address: string, values: Values): Promise<Answer> {
  const answer = await ask(who, address, form(values));
  if (answer.status !== 303) throw new Error(`${who} ${address}: ${said(answer)}`);
  return answer;
}
async function person(who: Person, role: string): Promise<number> {
  const login = `osoba-${who.toLowerCase()}`;
  await must('A', '/admin/users/new', {
    _action: 'save',
    login,
    email: `${login}@example.com`,
    name: `Osoba ${who}`,
    role,
    way: 'password',
    password: `haslo-dlugie-${who}-1`,
    current: site.password,
  });
  await signIn(who, login, `haslo-dlugie-${who}-1`);
  return row<{ id: number }>('SELECT id FROM pr_users WHERE login = ?', login)!.id;
}
async function entry(who: Person, type: string, values: Values, action = 'save'): Promise<string> {
  const { to } = await must(who, `/admin/content/${type}/new`, { _action: action, content: '<p>Tekst</p>', ...values });
  return /\/(\d+)/.exec(to)![1];
}
async function file(who: Person, name: string): Promise<string> {
  const body = new FormData();
  body.set('_action', 'upload');
  body.append('files', new File([`Plik ${name}`], name, { type: 'text/plain' }));
  const answer = await ask(who, '/admin/media', { method: 'POST', body });
  const id = row<{ id: number }>('SELECT id FROM pr_media WHERE name = ?', name)?.id;
  if (!id) throw new Error(`${name}: ${said(answer)}`);
  return String(id);
}

await signIn('A', site.login, site.password);
for (const slug of registry.plugins)
  check(`the plugin ${slug} starts`, (await ask('A', '/admin/plugins', form({ _action: 'on', slug }))).status === 303);
await must('A', '/admin/settings/languages', { _action: 'save', language: 'pl', 'languages[]': ['en', 'de'] });
const ids: Record<string, string> = { boss: '1', theme: 'one' };
const ROLES: Record<string, string> = { E: 'editor', U: 'author', C: 'contributor', R: 'reviewer', S: 'subscriber', M: 'subscriber' };
for (const [who, role] of Object.entries(ROLES)) ids[`person${who}`] = String(await person(who, role));
ids.other = String(await person('other', 'subscriber'));
{
  const pass = /admin\/guest\?pass=[\w-]+/.exec(
    (await ask('A', '/admin/guest', form({ _action: 'invite', name: 'Znajomy', hours: '24' }))).text,
  )?.[0];
  jar.P = (await ask('G', `/${pass}`)).cookies.filter((item) => item.startsWith('pressa_guest=')).join('; ');
  check('a pass lets in', !!jar.P);
}

// Every hidden entry carries this word, and the entry for people with a plan has one more.
const SECRET = 'zakamarkow';
const PAID = 'platnosciow';
const secret = (kind: string): Values => ({
  title: `Tajne ${kind} ${SECRET}`,
  slug: `tajne-${kind}`,
  content: `<p>Wnętrze ${SECRET} ${kind}.</p>`,
  excerpt: `Zajawka ${SECRET}`,
});
ids.open = await entry('A', 'post', { title: 'Jawny wpis', slug: 'jawny', comments_open: '1' }, 'publish');
ids.private = await entry('A', 'post', { ...secret('prywatne'), status: 'private' });
ids.draft = await entry('A', 'post', secret('szkicowe'));
ids.trashed = await entry('A', 'post', secret('kosz'));
await must('A', `/admin/content/post/${ids.trashed}`, { _action: 'trash' });
ids.page = await entry('A', 'page', secret('strona'));
ids.plan = await entry('A', 'plan', { title: 'Plan złoty', 'fields[mb_price]': '', 'fields[mb_every]': '' }, 'publish');
ids.paid = await entry(
  'A',
  'post',
  { title: 'Wpis dla klientów', slug: 'dla-klientow', content: `<p>Początek.</p><p>Wnętrze ${PAID}.</p>`, 'closed[]': `plan:${ids.plan}` },
  'publish',
);
await must('A', '/admin/x/members/members', { _action: 'give', what: `plan:${ids.plan}`, emails: 'osoba-m@example.com' });
ids.translation = /\/(\d+)/.exec(
  (
    await must('A', `/admin/content/post/new?from=${ids.open}&language=en`, {
      _action: 'save',
      title: 'An open entry',
      slug: 'an-open-entry',
      content: '<p>Text</p>',
    })
  ).to,
)![1];
ids.file = await file('A', 'plik-szefa.txt');
ids.upload = row<{ file: string }>('SELECT file FROM pr_media WHERE id = ?', ids.file)!.file;
{
  const closed = await file('A', 'plik-zamkniety.txt');
  await must('A', `/admin/media/${closed}`, { _action: 'save', title: 'x', access: 'members' });
  ids.closed = row<{ file: string }>('SELECT file FROM pr_media WHERE id = ?', closed)!.file;
}
ids.mail = String(row<{ id: number }>('SELECT id FROM pr_mail_log LIMIT 1')?.id ?? 1);
const fill = (text: string): string => text.replace(/\{(\w+)\}/g, (_, name: string) => ids[name] ?? name);

/* What is in the code, and whether the tables know it */

const lettersOf = (actions: Record<string, string> = {}): Map<string, string> =>
  new Map(Object.entries(actions).flatMap(([who, names]) => names.split(' ').map((name) => [name, who] as [string, string])));
/** Names of the actions a screen gives to `handle()`, read from its code, and of those its buttons send. */
function actionsOf(source: string, where: string): string[] {
  const code = ts.createSourceFile('screen.ts', /^---\r?\n([\s\S]*?)\n---/.exec(source)?.[1] ?? '', ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  const keys = (node: ts.Node): void => {
    if (ts.isConditionalExpression(node)) {
      keys(node.whenTrue);
      keys(node.whenFalse);
    } else if (ts.isObjectLiteralExpression(node))
      for (const item of node.properties) {
        if (item.name && (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name))) names.add(item.name.text);
        else fail(`${where}: the name of an action cannot be read`, item.getText());
      }
    else if (where !== 'x/[plugin]/[screen]') fail(`${where}: the actions cannot be read`, node.getText());
  };
  const walk = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText() === 'handle' && node.arguments[1]) keys(node.arguments[1]);
    ts.forEachChild(node, walk);
  };
  walk(code);
  for (const [, plain, code_ = ''] of source.matchAll(/name="_action"[^>]*?value=(?:"([\w-]+)"|\{([^}]*)\})/g))
    for (const name of plain ? [plain] : [...code_.matchAll(/'([\w-]+)'/g)].map((item) => item[1])) names.add(name);
  return [...names];
}
function same(what: string, found: string[], known: string[]): void {
  for (const name of found)
    if (!known.includes(name)) fail(`${what}: ${name} has no expectation. Decide who may have it and add it to the table`);
  for (const name of known) if (!found.includes(name)) fail(`${what}: ${name} is in the table and no longer in the code`);
  passed++;
}
const files = globSync('src/pages/**/*.{astro,ts}')
  .map((name) => name.replaceAll('\\', '/').slice('src/pages/'.length))
  .sort();
const screens = files.filter((name) => /^admin\/.*\.astro$/.test(name)).map((name) => name.slice(6, -6));
same('screens', screens, Object.keys(SCREENS));
same(
  'pages',
  files.filter((name) => !name.startsWith('admin/') && name.endsWith('.astro')).map((name) => name.slice(0, -6)),
  Object.keys(PAGES),
);
same(
  'addresses',
  files.filter((name) => name.endsWith('.ts')).map((name) => name.slice(0, -3)),
  Object.keys(ENDPOINTS),
);
for (const name of screens)
  if (SCREENS[name])
    same(`actions of ${name}`, actionsOf(readFileSync(`src/pages/admin/${name}.astro`, 'utf8'), name), [
      ...lettersOf(SCREENS[name][2]).keys(),
    ]);
for (const [name, rows] of Object.entries(ENDPOINTS)) {
  if (rows === 'key') continue;
  const source = readFileSync(`src/pages/${name}.ts`, 'utf8');
  for (const method of ['GET', 'POST'] as const)
    if (new RegExp(`export const ${method}\\b`).test(source) && !rows.some((item) => item[0] === method))
      fail(`${name}: ${method} has no expectation`);
  // One file answers under many names, and each of them decides for itself.
  const at = source.search(/export const POST\b/);
  for (const { 1: inner, index } of source.matchAll(/params\.name === '([\w-]+)'/g)) {
    const method = index > at ? 'POST' : 'GET';
    if (!rows.some((item) => item[0] === method && new RegExp(`/${inner}(\\?|$)`).test(item[1])))
      fail(`${name}: ${method} ${inner} has no expectation`);
  }
}
same(
  'screens of plugins',
  registry.screens.map((item) => `${item.plugin}/${item.slug}`),
  Object.keys(PLUGIN_SCREENS),
);
same('addresses of plugins', registry.routes, [...Object.keys(PLUGIN_STAFF), ...PLUGIN_PUBLIC]);
same('addresses of plugins open to other servers', registry.foreign, PLUGIN_FOREIGN);

/* Answers */

const STOPPED = 'Nie masz dostępu do tego dokumentu';
/** Everybody except those who may read entries of others: whatever they ask for, the hidden words must not come back. */
const BLIND = 'UCMSG';
const verdict = ({ status, to, text }: Answer): 'let in' | 'refused' | 'broken' =>
  status >= 500
    ? 'broken'
    : [401, 403, 404, 405].includes(status) || to.startsWith('/admin/login?next=') || (status === 200 && text.includes(STOPPED))
      ? 'refused'
      : 'let in';
function judge(what: string, who: Person, answer: Answer, expected: string): void {
  const got = verdict(answer);
  check(
    `${who} ${what}: ${got}, expected ${expected.includes(who) ? 'let in' : 'refused'}`,
    got === (expected.includes(who) ? 'let in' : 'refused'),
    said(answer),
  );
  if (BLIND.includes(who))
    check(
      `${who} ${what} shows a hidden entry`,
      !answer.text.includes(SECRET),
      answer.text.slice(Math.max(0, answer.text.indexOf(SECRET) - 150), answer.text.indexOf(SECRET) + 50),
    );
}
const started = Date.now();
const stage = (name: string): void =>
  console.log(`${name}: ${passed} good, ${failed} bad, ${((Date.now() - started) / 1000).toFixed(1)} s`);

type Case = [file: string, address: string, open: string, actions: Map<string, string>];
const cases: Case[] = [
  ...Object.entries(SCREENS).flatMap(([name, [places, open, actions]]) =>
    places.map((place): Case => [name, `/admin/${fill(place)}`.replace(/\/$/, ''), open, lettersOf(actions)]),
  ),
  ...MORE_SCREENS.flatMap(([places, open]) => places.map((place): Case => ['', `/admin/${fill(place)}`, open, new Map()])),
  ...registry.screens.map((item): Case => {
    const name = `${item.plugin}/${item.slug}`;
    const open = PLUGIN_SCREENS[name] ?? NOBODY;
    return ['x', `/admin/x/${name}`, open, new Map(Object.keys(item.actions ?? {}).map((action) => [action, open]))];
  }),
];
await together(
  cases.flatMap(([, address, open]) => [...EVERYBODY].map((who) => ({ who, address, open }))),
  async ({ who, address, open }) => judge(`GET ${address}`, who, await ask(who, address), open),
);
for (const [name, places] of Object.entries(PAGES))
  for (const place of places)
    for (const who of BLIND) {
      const answer = await ask(who, fill(place));
      check(`${who} ${name} ${place} works`, answer.status < 500, answer.status);
      judge(`GET ${place}`, who, answer, verdict(answer) === 'let in' ? who : NOBODY);
    }
stage('Screens');

/** Fields that would really do something on these screens, so a refusal is not just a form nobody has filled in. */
const FIELDS: Record<string, Values> = {
  'content/[type]/index': {
    operation: 'trash',
    'ids[]': '{private}',
    id: '{private}',
    to: '2031-01-01',
    row: 'duplicate-post/duplicate:{private}',
    view: '1',
    name: 'Podmiana',
  },
  'media/index': { operation: 'credit', credit: 'Podmiana', 'ids[]': '{file}', target: '1', name: 'Podmiana', folder: '1' },
  'media/[id]': { title: 'Podmiana', alt: 'Podmiana', left: '0', top: '0', width: '10', height: '10' },
  docs: { 'ids[]': '{draft}', name: 'Podmiana' },
  undo: { id: '{undo}' },
  'versions/[id]': { point: '0', name: 'Podmiana', piece: '0' },
};
const COMMON: Values = {
  title: 'Podmiana',
  name: 'Podmiana',
  content: '<p>Podmiana</p>',
  id: '{private}',
  post: '{private}',
  day: '2031-01-01',
  kind: 'post',
  status: 'publish',
  language: 'en',
  become: 'post',
  plan_at: '2031-01-01T10:00',
  slug: 'shop',
};
await must('A', '/admin/content/post', { _action: 'bulk', operation: 'draft', 'ids[]': ids.draft });
ids.undo = String(row<{ id: number }>("SELECT MAX(id) AS id FROM pr_plugin_records WHERE kind = 'undo'")?.id ?? 0);
const filled = (values: Values): Values =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, [value].flat().map(fill)]));

let sent = 0;
for (const [name, address, open, actions] of cases) {
  if (!actions.size) continue;
  const before = snapshot();
  const tries = [...actions].flatMap(([action, may]) => [...EVERYBODY].filter((who) => !may.includes(who)).map((who) => ({ action, who })));
  await together(tries, async ({ action, who }) => {
    const answer = await ask(who, address, form({ ...filled({ ...COMMON, ...FIELDS[name] }), _action: action }));
    sent++;
    const refused = verdict(answer) === 'refused';
    // Where a person may look but not touch, the screen comes back with a reason. A pass leads back to it.
    check(
      `${who} POST ${address} ${action} is refused`,
      refused || (who === 'P' && [303, 403].includes(answer.status)) || (open.includes(who) && [200, 302, 303].includes(answer.status)),
      said(answer),
    );
    if (BLIND.includes(who)) check(`${who} POST ${address} ${action} shows a hidden entry`, !answer.text.includes(SECRET), said(answer));
  });
  const change = changed(before);
  check(`${address}: refused actions change nothing`, !change, change);
}
stage(`Refused actions (${sent})`);

// The same buttons pressed by somebody who may press them, from another site and without the password.
for (const [, address, , actions] of cases) {
  if (!actions.size) continue;
  const before = snapshot();
  await together(
    [...actions.keys()].flatMap((action) => [
      { action, Origin: 'https://zly.example' },
      { action, Origin: 'null' },
      { action, Origin: '' },
    ]),
    async ({ action, Origin }) => {
      const answer = await reach(B + address, {
        redirect: 'manual',
        ...form({ ...filled(COMMON), _action: action }, { ...BROWSER, cookie: jar.A, ...(Origin ? { Origin } : {}) }),
      });
      check(`${address} ${action} sent from ${Origin || 'an unknown place'} is refused`, answer.status === 403, answer.status);
      await answer.arrayBuffer();
    },
  );
  const change = changed(before);
  check(`${address}: another site changes nothing`, !change, change);
}
for (const [place, names] of Object.entries(WITH_PASSWORD)) {
  const before = snapshot();
  for (const action of names.split(' ')) {
    const answer = await ask('A', `/admin/${fill(place)}`, form({ ...filled(COMMON), _action: action }), without(jar.A));
    check(
      `/admin/${place} ${action} asks for the password`,
      answer.status === 303 && answer.to.startsWith('/admin/sure?next='),
      said(answer),
    );
  }
  const change = changed(before);
  check(`/admin/${place}: nothing happens without the password`, !change, change);
}
// Without this a screen that refuses everybody would pass.
await together(
  cases
    .filter((item) => item[3].size && item[2])
    .flatMap(([name, address, open]) => [...open].filter((who) => !'PG'.includes(who)).map((who) => ({ name, address, who }))),
  async ({ name, address, who }) => {
    if (['install', 'login', 'register', 'reset', 'ask/[id]'].includes(name)) return;
    const answer = await ask(who, address, form({ _action: 'no-such-action' }));
    check(`${who} POST ${address} reaches the screen`, answer.status === 200 && answer.text.includes('Nieznana operacja.'), said(answer));
  },
);
stage('Origin and password');

/* Addresses without a screen */

const listed = Object.values(ENDPOINTS).flatMap((rows) => (rows === 'key' ? [] : rows));
/** A person let in gets the expected answer, and nobody else gets one like it. */
function answered(one: Person, [method, address, who, values = {}, status]: Endpoint, answer: Answer): void {
  const what = `${method} ${address} ${JSON.stringify(values)}`;
  if (!status || !who.includes(one)) return judge(what, one, answer, who);
  check(`${one} ${what}: ${answer.status}, expected ${status}`, answer.status === status, said(answer));
}
await together(
  listed.filter((item) => item[0] === 'GET').flatMap((item) => [...EVERYBODY].map((one) => ({ item, one }))),
  async ({ item, one }) => answered(one, item, await ask(one, fill(item[1]))),
);
for (const item of listed.filter((one) => one[0] === 'POST')) {
  const [, address, who, values = {}] = item;
  const before = snapshot();
  const send = async (one: Person): Promise<void> => {
    const answer = await ask(one, fill(address), form(filled(values)));
    if (one !== 'P' || who.includes(one) || answer.status !== 303) answered(one, item, answer);
  };
  await together(
    [...EVERYBODY].filter((one) => !who.includes(one)),
    send,
  );
  const change = changed(before);
  check(`POST ${address}: refused people change nothing`, !change, change);
  for (const one of who) await send(one);
}
// Addresses for programs know nothing of accounts: being signed in, even as an administrator, opens none of them.
{
  const before = snapshot();
  const places = Object.entries(ENDPOINTS)
    .filter(([, rows]) => rows === 'key')
    .map(([name]) => `/${name.replace('[...path]', 'Users')}`);
  await together(
    [...places, ...PLUGIN_FOREIGN.map((name) => `/pressa/${name}`)].flatMap((address) =>
      [...'AEUSG'].flatMap((who) => ['GET', 'POST'].map((method) => ({ address, who, method }))),
    ),
    async ({ address, who, method }) => {
      const answer = await ask(
        who,
        address,
        method === 'POST' ? { method, headers: { 'Content-Type': 'application/json' }, body: '{"action":"status","do":"backup"}' } : {},
      );
      check(
        `${who} ${method} ${address} without a key is refused`,
        answer.status >= 400 && answer.status < 500 && !answer.text.includes(SECRET),
        said(answer),
      );
    },
  );
  const change = changed(before);
  check('addresses for programs change nothing without a key', !change, change);
}
await together(
  [...registry.routes].flatMap((name) => [...EVERYBODY].map((who) => ({ name, who }))),
  async ({ name, who }) => {
    const address = `/pressa/${name.replace('*', '1')}`;
    const answer = await ask(who, address);
    if (PLUGIN_STAFF[name] === undefined) {
      check(
        `${who} GET ${address} answers without a hidden entry`,
        answer.status < 500 && !(BLIND.includes(who) && answer.text.includes(SECRET)),
        said(answer),
      );
      return;
    }
    // Some of these answer that there is nothing here when no number was given, so only a refusal of the others says something.
    if (PLUGIN_STAFF[name].includes(who))
      check(`${who} GET ${address} is not refused`, ![401, 403].includes(answer.status) && answer.status < 500, said(answer));
    else judge(`GET ${address}`, who, answer, NOBODY);
  },
);
{
  const before = snapshot();
  await together(registry.routes, async (name) => {
    const answer = await reach(`${B}/pressa/${name.replace('*', '1')}`, {
      redirect: 'manual',
      ...form({ email: 'ktos@example.com', name: 'Podmiana', id: '1' }, { ...BROWSER, Origin: 'https://zly.example', cookie: jar.A }),
    });
    check(`POST /pressa/${name} from another site is refused`, answer.status === 403, answer.status);
    await answer.arrayBuffer();
  });
  await together(
    registry.routes.filter((name) => PLUGIN_STAFF[name] !== undefined).flatMap((name) => [...'UCRMSG'].map((who) => ({ name, who }))),
    async ({ name, who }) => judge(`POST /pressa/${name}`, who, await ask(who, `/pressa/${name}`, form({ id: '1', what: 'pack' })), NOBODY),
  );
  const change = changed(before);
  check('addresses of plugins change nothing for them', !change, change);
}
stage('Addresses');

/* The API, with keys of accounts whose roles may connect */

const keys: Record<Person, string> = {};
const reading: Record<Person, string> = {};
/** Makes a key the way a person does, on the screen that shows it once. */
async function makeKey(who: Person, password: string, writes: boolean): Promise<string> {
  return (
    /pressa_[\w-]{20,}/.exec(
      (
        await ask(
          who,
          '/admin/security',
          form({ _action: 'add-token', password, token_name: 'Próba', level: writes ? 'write' : 'read', days: '30' }),
        )
      ).text,
    )?.[0] ?? ''
  );
}
for (const who of 'EUCRS')
  check(
    `${who} has a role that may not connect and gets no key`,
    !(await makeKey(who, `haslo-dlugie-${who}-1`, true)) && !row('SELECT id FROM pr_api_tokens WHERE user_id = ?', ids[`person${who}`]),
  );
keys.A = await makeKey('A', site.password, true);
for (const who of ['E', 'U', 'C', 'R', 'S', 'M']) {
  const caps = [...(registry.caps[ROLES[who]] ?? []), 'use_api', 'use_mcp', 'use_mcp_write'];
  const { to } = await must('A', '/admin/roles/new', { _action: 'save', label: `Laczy ${who}`, 'caps[]': caps });
  await person(`${who}2`, to.split('/').at(-1)!.split('?')[0]);
  if (who === 'M')
    await must('A', '/admin/x/members/members', { _action: 'give', what: `plan:${ids.plan}`, emails: 'osoba-m2@example.com' });
  keys[who] = await makeKey(`${who}2`, `haslo-dlugie-${who}2-1`, true);
  reading[who] = await makeKey(`${who}2`, `haslo-dlugie-${who}2-1`, false);
  check(`${who} has a key`, !!keys[who] && !!reading[who]);
}
type Reply = { good: boolean; status: number; text: string };
const bearer = (key: string): Record<string, string> => (key ? { Authorization: `Bearer ${key}` } : {});
const rest = async (key: string, method: string, address: string, body?: unknown): Promise<Reply> => {
  const answer = await ask('G', `/api/v1/${address}`, {
    method,
    headers: { ...bearer(key), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { good: answer.status < 300, status: answer.status, text: answer.text };
};
const graph = async (key: string, query: string): Promise<Reply> => {
  const answer = await ask('G', '/api/graphql', {
    method: 'POST',
    headers: { ...bearer(key), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const data = JSON.parse(answer.text);
  return {
    good: !data.errors && !!data.data && Object.values(data.data).every((item) => item !== null),
    status: answer.status,
    text: answer.text,
  };
};
const tool = async (key: string, name: string, args: object): Promise<Reply> => {
  const answer = await ask('G', '/api/mcp', {
    method: 'POST',
    headers: { ...bearer(key), 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const data = JSON.parse(answer.text);
  return { good: !!data.result && !data.result.isError, status: answer.status, text: answer.text };
};
/** A new entry of the administrator for an operation that would spend it. */
const fresh = async (): Promise<number> =>
  JSON.parse(
    (await rest(keys.A, 'POST', 'content/post', { title: `Do zmiany ${SECRET}`, content: `<p>${SECRET}</p>`, status: 'draft' })).text,
  ).id;
// A form sent back at once is a program's, so the check waits as long as a quick person would.
{
  const { text } = await ask('S', '/jawny/');
  const fields: Values = Object.fromEntries(
    [...text.slice(text.indexOf('class="comment-form"')).matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)].map(
      ([, name, value]) => [name, value],
    ),
  );
  await new Promise((resolve) => setTimeout(resolve, 1600));
  await ask('S', '/jawny/', form({ ...fields, comment: 'Komentarz do sprawdzenia.' }));
  ids.comment = String(row<{ id: number }>('SELECT MAX(id) AS id FROM pr_comments')?.id ?? 0);
}
type Op = (key: string, id: number) => (() => Promise<Reply>)[];
const read =
  (id: string): Op =>
  (key) => [
    () => rest(key, 'GET', `content/post/${id}`),
    () => graph(key, `{ entry(type: "post", id: "${id}") { title content } }`),
    ...(key ? [() => tool(key, 'get_entry', { type: 'post', id: Number(id) })] : []),
  ];
const list =
  (status: string): Op =>
  (key) => [
    () => rest(key, 'GET', `content/post?status=${status}&per_page=100`),
    () => graph(key, `{ entries(type: "post", status: ${status}) { items { title } } }`),
    ...(key ? [() => tool(key, 'list_entries', { type: 'post', status })] : []),
  ];
const change =
  (values: Record<string, string>): Op =>
  (key, id) => [
    () => rest(key, 'PATCH', `content/post/${id}`, values),
    () =>
      graph(
        key,
        `mutation { updateEntry(type: "post", id: ${id}, input: { ${Object.entries(values)
          .map(([name, value]) => `${name}: ${name === 'status' ? value : JSON.stringify(value)}`)
          .join(', ')} }) { id } }`,
      ),
    ...(key
      ? [
          () =>
            tool(key, 'update_entry', {
              type: 'post',
              id,
              version: row<{ version: number }>('SELECT version FROM pr_posts WHERE id = ?', id)!.version,
              ...values,
            }),
        ]
      : []),
  ];
const add =
  (type: string): Op =>
  (key) => [
    () => rest(key, 'POST', `content/${type}`, { title: 'Z programu' }),
    () => graph(key, `mutation { createEntry(type: "${type}", input: { title: "Z programu" }) { id } }`),
    ...(key ? [() => tool(key, 'create_entry', { type, title: 'Z programu' })] : []),
  ];
const OPS: Record<string, { run: Op; own?: boolean }> = {
  'read a published entry': { run: read(ids.open) },
  'read a private entry': { run: read(ids.private) },
  'read a draft of somebody else': { run: read(ids.draft) },
  'read an entry for a plan': { run: read(ids.paid) },
  'list drafts': { run: list('draft') },
  'list private entries': { run: list('private') },
  'list files': {
    run: (key) => [
      () => rest(key, 'GET', 'media'),
      () => graph(key, '{ media { items { id } } }'),
      ...(key ? [() => tool(key, 'search_media', {})] : []),
    ],
  },
  'list folders': {
    run: (key) => [
      () => rest(key, 'GET', 'folders'),
      () => graph(key, '{ media_folders { id } }'),
      ...(key ? [() => tool(key, 'list_media_folders', {})] : []),
    ],
  },
  'add an entry': { run: add('post') },
  'add a page': { run: add('page') },
  'change an entry of somebody else': { run: change({ title: `Podmiana ${SECRET}` }), own: true },
  'publish a draft of somebody else': { run: change({ status: 'publish' }), own: true },
  'delete an entry of somebody else': {
    run: (key, id) => [
      () => rest(key, 'DELETE', `content/post/${id}`),
      () => graph(key, `mutation { deleteEntry(type: "post", id: ${id}) }`),
      ...(key ? [() => tool(key, 'trash_entry', { type: 'post', id })] : []),
    ],
    own: true,
  },
  'read subscriptions of programs': { run: (key) => [() => rest(key, 'GET', 'hooks')] },
  'add a subscription of a program': {
    run: (key) => [() => rest(key, 'POST', 'hooks', { url: 'https://example.com/x', event: 'form.sent' })],
  },
  'list comments': { run: (key) => (key ? [() => tool(key, 'list_comments', { status: 'pending' })] : []) },
  'moderate a comment': { run: (key) => (key ? [() => tool(key, 'moderate_comment', { id: Number(ids.comment), status: 'spam' })] : []) },
};
check('the table of the API and its operations agree', Object.keys(API).join() === Object.keys(OPS).join());
check('a comment waits for a decision', ids.comment !== '0');
const WAYS = ['REST', 'GraphQL', 'MCP'];
for (const [name, { run, own }] of Object.entries(OPS))
  for (const who of 'AEUCRMSG') {
    const may = API[name].includes(who);
    for (const [index, way] of WAYS.entries()) {
      const id = own ? await fresh() : 0;
      // Each way gets an entry of its own, because the one before may have used it up.
      const before = snapshot();
      const reply = await run(keys[who] ?? '', id)[index]?.();
      if (!reply) continue;
      check(
        `${who} ${way}: ${name}: ${reply.good ? 'done' : 'refused'}, expected ${may ? 'done' : 'refused'}`,
        reply.good === may && reply.status < 500,
        `${reply.status} ${reply.text.slice(0, 300)}`,
      );
      if (BLIND.includes(who)) check(`${who} ${way}: ${name} shows a hidden entry`, !reply.text.includes(SECRET), reply.text.slice(0, 300));
      if (name === 'read an entry for a plan')
        check(
          `${who} ${way}: the closed part is ${reply.text.includes(PAID) ? 'shown' : 'kept'}`,
          reply.text.includes(PAID) === 'AEM'.includes(who),
          reply.text.slice(0, 300),
        );
      if (may && own) await rest(keys.A, 'DELETE', `content/post/${id}`);
      if (!may) {
        before.delete('pr_api_tokens');
        const now = changed(before).replace(/^pr_api_tokens: [^|]*(\| )?/, '');
        check(`${who} ${way}: ${name} changes nothing`, !now, now);
      }
    }
  }
stage('API');

// A key for reading, no key and a made-up key write nothing, and only a key of the right account opens anything at all.
for (const who of 'EUC')
  for (const [name, { run }] of Object.entries(OPS).filter(([name]) => /^(add|change|publish|delete|moderate)/.test(name)))
    for (const [index, call] of run(reading[who], Number(ids.draft)).entries()) {
      const reply = await call();
      check(
        `${who} ${WAYS[index]}: ${name} with a key for reading is refused`,
        !reply.good && reply.status < 500,
        reply.text.slice(0, 300),
      );
    }
for (const key of ['pressa_zmyslony', 'x', `${keys.A}x`])
  for (const [index, call] of read(ids.private)(key, 0).entries()) {
    const reply = await call();
    check(`${WAYS[index]}: a made-up key opens nothing`, !reply.good && !reply.text.includes(SECRET), reply.text.slice(0, 200));
  }
check(
  'the API shows no hidden entry in lists for everybody',
  !(
    await Promise.all(
      ['content/post', 'content/page', 'terms/category', 'terms/tag', 'authors', 'events', 'openapi.json'].map((address) =>
        rest('', 'GET', address),
      ),
    )
  ).some((reply) => reply.text.includes(SECRET) || reply.text.includes(PAID)),
);

/* Things of others, and rights nobody may give himself */

type Post = { title: string; status: string; author_id: number; version: number; deleted_at: string | null };
const post = (id: string | number): Post => row<Post>('SELECT * FROM pr_posts WHERE id = ?', id)!;
/** Sends something that must not work, and compares the whole database before and after. */
async function futile(what: string, who: Person, address: string, values: Values, more?: RequestInit): Promise<void> {
  const before = snapshot();
  const answer = await ask(who, address, more ?? form(values));
  const change = changed(before);
  check(`${what} is refused`, answer.status < 500 && !change, `${said(answer)} ${change}`);
}
const mine = await entry('U', 'post', { title: 'Wpis autora' }, 'publish');
const waiting = await entry('C', 'post', { title: 'Wpis współpracownika', status: 'publish' }, 'publish');
check('an author publishes own entries', post(mine).status === 'publish', post(mine).status);
check('a contributor sends an entry for approval and does not publish it', post(waiting).status !== 'publish', post(waiting).status);
await must('U', `/admin/content/post/${mine}`, {
  _action: 'save',
  title: 'Wpis autora 2',
  content: '<p>Tekst</p>',
  status: 'publish',
  version: String(post(mine).version),
  author_id: '1',
});
check('an author stays the author of an own entry', post(mine).author_id === Number(ids.personU), post(mine).author_id);
for (const [who, id] of [
  ['U', ids.open],
  ['C', ids.open],
  ['C', mine],
  ['R', ids.open],
  ['S', ids.open],
  ['M', ids.paid],
]) {
  const version = String(post(id).version);
  for (const action of ['save', 'publish', 'trash', 'delete', 'autosave'])
    await futile(`${who} ${action} on entry ${id} of somebody else`, who, `/admin/content/post/${id}`, {
      _action: action,
      title: 'Podmiana',
      content: '<p>Podmiana</p>',
      status: 'publish',
      version,
    });
  for (const operation of ['trash', 'publish', 'draft', 'private'])
    await futile(`${who} ${operation} in the list on entry ${id} of somebody else`, who, '/admin/content/post', {
      _action: 'bulk',
      operation,
      'ids[]': id,
    });
  await futile(`${who} moving entry ${id} of somebody else in the calendar`, who, '/admin/calendar', {
    _action: 'move',
    kind: 'post',
    id,
    day: '2031-01-01',
  });
  await futile(`${who} restoring a version of entry ${id} of somebody else`, who, `/admin/versions/${id}`, {
    _action: 'restore',
    point: '0',
  });
}
for (const id of [ids.private, ids.draft, ids.trashed])
  for (const who of 'UCSM')
    for (const address of [
      `/admin/content/post/${id}`,
      `/admin/versions/${id}`,
      `/admin/open/${id}`,
      `/admin/doc/${id}`,
      `/?p=${id}`,
      `/?preview=${id}`,
    ]) {
      const answer = await ask(who, address);
      check(`${who} GET ${address} shows nothing hidden`, answer.status < 500 && !answer.text.includes(SECRET), said(answer));
    }
await futile('a contributor bringing back own entry as a published one', 'C', '/admin/content/post', {
  _action: 'bulk',
  operation: 'publish',
  'ids[]': waiting,
});
for (const who of 'UC') {
  await futile(`${who} changing a file of somebody else`, who, `/admin/media/${ids.file}`, {
    _action: 'save',
    title: 'Podmiana',
    alt: 'Podmiana',
  });
  for (const action of ['delete', 'trash'])
    await futile(`${who} ${action} on a file of somebody else`, who, '/admin/media', { _action: action, 'ids[]': ids.file, id: ids.file });
}

const people = '/admin/users';
for (const who of 'EUCRS') {
  const id = ids[`person${who}`];
  const password = `haslo-dlugie-${who}-1`;
  await ask(
    who,
    `${people}/${id}`,
    form({
      _action: 'save',
      login: `osoba-${who.toLowerCase()}`,
      email: `osoba-${who.toLowerCase()}@example.com`,
      name: `Osoba ${who}`,
      role: 'administrator',
      'roles[]': 'administrator',
      current: password,
    }),
  );
  check(
    `${who} does not become an administrator on the own profile`,
    row<{ role: string }>('SELECT role FROM pr_users WHERE id = ?', id)!.role === ROLES[who],
  );
  await futile(`${who} changing the administrator`, who, `${people}/1`, {
    _action: 'save',
    login: site.login,
    email: 'zly@example.com',
    name: 'Zły',
    role: 'administrator',
    password: 'przejete-konto-1',
    current: password,
  });
  await futile(`${who} removing somebody else`, who, `${people}/${ids.other}`, { _action: 'delete', current: password });
}
// A role that looks after people still cannot reach above itself.
await must('A', '/admin/roles/new', { _action: 'save', label: 'Kadry', 'caps[]': ['manage_users', 'manage_roles', 'edit_posts'] });
const staff = String(await person('K', 'kadry'));
const work = { login: 'nowy', email: 'nowy@example.com', name: 'Nowy', password: 'haslo-dlugie-nowe-1', current: 'haslo-dlugie-K-1' };
for (const role of ['administrator', 'editor'])
  await futile(`staff making an account of ${role}`, 'K', `${people}/new`, { _action: 'save', ...work, role });
await futile('staff changing the administrator', 'K', `${people}/1`, {
  _action: 'save',
  ...work,
  login: site.login,
  role: 'administrator',
});
await futile('staff raising somebody to an administrator', 'K', `${people}/${ids.other}`, {
  _action: 'save',
  ...work,
  login: 'osoba-other',
  role: 'administrator',
});
await futile('staff raising the own role', 'K', '/admin/roles/kadry', {
  _action: 'save',
  label: 'Kadry',
  'caps[]': ['manage_users', 'manage_roles', 'manage_options'],
});
await futile('staff making a stronger role', 'K', '/admin/roles/new', {
  _action: 'save',
  label: 'Mocna',
  'caps[]': ['manage_users', 'manage_options'],
});
await futile('staff removing the administrator', 'K', `${people}/1`, { _action: 'delete', current: work.current });
await must('K', `${people}/new`, { _action: 'save', ...work, role: 'subscriber' });
check('staff can still add an ordinary account', !!row("SELECT id FROM pr_users WHERE login = 'nowy'"), staff);

const key = row<{ id: number }>('SELECT id FROM pr_api_tokens WHERE user_id = 1')!.id;
const session = row<{ id: string }>('SELECT * FROM pr_sessions WHERE user_id = 1');
for (const who of 'EUS') {
  await futile(`${who} removing a key of the administrator`, who, '/admin/security', { _action: 'remove-token', id: String(key) });
  await ask(who, '/admin/security', form({ _action: 'end-session', id: String(session?.id ?? '1') }));
  check(`${who} does not sign the administrator out`, (await ask('A', '/admin')).status === 200);
}
await must('A', '/admin/content/post', { _action: 'bulk', operation: 'trash', 'ids[]': await fresh().then(String) });
const undo = row<{ id: number }>("SELECT MAX(id) AS id FROM pr_plugin_records WHERE kind = 'undo'")!.id;
for (const who of 'EUC')
  await futile(`${who} undoing what the administrator did`, who, '/admin/undo', { _action: 'undo', id: String(undo) });

// Closed for people with a plan, on the page, in lists and in files.
for (const who of EVERYBODY.replace('P', '')) {
  const open = 'AEM'.includes(who);
  const { status, text } = await ask(who, '/dla-klientow/');
  check(
    `${who} ${open ? 'reads' : 'does not read'} the entry for people with a plan`,
    status === 200 && text.includes(PAID) === open,
    `${status} ${text.includes(PAID)}`,
  );
  for (const address of ['/', '/feed', '/sitemap.xml', '/llms.txt', `/?s=${PAID}`, '/dla-klientow.md', '/dla-klientow/feed'])
    if (!open)
      check(
        `${who} GET ${address} keeps the closed part`,
        !(await ask(who, address)).text
          .replaceAll(`s=${PAID}`, '')
          .replace(new RegExp(`value="${PAID}"|[„"]${PAID}[”"]`, 'g'), '')
          .includes(PAID),
      );
  const file = await ask(who, `/uploads/${ids.closed}`);
  check(
    `${who} ${who === 'G' ? 'does not get' : 'gets'} the file for people with an account`,
    (file.status === 200) === (who !== 'G'),
    file.status,
  );
}
for (const who of 'SMG') {
  await futile(`${who} commenting a private entry`, who, `/?p=${ids.private}`, {
    comment: 'Podgląd',
    author: 'Gość',
    email: 'gosc@example.com',
  });
  await futile(`${who} reacting to a private entry`, who, '/pressa/reaction', { post: ids.private, name: 'like' });
}
stage('Things of others');

const broken = site
  .said()
  .split('\n')
  .filter((line) => /^\[\d{3}\]/.test(line));
check('nothing broke on the server', !broken.length, broken.join('\n'));
site.stop();
console.log(failed ? `${failed} of ${failed + passed} checks failed` : `All ${passed} checks passed`);
process.exit(failed ? 1 : 0);
