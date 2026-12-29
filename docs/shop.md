# Shop: orders, stock and connections with other systems

The shop works on its own. Connections with other companies are optional and need an account with them. You enter keys in the settings of the plugin, and they are stored encrypted. In a test copy of a site these connections rest.

## Orders

- **An order from the phone or from the counter.** Press **New order** on the list. Choose products with prices of the shop or type a line of your own, set a discount, a delivery and a payment. Pieces leave the stock in the same way as after an order on the site.
- **Correcting an order.** Until it is sent you can change products, amounts, prices, the address and the delivery. The stock follows, and the order says how much is to be paid more or given back. An order paid for through an operator at this moment, one with a parcel already announced for the old sum, and one that comes from Allegro or Amazon are refused, each with the reason.
- **Finding.** The search looks at the number, the name, the company, the e-mail, the tax ID, the phone and the number of a parcel. Together with the status and the days it decides what goes to the sheet: a row for each order or for each thing sold.
- **Many at once.** Tick orders and change their status, announce their parcels or print the labels on one file. Each customer gets the usual message.
- **Buying again.** On the page of an order the customer puts the same things in the basket with one button, at the prices of today. The basket says what is no longer sold.
- **Free delivery.** When a delivery is free from some sum, the basket shows how much is missing.
- **A transfer that has not come.** Two days before the order is cancelled the customer gets one reminder with the details of the transfer. The settings change the number of days; zero turns it off.
- **Complaints.** Customers add photographs to a complaint. They are seen only by the customer and by the people who work with orders.

## Products, prices and stock

- **Variants from properties.** Enter properties, such as size and colour, and turn on adding the missing variants. Every combination is made when you save, with a code that begins as you say. Variants that are already there keep their prices and stock.
- **Quantity prices.** A product may cost less from a number of pieces. The table stands on its page, and the basket counts the right price by itself.
- **Stock and price lists from CSV.** The screen **Stock and price lists from CSV** gives a sheet and reads it back. You see every change and every wrong row before anything is saved. Products are found by SKU or EAN, so a file of a wholesaler works too. The sheet has these columns:

| File | Columns | Good to know |
| --- | --- | --- |
| Stock | SKU or EAN, stock or new stock | an empty field is left out, a dash means pieces that nobody counts |
| Price lists | SKU or EAN, group, from how many pieces, gross price | an empty group means everybody, an empty price removes that price |

- **Stocktaking.** The shop stays open while you count. Scan codes or type numbers. On closing, only the difference between the shelf and what should have been on it is corrected, so pieces sold in the meantime are not lost. A report can be downloaded.
- **Changing many prices** can be taken back on the same screen, except for prices that somebody has corrected later.
- **Speed.** Lists of products and files for price comparisons read everything they need in a few questions to the database, whatever the number of products on the page.

## Payments

| Operator | What to enter | Notes |
| --- | --- | --- |
| Przelewy24 | merchant ID, CRC key, key to reports | add the address of your server in the panel of Przelewy24 |
| PayU | POS ID, second key, client ID and secret | |
| Tpay | client ID and secret of Open API, security code | the test environment has its own keys |
| Stripe | secret key, secret of the webhook | the webhook goes to `/pressa/shop/notify?by=stripe` |

**Refunds** through Tpay have no name of ours there, so a refund whose answer got lost is looked for on the list of Tpay before another one is made. How it ended is asked every ten minutes.

**Instalments and deferred payment** come from PayU and Przelewy24. Turn them on there first, then switch on "Show instalments and paying later" in the settings of the shop. A way of paying is shown only for amounts it takes. Klarna in Stripe appears on the page of Stripe.

**Recurring deliveries** are turned on for each product. With Stripe the next payments are taken with the card of the first one. With other ways of paying the customer gets a message with a link to pay. Two unpaid deliveries in a row pause the subscription. In their account customers change the address, how often the delivery comes and the card, leave one delivery out, or stop.

**Gift cards** can be sent to somebody else on a chosen day. Anybody who has a card checks its balance with the code.

**Payouts** of Stripe and Przelewy24 are compared with orders every morning. Przelewy24 opens its reports through the API after you ask your account manager. PayU has no such reports for shops, so load a statement in CSV on the Payouts screen.

## Promotions

A promotion may cover one category, chosen products or both. A code may have a limit for everybody and a limit for one customer. A customer is recognised by the e-mail address and, when logged in, by the account. A cancelled order gives the use back. The limit for one customer is checked when the order is placed, because only then the address is known.

## Parcels and pickup points

The shop makes labels, asks the carrier where a parcel is and finishes the order when everything has arrived. You are told when a parcel is on its way back.

| Carrier | Parcels to other countries of the Union | Pickup points |
| --- | --- | --- |
| InPost | no | yes |
| DPD | yes | yes; the list needs a key that you get from your DPD manager |
| DHL24 | yes | yes |
| ORLEN Paczka | no | yes |
| Poczta Polska | no | yes |

A parcel abroad cannot be paid for on delivery. An order for a country that a carrier does not serve says so before anything is sent to the carrier.

## Invoices

Invoices, corrections and proformas are made for an order or, for a sale outside the shop, without one. A document without an order does not change the stock. A proforma is not an invoice: when the money comes, issue the invoice to it.

**KSeF.** When KSeF does not answer, an invoice can still reach the customer at once with both QR codes that the law asks for. This needs a second certificate of the kind Offline, entered in the settings next to the first one. Without it the customer waits until KSeF gives the number.

