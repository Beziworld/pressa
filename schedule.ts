import { pruneActivity } from '@/core/activity';
import { publishDue } from '@/core/posts';
import { schedule } from '@/core/schedule';
import { dailyUpdate } from '@/core/updates';
import { pruneAccess } from '@/core/users';

/**
 * Every periodic task of the site. Plugins add theirs with `api.schedule()`.
 *
 * Frequencies: everyMinute, everyMinutes(5), hourly, hourlyAt(15), daily, dailyAt('03:00'),
 * weeklyOn(1, '08:00'), monthlyOn(1, '06:00') and cron('0 6 * * 1-5').
 */
schedule.call('publish', 'Publikacja zaplanowanych treści', publishDue).everyMinute();
schedule.call('activity', 'Porządkowanie dziennika zdarzeń', pruneActivity).dailyAt('03:10');
schedule.call('updates', 'Sprawdzanie aktualizacji', dailyUpdate).dailyAt('04:20');
schedule.call('access', 'Usuwanie wygasłych sesji i linków', pruneAccess).hourlyAt(20);
