import { prunePasses } from '@/core/guest';
import { pruneVoters } from '@/core/polls';
import { pruneUndo } from '@/core/undo';
import { readDue } from '@/core/sources';
import { seekFacts } from '@/core/facts';
import { pruneEvents } from '@/core/events';
import { bringTranslations } from '@/core/catalog';
import { installed } from '@/core/packages';
import { reportAddresses, sendClientReport } from '@/core/client-report';
import { pruneActivity } from '@/core/activity';
import { pruneEditing } from '@/core/editing';
import { applyPlans } from '@/core/planned';
import { publishChecked } from '@/core/checklist';
import { withdrawDue } from '@/core/confirm';
import { pruneJobs, runJobs } from '@/core/queue';
import { pruneUsage } from '@/core/ai';
import { pruneMail, retryMail } from '@/core/mail';
import { pruneMissing } from '@/core/redirects';
import { tellFiles, watchFiles } from '@/core/integrity';
import { option } from '@/core/options';
import { schedule } from '@/core/schedule';
import { rateMissing } from '@/core/seo';
import { pruneSearches, updateIndex } from '@/core/search';
import { reindexLinks } from '@/core/seo/links';
import { pruneSpam } from '@/core/spam';
import { pruneParts } from '@/core/upload-parts';
import { keepUses } from '@/core/plugin-use';
import { freeFiles, returnFiles, sendFiles } from '@/core/file-store';
import { handleJob, MORE } from '@/core/queue';
import { tryUpdate } from '@/core/updates';
import { t } from '@/core/i18n';
import { pruneTrash } from '@/core/trash';
import { dailyUpdate } from '@/core/updates';
import { pruneAccess } from '@/core/users';
import { pruneContacts, pruneRevisions } from '@/core/privacy';
import { pruneVitals } from '@/core/vitals';

/**
 * Every periodic task of the site. Plugins add theirs with `api.schedule()`.
 *
 * Frequencies: everyMinute, everyMinutes(5), hourly, hourlyAt(15), daily, dailyAt('03:00'),
 * weeklyOn(1, '08:00'), monthlyOn(1, '06:00') and cron('0 6 * * 1-5').
 */
schedule.call('publish', 'Publikacja zaplanowanych treści', publishChecked).everyMinute();
schedule.call('planned', 'Wprowadzanie zaplanowanych zmian', applyPlans).everyMinute();
schedule.call('withdraw', 'Wycofywanie treści po terminie', withdrawDue).everyMinute();
schedule.call('jobs', 'Długie prace z kolejki', () => runJobs()).everyMinute();
schedule.call('client-report', 'Raport dla właściciela strony', sendClientReport).monthlyOn(2, '07:30').when(() => reportAddresses().length > 0);
schedule.call('facts', 'Porządkowanie pól do filtrowania', seekFacts).everyMinutes(5);
schedule.call('guests', 'Zamykanie linków do oglądania panelu', prunePasses).hourly();
schedule.call('voters', 'Zapominanie, kto głosował w ankietach', pruneVoters).dailyAt('04:40');
schedule.call('undo', 'Usuwanie starych kroków do cofnięcia', pruneUndo).dailyAt('04:45');
schedule.call('sources', 'Dane z innych programów', readDue).everyMinutes(10);
schedule.call('api-events', 'Usuwanie starych zdarzeń API', pruneEvents).dailyAt('04:50');
schedule.call('plugin-texts', 'Tłumaczenia wtyczek z katalogu', bringTranslations).dailyAt('04:55').when(() => Object.keys(installed()).length > 0);
schedule.call('jobs-log', 'Usuwanie zakończonych prac z listy', pruneJobs).dailyAt('04:20');
schedule.call('search', 'Uzupełnianie indeksu wyszukiwarki', () => updateIndex()).everyMinute();
schedule.call('searches', 'Usuwanie starych wyszukiwań', pruneSearches).dailyAt('03:55');
schedule.call('activity', 'Porządkowanie dziennika zdarzeń', pruneActivity).dailyAt('03:10');
schedule.call('updates', 'Sprawdzanie aktualizacji', dailyUpdate).follow(() => `20 ${Math.min(23, Math.max(0, Math.trunc(Number(option('update_hour'))) || 0))} * * *`);
schedule.call('files', 'Sprawdzanie plików aplikacji', async () => tellFiles(await watchFiles())).dailyAt('04:50');
schedule.call('access', 'Usuwanie wygasłych sesji i linków', pruneAccess).hourlyAt(20);
schedule.call('mail', 'Ponawianie nieudanych wiadomości', retryMail).everyMinutes(5);
schedule.call('mail-log', 'Porządkowanie dziennika poczty', pruneMail).dailyAt('03:25');
schedule.call('spam', 'Usuwanie starego spamu', pruneSpam).dailyAt('03:30');
schedule.call('parts', 'Usuwanie porzuconych części plików', pruneParts).dailyAt('04:25');
schedule.call('plugin-use', 'Notowanie, które wtyczki pracują', () => keepUses()).hourlyAt(45);
schedule.call('media-store', 'Wysyłanie nowych plików do magazynu', async () => { await sendFiles(Date.now() + 40_000); }).everyMinute();
schedule.call('media-free', 'Zwalnianie miejsca po plikach z magazynu', () => freeFiles()).dailyAt('04:35');
schedule.call('trash', 'Opróżnianie kosza', pruneTrash).dailyAt('03:35');
schedule.call('drafts', 'Usuwanie porzuconych kopii roboczych', pruneEditing).dailyAt('03:50');
schedule.call('revisions', 'Usuwanie starych wersji treści', pruneRevisions).dailyAt('04:10');
schedule.call('contacts', 'Usuwanie adresów z dawnych komentarzy', pruneContacts).dailyAt('04:15');
schedule.call('ai-usage', 'Porządkowanie dziennika tłumaczeń', pruneUsage).monthlyOn(1, '03:45');
schedule.call('vitals', 'Usuwanie starych pomiarów szybkości', pruneVitals).dailyAt('03:15');
schedule.call('missing', 'Usuwanie starych wpisów o brakujących stronach', pruneMissing).dailyAt('03:40');
schedule.call('links', 'Sprawdzanie odnośników między treściami', reindexLinks).dailyAt('04:40');
schedule.call('seo', 'Ocena treści bez wyniku SEO', rateMissing).hourlyAt(35);

/** Long jobs of the site, started from the panel. */
handleJob('media-store', async ({ until, report }) => ((await sendFiles(until, report)) ? MORE : t('Wszystkie pliki są w magazynie.')));
handleJob('media-return', async ({ until, report }) => ((await returnFiles(until, report)) ? MORE : t('Wszystkie pliki są na serwerze.')));
handleJob('update-trial', async ({ data, report }) => { const { error } = await tryUpdate(data.version, report); return error || t('Wynik jest na ekranie Aktualizacje.'); });
