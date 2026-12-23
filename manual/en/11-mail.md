# Email and notifications

## Making sure your messages arrive

1. Turn on the SMTP email plugin and enter the mailbox details from your provider.
2. Send a test message on the [Email](/admin/mail) screen.
3. Check the domain on the same screen: the SPF, DKIM and DMARC records tell other servers that the message really comes from you.

Every message sent is recorded in the email log. If the mail server is unavailable, we try again.

## What you receive

The [Notifications](/admin/news) screen shows everything the site has to tell you. For each type, choose: immediately by email, once a day in a single email, or only in the panel. You turn on phone notifications in your profile.

## Sending to other systems

The [Outbox](/admin/outbox) shows what has been sent to other programs and what is still waiting. "Gave up" usually means an incorrect key.
