# Bookings and events

The plugin "Bookings and events" adds three kinds of content: events, services and stays. Bookings are kept in the panel, and each client gets a page of the booking from a link in a message.

## Two people never get the same time

Every five minutes of a person, a room or a piece of equipment is one row in the database, and a row can be taken once. When a hundred people press the button at the same moment, one of them gets the time and the others are told so. The same goes for nights in a room and for places at an event.

## Events

An event may repeat every day, week, month or year, on the same date, the same weekday or the last such weekday of the month, with days left out and added. Dates are counted from the rule each time and never copied, so an update cannot damage them. The hour stays the same on local clocks when they change. A booking keeps its own date, also when the rule changes later.

Each ticket has a code for the entrance and a PDF to print, with a link in the confirmation. An event may be in another time zone than the site; messages and orders then give the hour of the event.

**Cancelling a whole date.** Open the list of bookings of that date and choose "Cancel the whole date". The date leaves the calendar, everybody gets a message with your words and, if you wish, their money. Those on the waiting list are told as well. It runs as a task in the background.

Each ticket Open "Event entry" and scan it with a reader or the camera of a phone where you are signed in.

## Services

Add people, rooms and equipment on the screen "People and places" and tie them to services. A visit needs one of the people, one of the rooms and every kind of equipment tied to it. Without any of them a service uses the opening hours from the settings. A person with an e-mail address gets a message about each new, moved and cancelled visit.

- **Questions.** A service, an event or a stay can ask for more, such as the number of a car. The answers stand in the booking and in the message to you.
- **Online meetings.** Choose Google Meet or Microsoft Teams in the service, and the calendar of the person who does the visit makes a link for each booking. Teams needs a business account of Microsoft 365. One permanent link for all visits works without any calendar.

## The timetable

The screen **Timetable** shows a day of all people, a week of one of them, and three weeks of rooms.

- **Block hours** of one person or of everybody, for example for a holiday or a repair. Bookings that are already there stay, and you are told how many there are.
- **Cancel the visits of a day** with one message to all, and block that day at once so that nobody books it again.
- **Block nights** of a room.

**Occupancy** counts, for the days you choose, how many of the working hours, places and nights are taken. The bookings of those days can be downloaded in CSV.

## The same rooms on Booking and Airbnb

On the screen **People and places** each room has an address of a calendar (iCal). Paste it on the other site, and paste the address from there here. Nights sold elsewhere are read every fifteen minutes and shown in the timetable. When you connect a calendar, nights sold in both places are listed. Between two readings the same night can still be sold twice, so leave a short notice before arrival.

## Passes and codes

A **pass** pays for a number of visits, one for each person, and may have a last day and a list of services. Write it out by hand or sell it in the shop: enter the number of visits in a product, and the buyer gets the code by e-mail. A **code** lowers the price by a percent or by an amount. A cancelled booking gives the visit back, unless the customer cancels too late.

## Money

Deposits and payments are taken by the Shop plugin, so invoices and refunds work as for goods. Whoever cancels before the time set for the service gets the payment back. Payments made by bank transfer have to be returned by hand, and the order says how much.

## Calendars

- Clients and visitors add events to their calendars, or subscribe to all of them.
- Each person has a secret address of a calendar with visits, for a phone.
- **Google and Outlook** work in both directions, every five minutes. Create an application in Google Cloud (Calendar API) or Microsoft Entra (`Calendars.ReadWrite`), enter its ID and secret in the settings, and connect each person. The return addresses end with `/pressa/booking/joined?by=google` and `/pressa/booking/joined?by=outlook`.
- Any other calendar can be read from its ICS address.

Between two readings a time taken in another calendar may still be booked. The booking then stays, and both show in the calendar.

## Text messages

Reminders and freed places can also go by SMS through [SMSAPI](https://www.smsapi.pl) or [SerwerSMS](https://serwersms.pl), with a token from its panel.

## Assistants

An AI assistant connected over [MCP](api.md) with an account that has the right to bookings can use `booking_things`, `booking_free` (free times, dates and nights), `booking_list` and `booking_one`. With a key that may change content it also has `booking_move`, which moves a visit, and `booking_cancel`. The client gets the same message as after a change in the panel. The money goes back only when the assistant is told to give it back.
