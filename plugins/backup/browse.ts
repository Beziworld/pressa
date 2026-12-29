import { openBackup } from '@/core/archive';
import { t } from '@/core/i18n';
import { optionsIn, piecesOf, restoreOption, restorePiece, toldOf, type State } from '@/core/pieces';
import { optionLabels } from '@/admin/option-names';
import { formatDate } from '@/core/posts';
import { contentType } from '@/core/types';
import type { User } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { awayIn, placeFor, useCopy, type Settings } from './offsite.ts';

const PER_PAGE = 50;
const states = (): Record<State, [string, string]> => ({
  gone: ['pending', t('Nie ma na stronie')],
  trashed: ['pending', t('W koszu')],
  damaged: ['pending', t('Uszkodzony')],
  differs: ['future', t('Inna niż teraz')],
  same: ['publish', t('Bez zmian')],
});
const opened = <T>(settings: Settings, name: string, use: Parameters<typeof useCopy<T>>[2]): Promise<T> =>
  awayIn(name) ? useCopy(placeFor(settings, name), awayIn(name), use) : use(openBackup(name));
/** Single things are taken with the present password alone, because every page and button here opens the copy anew. */
const fault = (error: unknown): string =>
  `<p class="notice error" role="alert">${escapeHtml(t((error as Error).message))}</p><p class="muted">${t('Pojedyncze rzeczy przywrócisz tylko z kopii, którą otwiera obecne hasło. Kopię z dawnym hasłem przywróć w całości albo ustaw na chwilę tamto hasło.')}</p>`;

