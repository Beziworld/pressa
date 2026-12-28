import { definePlugin, type BoxRow } from 'pressa-kit';

/**
 * Opinions of customers: a form for visitors, a screen where they are accepted, and a block that
 * shows them. Shows how to take data from strangers safely: every value is checked on the server,
 * a hidden field catches bots, and nothing appears before a person accepts it.
 */
export default definePlugin({
  slug: 'opinions',
  name: 'Opinie klientów',
  version: '1.1.0',
  author: 'Pressa',
  license: 'MIT',
  pressa: '>=1.0 <2',
  description: 'Formularz opinii i blok z tymi, które przyjmiesz.',
  needs: { mail: true },
  settings: [
    {
      title: 'Opinie',
      fields: [
        { name: 'notify', label: 'Powiadamiaj o nowych', type: 'email', help: 'Puste: bez wiadomości.' },
        { name: 'thanks', label: 'Podziękowanie', type: 'text', default: 'Dziękujemy. Opinia pojawi się, gdy ją przeczytamy.' },
      ],
    },
  ],
  tables: { list: { columns: { name: 'text', town: 'text', stars: 'int', words: 'long', shown: 'bool', sent: 'date' }, index: ['shown'] } },
  /** The first version had no town. New columns appear by themselves; this fills them in. */
  migrate: async (from, api) => {
    if (from.startsWith('1.0.')) await api.table('list').update({ town: null }, { town: '' });
  },
  register(api) {
    const list = api.table('list');
    const e = api.escape;
    const stars = (count: number): string =>
      `<span role="img" aria-label="${e(api.t('Ocena: {count} na 5', { count }))}">${'★'.repeat(count)}${'☆'.repeat(5 - count)}</span>`;
    const card = (row: BoxRow): string =>
      `<blockquote><p>${e(row.words)}</p><cite>${e(row.name)}${row.town ? `, ${e(row.town)}` : ''} ${stars(row.stars)}</cite></blockquote>`;

    api.addBlock({
      name: 'opinions',
      label: 'Opinie klientów',
      icon: 'quote',
      category: 'dynamic',
      description: 'Przyjęte opinie, od najnowszych.',
      fields: [
        { name: 'limit', label: 'Najwyżej', type: 'number', default: 3, min: 1, max: 30 },
        { name: 'form', label: 'Pokaż formularz', type: 'toggle', default: true },
      ],
      render: async ({ limit, form }) => {
        const rows = await list.find({ shown: true }, { limit, order: 'id', down: true });
        const field = (name: string, label: string, more = ''): string =>
          `<p><label for="opinion-${name}">${e(api.t(label))}</label><input id="opinion-${name}" name="${name}" maxlength="80"${more}></p>`;
        return `${rows.map(card).join('') || `<p>${e(api.t('Nie ma jeszcze opinii.'))}</p>`}${form ? `<form method="post" action="/pressa/opinions/send">${field('name', 'Imię', ' required autocomplete="given-name"')}${field('town', 'Miejscowość')}<p><label for="opinion-stars">${e(api.t('Ocena'))}</label><select id="opinion-stars" name="stars">${[5, 4, 3, 2, 1].map((count) => `<option value="${count}">${count}</option>`).join('')}</select></p><p><label for="opinion-words">${e(api.t('Opinia'))}</label><textarea id="opinion-words" name="words" rows="4" maxlength="1000" required></textarea></p><p hidden><label for="opinion-site">www</label><input id="opinion-site" name="site" tabindex="-1" autocomplete="off"></p><p><button>${e(api.t('Wyślij opinię'))}</button></p></form>` : ''}`;
      },
    });

    api.addRoute('send', async ({ request }) => {
      if (request.method !== 'POST') return new Response(null, { status: 405 });
      const form = await request.formData();
      const read = (name: string, most: number): string =>
        String(form.get(name) ?? '')
          .trim()
          .slice(0, most);
      const [name, words, count] = [read('name', 80), read('words', 1000), Number(form.get('stars'))];
      const page = (status: number, text: string): Response =>
        new Response(
          `<!doctype html><html lang="${api.site.language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${e(api.site.name)}</title><body style="font:18px/1.6 system-ui;max-width:34rem;margin:12vh auto;padding:0 20px"><h1>${e(text)}</h1><p><a href="/">${e(api.t('Wróć na stronę główną'))}</a></p></body></html>`,
          { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      if (!name || !words || !(count >= 1 && count <= 5)) return page(422, api.t('Uzupełnij imię, ocenę i opinię.'));
      // A bot fills in the field nobody can see. It gets the same answer, so it learns nothing.
      if (!read('site', 200)) {
        await list.insert({ name, town: read('town', 80), stars: Math.floor(count), words, shown: false, sent: new Date().toISOString() });
        const { notify } = api.settings();
        if (notify) await api.sendMail({ to: notify, subject: api.t('Nowa opinia: {name}', { name }), html: `<p>${e(words)}</p>` });
      }
      return page(200, api.settings().thanks);
    });

    api.addScreen({
      slug: 'list',
      label: 'Opinie',
      icon: 'quote',
      group: 'reach',
      capability: 'moderate_comments',
      render: async () => {
        const rows = await list.find({}, { order: 'id', down: true, limit: 200 });
        const button = (row: BoxRow, action: string, label: string): string =>
          `<form method="post"><input type="hidden" name="id" value="${row.id}"><button name="_action" value="${action}">${label}</button></form>`;
        return rows.length
          ? `<div class="table-wrap"><table class="list"><thead><tr><th>Opinia</th><th>Ocena</th><th>Stan</th><th></th></tr></thead><tbody>${rows.map((row) => `<tr><td><b>${e(row.name)}</b><br>${e(row.words)}</td><td>${stars(row.stars)}</td><td>${row.shown ? 'Na stronie' : 'Czeka'}</td><td><div class="inline">${row.shown ? button(row, 'hide', 'Ukryj') : button(row, 'show', 'Przyjmij')}${button(row, 'remove', 'Usuń')}</div></td></tr>`).join('')}</tbody></table></div>`
          : '<div class="panel empty">Nikt jeszcze nic nie napisał.</div>';
      },
      actions: {
        show: async (form) => {
          await list.update({ id: Number(form.get('id')) }, { shown: true });
          return 'Opinia jest na stronie.';
        },
        hide: async (form) => {
          await list.update({ id: Number(form.get('id')) }, { shown: false });
          return 'Opinia ukryta.';
        },
        remove: async (form) => {
          await list.remove({ id: Number(form.get('id')) });
          return 'Opinia usunięta.';
        },
      },
    });
  },
});
