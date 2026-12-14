import { useState } from 'react';
import { useToast } from '../Toast';
import { ExternalLink, Trash2 } from '../icons';
import {
  Badge, ConfirmDialog, EmptyState, ErrorState, Pager, SearchBox, Skeleton, Th, formatDate, formatSize,
  iconBtn, muted, panel, sortQuery, useDebounced, usePagedList, type AdminApi, type ConfirmSpec, type Sort,
} from './shared';

export interface AdminFile {
  _id: string; name: string; size: number; mimetype?: string; slug: string; type?: string;
  storage_mode: string; download_count?: number; user_id: string; user_email?: string; created_at: string;
}

const SORTS: { value: string; label: string }[] = [
  { value: '-created_at', label: 'Newest first' },
  { value: 'created_at', label: 'Oldest first' },
  { value: '-size', label: 'Largest first' },
  { value: '-download_count', label: 'Most downloaded' },
  { value: 'name', label: 'Name A to Z' },
];

export default function FilesSection({ api, onChanged }: { api: AdminApi; onChanged: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim());
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<Sort>({ field: 'created_at', dir: -1 });
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const onSort = (s: Sort) => { setSort(s); setPage(1); };

  const list = usePagedList<AdminFile>(async () => {
    const d = await api<{ files: AdminFile[]; total: number; pages: number }>(
      `/files?page=${page}&limit=25&q=${encodeURIComponent(query)}&sort=${sortQuery(sort)}`);
    return { items: d.files, total: d.total, pages: d.pages };
  }, [api, page, query, sort.field, sort.dir]);

  const askDelete = (f: AdminFile) => setConfirm({
    title: 'Delete this drop?',
    body: <><b className="font-medium text-black dark:text-white break-all">{f.name}</b> ({formatSize(f.size)}) disappears from {f.user_email && f.user_email !== '—' ? <span className="break-all">{f.user_email}</span> : 'its owner'}'s drops and its link stops working. This can't be undone.</>,
    confirmLabel: 'Delete drop',
    danger: true,
    run: async () => {
      const before = list.items;
      list.setItems(rows => rows.filter(r => r._id !== f._id));
      list.setTotal(t => t - 1);
      try {
        await api(`/files/${f._id}`, { method: 'DELETE' });
        onChanged();
        toast.success('Drop deleted');
      } catch (e) {
        list.setItems(before);
        list.setTotal(t => t + 1);
        throw e;
      }
    },
  });

  const kind = (f: AdminFile) => (f.type === 'note' ? 'Note' : f.mimetype || 'File');
  const open = (f: AdminFile) => (
    <a href={`/file/${encodeURIComponent(f.slug)}`} target="_blank" rel="noreferrer" title="Open drop in a new tab" aria-label={`Open ${f.name}`} className={iconBtn}><ExternalLink size={15} /></a>
  );
  const del = (f: AdminFile) => (
    <button type="button" onClick={() => askDelete(f)} title="Delete drop" aria-label={`Delete ${f.name}`} className={`${iconBtn} hover:!text-danger hover:!bg-red-500/10`}><Trash2 size={15} /></button>
  );
  const skeletonRows = list.loading && !list.loaded;

  return (
    <section aria-label="Drops" className={`${panel} overflow-hidden`}>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
        <SearchBox value={q} onChange={v => { setQ(v); setPage(1); }} label="Search by name" />
        <label className="md:hidden">
          <span className="sr-only">Sort drops</span>
          <select value={sortQuery(sort)} onChange={e => { const v = e.target.value; onSort({ field: v.replace(/^-/, ''), dir: v.startsWith('-') ? -1 : 1 }); }}
            className="h-10 rounded-xl border border-black/10 dark:border-white/12 bg-transparent px-3 text-[14px] dark:[color-scheme:dark]">
            {SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
        {list.loading && list.loaded && <span className={`text-[13px] ${muted}`} role="status">Updating…</span>}
      </div>
      {list.error && <div className="px-4 pb-4 sm:px-5"><ErrorState message={`Couldn't load drops. ${list.error}`} onRetry={() => void list.reload()} retrying={list.loading} /></div>}

      <ul className="divide-y divide-black/[0.06] dark:divide-white/[0.07] border-t border-black/[0.07] dark:border-white/[0.08] md:hidden">
        {skeletonRows && Array.from({ length: 6 }, (_, i) => (
          <li key={i} className="space-y-2 px-4 py-4"><Skeleton className="h-4 w-52" /><Skeleton className="h-3 w-36" /></li>
        ))}
        {list.items.map(f => (
          <li key={f._id} className="flex min-w-0 items-center gap-2 px-4 py-3.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-medium" title={f.name}>{f.name}</p>
              <p className={`truncate text-[13px] ${muted}`} title={f.user_email}>{formatSize(f.size)} · {formatDate(f.created_at)} · {f.user_email}</p>
            </div>
            {open(f)}{del(f)}
          </li>
        ))}
      </ul>

      <div className="hidden max-h-[68vh] overflow-auto md:block">
        <table className="w-full table-fixed text-[14px]">
          <colgroup><col /><col className="w-[22%]" /><col className="w-[100px]" /><col className="w-[100px]" /><col className="w-[110px]" /><col className="w-[120px]" /><col className="w-[96px]" /></colgroup>
          <thead><tr>
            <Th field="name" sort={sort} onSort={onSort}>Name</Th>
            <Th>Owner</Th>
            <Th field="size" sort={sort} onSort={onSort} align="right">Size</Th>
            <Th>Storage</Th>
            <Th field="download_count" sort={sort} onSort={onSort} align="right">Downloads</Th>
            <Th field="created_at" sort={sort} onSort={onSort}>Uploaded</Th>
            <Th align="right"><span className="sr-only">Actions</span></Th>
          </tr></thead>
          <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            {skeletonRows && Array.from({ length: 8 }, (_, i) => (
              <tr key={i}><td className="px-4 py-3.5"><Skeleton className="h-4 w-64" /></td><td className="px-4"><Skeleton className="h-4 w-32" /></td><td className="px-4"><Skeleton className="ml-auto h-4 w-14" /></td><td className="px-4"><Skeleton className="h-4 w-16" /></td><td className="px-4"><Skeleton className="ml-auto h-4 w-6" /></td><td className="px-4"><Skeleton className="h-4 w-20" /></td><td /></tr>
            ))}
            {list.items.map(f => (
              <tr key={f._id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                <td className="min-w-0 px-4 py-3">
                  <p className="truncate font-medium" title={f.name}>{f.name}</p>
                  <p className={`truncate text-[12.5px] ${muted}`} title={kind(f)}>{kind(f)}</p>
                </td>
                <td className={`truncate px-4 py-3 ${muted}`} title={f.user_email}>{f.user_email}</td>
                <td className="px-4 py-3 text-right tabular">{formatSize(f.size)}</td>
                <td className="px-4 py-3"><Badge tone={f.storage_mode === 'secure' ? 'accent' : 'plain'}>{f.storage_mode === 'secure' ? 'Secure' : 'Standard'}</Badge></td>
                <td className={`px-4 py-3 text-right tabular ${muted}`}>{f.download_count ?? 0}</td>
                <td className={`px-4 py-3 tabular ${muted}`}><time dateTime={f.created_at}>{formatDate(f.created_at)}</time></td>
                <td className="px-3 py-2"><div className="flex justify-end gap-0.5">{open(f)}{del(f)}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.loaded && !list.items.length && !list.error && <EmptyState title={query ? 'No matching drops' : 'No drops yet'} hint={query ? `Nothing is named like "${query}".` : undefined} />}
      {list.loaded && <Pager page={page} pages={list.pages} total={list.total} noun="drop" onPage={setPage} />}
      {confirm && <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />}
    </section>
  );
}
