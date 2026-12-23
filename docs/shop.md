# Shop: connections with other systems

The shop works on its own. Everything below is optional and needs an account with somebody else. You enter keys in the settings of the plugin, and they are stored encrypted. In a test copy of a site these connections rest.

## Payments

| Operator | What to enter | Notes |
| --- | --- | --- |
| Przelewy24 | merchant ID, CRC key, key to reports | add the address of your server in the panel of Przelewy24 |
| PayU | POS ID, second key, client ID and secret | |
| Stripe | secret key, secret of the webhook | the webhook goes to `/pressa/shop/notify?by=stripe` |

**Instalments and deferred payment** come from PayU and Przelewy24. Turn them on there first, then switch on "Show instalments and paying later" in the settings of the shop. A way of paying is shown only for amounts it takes. Klarna in Stripe appears on the page of Stripe.

**Recurring deliveries** are turned on for each product. With Stripe the next payments are taken with the card of the first one. With other ways of paying the customer gets a message with a link to pay. Two unpaid deliveries in a row pause the subscription.

**Payouts** of Stripe and Przelewy24 are compared with orders every morning. Przelewy24 opens its reports through the API after you ask your account manager. PayU has no such reports for shops, so load a statement in CSV on the Payouts screen.

## Accounting and warehouse

These come with the plugin "Shop: accounting and warehouse".

- **Fakturownia**: account name and API code. Invoices and corrections go there with the same numbers.
- **wFirma**: access key, secret key and app key. wFirma gives its own numbers and keeps the number of the shop as the external one. Invoices with rates of other countries (OSS) have to be added there by hand.
- **Subiekt, Rewizor, Rachmistrz**: a file in the EDI++ format (EPP 1.05), downloaded from the panel.
- **BaseLinker**: API token. Orders to be packed go there, parcel numbers come back, and stock is counted in one of the two places. Products are matched by SKU.

Send invoices to KSeF from one place only, the shop or the accounting program. Otherwise the same sale is reported twice.

## Allegro and Amazon

These come with the plugin "Shop: Allegro and Amazon". Offers are made on the marketplace and matched with products by code: the signature on Allegro, the SKU on Amazon.

- Orders come to the shop every minute from Allegro and every five minutes from Amazon. They take pieces from the same stock.
- When the stock changes, offers are told. "Keep pieces in the shop" leaves a reserve, because two people can buy the last piece in two places within the same minute.
- An order sold there is always taken in. When pieces are missing, the order says how many.
- After sending, the marketplace gets the number of the parcel. It writes to the customer itself, so the shop sends no messages about these orders.

**Allegro**: create an application at apps.developer.allegro.pl, of the kind that works without a browser, enter its ID and secret, and confirm the connection on the screen "Allegro and Amazon".

**Amazon**: you need a professional account and a private application in Seller Central. Addresses of buyers are visible only to applications with the role for shipping orders.

## Moving a test copy to the live site

Restoring a backup made in a test copy on the live site brings content, looks and products. Orders, payments, invoices, accounts, comments, stock and settings of the shop stay as they are on the live site.
