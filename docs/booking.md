# Bookings and events

The plugin "Bookings and events" adds three kinds of content: events, services and stays. Bookings are kept in the panel, and each client gets a page of the booking from a link in a message.

## Two people never get the same time

Every five minutes of a person, a room or a piece of equipment is one row in the database, and a row can be taken once. When a hundred people press the button at the same moment, one of them gets the time and the others are told so. The same goes for nights in a room and for places at an event.

## Events

An event may repeat every day, week, month or year, on the same date or the same weekday, with days left out and added. Dates are counted from the rule each time and never copied, so an update cannot damage them. The hour stays the same on local clocks when they change. A booking keeps its own date, also when the rule changes later.

Each ticket has a code for the entrance. Open "Entrance to an event" and scan it with a reader or the camera of a phone where you are signed in.

## Services

Add people, rooms and equipment on the screen "People and places" and tie them to services. A visit needs one of the people, one of the rooms and every kind of equipment tied to it. Without any of them a service uses the opening hours from the settings.

## Money

Deposits and payments are taken by the Shop plugin, so invoices and refunds work as for goods. Whoever cancels before the time set for the service gets the payment back. Payments made by bank transfer have to be returned by hand, and the order says how much.

## Calendars

- Clients and visitors add events to their calendars, or subscribe to all of them.
- Each person has a secret address of a calendar with visits, for a phone.
- **Google and Outlook** work in both directions, every five minutes. Create an application in Google Cloud (Calendar API) or Microsoft Entra (`Calendars.ReadWrite`), enter its ID and secret in the settings, and connect each person. The return addresses end with `/pressa/booking/joined?by=google` and `/pressa/booking/joined?by=outlook`.
- Any other calendar can be read from its ICS address.

Between two readings a time taken in another calendar may still be booked. The booking then stays, and both show in the calendar.

## Text messages

Reminders and freed places can also go by SMS through [SMSAPI](https://www.smsapi.pl), with a token from its panel.
