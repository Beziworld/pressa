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
schedule.call('trash', 'Opróżnianie kosza', pruneTrash).dailyAt('03:35');
schedule.call('drafts', 'Usuwanie porzuconych kopii roboczych', pruneEditing).dailyAt('03:50');
schedule.call('revisions', 'Usuwanie starych wersji treści', pruneRevisions).dailyAt('04:10');
schedule.call('contacts', 'Usuwanie adresów z dawnych komentarzy', pruneContacts).dailyAt('04:15');
schedule.call('ai-usage', 'Porządkowanie dziennika tłumaczeń', pruneUsage).monthlyOn(1, '03:45');
schedule.call('vitals', 'Usuwanie starych pomiarów szybkości', pruneVitals).dailyAt('03:15');
schedule.call('missing', 'Usuwanie starych wpisów o brakujących stronach', pruneMissing).dailyAt('03:40');
schedule.call('links', 'Sprawdzanie odnośników między treściami', reindexLinks).dailyAt('04:40');
schedule.call('seo', 'Ocena treści bez wyniku SEO', rateMissing).hourlyAt(35);
