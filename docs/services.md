# Outside services and how each was checked

Pressa talks to services of other companies. This page says how far each connection was tried, so that you know what to test yourself before you depend on it. State: December 2026.

| Mark | Meaning |
| --- | --- |
| **Real** | Used with the real service |
| **Test system** | Tried on the test system that the company runs |
| **Stand-in** | Tried on a program that answers the way the documentation of the service says |

A stand-in finds faults of Pressa. It does not find places where the service behaves differently than its documentation, so make one real trial before you start.

| Service | Checked | Try yourself |
| --- | --- | --- |
| Updates and the catalogue (GitHub) | Real | |
| Hosting with PHP and LiteSpeed Enterprise | Real, at one company | The trial on **System → Speed** |
| PayU | Test system, before every release | An order, a payment and a refund |
| Stripe, Przelewy24 | Stand-in. The trial before a release covers them once keys of their test systems are given | An order, a payment and a refund |
| Tpay | Stand-in | An order, a payment and a refund |
| Cloudflare: clearing and rules | Stand-in | The trial on **System → Speed** |
| Bunny | Stand-in | Clearing pages after a change |
| OpenLiteSpeed | Not tried | The trial on **System → Speed** |
| Allegro, Amazon, BaseLinker | Stand-in | One offer, one order and, on Allegro, one return |
| Tracking of Poczta Polska | Real, with the numbers it gives for trials | |
| InPost, ORLEN Paczka, Poczta Polska, DPD and DHL: parcels and pickup points | Stand-in | One parcel, also to a point |
| Fakturownia, wFirma, KSeF | Stand-in | One invoice and one correction |
| Google Workspace, Microsoft Entra, Okta, SAML, SCIM | Stand-in | Signing in on a second account, with the password still working |
| Storage of files and copies (S3), copies over WebDAV | Stand-in | A copy and a trial restore |
| Mail through SMTP or the API of Brevo, Resend and Postmark | Stand-in | A trial message from **System → Mail** |
| Akismet, Turnstile, LanguageTool, ClamAV | Stand-in | One comment, one text, one file |
| Translation and help of AI | Stand-in | One entry |
| Google Analytics, Search Console, Google profile, ads, social networks, CRM, chats | Stand-in | One event or one post |
| Google Calendar with Meet, Outlook with Teams, SMSAPI, SerwerSMS | Stand-in | One booking |
| Calendars of Booking and Airbnb (iCal) | Files made to the documented form | One night booked there and one booked here |
| Notices on a phone | Stand-in | One notice |
| Moving a shop from WooCommerce, PrestaShop, Shopify | Stand-in and files made to the documented form | The trial run, which saves nothing |
| Imports from Joomla, Drupal, Ghost, Wix | Files made to the documented form | The plan that the import shows before it saves |

Have you used one of them on a real account? [Tell us](https://github.com/Beziworld/pressa/issues) what worked and what did not, and this table will change.
