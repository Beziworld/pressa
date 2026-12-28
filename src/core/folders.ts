import { all, get, insert, now, run, transaction, update } from './db.ts';

/** Folders only group files in the panel. The files stay where they are on the disk, so their addresses never change. */
export interface Folder {
  id: number;
  name: string;
  parent_id: number | null;
  files: number;
}
export interface FolderNode extends Folder {
  depth: number;
}

export const listFolders = (): Promise<Folder[]> =>
  all<Folder>(
    'SELECT f.id, f.name, f.parent_id, (SELECT COUNT(*) FROM {media} m WHERE m.folder_id = f.id AND m.trashed_at IS NULL) AS files FROM {media_folders} f ORDER BY f.name',
  );
/** Folders in the order of the tree, each with its depth. */
export async function folderTree(): Promise<FolderNode[]> {
  const list = await listFolders();
  const branch = (parent: number | null, depth: number): FolderNode[] =>
    list.filter((folder) => folder.parent_id === parent).flatMap((folder) => [{ ...folder, depth }, ...branch(folder.id, depth + 1)]);
  const tree = branch(null, 0);
  // Two moves made at the same moment on a database server could close a circle; such folders stay visible at the top.
  return [...tree, ...list.filter((folder) => !tree.some((item) => item.id === folder.id)).map((folder) => ({ ...folder, depth: 0 }))];
}
export const folderExists = async (id: number | null): Promise<boolean> =>
  id === null || !!(await get('SELECT 1 AS found FROM {media_folders} WHERE id = ?', id));

async function checkParent(id: number | null, parent: number | null): Promise<void> {
  if (!(await folderExists(parent))) throw new Error('Nie ma takiego folderu.');
  const list = await listFolders();
  const seen = new Set<number>();
  for (let node = parent; node && id && !seen.has(node); node = list.find((folder) => folder.id === node)?.parent_id ?? null) {
    if (node === id) throw new Error('Folder nie może trafić do własnego podfolderu.');
    seen.add(node);
  }
}
const cleanName = (value: string): string => {
  const name = value.trim().slice(0, 120);
  if (!name) throw new Error('Podaj nazwę folderu.');
  return name;
};
export async function createFolder(name: string, parent: number | null = null): Promise<number> {
  await checkParent(null, parent);
  return insert('media_folders', { name: cleanName(name), parent_id: parent, created_at: now() });
}
export async function changeFolder(id: number, change: { name?: string; parent_id?: number | null }): Promise<void> {
  if (!(await folderExists(id))) throw new Error('Nie ma takiego folderu.');
  await transaction(async () => {
    if (change.parent_id !== undefined) await checkParent(id, change.parent_id);
    await update('media_folders', id, {
      ...(change.name === undefined ? {} : { name: cleanName(change.name) }),
      ...(change.parent_id === undefined ? {} : { parent_id: change.parent_id }),
    });
  });
}
/** Removes a folder; what it held moves one level up. */
export async function deleteFolder(id: number): Promise<void> {
  const folder = await get<{ parent_id: number | null }>('SELECT parent_id FROM {media_folders} WHERE id = ?', id);
  if (!folder) return;
  await transaction(async () => {
    await run('UPDATE {media} SET folder_id = ? WHERE folder_id = ?', folder.parent_id, id);
    await run('UPDATE {media_folders} SET parent_id = ? WHERE parent_id = ?', folder.parent_id, id);
    await run('DELETE FROM {media_folders} WHERE id = ?', id);
  });
}
export async function moveToFolder(ids: number[], folder: number | null): Promise<void> {
  if (!(await folderExists(folder))) throw new Error('Nie ma takiego folderu.');
  for (const id of ids) await update('media', id, { folder_id: folder });
}
