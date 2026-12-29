import { originalsWeight, prepareAll, slimAll, sweepPictures } from '@/core/pictures';
import { scanAccess } from '@/core/access-report';
import { sweepPages } from '@/core/page-cache';
import { clearCopies } from '@/core/edge';
import { prunePasses } from '@/core/guest';
import { pruneVoters } from '@/core/polls';
import { pruneAssistant, pruneUndo } from '@/core/undo';
import { readDue } from '@/core/sources';
import { seekFacts } from '@/core/facts';
import { pruneOauth } from '@/core/oauth';
import { pruneEvents } from '@/core/events';
import { bringTranslations, checkBadVersions } from '@/core/catalog';
import { installed } from '@/core/packages';
import { reportAddresses, sendClientReport } from '@/core/client-report';
import { pruneReactions } from '@/core/reactions';
import { pruneJudgements } from '@/core/comment-judge';
import { pruneReports } from '@/core/comments';
import { checkExpiry } from '@/core/expiry';
import { tellOverdue } from '@/core/overdue';
import '@/core/moved';
import { pruneOutbox, runOutbox } from '@/core/outbox';
import { pruneFaults } from '@/core/faults';
import { pruneBots } from '@/core/bots';
import { pruneActivity, sealActivity, sendActivity } from '@/core/activity';
import { pruneEditing } from '@/core/editing';
import { applyPlans } from '@/core/planned';
import { applyReleases } from '@/core/releases';
import { passMoments } from '@/core/moments';
import { publishChecked } from '@/core/checklist';
import { withdrawDue } from '@/core/confirm';
import { pruneJobs, runJobs } from '@/core/queue';
import { pruneUsage } from '@/core/ai';
import { pruneMail, retryMail } from '@/core/mail';
import { pruneMissing } from '@/core/redirects';
import { tellFiles, watchFiles } from '@/core/integrity';
import { isTest, option } from '@/core/options';
import { findQuiet } from '@/core/quiet';
import { weighSite } from '@/core/weight';
import { schedule } from '@/core/schedule';
import { rateMissing } from '@/core/seo';
import { pruneSearches, updateIndex } from '@/core/search';
import { reindexLinks } from '@/core/seo/links';
import { checkOuter } from '@/core/seo/outer-links';
import { seoSettings } from '@/core/seo/settings';
import { pruneSpam } from '@/core/spam';
import { dropPieces } from '@/core/relocate';
import { sendMail } from '@/core/mail';
import { pruneNews, sendDaily } from '@/core/news';
import { deploySettings, deployToTest } from '@/core/deploy';
import { pruneOptionLog } from '@/core/option-log';
import { pruneMoments } from '@/core/history';
import { pruneBlocks } from '@/core/shield';
import { pruneParts } from '@/core/upload-parts';
import { keepUses } from '@/core/plugin-use';
import { freeFiles, returnFiles, sendFiles } from '@/core/file-store';
import { handleJob, JobStop, MORE } from '@/core/queue';
import { canEdit } from '@/core/access';
import { pairOf, saveVersion } from '@/core/language-versions';
import { findPost, translationOf } from '@/core/posts';
import { proposeSegments, translateEntry } from '@/core/translate';
import { tryUpdate } from '@/core/updates';
import { t } from '@/core/i18n';
import { pruneTrash } from '@/core/trash';
import { pruneRepeats } from '@/core/once';
import { prunePulse } from '@/core/pulse';
import { dailyUpdate, guardUpdate } from '@/core/updates';
import { findUser, pruneAccess } from '@/core/users';
import { pruneSignups } from '@/core/invites';
import { listBackups } from '@/core/archive';
import { pruneContacts, pruneErased, pruneRevisions } from '@/core/privacy';
import { pruneVitals } from '@/core/vitals';

