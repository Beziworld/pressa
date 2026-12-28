import { secret } from '@/core/fields';
import { EVENTS, type EventName } from '@/core/happenings';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { call } from '@/core/outbox';
import type { Plugin } from '@/core/plugins';
import { siteUrl } from '@/core/render';

/** News of the site in the chats of a team. */
export interface News {
  title: string;
  lines: string[];
  url: string;
}
interface Channel {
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
  const money = (): string => new Intl.NumberFormat(language(), { style: 'currency', currency: data.currency }).format(data.total);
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
        lines: [`${data.before} → ${data.status}`],
        url: siteUrl('/admin/x/shop/orders'),
      };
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
    default:
      return { title: say('Zniknęło ze strony: {title}', { title: data.title }), lines: [], url: data.url };
  }
}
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
          ],
        },
      ],
    },
  ],
  register(api) {
    const channels = (): Channel[] => (api.settings().channels ?? []) as Channel[];
    api.addChannel('chat', async ({ name, kind, chat, news }: { name: string; kind: string; chat: string; news: News }) => {
      const channel = channels().find((item) => item.name === name && item.kind === kind);
      const address = channel && secret(channel.url);
      // A channel removed in the meantime wants nothing any more.
      if (!address) return;
      const url = kind === 'telegram' ? `https://api.telegram.org/bot${address}/sendMessage` : address;
      if (!URL.canParse(url)) return;
      await call(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(messageFor(kind, news, chat)),
      });
    });
    api.onEvent(async (event, data) => {
      for (const channel of channels())
        if (channel.events?.includes(event))
          await api.send(
            'chat',
            `${KINDS[channel.kind as keyof typeof KINDS] ?? channel.kind} ${channel.name ?? ''}: ${t(EVENTS[event])}`,
            {
              name: channel.name,
              kind: channel.kind,
              chat: channel.chat ?? '',
              news: withLanguage(mainLanguage(), false, () => newsOf(event, data)),
            },
          );
    });
  },
} satisfies Plugin;
