import { secret } from '@/core/fields';
import { EVENTS, signBody, type EventName } from '@/core/happenings';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { call } from '@/core/outbox';
import { option } from '@/core/options';
import type { Plugin } from '@/core/plugins';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { ORDER_STATUS } from '../shop/orders';
import { passes, ruleFields, type Rules } from '../webhooks/rules';

/** News of the site in the chats of a team. */
export interface News {
  title: string;
  lines: string[];
  url: string;
}
interface Channel extends Rules {
  kind: string;
  name: string;
  url: string;
  chat: string;
  events: string[];
}
const KINDS = { slack: 'Slack, Mattermost, Google Chat', teams: 'Microsoft Teams', discord: 'Discord', telegram: 'Telegram' };
const say = (text: string, values?: Record<string, string | number>): string => t(text, values, mainLanguage());

/** What to write about an event. Whole answers of forms stay in the panel, because a chat is read by many people. */
export function newsOf(event: EventName, data: Record<string, any>): News {
  const money = (): string =>
    new Intl.NumberFormat(language(), { style: 'currency', currency: data.currency }).format(data.refunded ?? data.total);
  switch (event) {
    case 'comment.created':
      return {
        title: say('Nowy komentarz: {author}', { author: data.author }),
        lines: [String(data.content).slice(0, 300)],
        url: siteUrl('/admin/comments'),
      };
    case 'form.sent':
      return {
        title: say('Nowe zgłoszenie z formularza „{title}”.', { title: data.form }),
        lines: [],
        url: siteUrl('/admin/x/forms/entries'),
      };
    case 'order.created':
      return { title: say('Nowe zamówienie {number}', { number: data.number }), lines: [money()], url: siteUrl('/admin/x/shop/orders') };
    case 'order.status':
      return {
        title: say('Zamówienie {number} zmieniło stan', { number: data.number }),
        lines: [[data.before, data.status].map((one) => ORDER_STATUS[one as keyof typeof ORDER_STATUS] ?? one).join(' → ')],
        url: siteUrl('/admin/x/shop/orders'),
      };
    case 'order.refunded':
      return {
        title: say('Zwrot pieniędzy za zamówienie {number}', { number: data.number }),
        lines: [money()],
        url: siteUrl('/admin/x/shop/orders'),
      };
    case 'stock.low':
      return {
        title: say('Kończy się: {name}', { name: [data.title, data.variant].filter(Boolean).join(', ') }),
        lines: [say('Zostało sztuk: {count}', { count: data.stock })],
        url: siteUrl('/admin/x/shop/stock?low=1'),
      };
    case 'booking.cancelled':
      return {
        title: say('Odwołana rezerwacja: {name}', { name: data.service }),
        lines: [String(data.starts_at).slice(0, 16).replace('T', ' ')],
        url: siteUrl('/admin/x/booking/list'),
      };
    case 'newsletter.joined':
      return {
        title: say('Nowa osoba na liście newslettera'),
        lines: data.lists?.length ? [data.lists.join(', ')] : [],
        url: siteUrl('/admin/x/newsletter/people'),
      };
    case 'user.created':
      return { title: say('Nowe konto: {name}', { name: data.name }), lines: [], url: siteUrl(`/admin/users/${data.id}`) };
    case 'alarm.raised':
      return { title: data.title, lines: [String(data.text).slice(0, 500)], url: data.url };
    case 'booking.made':
      return {
        title: say('Nowa rezerwacja: {name}', { name: data.service }),
        lines: [String(data.starts_at).slice(0, 16).replace('T', ' ')],
        url: siteUrl('/admin/x/booking/list'),
      };
    case 'gift.paid':
      return {
        title: say('Nowa wpłata: {amount} zł', { amount: data.amount }),
        lines: [data.title],
        url: siteUrl('/admin/x/giving/gifts'),
      };
    case 'post.published':
      return { title: say('Opublikowano: {title}', { title: data.title }), lines: [], url: data.url };
    case 'post.updated':
      return { title: say('Zmieniono: {title}', { title: data.title }), lines: [], url: data.url };
    case 'post.removed':
      return { title: say('Zniknęło ze strony: {title}', { title: data.title }), lines: [], url: data.url };
    default:
      return { title: say(EVENTS[event]), lines: [], url: siteUrl('/admin') };
  }
}
/** Tells channels without a name apart and gives nothing of the address away. */
const markOf = (channel: Channel): string => signBody(`${channel.kind} ${channel.chat ?? ''}`, secret(channel.url)).slice(7, 39);
const slack = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** The same news in the form each program expects. */
export function messageFor(kind: string, news: News, chat = ''): Record<string, unknown> {
  const text = [news.title, ...news.lines].join('\n');
  if (kind === 'teams')
    return {
      type: 'message',
      attachments: [
        {
          contentType: 'application/vnd.microsoft.card.adaptive',
          content: {
            $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
            type: 'AdaptiveCard',
            version: '1.4',
            body: [
              { type: 'TextBlock', text: news.title, weight: 'Bolder', wrap: true },
              ...news.lines.map((line) => ({ type: 'TextBlock', text: line, wrap: true })),
            ],
            actions: [{ type: 'Action.OpenUrl', title: say('Otwórz'), url: news.url }],
          },
        },
      ],
    };
  // Words of visitors must not call everybody on the channel.
  if (kind === 'discord') return { content: `${text}\n${news.url}`.slice(0, 1900), allowed_mentions: { parse: [] } };
  if (kind === 'telegram')
    return { chat_id: chat, text: `${text}\n${news.url}`.slice(0, 4000), link_preview_options: { is_disabled: true } };
  return { text: `${slack(text)}\n${news.url}` };
}

