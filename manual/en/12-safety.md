# Security, backups and updates

## Backups

The Backups plugin is on from the start and saves the database and files every night. Once a week it checks that a backup can be restored.

There is one thing you need to do: have backups sent outside the server. A backup on the same disk is lost along with it. Write the backup password down somewhere else, because nobody can open the backups without it.

Backups can go to two places at once, including a drive over WebDAV. The database alone can be saved as often as every hour. We write to you when something is wrong with a backup.

You can restore the whole site or just a single entry, file or setting.

## Updates

There are two kinds of [updates](/admin/updates). Fixes resolve errors and can be installed automatically. A new version changes how things work, so the decision is always yours. We make a backup before every change, and if the new version does not work, the previous one is restored.

## Test copy

Try out a major change on a [test copy](/admin/copy). It is a second, hidden version of the site. When everything works, you transfer the changes to the site, and any orders and submissions received in the meantime are kept.

## Protection

[Protection](/admin/shield) blocks addresses that look for vulnerabilities. Turn a new rule on in trial mode first. If somebody got their password wrong too many times, unblock them on the screen of the Sign-in protection plugin.

## Freeze changes

In [Tools](/admin/tools) you can put all changes on the site and in the panel on hold, for example during a move. The site works, but nobody can save anything: forms, comments and orders are not accepted. Scheduled publications wait. Give a reason and an end, and everybody who tries to save something will see them. Signing in, backups and exports keep working.

## Who changed what

The [Settings history](/admin/changes) shows changes from the last year. You can undo any of them with one button.
