import type { Node as Block } from '@tiptap/pm/model';
import type { Field } from '@/core/fields';
import { at } from '../base';
import { t } from '../t';
import { CATALOG, PARTS, type BlockInfo } from './catalog';
import { $ } from './dom';

export interface DynamicBlock {
  name: string;
  label: string;
  icon: string;
  category: string;
  description?: string;
  keywords?: string;
  fields: Field[];
}

export type Stock = ReturnType<typeof startStock>;
/** Every block that can be used here, with its name, icon and preview. */
export function startStock() {
  const dynamic: DynamicBlock[] = JSON.parse($('#block-types').textContent!);
  const infos: BlockInfo[] = [
    ...CATALOG,
    ...dynamic.map((block) => ({
      ...block,
      category: block.category || 'dynamic',
      html: `<div class="block-dynamic" data-block="${block.name}" data-attrs="{}"></div>`,
    })),
  ];
  const describe = (name: string): { label: string; icon: string } =>
    infos.find((info) => info.name === name) ?? PARTS[name] ?? { label: t('Blok niedostępny'), icon: 'plug' };
  const about = (node: Block): { label: string; icon: string } =>
    describe(node.type.name === 'dynamic' ? node.attrs.block : node.type.name);

  const previews = new Map<string, Promise<string>>();
  const preview = (block: string, data: Record<string, any>): Promise<string> => {
    const key = JSON.stringify([block, data]);
    if (!previews.has(key)) {
      const body = new FormData();
      body.set('name', block);
      body.set('data', JSON.stringify(data));
      previews.set(
        key,
        fetch(at('/admin/api/block'), { method: 'POST', body })
          .then((response) => (response.ok ? response.text() : ''))
          .catch(() => ''),
      );
    }
    return previews.get(key)!;
  };
  return { dynamic, infos, describe, about, preview };
}
export const matches = (info: { label: string; keywords?: string }, query: string): boolean =>
  `${info.label} ${info.keywords ?? ''}`.toLowerCase().includes(query.toLowerCase().trim());
