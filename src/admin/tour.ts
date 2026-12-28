import { t } from '@/core/i18n';
import { get } from '@/core/db';
import type { User } from '@/core/users';
import { canCreate } from '@/core/access';
import { can } from '@/core/users';

/** A walk through the panel on the sample content: each step opens a screen and points at one thing. */
export interface TourStep {
  path: string;
  at: string;
  title: string;
  text: string;
}
export async function tourSteps(user: User): Promise<TourStep[]> {
  const post = canCreate(user, 'post')
    ? await get(
        `SELECT id FROM {posts} WHERE type = 'post' AND status IN ('publish', 'draft') ${can(user, 'others.post') ? '' : 'AND author_id = ?'} ORDER BY id LIMIT 1`,
        ...(can(user, 'others.post') ? [] : [user.id]),
      )
    : undefined;
  const list: (TourStep | false)[] = [
    {
      path: '/admin',
      at: '.finder',
      title: t('Tu znajdziesz wszystko'),
      text: t(
        'Kliknij albo naciśnij Ctrl K. Szukasz treści, ustawień i ekranów, a wpisane polecenie, na przykład „dodaj stronę”, od razu wykonasz.',
      ),
    },
    canCreate(user, 'post') && {
      path: '/admin/content/post',
      at: '.list tbody tr td:nth-child(2) a, .page-actions .primary',
      title: t('Twoje wpisy'),
      text: t('Na początek są tu wpisy przykładowe. Kliknięcie tytułu otwiera edytor.'),
    },
    !!post && {
      path: `/admin/content/post/${post.id}`,
      at: '.insert',
      title: t('Edytor składa tekst z bloków'),
      text: t('Plus dodaje obraz, tabelę, przycisk albo całą gotową sekcję. W pustym akapicie wystarczy wpisać ukośnik.'),
    },
    !!post && {
      path: `/admin/content/post/${post.id}`,
      at: '.ed-actions',
      title: t('Zapis i publikacja'),
      text: t('Szkic zapisuje się sam co kilka sekund. Goście zobaczą zmianę dopiero wtedy, gdy ją zapiszesz albo opublikujesz.'),
    },
    can(user, 'upload') && {
      path: '/admin/media',
      at: 'form[enctype] button, .page-actions',
      title: t('Zdjęcia i pliki'),
      text: t('Przeciągnij je tu z komputera. Opisz każde zdjęcie jednym zdaniem: przeczytają je osoby niewidome i Google.'),
    },
    can(user, 'edit_menus') && {
      path: '/admin/menus',
      at: '.repeater, .page-actions',
      title: t('Menu witryny'),
      text: t('Nowa strona nie trafia do menu sama. Dodaj ją tutaj i zapisz.'),
    },
    can(user, 'manage_themes') && {
      path: '/admin/customize',
      at: 'form',
      title: t('Logo i kolory'),
      text: t('Zmiany widzisz obok, zanim je zapiszesz. Goście do tego czasu widzą poprzedni wygląd.'),
    },
    {
      path: '/admin',
      at: '[data-help]',
      title: t('Pomoc jest na każdym ekranie'),
      text: t('Znak zapytania mówi, co możesz zrobić tam, gdzie jesteś. To wszystko na początek.'),
    },
  ];
  return list.filter((step): step is TourStep => !!step);
}
