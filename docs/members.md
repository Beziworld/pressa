# Memberships and courses

## Entries for some people only

In the editor, under "Who can read", choose who reads an entry: everybody, people signed in, some roles or plans. The block "Access required from here" sets how much the others see. Without it they see the title and the excerpt.

The core decides this in one place, so the closed part does not get out on the page, in the API, in search, in feeds, in the site map or in saved pages. When the plugin is turned off, closed entries stay closed.

Files placed in a closed entry have addresses of their own. Set the access of such a file in the library to "Only through a link with an expiry date", and readers with access get an address that works for a few hours.

## Plans

A plan has a price, a rhythm of renewal, a trial and a number of people. Payments are taken by the Shop plugin.

- Three days before a renewal the member gets a message. The next period begins where the last one ends, so paying early takes nothing away.
- With Stripe the next payments use the card of the first one. With other ways of paying a link to pay is sent. Access stays open three more days when a payment is late.
- A dearer plan starts at once, less what is left of the present one. A cheaper one starts after the period.
- A member turns renewal off with one click and keeps what has been paid for.
- A plan for more people lets the buyer invite the others.

Members and their data stay in the site whatever happens to the plugin or to any service.

## Income and messages

- **Income and leavers** shows the last twelve months: money for plans and courses without refunds, how many people pay now, what renewed plans bring in a month, and what part of those paying at the beginning of a month left during it.
- **Messages to members** go to people with a plan or a course. For a course choose those who have not begun, are in the middle, got stuck or finished. Send a trial to yourself first. Every message has a link that stops such messages, and a message about access or payment still comes.

## Courses

Courses have categories, and the block with the list can show one of them. **Copy with lessons** in the list of courses makes a draft of a course with all its lessons and tests, for example for the next edition.

A lesson belongs to a course and is closed by itself, unless it is marked as a free sample. Lessons may open in order, or some days after signing up. A lesson can have a film, a test and a task.

Start the right answers of a test with a star. They stay on the server and are never sent to the browser or the API. A task is checked by the teacher of the course, whose role needs the permission "Teaching courses".

**Course participants** shows for everybody how many lessons they have done, the results of tests and when they were last there, and gives it in CSV.

Progress is kept in the browser until the server confirms it, so a lost connection takes nothing away. A certificate has a code that anybody can check at `/pressa/members/check`.

## For plugin authors

`access.rules` adds rules to the editor, `access.open` decides about them, and `access.wall` changes what people without access see. Fields declared with `inner: true` are given by the API only to people who may edit the entry.
