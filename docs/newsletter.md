# Newsletter

A letter is an entry of the type "Letters", written in the same editor as posts. On the screen "Newsletter" you see how mail programs show it, send a trial and plan the sending. The letter is made at that moment, so later changes of the entry do not touch what people get.

Write `{name|reader}` (or `{imię|czytelniku}`) to use the first name, with a word for people who have not given one.

## For whom

Choose the lists, and then narrow them if you wish:

- by reading: people who opened, clicked or opened nothing in the given days. Only those who agreed to be counted by name are known this way;
- by the time on the list;
- by orders in the shop: who bought, who did not, a chosen product, at least a given amount;
- by the language of the person. A letter that has translations can go to everyone in their own language.

**Policz osoby** says how many people that is before anything is sent.

## Letters sent by themselves

A letter can go some days after somebody joins the list, orders, completes an order, books, creates an account or sends a chosen form. It goes only to people who are on the chosen lists, once for each person or every time. A summary of new posts goes to the lists you choose.

A file promised for joining is shown after the address is confirmed and comes in a separate letter.

## Joining and leaving

Nobody gets a letter before confirming the address. The words of the consent are kept with each person, with the date. A form gives the same answer for every address, so nobody can check who is on the list.

Leaving works at once and from the oldest letter, because the link never runs out. It also works with the button that Gmail, Outlook and Apple Mail show above a letter. Programs that check links in letters open them without anybody's will, so the change needs a form that the browser sends by itself.

People who have left come back only by themselves. No import and no person in the panel can sign them up again.

## Sending

Letters go through the service of the SMTP plugin, evenly through the hour, up to the limit from the settings. Each letter is taken before it goes, so nobody gets it twice. When the server stops in the middle, the rest goes after the restart; the one letter that was being sent is not repeated.

An address that does not exist is taken off at the first refusal. Full boxes and similar faults need three in a row. The screen of a person shows the reason, and **Adres znowu działa** brings such an address back. When more letters come back than the settings allow (5%), or three people in a thousand report spam, the sending stops and you get a message.

Many services report bounces later. Paste the address from the screen "Newsletter subscribers" as a webhook in Brevo, Mailgun, Postmark, Resend, SendGrid, Mailjet or Amazon SES. For Amazon the address of the confirmation appears in the server log.

## Counting

Opens and clicks are counted as sums, without names and without cookies. A reader may agree in the settings to be counted by name; then letters can also go at the hour at which this person reads. Taking the consent back removes what was counted.

Links to this site can carry the name of the campaign (`utm_source`, `utm_medium`, `utm_campaign`), so the statistics show who came from which letter.

## Two subjects

With a second subject, a part of the readers gets each of them. After the hours you set, the rest gets the better one. Opens decide, and clicks when opens are close.