/**
 * Every periodic task of the site. Plugins add theirs with `api.schedule()`.
 *
 * Frequencies: everyMinute, everyMinutes(5), hourly, hourlyAt(15), daily, dailyAt('03:00'),
 * nightly(10) for ten minutes into the quiet time of the site,
 * weeklyOn(1, '08:00'), monthlyOn(1, '06:00') and cron('0 6 * * 1-5').
 */
schedule.call('publish', 'Publikacja zaplanowanych treści', publishChecked).everyMinute();
schedule.call('planned', 'Wprowadzanie zaplanowanych zmian', applyPlans).everyMinute();
schedule.call('releases', 'Wydania zbiorcze', applyReleases).everyMinute();
schedule.call('moments', 'Bloki pokazywane w swoim czasie', passMoments).everyMinute();
schedule.call('withdraw', 'Wycofywanie treści po terminie', withdrawDue).everyMinute();
schedule
  .call('jobs', 'Długie prace z kolejki', () => runJobs())
  .everyMinute()
  .whenFrozen();
schedule
  .call('client-report', 'Raport dla właściciela strony', sendClientReport)
  .monthlyOn(2, '07:30')
  .when(() => reportAddresses().length > 0);
schedule.call('facts', 'Porządkowanie pól do filtrowania', seekFacts).everyMinutes(5);
schedule.call('guests', 'Zamykanie linków do oglądania panelu', prunePasses).hourly();
schedule.call('pages', 'Usuwanie starych kopii stron', sweepPages).hourlyAt(25).whenFrozen();
schedule.call('pictures', 'Pilnowanie miejsca na mniejsze wersje obrazów', () => sweepPictures()).nightly(65);
schedule
  .call('weight', 'Ważenie stron', async () => t('Zważone strony: {count}.', { count: (await weighSite()).length }))
  .cron('40 4 * * 1')
  .when(() => option('weight_budget') > 0 && !isTest());
schedule
  .call('quiet', 'Szukanie spokojnej pory', async () => {
    await findQuiet();
  })
  .weeklyOn(0, '12:00');
schedule.call('voters', 'Zapominanie, kto głosował w ankietach', pruneVoters).nightly(100);
schedule
  .call('reactions', 'Zapominanie, kto reagował i zgłaszał komentarze', async () => {
    await pruneReactions();
    await pruneReports();
    await pruneJudgements();
  })
  .nightly(102);
schedule.call('undo', 'Usuwanie starych kroków do cofnięcia', pruneUndo).nightly(105);
schedule.call('sources', 'Dane z innych programów', readDue).everyMinutes(10);
schedule.call('api-events', 'Usuwanie starych zdarzeń API', pruneEvents).nightly(110);
schedule
  .call('plugin-bad', 'Lista złych wersji wtyczek', async () => {
    await checkBadVersions();
  })
  .nightly(113)
  .when(() => Object.keys(installed()).length > 0);
schedule
  .call('plugin-texts', 'Tłumaczenia wtyczek z katalogu', bringTranslations)
  .nightly(115)
  .when(() => Object.keys(installed()).length > 0);
schedule.call('jobs-log', 'Usuwanie zakończonych prac z listy', pruneJobs).nightly(80);
schedule.call('search', 'Uzupełnianie indeksu wyszukiwarki', () => updateIndex()).everyMinute();
schedule.call('searches', 'Usuwanie starych wyszukiwań', pruneSearches).nightly(55);
schedule
  .call('seal', 'Pieczętowanie dziennika zdarzeń', async () => {
    await sealActivity();
  })
  .everyMinute()
  .whenFrozen();
schedule
  .call('activity-out', 'Wysyłanie dziennika zdarzeń do systemu firmy', async () => {
    await sendActivity();
  })
  .everyMinute()
  .when(() => !!option('activity_url'))
  .whenFrozen();
schedule.call('activity', 'Porządkowanie dziennika zdarzeń', pruneActivity).nightly(10);
schedule
  .call('outbox', 'Wysyłka do innych systemów', () => runOutbox())
  .everyMinute()
  .whenFrozen();
