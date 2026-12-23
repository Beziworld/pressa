# When something does not work

## The site does not work after an update

If a new version does not start, the previous one is restored automatically. If it starts but does not work properly, open [Updates](/admin/updates) and go back to the previous version. If the panel does not open, turn on safe mode with the variable `PRESSA_SAFE=1`: plugins stop, and your content stays.

## I cannot sign in

- Forgotten password: use the link on the sign-in screen.
- Too many attempts: wait 15 minutes.
- Lost phone with codes: use a backup code or ask an administrator to turn off 2FA for your account.
- Blocked address: the block page has a button that sends an unblocking link to the administrator.
- Nobody can sign in: run `npm run pressa user:password <login>` on the server.

## My content is gone

Look in the trash on the content list, then in the version history, and finally in Backups: you can restore a single entry and leave the rest unchanged.

## Someone has broken in

1. Change the passwords of all administrators. This signs them out everywhere.
2. Delete any API keys you do not recognise in [Security](/admin/security).
3. Look for unfamiliar accounts in [Users](/admin/users) and unfamiliar actions in the [activity log](/admin/activity).
4. Restore a backup from before the break-in and install updates.
5. Change the passwords for your hosting, email and payment providers.
6. If customer data was leaked, you usually have 72 hours to report it to the supervisory authority. Consult a lawyer.

## Email does not arrive

Open [Email](/admin/mail). A message with an error in the log means that the mailbox details are incorrect. A message that was sent but did not arrive has usually gone to spam: check the domain on the same screen.

## The disk is full

Delete old backups and empty the library trash. The [Tools](/admin/tools) screen shows what is taking up space.

## A customer has paid but there is no order

Wait 10 minutes and open the order. If it is still waiting, compare the payment in the payment provider’s dashboard and mark the order as paid manually.

## The site is slow

Open [Speed](/admin/speed) and start at the top of the list.

## Reporting an error

Write down the error number and what you were doing just before it occurred. You can copy the details from the [Error log](/admin/faults). They contain no passwords or customer data.