## Legal guarantee and the durability label

Since 27 September 2026 shops in the Union show consumers a notice on the legal guarantee of conformity before they buy goods. Its wording and look are set by Implementing Regulation (EU) 2025/1960 and may not be changed. The shop shows the original in Polish, English and German; other languages get the English one. It stands on the page of a product (closed) and in the checkout (open), only for goods that are shipped. You can turn it off in the settings when you sell only to companies.

The GARAN label is for a guarantee of the **producer** that costs nothing more, covers the whole product and lasts longer than two years. Enter the number of years in the product. The producer and the model come from the brand and the SKU, or from fields of their own. Without them the label is not shown.

## Accounting and warehouse

These come with the plugin "Shop: accounting and warehouse".

- **Fakturownia**: account name and API code. Invoices and corrections go there with the same numbers.
- **wFirma**: access key, secret key and app key. wFirma gives its own numbers and keeps the number of the shop as the external one. It gets the real way of payment. Invoices with rates of other countries (OSS) have to be added there by hand.
- **Subiekt, Rewizor, Rachmistrz**: a file in the EDI++ format (EPP 1.05), downloaded from the panel.
- **BaseLinker**: API token. Orders to be packed go there, parcel numbers come back, and stock is counted in one of the two places. Products are matched by SKU. Weights and EAN codes go with the order, and an order cancelled in the shop gets the status you choose on the screen **Accounting and warehouse**. The source that orders come from in BaseLinker is chosen in the same place.

Send invoices to KSeF from one place only, the shop or the accounting program. Otherwise the same sale is reported twice.

## Allegro and Amazon

These come with the plugin "Shop: Allegro and Amazon". Offers are made on the marketplace and matched with products by code: the signature on Allegro, the SKU on Amazon. An offer without a matching code can be linked with a product by hand, on the list of offers.

- Orders come to the shop every minute from Allegro and every five minutes from Amazon. They take pieces from the same stock.
- When the stock changes, offers are told. "Keep pieces in the shop" leaves a reserve, because two people can buy the last piece in two places within the same minute.
- An order sold there is always taken in. When pieces are missing, the order says how many.
- After sending, the marketplace gets the number of the parcel. It writes to the customer itself, so the shop sends no messages about these orders.

**Allegro**: create an application at apps.developer.allegro.pl, of the kind that works without a browser, enter its ID and secret, and confirm the connection on the screen "Allegro and Amazon". When Allegro ends the connection, you get an e-mail, because until you connect again no orders come. Returns made there appear among returns of the shop, where you accept or refuse them and give the money back through Allegro. Invoices of the shop are added to the orders on Allegro.

**Amazon**: you need a professional account and a private application in Seller Central. Addresses of buyers are visible only to applications with the role for shipping orders.

## Moving from another shop

The plugin **Shop transfer** (`import-shop`) takes over a shop from WooCommerce, PrestaShop or Shopify: products with pictures and variants, categories with descriptions, customers, orders, reviews and discount codes. Old addresses lead to the new ones, and nobody gets a message.

1. The first run is a trial. It saves nothing and shows how much would come, the first products and what needs a look.
2. When it looks right, press the button under the result.
3. Run it again at any time. What is already here is left out. With **Update prices and stock** the prices, promotions and pieces become the same as in the old shop; your descriptions and pictures stay.

| Shop | What to give | Reviews | Discount codes |
| --- | --- | --- | --- |
| WooCommerce | address, key and secret with the right to read | through the API | through the API |
| PrestaShop | address and a key with the right to read | a CSV file | through the API |
| Shopify | CSV files with products, customers, orders, discounts and reviews | a CSV file of an app with reviews | a CSV file |

A CSV file with reviews needs a rating, a text and one way to find the product. Names of columns that are understood:

| Meaning | Columns |
| --- | --- |
| rating | `rating`, `grade`, `stars` |
| text | `body`, `review`, `content`, `text` |
| product | `product_id`, `id_product`, `product_handle`, `product_url`, `sku` |
| author and date | `reviewer_name`, `customer_name`, `author`; `created_at`, `review_date`, `date_add` |
| other | `reviewer_email`, `reply`, `status`, `picture_urls` |

A code with a condition that this shop does not have is not taken over, because it would give a different discount. The result lists such codes, so that you can add them by hand. Try the import on a test copy first.

## Assistants

An AI assistant connected over [MCP](api.md) can work in the shop with the rights of its account:

| Tool | Right | What it does |
| --- | --- | --- |
| `shop_orders`, `shop_order` | orders or sales reports | gives orders; who bought, the address, phone, e-mail and notes only with the right to orders |
| `shop_products` | stock | products with prices and pieces, also only those that run low |
| `shop_sales` | sales reports | turnover, margin and best selling products of a period |
| `shop_set_stock`, `shop_set_price` | stock | one number or one price; a price can be taken back on the screen of price changes |
| `shop_set_status`, `shop_cancel_order` | orders | the same messages and stock changes as in the panel |

The last four need a key that may change content. A key for drafts does not see them, because customers notice such changes at once. No tool of the shop gives money back.

## Moving a test copy to the live site

Restoring a backup made in a test copy on the live site brings content, looks and products. Orders, payments, invoices, accounts, comments, stock and settings of the shop stay as they are on the live site.
