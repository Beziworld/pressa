# When something does not work

## The site does not work after an update

When a new version does not start, the previous one returns by itself. When it starts but works badly, open [Updates](/admin/updates) and choose the way back to the previous version. When the panel does not open, switch on the emergency mode with the variable `PRESSA_SAFE=1`: plugins stop and content stays.

## I cannot sign in

- A forgotten password: use the link on the sign-in screen.
- Too many attempts: wait a quarter of an hour.
- A lost phone with codes: use a backup code or ask an administrator to switch 2FA off on your account.
- A blocked address: the page with the block has a button that sends an unblocking link to the administrator.
- Nobody can get in: run `npm run pressa user:password <login>` on the server.

## Content is gone

Look into the trash on the list of content, then into the history of versions, and at last into Backups: you can bring back a single entry and leave the rest alone.

## Somebody has broken in

1. Change the passwords of all administrators. This signs them out everywhere.
2. Delete API keys you do not know in [Security](/admin/security).
3. Look for strange accounts in [Users](/admin/users) and strange actions in the [activity log](/admin/activity).
4. Restore a backup from before the break-in and install updates.
5. Change the passwords of the hosting, mail and payment operators.
6. If data of customers got out, you usually have 72 hours to report it to the authority. Speak with a lawyer.

## Mail does not arrive

Open [Email](/admin/mail). A message with an error in the log means wrong details of the mailbox. One that was sent but cannot be seen has usually gone to spam: check the domain on the same screen.

## The disk is full

Delete old backups and empty the trash of the library. [Tools](/admin/tools) show what takes up space.

## A customer has paid and there is no order

Wait 10 minutes and open the order. If it still waits, compare the payment in the panel of the operator and mark the order as paid by hand.

## The site is slow

Open [Speed](/admin/speed) and begin at the top of the list.

## Whom to tell about an error

Write down the number of the error and what you were doing just before it. Details can be copied from the [Fault log](/admin/faults). They hold no passwords and no data of customers.