schedule.call('outbox-old', 'Usuwanie wiadomości, których nie dało się wysłać', pruneOutbox).nightly(24);
schedule.call('faults', 'Usuwanie starych błędów z dziennika', pruneFaults).nightly(22);
schedule
  .call('expiry', 'Sprawdzanie miejsca, certyfikatu i domeny', async () => {
    await checkExpiry();
  })
  .dailyAt('07:10')
  .whenFrozen();
schedule
  .call('overdue', 'Pilnowanie zaplanowanych publikacji', async () => {
    await tellOverdue();
  })
  .hourlyAt(35);
schedule.call('bots', 'Usuwanie starych danych o botach', pruneBots).nightly(20);
schedule.call('oauth', 'Usuwanie wygasłych połączeń aplikacji', pruneOauth).nightly(13);
schedule.call('assistant', 'Porządkowanie dziennika asystentów', pruneAssistant).nightly(12);
schedule
  .call('updates', 'Sprawdzanie aktualizacji', dailyUpdate)
  .follow(() => `20 ${Math.min(23, Math.max(0, Math.trunc(Number(option('update_hour'))) || 0))} * * *`);
schedule
  .call('files', 'Sprawdzanie plików aplikacji', async () => tellFiles(await watchFiles()))
  .nightly(110)
  .whenFrozen();
schedule.call('access', 'Usuwanie wygasłych sesji i linków', async () => (await pruneAccess()) + (await pruneSignups())).hourlyAt(20);
schedule.call('mail', 'Ponawianie nieudanych wiadomości', retryMail).everyMinutes(5).whenFrozen();
schedule.call('mail-log', 'Porządkowanie dziennika poczty', pruneMail).nightly(25);
schedule.call('spam', 'Usuwanie starego spamu', pruneSpam).nightly(30);
schedule.call('parts', 'Usuwanie porzuconych części plików', () => pruneParts() + dropPieces()).nightly(85);
schedule.call('news-daily', 'Podsumowanie dnia dla osób z panelu', () => sendDaily(sendMail)).dailyAt('07:00');
schedule.call('news-prune', 'Porządki w powiadomieniach', pruneNews).nightly(89);
schedule
  .call('update-guard', 'Pilnowanie strony po aktualizacji', () => guardUpdate())
  .everyMinutes(5)
  .when(() => !!option('update_watch', null));
schedule.call('api-repeats', 'Porządki w powtórzonych zapytaniach', pruneRepeats).nightly(91);
schedule.call('pulse', 'Porządki w pomiarach', prunePulse).nightly(90);
schedule.call('option-log', 'Porządki w historii ustawień', pruneOptionLog).nightly(88);
schedule
  .call('deploy', 'Zmiany z repozytorium', () => deployToTest())
  .hourlyAt(25)
  .when(() => !!deploySettings()?.on);
schedule.call('moments-old', 'Porządki w historii treści', pruneMoments).nightly(87);
schedule.call('shield', 'Porządki w blokadach', pruneBlocks).nightly(86);
schedule.call('plugin-use', 'Notowanie, które wtyczki pracują', () => keepUses()).hourlyAt(45);
schedule
  .call('media-store', 'Wysyłanie nowych plików do magazynu', async () => {
    await sendFiles(Date.now() + 40_000);
  })
  .everyMinute();
schedule.call('media-free', 'Zwalnianie miejsca po plikach z magazynu', () => freeFiles()).nightly(95);
schedule.call('trash', 'Opróżnianie kosza', pruneTrash).nightly(35);
schedule.call('drafts', 'Usuwanie porzuconych kopii roboczych', pruneEditing).nightly(50);
schedule.call('revisions', 'Usuwanie starych wersji treści', pruneRevisions).nightly(70);
schedule
  .call('contacts', 'Usuwanie adresów z dawnych komentarzy', async () => {
    await pruneErased(listBackups().at(-1)?.created);
    return pruneContacts();
  })
  .nightly(75);
