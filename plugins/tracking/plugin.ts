import { secret } from '@/core/fields';
import type { Plugin } from '@/core/plugins';
import { isActive } from '@/core/plugins';
import { cookieOf, currentVisit } from '@/core/visit';
import { toGoogle, toMeta, type Conversion, type Visitor } from './send';

/** Mark that the visitor has agreed. It is written by a script which itself waits for the consent. */
const AGREED = 'measure_ok';
const PLAIN = /^[\w-]{1,60}$/;

export default {
  slug: 'tracking',
  name: 'Pomiar reklam',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Google Tag Manager, Google Analytics 4 i Meta, także przez serwer. Działa dopiero po zgodzie odwiedzającego i wymaga wtyczki „Zgody odwiedzających”.',
  liveOnly: true,
  needs: { network: ['graph.facebook.com', 'www.google-analytics.com'], schedule: true },
  settings: [
    {
      title: 'Google',
      fields: [
        { name: 'gtm', label: 'Kontener Google Tag Managera', type: 'text', placeholder: 'GTM-XXXXXXX' },
        {
          name: 'gtm_server',
          label: 'Adres własnego serwera tagów',
          type: 'url',
          placeholder: 'https://tagi.example.com',
          help: 'Kontener serwerowy w Twojej domenie. Puste: skrypt wczyta się z serwera Google.',
        },
        {
          name: 'ga',
          label: 'Identyfikator pomiaru GA4',
          type: 'text',
          placeholder: 'G-XXXXXXX',
          help: 'Podaj, jeśli Analytics nie działa już przez Tag Managera.',
        },
        {
          name: 'ga_secret',
          label: 'Klucz Measurement Protocol',
          type: 'secret',
          help: 'Z nim serwer sam zgłosi zakupy i zgłoszenia. Zadziała tylko u osób, u których działa Analytics.',
        },
      ],
    },
    {
      title: 'Meta',
      fields: [
        { name: 'pixel', label: 'Numer piksela', type: 'text' },
        {
          name: 'pixel_token',
          label: 'Token Conversions API',
          type: 'secret',
          help: 'Z nim serwer sam zgłosi zakupy i zgłoszenia, bez podwójnego liczenia.',
        },
        { name: 'pixel_test', label: 'Kod testowy', type: 'text', help: 'Tylko na czas prób, z zakładki Test Events.' },
      ],
    },
  ],
  register(api) {
    /** Without the plugin of consents there is nobody to ask the visitor, so nothing starts. */
    const mayAsk = (): boolean => isActive('consent');
    const value = (name: string): string => {
      const text = String(api.settings()[name] ?? '').trim();
      return PLAIN.test(text) ? text : '';
    };
    api.addFilter('footer', async (html) => {
      if (!mayAsk()) return html;
      const { gtm_server: own = '' } = api.settings();
      const [gtm, ga, pixel] = [value('gtm'), value('ga'), value('pixel')];
      const server = /^https:\/\/[\w.-]+(\/[\w./-]*)?$/.test(own) ? String(own).replace(/\/+$/, '') : 'https://www.googletagmanager.com';
      const google = [
        gtm &&
          `<script>window.dataLayer=window.dataLayer||[];dataLayer.push({'gtm.start':Date.now(),event:'gtm.js'})</script><script async src="${server}/gtm.js?id=${gtm}"></script>`,
        ga &&
          `<script async src="https://www.googletagmanager.com/gtag/js?id=${ga}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${ga}')</script>`,
      ]
        .filter(Boolean)
        .join('');
      const meta =
        pixel &&
        `<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${pixel}');fbq('track','PageView')</script>`;
      // The cookie tells the server about the consent; it is gone after a day, and every page of somebody who still agrees writes it again.
      const mark = (kind: string): string =>
        `<script>(()=>{const c=(document.cookie.match(/(?:^|; )${AGREED}=([a-z.]*)/)||[])[1]||'';if(!c.split('.').includes('${kind}'))document.cookie='${AGREED}='+[...new Set([...c.split('.').filter(Boolean),'${kind}'])].join('.')+';path=/;max-age=86400;samesite=lax'+(location.protocol==='https:'?';secure':'')})()</script>`;
      const gate = (code: string, purpose: string): Promise<string> =>
        api.applyFilters('consent:gate' as never, code as never, purpose as never) as Promise<string>;
      return `${html}${google ? await gate(google + mark('statistics'), 'statistics') : ''}${meta ? await gate(meta + mark('marketing'), 'marketing') : ''}`;
    });

    const visitor = (): { agreed: string[]; person: Visitor } | null => {
      const visit = currentVisit();
      if (!visit || !mayAsk()) return null;
      const read = (name: string): string => decodeURIComponent(cookieOf(visit.request, name)).slice(0, 200);
      return {
        agreed: read(AGREED).split('.'),
        person: {
          ga: read('_ga'),
          fbp: read('_fbp'),
          fbc: read('_fbc'),
          agent: (visit.request.headers.get('user-agent') ?? '').slice(0, 400),
          address: visit.address,
          page: `${visit.url.origin}${visit.url.pathname}`,
        },
      };
    };
    async function report(conversion: Conversion, agreed: string[], person: Visitor): Promise<void> {
      const s = api.settings();
      if (agreed.includes('marketing') && value('pixel') && s.pixel_token)
        await api.send('meta', `Meta: ${conversion.name} ${conversion.id}`, { conversion, person });
      if (agreed.includes('statistics') && value('ga') && s.ga_secret)
        await api.send('google', `Google Analytics: ${conversion.name} ${conversion.id}`, { conversion, person });
    }
    api.addChannel('meta', ({ conversion, person }) =>
      toMeta(conversion, person, {
        pixel: value('pixel'),
        token: secret(String(api.settings().pixel_token ?? '')),
        test: value('pixel_test'),
      }),
    );
    api.addChannel('google', ({ conversion, person }) =>
      toGoogle(conversion, person, { id: value('ga'), secret: secret(String(api.settings().ga_secret ?? '')) }),
    );
    api.onEvent(async (event, data) => {
      const now = Math.floor(Date.now() / 1000);
      if (event === 'form.sent') {
        const found = visitor();
        if (found)
          await report(
            { name: 'lead', id: `lead-${now}-${Math.random().toString(36).slice(2, 8)}`, at: now, email: data.email, phone: '' },
            found.agreed,
            found.person,
          );
        return;
      }
      if (event === 'order.created') {
        // The payment may come an hour later from the server of a bank, so what the buyer agreed to is remembered with the order.
        const found = visitor();
        if (found?.agreed.some(Boolean)) await api.records.add('buyer', found, String(data.id));
      }
      if (['order.created', 'order.status'].includes(event) && data.paid_at) {
        const [kept] = await api.records.list<{ agreed: string[]; person: Visitor }>('buyer', { ref: String(data.id), perPage: 1 });
        if (!kept) return;
        await api.records.remove(kept.id);
        await report(
          {
            name: 'purchase',
            id: String(data.number),
            at: now,
            email: data.email,
            phone: data.customer?.phone ?? '',
            value: data.total,
            currency: data.currency,
          },
          kept.data.agreed,
          kept.data.person,
        );
      }
    });
    api
      .schedule('buyers', 'Zapominanie zgód przy nieopłaconych zamówieniach', () =>
        api.records.prune('buyer', new Date(Date.now() - 7 * 864e5).toISOString()),
      )
      .dailyAt('04:20');
    if (!mayAsk()) api.notice({ type: 'warning', text: 'Nic nie mierzymy, bo wtyczka „Zgody odwiedzających” jest wyłączona.' });
    else api.notice(null);
  },
} satisfies Plugin;
