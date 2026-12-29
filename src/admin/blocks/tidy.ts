import { fill } from '../trusted.ts';

/** HTML to store: empty media and the trailing blank paragraph are left out. */
export function tidy(html: string): string {
  const holder = document.createElement('template');
  fill(holder, html);
  holder.content
    .querySelectorAll('.block-image:not(:has(img)), .block-gallery:empty, .block-video:empty, .block-file:empty, .embed:empty')
    .forEach((node) => node.remove());
  holder.content.querySelectorAll('figcaption:empty').forEach((node) => node.remove());
  while (holder.content.lastElementChild?.matches('p:empty')) holder.content.lastElementChild.remove();
  return holder.innerHTML;
}