schedule.call('ai-usage', 'Porządkowanie dziennika tłumaczeń', pruneUsage).monthlyOn(1, '03:45');
schedule.call('vitals', 'Usuwanie starych pomiarów szybkości', pruneVitals).nightly(15);
schedule.call('missing', 'Usuwanie starych wpisów o brakujących stronach', pruneMissing).nightly(40);
schedule.call('links', 'Sprawdzanie odnośników między treściami', reindexLinks).nightly(100);
schedule
  .call('outer-links', 'Sprawdzanie odnośników do innych stron', () => checkOuter())
  .nightly(110)
  .when(() => !!seoSettings().outer_links);
schedule.call('seo', 'Ocena treści bez wyniku SEO', rateMissing).hourlyAt(35);

/** Long jobs of the site, started from the panel. */
handleJob('media-store', async ({ until, report }) => ((await sendFiles(until, report)) ? MORE : t('Wszystkie pliki są w magazynie.')));
handleJob('media-return', async ({ until, report }) => ((await returnFiles(until, report)) ? MORE : t('Wszystkie pliki są na serwerze.')));
handleJob('pictures', async ({ state, until, report }) =>
  (await prepareAll(state, until, report)) ? t('Obrazy gotowe: {count}.', { count: state.done }) : MORE,
);
handleJob('slim', async ({ state, until, report }) =>
  (await slimAll(state, until, report))
    ? t('Lżejsze obrazy: {count}. Oszczędność: {value} MB.', {
        count: (await originalsWeight()).files,
        value: (state.saved / 1048576).toFixed(1),
      })
    : MORE,
);
handleJob('translate', async ({ data, state, until, report }) => {
  const user = await findUser(Number(data.user) || null);
  if (!user) throw new JobStop('Konto, które zleciło tę pracę, już nie istnieje.');
  state.at ??= 0;
  state.wrong ??= 0;
  for (; state.at < data.ids.length; state.at++) {
    if (Date.now() > until) return MORE;
    const post = await findPost(data.ids[state.at]);
    try {
      if (!post || !canEdit(user, post)) throw new Error('Nie masz uprawnień do tej operacji.');
      if (!(await translationOf(post, data.code))) await translateEntry(post, data.code, user);
      else {
        const { segments } = await pairOf(post, data.code);
        const fresh = await proposeSegments(post, data.code, user);
        if (fresh.size)
          await saveVersion(
            post,
            data.code,
            new Map([...segments.filter((item) => item.state !== 'new').map((item) => [item.source, item.target] as const), ...fresh]),
            user,
          );
      }
    } catch (error) {
      state.wrong++;
      state.last = (error as Error).message;
      if (/limit|klucz/i.test(state.last)) throw new JobStop(state.last);
    }
    await report(state.at + 1, data.ids.length);
  }
  return `${t('Przetłumaczone treści: {count}.', { count: data.ids.length - state.wrong })}${state.wrong ? ` ${t('Nieudane: {count}. Ostatni powód: {reason}', { count: state.wrong, reason: t(state.last) })}` : ''}`;
});
handleJob('access', async ({ state, until, report }) =>
  (await scanAccess(state, until, report)) ? t('Sprawdzone strony: {count}.', { count: state.pages }) : MORE,
);
handleJob(
  'edge',
  async ({ data }) => {
    const count = await clearCopies(Array.isArray(data.paths) ? data.paths : null, Array.isArray(data.marks) ? data.marks : null);
    return t('Wysłane prośby: {count}.', { count });
  },
  'site',
  true,
);
handleJob('update-trial', async ({ data, report }) => {
  const { error } = await tryUpdate(data.version, report);
  return error || t('Wynik jest na ekranie Aktualizacje.');
});
