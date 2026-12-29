import { secret } from '@/core/fields';
import type { Plugin } from '@/core/plugins';
import { isActive } from '@/core/plugins';
import { escapeHtml } from '@/core/util';
import { cookieOf, currentVisit } from '@/core/visit';
import { toGoogle, toMeta, type Conversion, type Visitor } from './send';
import { shopping } from './shop';

/** Mark that the visitor has agreed. It is written by a script which itself waits for the consent. */
const AGREED = 'measure_ok';
const PLAIN = /^[\w-]{1,60}$/;
/** A refund comes at most a few weeks after the purchase; later the number of the browser is of no use. */
const REFUND_DAYS = 60;
/**
 * States of consent for the tags of Google: everything is refused until the visitor says otherwise.
 * The same script keeps secret parts of addresses, such as the one that opens an order, away from
 * outside companies. The address comes back when the page is opened again.
 */
const states = (early: boolean): string =>
  `<script>(()=>{const w=window,d=w.dataLayer=w.dataLayer||[];w.gtag=w.gtag||function(){d.push(arguments)};w.pressaMeasure={agreed:null};gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied',wait_for_update:500});gtag('set','ads_data_redaction',true);${early ? "gtag('set','url_passthrough',true);" : ''}
const secret=/^(order|ticket|subscription)$/,hide=()=>{const u=new URL(location.href),k=[...u.searchParams.keys()].filter(n=>secret.test(n));if(!k.length)return;try{sessionStorage.setItem('pressa-address:'+u.pathname,u.search)}catch{return}k.forEach(n=>u.searchParams.delete(n));history.replaceState(history.state,'',u)};
try{const k='pressa-address:'+location.pathname,s=sessionStorage.getItem(k);if(s&&![...new URLSearchParams(location.search).keys()].some(n=>secret.test(n))){sessionStorage.removeItem(k);if(/reload|back_forward/.test(performance.getEntriesByType('navigation')[0]?.type)){location.replace(location.pathname+s);return}}}catch{}
${early ? 'hide();' : ''}document.addEventListener('pressa:consent',e=>{const c=e.detail,g=y=>y?'granted':'denied';w.pressaMeasure.agreed=c;if(c.statistics||c.marketing)hide();gtag('consent','update',{ad_storage:g(c.marketing),ad_user_data:g(c.marketing),ad_personalization:g(c.marketing),analytics_storage:g(c.statistics)})})})()</script>`;

