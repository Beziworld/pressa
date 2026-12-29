# For developers who know WordPress

What you know, and what it is called here. To move a site, see [Moving from WordPress](wordpress.md).

## Three differences to know first

1. **Nothing is loaded from a folder at run time.** Themes with their own templates, and plugins kept in the code, are part of the build. Plugins for other people are signed packages installed in the panel, and run in a process of their own. A theme can be such a package too, with styles, settings and layouts made of blocks, but without code.
2. **Everything is asynchronous.** Database, filters and rendering return promises. `await` them.
3. **There are no global variables.** A template gets `query`, `context` and `options`; there is no `$post` and no `the_post()`.

## Plugins

| WordPress | Pressa |
| --- | --- |
| header of the plugin file | properties of `definePlugin` |
| `add_action('save_post', $f)` | `api.addAction('post.saved', f)` |
| `add_filter('the_content', $f)` | `api.addFilter('content', f)` |
| `do_action`, `apply_filters` with your own name | `api.doAction('my-plugin:event')`, `api.applyFilters`, in the code of the site |
| `add_shortcode` | `api.addShortcode` |
| `register_block_type` with `render_callback` | `api.addBlock`; `fields` make the form, no JavaScript is needed |
| `register_post_type`, `register_taxonomy` | `api.addType`, `api.addTaxonomy` |
| `add_meta_box`, ACF | `api.addPostFields`, or field groups in the panel |
| `add_menu_page` | `api.addScreen` |
| Settings API | `settings` of the plugin |
| `get_option`, `update_option` | `api.settings()`, `api.saveSettings()` |
| `register_rest_route`, `admin-ajax.php` | `api.addRoute` |
| `$wpdb`, `dbDelta` | `tables` and `api.table()` |
| `register_activation_hook` with a version check | `migrate(from, api)` |
| `register_uninstall_hook` | nothing to write: the owner removes the data with one button |
| `wp_schedule_event` | `api.schedule` |
| Action Scheduler | `api.addJob`, `api.handleJob` |
| `wp_mail` | `api.sendMail` |
| `wp_remote_get` | `fetch`, to hosts named in `needs` |
| `set_transient` | `api.records` with `prune` |
| `current_user_can` | `capability` of a screen; `user.role` |
| `add_cap` | `api.addCapability` |
| `wp_nonce_field` | nothing to write: requests from other sites are refused |
| `sanitize_text_field` | check the value yourself, then `trim().slice(0, 200)` |
| `esc_html`, `esc_attr` | `api.escape`; `{value}` in Astro templates is safe already |
| `$wpdb->prepare` | conditions as objects; in the code of the site `?` in SQL |
| `__('Text', 'domain')` | `api.t('Text')` |
| WP-CLI | `npm run pressa` |
| Query Monitor | **Plugins, Developer bar** |

## Actions and filters

| WordPress | Pressa |
| --- | --- |
| `init` | `register(api)` itself, or `site.ready` |
| `save_post`, `publish_post` | `post.saved`, `post.published` |
| `wp_trash_post`, `before_delete_post` | `post.trashed`, `post.deleted` |
| `transition_post_status` | `post.saved` with the entry from before as the second argument |
| `created_term`, `edited_term` | `term.saved` |
| `comment_post` | `comment.created` |
| `add_attachment` | `media.added` |
| `user_register`, `wp_login` | `user.created`, `user.login` |
| `updated_option` | `option.saved` |
| `the_title`, `the_excerpt` | `title`, `excerpt` |
| `pre_get_posts` | `query.args` |
| `wp_insert_post_data` | `post.data` |
| `wp_head`, `wp_body_open`, `wp_footer` | `head`, `body.start`, `footer` |
| `document_title_parts` | `document.title` |
| `template_include` | `template` |
| `template_redirect` | `request` |
| `render_block` | `block.html` |
| `wp_nav_menu_objects` | `menu.items` |
| `robots_txt`, `wp_sitemaps_posts_entry` | `robots`, `sitemap` |
| `authenticate` | `login.allowed` |

The full list with arguments is in the [Reference](reference-plugins.md). A plugin installed in the panel gets those that its closed process can take part in; the reference names them. The others work in plugins kept in the code of the site and in `setup` of a theme.

## Themes

| WordPress | Pressa |
| --- | --- |
| `style.css` with a header | `theme.ts` |
| `functions.php` | `setup` in `theme.ts` |
| `index.php`, `single.php`, `page.php`, `archive.php`, `404.php` | the same names in `templates/`, with `.astro` |
| `header.php`, `footer.php` | one layout component |
| `get_template_part` | an Astro component |
| `Template Name:` | `pageTemplates` and `templates/page-templates/` |
| child theme | `parent` in `theme.ts` |
| The Loop | `query.result.posts.map(…)` |
| `new WP_Query([...])` | `await queryPosts({ type, term, perPage })` |
| `the_title`, `the_content` | `titleHtml(post)`, `<Content post={post} />` |
| `the_permalink` | `await permalink(post)` |
| `the_post_thumbnail` | `<Image id={post.featured_id} />` |
| `get_the_terms` | `await postTerms(post.id, 'category')` |
| `get_field` | `await field('name', post)` |
| `wp_nav_menu` | `<Menu location="primary" />` |
| `dynamic_sidebar` | `<Widgets area="sidebar" />` |
| `wp_head`, `wp_footer` | `<Head context={context} />`, `<Foot context={context} />` |
| `the_posts_pagination` | `<Pagination query={query} />` |
| `comments_template` | `<Comments post={post} />` |
| `wp_enqueue_style`, `wp_enqueue_script` | `<style>` and `<script>` in the component |
| Customizer API, `theme.json` | `options`, `palette` and `look` in `theme.ts` |
| Full Site Editing | **Site parts** in the panel |

## The same plugin twice

```php
add_action('publish_post', function ($id, $post) {
    wp_mail(get_option('admin_email'), 'New post', esc_html($post->post_title));
}, 10, 2);
```

```ts
export default definePlugin({
  slug: 'tell-me', name: 'Tell me', version: '1.0.0', author: 'Me', description: 'A message about a new post.', pressa: '>=1.0 <2',
  needs: { mail: true },
  settings: [{ title: 'Message', fields: [{ name: 'to', label: 'Send to', type: 'email', required: true }] }],
  register(api) {
    api.addAction('post.published', (post) => api.sendMail({ to: api.settings().to, subject: 'New post', html: api.escape(post.title) }));
  },
});
```
