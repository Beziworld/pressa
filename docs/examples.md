# Examples

All of them are in [`examples/`](../examples) and are tested with every change of Pressa.

## Plugins

### `reading-list`: a table, a block and a screen

The usual shape of a plugin. `tables` declares what is kept, `addBlock` shows it, `addScreen` lets people edit it. Look at `actions` of the screen: each button of a form is a function that gets the form and returns a sentence for the person. There is also a shortcode, an address with JSON and a task that cleans up.

### `opinions`: data from strangers

A form for visitors and a queue for the owner. Four things to copy:

- the server checks every value and its length, whatever the form allowed,
- a hidden field catches bots, and they get the same answer as people,
- nothing is shown before a person accepts it,
- `migrate` fills in a column that the first version did not have.

Forms are sent to `/pressa/opinions/send`, an address added with `addRoute`. A block without scripts may send forms only there.

### `rates`: data from another service

Exchange rates of the National Bank of Poland. The page never waits for the bank: a task fetches the rates once a day, and the block shows the kept copy. When the bank does not answer, yesterday's rates stay. The test gives the plugin a bank of its own in `network` and then breaks it.

## Themes

### `bare`: a theme from nothing

One layout, an index, a single entry and the 404 page. `Head` and `Foot` have to stay in the layout: plugins, search engines and the customizer depend on them. Everything else is yours.

### `tailwind`: a child theme with Tailwind

Only the front page is new, and the rest comes from One. The style sheet shows how to join Tailwind with a parent theme, and `parts/Card.astro` has styles of its own next to the utilities.

Themes that come with Pressa are examples as well: `themes/studio` changes one template and the look, and `themes/market` adds a page of products.
