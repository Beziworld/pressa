# Newsletter

A letter is an entry of the type "Letters", written in the same editor as posts. On the screen "Newsletter" you see how mail programs show it, send a trial and plan the sending. The letter is made at that moment, so later changes of the entry do not touch what people get.

Write `{name|reader}` (or `{imię|czytelniku}`) to use the first name, with a word for people who have not given one.

## Joining and leaving

Nobody gets a letter before confirming the address. The words of the consent are kept with each person, with the date. A form gives the same answer for every address, so nobody can check who is on the list.

Leaving works at once and from the oldest letter, because the link never runs out. It also works with the button that Gmail, Outlook and Apple Mail show above a letter. Programs that check links in letters open them without anybody's will, so the change needs a form that the browser sends by itself.

People who have left come back only by themselves. No import and no person in the panel can sign them up again.

## Sending

Letters go through the service of the SMTP plugin, evenly through the hour, up to the limit from the settings. Each letter is taken before it goes, so nobody gets it twice. When the server stops in the middle, the rest goes after the restart; the one letter that was being sent is not repeated.

An address that does not exist is taken off at the first refusal. Full boxes and similar faults need three in a row. When more letters come back than the settings allow (5%), or three people in a thousand report spam, the sending stops and you get a message.

Many services report bounces later. Paste the address from the screen "Newsletter subscribers" as a webhook in Brevo, Mailgun, Postmark, Resend, SendGrid, Mailjet or Amazon SES. For Amazon the address of the confirmation appears in the server log.

## Counting

Opens and clicks are counted as sums, without names and without cookies. A reader may agree in the settings to be counted by name; then letters can also go at the hour at which this person reads. Taking the consent back removes what was counted.

## Two subjects

With a second subject, a part of the readers gets each of them. After the hours you set, the rest gets the better one. Opens decide, and clicks when opens are close.
