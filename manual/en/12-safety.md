# Security, backups and updates

## Backups

The Backups plugin is on from the start and saves the database and files every night. Once a week it checks that a backup can be restored.

There is one thing you need to do: have backups sent outside the server. A backup on the same disk is lost along with it. Write the backup password down somewhere else, because nobody can open the backups without it.

You can restore the whole site or just a single entry, file or setting.

## Updates

There are two kinds of [updates](/admin/updates). Fixes resolve errors and can be installed automatically. A new version changes how things work, so the decision is always yours. We make a backup before every change, and if the new version does not work, the previous one is restored.

## Test copy

Try out a major change on a [test copy](/admin/copy). It is a second, hidden version of the site. When everything works, you transfer the changes to the site, and any orders and submissions received in the meantime are kept.

## Protection

[Protection](/admin/shield) blocks addresses that look for vulnerabilities. Turn a new rule on in trial mode first.

## Who changed what

The [Settings history](/admin/changes) shows changes from the last year. You can undo any of them with one button.
