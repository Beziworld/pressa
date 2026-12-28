import { definePlugin } from 'pressa-kit';

/**
 * A list of books kept in a table of its own, shown by a block and edited on a screen.
 * It shows the usual shape of a packaged plugin: settings, a table, a block, a screen with
 * actions, a filter, an action, a task and an address for programs.
 */
export default definePlugin({
  slug: 'reading-list',
  name: 'Lista lektur',
  version: '1.0.0',
  author: 'Pressa',
  license: 'MIT',
  pressa: '>=1.0 <2',
  description: 'Książki, które polecasz, jako blok na stronie.',
  needs: { schedule: true },
  settings: [{ title: 'Lista', fields: [{ name: 'heading', label: 'Nagłówek', type: 'text', default: 'Czytam teraz' }] }],
  tables: { books: { columns: { title: 'text', author: 'text', done: 'bool', added: 'date' }, index: ['done'] } },
  register(api) {
    const books = api.table('books');

    api.addBlock({
      name: 'reading-list',
      label: 'Lista lektur',
      icon: 'list',
      category: 'dynamic',
      description: 'Książki z listy lektur.',
      fields: [{ name: 'limit', label: 'Najwyżej', type: 'number', default: 5, min: 1, max: 50 }],
      render: async ({ limit }) => {
        const rows = await books.find({ done: false }, { limit, order: 'id', down: true });
        if (!rows.length) return `<p>${api.escape(api.t('Lista jest pusta.'))}</p>`;
        return `<h2>${api.escape(api.settings().heading)}</h2><ul>${rows.map((row) => `<li><strong>${api.escape(row.title)}</strong>, ${api.escape(row.author)}</li>`).join('')}</ul>`;
      },
    });

    api.addScreen({
      slug: 'books',
      label: 'Lista lektur',
      icon: 'list',
      group: 'content',
      render: async () => {
        const rows = await books.find({}, { order: 'id', down: true });
        const list = rows
          .map(
            (row) =>
              `<tr><td>${api.escape(row.title)}</td><td>${api.escape(row.author)}</td><td><form method="post"><input type="hidden" name="id" value="${row.id}"><button name="_action" value="${row.done ? 'again' : 'done'}">${row.done ? 'Przywróć' : 'Przeczytane'}</button></form></td></tr>`,
          )
          .join('');
        return `<form method="post" class="panel fields"><div><label class="label" for="title">Tytuł</label><input id="title" name="title" required></div><div><label class="label" for="author">Autor</label><input id="author" name="author" required></div><div class="form-foot"><button class="primary" name="_action" value="add">Dodaj</button></div></form>${list ? `<div class="table-wrap"><table class="list"><tbody>${list}</tbody></table></div>` : '<p>Lista jest pusta.</p>'}`;
      },
      actions: {
        add: async (form) => {
          await books.insert({ title: form.get('title'), author: form.get('author'), done: false, added: new Date().toISOString() });
          return 'Dodano książkę.';
        },
        done: async (form) => {
          await books.update({ id: Number(form.get('id')) }, { done: true });
          return 'Oznaczono jako przeczytaną.';
        },
        again: async (form) => {
          await books.update({ id: Number(form.get('id')) }, { done: false });
          return 'Książka wróciła na listę.';
        },
      },
    });

    api.addShortcode('lektury', async () => String(await books.count({ done: false })));
    api.addRoute('books.json', async () => Response.json(await books.find({ done: false })));
    api.schedule('tidy', 'Usuwanie książek przeczytanych rok temu', '30 3 * * *', () =>
      books.remove({ done: true, added: { '<': new Date(Date.now() - 365 * 864e5).toISOString() } }),
    );
  },
});
