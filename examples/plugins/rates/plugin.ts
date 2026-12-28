import { definePlugin } from 'pressa-kit';

/**
 * Exchange rates of the National Bank of Poland. Shows how to use data of another service: they
 * are fetched in the background, kept, and shown from the copy, so a page never waits for a
 * server of somebody else and works when that server does not.
 */
interface Rate {
  code: string;
  name: string;
  value: number;
  day: string;
}
export default definePlugin({
  slug: 'rates',
  name: 'Kursy walut NBP',
  version: '1.0.0',
  author: 'Pressa',
  license: 'MIT',
  pressa: '>=1.0 <2',
  description: 'Średnie kursy NBP jako blok i shortcode.',
  needs: { network: ['api.nbp.pl'], schedule: true },
  settings: [
    { title: 'Waluty', fields: [{ name: 'codes', label: 'Kody walut', type: 'text', default: 'EUR, USD, GBP', help: 'Po przecinku.' }] },
  ],
  register(api) {
    const wanted = (): string[] =>
      [
        ...new Set(
          String(api.settings().codes)
            .toUpperCase()
            .match(/\b[A-Z]{3}\b/g) ?? [],
        ),
      ].slice(0, 10);
    async function refresh(): Promise<string> {
      const response = await fetch('https://api.nbp.pl/api/exchangerates/tables/A?format=json', { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`NBP: ${response.status}`);
      const [table] = (await response.json()) as { effectiveDate: string; rates: { code: string; currency: string; mid: number }[] }[];
      const rates: Rate[] = table.rates.map((rate) => ({
        code: rate.code,
        name: rate.currency,
        value: rate.mid,
        day: table.effectiveDate,
      }));
      // The new copy comes first, so there is a moment with two of them and never one with none.
      await api.records.add('table', rates);
      await api.records.prune('table', new Date(Date.now() - 7 * 864e5).toISOString());
      return `${rates.length}`;
    }
    const kept = async (): Promise<Rate[]> => (await api.records.list('table', { perPage: 1 }))[0]?.data ?? [];
    const money = (value: number): string => new Intl.NumberFormat(api.site.language, { minimumFractionDigits: 4 }).format(value);

    api.schedule('refresh', 'Kursy walut z NBP', '20 12 * * 1-5', refresh);
    api.addBlock({
      name: 'rates',
      label: 'Kursy walut',
      icon: 'coins',
      category: 'dynamic',
      description: 'Średnie kursy NBP z ostatniego dnia.',
      render: async () => {
        const list = (await kept()).filter((rate) => wanted().includes(rate.code));
        if (!list.length) return `<p>${api.escape(api.t('Kursy pojawią się po pierwszym pobraniu.'))}</p>`;
        return `<table><caption>${api.escape(api.t('Średnie kursy NBP z {day}', { day: list[0].day }))}</caption><thead><tr><th scope="col">${api.escape(api.t('Waluta'))}</th><th scope="col">PLN</th></tr></thead><tbody>${list.map((rate) => `<tr><th scope="row"><abbr title="${api.escape(rate.name)}">${rate.code}</abbr></th><td>${money(rate.value)}</td></tr>`).join('')}</tbody></table>`;
      },
    });
    api.addShortcode('kurs', async ({ waluta = 'EUR' }) => {
      const rate = (await kept()).find((item) => item.code === waluta.toUpperCase());
      return rate ? money(rate.value) : '';
    });
    api.addScreen({
      slug: 'rates',
      label: 'Kursy walut',
      icon: 'coins',
      render: async () => {
        const list = await kept();
        return `<form method="post" class="panel"><p>${list.length ? `Ostatnia tabela jest z ${api.escape(list[0].day)}.` : 'Nie ma jeszcze żadnej tabeli.'}</p><button name="_action" value="refresh">Pobierz teraz</button></form>`;
      },
      actions: { refresh: async () => `Pobrano kursy: ${await refresh()}.` },
    });
  },
});
