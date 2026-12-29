# Email and notifications

## Making sure your messages arrive

1. Turn on the SMTP email plugin and enter the mailbox details from your provider.
2. Send a test message on the [Email](/admin/mail) screen.
3. Check the domain on the same screen: the SPF, DKIM and DMARC records tell other servers that the message really comes from you.

Every message sent is recorded in the email log. If the mail server is unavailable, we try again. You can also add a spare service that takes over sending.

You can change the words of every message on the [Translations](/admin/translations) screen. Type a few words of the message into the search, find its text and enter your own. Leave the parts in curly brackets, for example {number}: they are replaced with data.

## What you receive

The [Notifications](/admin/news) screen shows everything the site has to tell you. For each type, choose: immediately by email, once a day in a single email, or only in the panel. You turn on phone notifications in your profile.

## Sending to other systems

The [Outbox](/admin/outbox) shows what has been sent to other programs and what is still waiting. "Gave up" usually means an incorrect key.

Messengers, webhooks and the CRM have a test button. In each you choose what it should hear about, for example only orders from 500 zł. The “Alarm” event tells about a service outage, a problem with a backup and a fall in visits.
