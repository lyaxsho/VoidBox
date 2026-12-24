import type { ZipEntry } from './zipList.ts';

export interface TreeNode { name: string; path: string; children: Map<string, TreeNode>; entry?: ZipEntry; size: number; files: number }
/** Folders below this are shown as one name: "a/b/c/…". */
const DEEPEST = 64;

export function buildTree(entries: ZipEntry[]): TreeNode {
  const root: TreeNode = { name: '', path: '', children: new Map(), size: 0, files: 0 };
  for (const e of entries) {
    let parts = e.name.split('/').filter(Boolean);
    if (parts.length > DEEPEST) parts = [...parts.slice(0, DEEPEST - 1), parts.slice(DEEPEST - 1).join('/')];
    let node = root;
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      let child = node.children.get(part);
      if (!child) { child = { name: part, path: node.path ? `${node.path}/${part}` : part, children: new Map(), size: 0, files: 0 }; node.children.set(part, child); }
      if (last && !e.dir) child.entry = e;
      node = child;
    });
    if (!e.dir) {
      let walk: TreeNode | undefined = root;
      for (const part of parts) { walk.size += e.size; walk.files += 1; walk = walk.children.get(part); if (!walk) break; }
    }
  }
  return root;
}

const sorted = new WeakMap<TreeNode, TreeNode[]>();
const byName = new Intl.Collator(undefined, { numeric: true });
function sortedChildren(node: TreeNode): TreeNode[] {
  let list = sorted.get(node);
  if (!list) sorted.set(node, list = [...node.children.values()].sort((a, b) => Number(!!a.entry) - Number(!!b.entry) || byName.compare(a.name, b.name)));
  return list;
}
export interface TreeRow { node: TreeNode; depth: number }
/** The rows on screen with these folders open, up to `max`: an archive can list far more than a page can hold. */
export function visibleRows(root: TreeNode, open: Set<string>, max: number): TreeRow[] {
  const rows: TreeRow[] = [];
  const add = (node: TreeNode, depth: number) => {
    for (const child of sortedChildren(node)) {
      if (rows.length >= max) return;
      rows.push({ node: child, depth });
      if (!child.entry && open.has(child.path)) add(child, depth + 1);
    }
  };
  add(root, 0);
  return rows;
}