export default {
  slug: 'messengers',
  name: 'Powiadomienia w komunikatorach',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Pisze na Slacku, w Teams, na Discordzie i w Telegramie o publikacjach, komentarzach, zgłoszeniach, zamówieniach i rezerwacjach.',
  liveOnly: true,
  needs: { network: ['*'] },
  settings: [
    {
      title: 'Kanały',
      help: 'W komunikatorze utwórz webhook przychodzący i wklej jego adres. W Teams służy do tego przepływ „Post to a channel when a webhook request is received”.',
      fields: [
        {
          name: 'channels',
          label: 'Kanały',
          type: 'repeater',
          button: 'Dodaj kanał',
          max: 20,
          fields: [
            { name: 'name', label: 'Nazwa', type: 'text', placeholder: '#redakcja' },
            { name: 'kind', label: 'Program', type: 'select', required: true, default: 'slack', options: KINDS },
            {
              name: 'url',
              label: 'Adres webhooka albo token bota',
              type: 'secret',
              help: 'W Telegramie token od @BotFather. Puste: bez zmian.',
            },
            { name: 'chat', label: 'Numer czatu (Telegram)', type: 'text', when: { field: 'kind', is: ['telegram'] } },
            { name: 'events', label: 'O czym pisać', type: 'checkbox', options: EVENTS },
            ...ruleFields(),
          ],
        },
      ],
    },
  ],
  register(api) {
    const channels = (): Channel[] => (api.settings().channels ?? []) as Channel[];
    async function write(channel: Channel, news: News): Promise<boolean> {
      const { kind } = channel;
      const address = secret(channel.url);
      const url = kind === 'telegram' ? `https://api.telegram.org/bot${address}/sendMessage` : address;
      if (!address || !URL.canParse(url)) return false;
      await call(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(messageFor(kind, news, channel.chat ?? '')),
      });
      return true;
    }
    api.addChannel('chat', async ({ name, kind, mark, news }: { name: string; kind: string; mark?: string; news: News }) => {
      const same = channels().filter((item) => (item.name ?? '') === (name ?? '') && item.kind === kind);
      const channel = same.find((item) => markOf(item) === mark) ?? same[0];
      // A channel removed in the meantime wants nothing any more.
      if (channel) await write(channel, news);
    });
    const nameOf = (channel: Channel): string =>
      `${KINDS[channel.kind as keyof typeof KINDS] ?? channel.kind} ${channel.name ?? ''}`.trim();
    api.onEvent(async (event, data) => {
      for (const channel of channels())
        if (channel.events?.includes(event) && passes(channel, event, data))
          await api.send('chat', `${nameOf(channel)}: ${EVENTS[event]}`, {
            name: channel.name,
            kind: channel.kind,
            mark: markOf(channel),
            news: withLanguage(mainLanguage(), false, () => newsOf(event, data)),
          });
    });
    api.addScreen({
      slug: 'channels',
      label: 'Komunikatory',
      icon: 'bell',
      capability: 'manage_plugins',
      actions: {
        test: async (form) => {
          const channel = channels()[Number(form.get('channel'))];
          if (!channel) throw new Error('Nie ma takiego kanału.');
          const news = withLanguage(mainLanguage(), false, () => ({
            title: say('Próbna wiadomość z witryny {site}', { site: option('site_title') }),
            lines: [say('Powiadomienia działają.')],
            url: siteUrl('/admin'),
          }));
          if (!(await write(channel, news))) throw new Error('Ten kanał nie ma poprawnego adresu.');
          return t('Wysłane. Sprawdź kanał {name}.', { name: nameOf(channel) });
        },
      },
      render: () => {
        const add = `<a class="button" href="/admin/plugins/messengers">${t('Dodaj kanał')}</a>`;
        const rows = channels()
          .map(
            (channel, index) =>
              `<tr><td>${escapeHtml(nameOf(channel))}</td><td>${escapeHtml((channel.events ?? []).map((event) => EVENTS[event as EventName] ?? event).join(', ') || t('Nie wybrano zdarzeń'))}</td><td><form method="post" class="actions"><input type="hidden" name="channel" value="${index}"><button name="_action" value="test">${t('Wyślij próbę')}</button></form></td></tr>`,
          )
          .join('');
        return rows
          ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Kanał')}</th><th>${t('O czym pisze')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>${add}`
          : `<div class="panel empty">${t('Nie ma jeszcze żadnego kanału.')}<br>${add}</div>`;
      },
    });
  },
} satisfies Plugin;
