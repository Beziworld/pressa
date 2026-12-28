import { escapeHtml } from '@/core/util';
import { field } from '@/core/posts';
import type { Plugin } from '@/core/plugins';

/** Turns on the field-group editor of the core and lets editors print simple fields in the content. */
export default {
  slug: 'fields',
  name: 'Pola własne',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description: 'Grupy pól dla wpisów, stron i własnych typów: obrazy, relacje, pola powtarzalne i elastyczna treść.',
  register(api) {
    api.addShortcode('pole', async ({ name = '' }, _, post) => {
      const value = post && !name.startsWith('_') ? await field(name, post) : '';
      return ['string', 'number'].includes(typeof value) ? escapeHtml(value) : '';
    });
  },
} satisfies Plugin;
