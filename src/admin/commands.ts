import { canCreate } from '@/core/access';
import { isFrozen } from '@/core/freeze';
import { t } from '@/core/i18n';
import { option } from '@/core/options';
import { isActive } from '@/core/plugins';
import { fold } from '@/core/seo/words';
import { contentTypes } from '@/core/types';
import { can, type User } from '@/core/users';

/** Things to do that can be asked for in the search of the panel in plain words. */
export interface Command {
  id: string;
  label: string;
  words: string;
  icon: string;
  /** Where it leads. */ url?: string;
  /** Switches a setting: the name and the value it will get. */ set?: [name: string, value: boolean];
  /** Does something and says what has come of it. */ run?: () => Promise<Outcome>;
  /** An element of the open screen that does the same with work not saved yet. It is used in place of the rest when it is there. */ press?: string;
  /** Shown next to the name in place of the word "command". */ about?: string;
}
export interface Outcome {
  text: string;
  to?: string;
  undo?: number;
}
export function commandsFor(user: User): Command[] {
  const list: (Command | false)[] = [
    ...contentTypes()
      .filter((type) => canCreate(user, type.name))
      .map((type) => ({
        id: `new-${type.name}`,
        label: t('Dodaj: {singular}', { singular: type.singular.toLowerCase() }),
        words: `${t('dodaj nowy nowa utwórz napisz stwórz')} ${type.singular} ${type.label}`,
        icon: 'plus',
        url: `/admin/content/${type.name}/new`,
      })),
    can(user, 'upload') && {
      id: 'files',
      label: t('Dodaj pliki'),
      words: t('wgraj zdjęcie obraz plik upload'),
      icon: 'upload',
      url: '/admin/media',
    },
    can(user, 'manage_users') && {
      id: 'user',
      label: t('Dodaj użytkownika'),
      words: t('nowe konto osoba zaproś'),
      icon: 'user',
      url: '/admin/users/new',
    },
    can(user, 'manage_options') &&
      (option('comments_enabled')
        ? {
            id: 'comments-off',
            label: t('Wyłącz komentarze na całej witrynie'),
            words: t('komentarze zablokuj zamknij'),
            icon: 'comments',
            set: ['comments_enabled', false],
          }
        : {
            id: 'comments-on',
            label: t('Włącz komentarze na całej witrynie'),
            words: t('komentarze pozwól otwórz'),
            icon: 'comments',
            set: ['comments_enabled', true],
          }),
    can(user, 'manage_options') &&
      (option('maintenance')
        ? {
            id: 'works-off',
            label: t('Otwórz witrynę dla odwiedzających'),
            words: t('tryb serwisowy wyłącz prace'),
            icon: 'construction',
            set: ['maintenance', false],
          }
        : {
            id: 'works-on',
            label: t('Zamknij witrynę na czas prac'),
            words: t('tryb serwisowy włącz przerwa'),
            icon: 'construction',
            set: ['maintenance', true],
          }),
    can(user, 'manage_options') &&
      (option('discourage_search')
        ? {
            id: 'index-on',
            label: t('Pokaż witrynę wyszukiwarkom'),
            words: t('google indeksowanie włącz'),
            icon: 'seo',
            set: ['discourage_search', false],
          }
        : {
            id: 'index-off',
            label: t('Ukryj witrynę przed wyszukiwarkami'),
            words: t('google indeksowanie wyłącz noindex'),
            icon: 'seo',
            set: ['discourage_search', true],
          }),
    can(user, 'manage_options') && {
      id: 'freeze',
      label: isFrozen() ? t('Przywróć zmiany') : t('Zamroź zmiany'),
      words: t('tylko odczyt blokada zapisu wstrzymaj'),
      icon: 'history',
      url: '/admin/tools#freeze',
    },
    user.id > 0 && {
      id: 'own-menu',
      label: t('Ułóż menu panelu'),
      words: t('ukryj ekran kolejność menu boczne'),
      icon: 'sliders',
      url: '/admin/my-menu',
    },
    can(user, 'manage_options') && {
      id: 'title',
      label: t('Zmień nazwę witryny'),
      words: t('tytuł strony opis'),
      icon: 'settings',
      url: '/admin/settings/general',
    },
    can(user, 'manage_themes') && {
      id: 'logo',
      label: t('Zmień logo i kolory'),
      words: t('wygląd motyw czcionka'),
      icon: 'theme',
      url: '/admin/customize',
    },
    can(user, 'edit_menus') && {
      id: 'menu',
      label: t('Zmień menu witryny'),
      words: t('nawigacja odnośnik dodaj do menu'),
      icon: 'menu',
      url: '/admin/menus',
    },
    can(user, 'manage_backups') &&
      isActive('backup') && {
        id: 'backup',
        label: t('Zrób kopię zapasową'),
        words: t('backup archiwum przywróć'),
        icon: 'archive',
        url: '/admin/x/backup/list',
      },
    can(user, 'manage_options') && {
      id: 'update',
      label: t('Sprawdź aktualizacje'),
      words: t('nowa wersja zaktualizuj'),
      icon: 'update',
      url: '/admin/updates',
    },
    can(user, 'manage_plugins') && {
      id: 'plugin',
      label: t('Dodaj wtyczkę'),
      words: t('zainstaluj rozszerzenie funkcja'),
      icon: 'plug',
      url: '/admin/plugins/install',
    },
    can(user, 'manage_plugins') &&
      can(user, 'manage_themes') && {
        id: 'theme',
        label: t('Dodaj motyw'),
        words: t('szablon wygląd zainstaluj'),
        icon: 'theme',
        url: '/admin/themes/install',
      },
    { id: 'undo', label: t('Cofnij ostatnią operację'), words: t('przywróć pomyłka wróć'), icon: 'undo', url: '/admin/undo' },
    { id: 'password', label: t('Zmień swoje hasło'), words: t('hasło konto profil'), icon: 'key', url: `/admin/users/${user.id}` },
    {
      id: 'look',
      label: t('Zmień wygląd panelu'),
      words: t('ciemny jasny większy tekst kolory motyw'),
      icon: 'moon',
      url: `/admin/users/${user.id}#look`,
    },
  ];
  return list.filter((item): item is Command => !!item);
}
/** Commands whose words begin like the words of the question; endings may differ, as in "stronę" and "strona". */
export function findCommands(question: string, list: Command[]): Command[] {
  const asked = fold(question)
    .split(/\s+/)
    .filter((word) => word.length > 1);
  if (!asked.length) return [];
  const like = (word: string, other: string): boolean => {
    const most = Math.max(3, Math.min(word.length, other.length) - 2);
    return other.startsWith(word) || (word.length > 3 && other.length > 3 && word.slice(0, most) === other.slice(0, most));
  };
  return list
    .map((command) => {
      const words = fold(`${command.label} ${command.words}`).split(/[\s:]+/);
      const own = fold(command.label).split(/[\s:]+/);
      return {
        command,
        hits: asked.filter((word) => words.some((other) => like(word, other))).length,
        close: asked.filter((word) => own.some((other) => like(word, other))).length,
      };
    })
    .filter(({ hits }) => hits === asked.length)
    .sort((a, b) => b.close - a.close)
    .slice(0, 6)
    .map(({ command }) => command);
}