/** The content of one copy, from which single entries and files can be brought back. */
export async function browse(settings: Settings, name: string, params: URLSearchParams, user: User): Promise<string> {
  const back = `<p><a href="/admin/x/backup/list">${t('Wszystkie kopie')}</a></p>`;
  if (params.get('kind') === 'option') return settingsOf(settings, name, back, user);
  let found: Awaited<ReturnType<typeof piecesOf>>;
  try {
    found = await opened(settings, name, piecesOf);
  } catch (error) {
    return back + fault(error);
  }
  const kind = params.get('kind') === 'media' ? 'media' : 'post';
  const search = (params.get('q') ?? '').trim();
  const all = found.pieces.filter((piece) => piece.kind === kind && piece.title.toLowerCase().includes(search.toLowerCase()));
  const pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(params.get('page'))) || 1));
  const link = (values: Record<string, string>): string =>
    escapeHtml(`?${new URLSearchParams({ file: name, kind, q: search, ...values })}`);
  const when = (value: string): string => (value ? formatDate(value, { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const rows = all
    .slice((page - 1) * PER_PAGE, page * PER_PAGE)
    .map((piece) => {
      const [tone, label] = states()[piece.state];
      const question =
        piece.state === 'differs'
          ? t('Przywrócić „{title}” z kopii? Obecny tekst zostanie w historii wersji.', { title: piece.title })
          : piece.state === 'damaged'
            ? t('Zastąpić plik „{title}” tym z kopii?', { title: piece.title })
            : '';
      return `<tr><td>${escapeHtml(piece.title || t('(bez tytułu)'))}</td><td>${escapeHtml(kind === 'post' ? (contentType(piece.type)?.singular ?? piece.type) : piece.type)}</td><td class="num">${when(piece.at)}</td><td><span class="status ${tone}">${label}</span></td>
      <td>${piece.state === 'same' ? '' : `<form method="post" class="actions"><input type="hidden" name="file" value="${escapeHtml(name)}"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="id" value="${piece.id}"><input type="hidden" name="mark" value="${piece.mark}"><button name="_action" value="piece" data-busy aria-label="${escapeHtml(t('Przywróć: {title}', { title: piece.title }))}"${question ? ` data-confirm-text="${escapeHtml(question)}"` : ''}>${t('Przywróć')}</button></form>`}</td></tr>`;
    })
    .join('');
  const tab = (value: string, label: string): string =>
    `<a href="${escapeHtml(`?${new URLSearchParams({ file: name, kind: value })}`)}"${value === kind ? ' aria-current="page"' : ''}>${label} <small>${found.pieces.filter((piece) => piece.kind === value).length}</small></a>`;
  return `${back}<p class="muted">${t('Kopia z {date}. Przywracasz tylko to, co wybierzesz, a reszta witryny zostaje bez zmian. Usunięta treść wraca jako szkic.', { date: when(found.created) })}</p>
    <div class="filters"><nav class="tabs" aria-label="${t('Zawartość kopii')}">${tab('post', t('Treści'))}${tab('media', t('Pliki'))}<a href="${escapeHtml(`?${new URLSearchParams({ file: name, kind: 'option' })}`)}">${t('Ustawienia')}</a></nav>
    <form class="inline"><input type="hidden" name="file" value="${escapeHtml(name)}"><input type="hidden" name="kind" value="${kind}"><input type="search" name="q" value="${escapeHtml(search)}" placeholder="${t('Szukaj')}" aria-label="${t('Szukaj')}"><button>${t('Szukaj')}</button></form></div>
    ${rows ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Tytuł')}</th><th>${t('Rodzaj')}</th><th>${kind === 'post' ? t('Zmieniono') : t('Dodano')}</th><th>${t('Stan')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="panel empty">${t('Nic nie znaleziono.')}</div>`}
    ${pages > 1 ? `<nav class="pager" aria-label="${t('Strony')}">${page > 1 ? `<a class="button" href="${link({ page: String(page - 1) })}">${t('Poprzednia')}</a>` : ''}<span>${page} / ${pages}</span>${page < pages ? `<a class="button" href="${link({ page: String(page + 1) })}">${t('Następna')}</a>` : ''}</nav>` : ''}`;
}
/** Settings that were different when the copy was made, each with a way back of its own. */
async function settingsOf(settings: Settings, name: string, back: string, user: User): Promise<string> {
  const labels = optionLabels(user);
  let found: Awaited<ReturnType<typeof optionsIn>>;
  try {
    found = await opened(settings, name, optionsIn);
  } catch (error) {
    return back + fault(error);
  }
  const link = (kind: string): string => escapeHtml(`?${new URLSearchParams({ file: name, kind })}`);
  const rows = found.options
    .map(
      (item) => `<tr><td>${escapeHtml(labels.name(item.name))}</td><td>${item.parts
        .slice(0, 8)
        .map((part) => `<small>${escapeHtml(labels.part(item.name, part.path))}</small> <del>${escapeHtml(part.before)}</del>`)
        .join('<br>')}</td><td>${item.parts
        .slice(0, 8)
        .map((part) => `<ins>${escapeHtml(part.after)}</ins>`)
        .join('<br>')}</td>
    <td><form method="post" class="actions"><input type="hidden" name="file" value="${escapeHtml(name)}"><input type="hidden" name="kind" value="option"><input type="hidden" name="id" value="${escapeHtml(item.name)}"><input type="hidden" name="mark" value="${item.mark}"><button name="_action" value="piece" data-confirm-text="${escapeHtml(t('Przywrócić to ustawienie z kopii? Tę zmianę cofniesz w Historii ustawień.'))}">${t('Przywróć')}</button></form></td></tr>`,
    )
    .join('');
  return `${back}<p class="muted">${t('Kopia z {date}. Tu są tylko ustawienia, które od tego czasu się zmieniły.', { date: found.created ? formatDate(found.created, { dateStyle: 'medium', timeStyle: 'short' }) : '' })}</p>
    <div class="filters"><nav class="tabs" aria-label="${t('Zawartość kopii')}"><a href="${link('post')}">${t('Treści')}</a><a href="${link('media')}">${t('Pliki')}</a><a href="${link('option')}" aria-current="page">${t('Ustawienia')} <small>${found.options.length}</small></a></nav></div>
    ${rows ? `<div class="table-wrap"><table class="list"><thead><tr><th>${t('Ustawienie')}</th><th>${t('Teraz')}</th><th>${t('W kopii')}</th><th><span class="sr-only">${t('Przywróć')}</span></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="panel empty">${t('Wszystkie ustawienia są takie jak w kopii.')}</div>`}`;
}
export async function bringBack(settings: Settings, form: FormData, user: User): Promise<string> {
  if (form.get('kind') === 'option') {
    const name = String(form.get('id') ?? '');
    await opened(settings, String(form.get('file') ?? ''), (archive) => restoreOption(archive, name, String(form.get('mark') ?? '')));
    return t('Ustawienie przywrócone: {name}.', { name: optionLabels(user).name(name) });
  }
  const kind = form.get('kind') === 'media' ? 'media' : 'post';
  return toldOf(
    await opened(settings, String(form.get('file') ?? ''), (archive) =>
      restorePiece(archive, kind, Number(form.get('id')), user.id, String(form.get('mark') ?? '')),
    ),
  );
}