export default {
  slug: 'tracking',
  name: 'Pomiar reklam',
  version: '1.1.0',
  author: 'Beziworld Custom Development',
  description:
    'Google Tag Manager, Google Analytics 4 i Meta, także przez serwer. Działa dopiero po zgodzie odwiedzającego i wymaga wtyczki „Zgody odwiedzających”.',
  liveOnly: true,
  scripts: ({ gtm, gtm_server: own, ga, pixel }) => [
    ...(gtm || ga ? ['https://www.googletagmanager.com'] : []),
    ...(gtm && own ? [String(own)] : []),
    ...(pixel ? ['https://connect.facebook.net'] : []),
  ],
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
          help: 'Z nim serwer sam zgłosi zakupy, zwroty i zgłoszenia. Zadziała tylko u osób, u których działa Analytics.',
        },
        {
          name: 'before',
          label: 'Tagi Google przed zgodą',
          type: 'select',
          required: true,
          default: '',
          options: { '': 'Nie wczytuj ich', early: 'Wczytaj bez ciasteczek' },
          help: 'Tryb zgody Google (Consent Mode v2) działa w obu przypadkach. Bez ciasteczek Google i tak dostaje adres IP i adres strony, więc zapytaj prawnika, czy możesz go tak użyć.',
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
      if (!gtm && !ga && !pixel) return html;
      const early = api.settings().before === 'early';
      const server = /^https:\/\/[\w.-]+(\/[\w./-]*)?$/.test(own) ? String(own).replace(/\/+$/, '') : 'https://www.googletagmanager.com';
      const manager =
        gtm &&
        `<script>dataLayer.push({'gtm.start':Date.now(),event:'gtm.js'})</script><script async src="${server}/gtm.js?id=${gtm}"></script>`;
      const analytics =
        ga &&
        `<script async src="https://www.googletagmanager.com/gtag/js?id=${ga}"></script><script>gtag('js',new Date());gtag('config','${ga}')</script>`;
      const meta =
        pixel &&
        `<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${pixel}');fbq('track','PageView')</script>`;
      // The cookie tells the server about the consent; it is gone after a day, and every page of somebody who still agrees writes it again.
      const mark = (kind: string): string =>
        `<script>(()=>{const c=(document.cookie.match(/(?:^|; )${AGREED}=([a-z.]*)/)||[])[1]||'';if(!c.split('.').includes('${kind}'))document.cookie='${AGREED}='+[...new Set([...c.split('.').filter(Boolean),'${kind}'])].join('.')+';path=/;max-age=86400;samesite=lax'+(location.protocol==='https:'?';secure':'')})()</script>`;
      const gate = (code: string, purpose: string): Promise<string> =>
        api.applyFilters('consent:gate' as never, code as never, purpose as never) as Promise<string>;
      // The container also holds tags of ads, which look at the states of consent by themselves.
      const google = early
        ? manager + analytics
        : `${manager && (await gate(manager, 'statistics marketing'))}${analytics && (await gate(analytics, 'statistics'))}`;
      const shop = await shopping().catch((error) => {
        console.error('[tracking]', error);
        return null;
      });
      const s = api.settings();
      const way = {
        gtm: !!gtm,
        ga: !!ga,
        early,
        server: [...(ga && s.ga_secret ? ['google'] : []), ...(pixel && s.pixel_token ? ['meta'] : [])],
      };
      const events = shop
        ? `<div hidden data-plugin="tracking" data-way="${escapeHtml(JSON.stringify(way))}" data-measure="${escapeHtml(JSON.stringify(shop))}"></div>`
        : '';
      return `${html}${states(early)}${google}${await gate(mark('statistics'), 'statistics')}${meta ? await gate(meta, 'marketing') : ''}${await gate(mark('marketing'), 'marketing')}${events}`;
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
        await api.send('google', `Google Analytics: ${conversion.name} ${conversion.id}`, {
          conversion,
          person,
          ads: agreed.includes('marketing'),
        });
    }
    api.addChannel('meta', ({ conversion, person }) =>
      toMeta(conversion, person, {
        pixel: value('pixel'),
        token: secret(String(api.settings().pixel_token ?? '')),
        test: value('pixel_test'),
      }),
    );
    api.addChannel('google', ({ conversion, person, ads }) =>
      toGoogle(conversion, person, { id: value('ga'), secret: secret(String(api.settings().ga_secret ?? '')) }, !!ads),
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
        // Only what a refund needs stays, and only for those whom Analytics has counted.
        if (kept.data.agreed.includes('statistics') && kept.data.person.ga)
          await api.records.add(
            'paid',
            { agreed: kept.data.agreed, person: { ga: kept.data.person.ga, fbp: kept.data.person.fbp } },
            String(data.id),
          );
        await report(
          {
            name: 'purchase',
            id: String(data.number),
            at: now,
            email: data.email,
            phone: data.customer?.phone ?? '',
            value: data.total,
            currency: data.currency,
            items: (data.items ?? []).map((item: { id: string; name: string; quantity: number; price: number }) => ({
              id: item.id,
              name: item.name,
              quantity: item.quantity,
              price: item.price,
            })),
          },
          kept.data.agreed,
          kept.data.person,
        );
      }
      // Without the products that came back, a part would be read as the whole order.
      if (event === 'order.refunded' && data.partial) return;
      if (event === 'order.refunded') {
        const [kept] = await api.records.list<{ agreed: string[]; person: Visitor }>('paid', { ref: String(data.id), perPage: 1 });
        if (!kept) return;
        await api.records.remove(kept.id);
        // Meta has no event for a refund.
        await report(
          { name: 'refund', id: String(data.number), at: now, email: '', phone: '', value: data.total, currency: data.currency },
          kept.data.agreed.filter((purpose) => purpose !== 'marketing'),
          kept.data.person,
        );
      }
    });
    // Who takes the consent back while an order waits for its payment is not reported when it is paid.
    api.addAction('consent:withdrawn', async (gone: string[]) => {
      for (const kind of ['buyer', 'paid'])
        for (const { id, data } of await api.records.list<{ person: Visitor }>(kind, { perPage: 1000 }))
          if (gone.includes(data.person.ga) || gone.includes(data.person.fbp)) await api.records.remove(id);
    });
    api
      .schedule('buyers', 'Zapominanie zgód przy zamówieniach', async () => {
        await api.records.prune('buyer', new Date(Date.now() - 7 * 864e5).toISOString());
        await api.records.prune('paid', new Date(Date.now() - REFUND_DAYS * 864e5).toISOString());
      })
      .dailyAt('04:20');
    if (!mayAsk()) api.notice({ type: 'warning', text: 'Nic nie mierzymy, bo wtyczka „Zgody odwiedzających” jest wyłączona.' });
    else api.notice(null);
  },
} satisfies Plugin;
