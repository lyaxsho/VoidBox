import { useState } from 'react';
import { useToast } from '../Toast';
import { CheckCircle, Shield, Trash2, Unlink } from '../icons';
import {
  Badge, ConfirmDialog, EmptyState, ErrorState, Pager, SearchBox, Skeleton, Th, errMsg, formatDate, formatSize,
  iconBtn, muted, panel, sortQuery, useDebounced, usePagedList, type AdminApi, type ConfirmSpec, type Sort,
} from './shared';

export interface AdminUser {
  _id: string; email?: string; first_name?: string; last_name?: string;
  email_verified: boolean; is_admin?: boolean; telegram_id?: number;
  file_count: number; total_size: number; created_at: string;
}

type Action = 'verify_email' | 'toggle_admin' | 'unlink_telegram' | 'delete';

export default function UsersSection({ api, meId, onChanged }: { api: AdminApi; meId?: string; onChanged: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim());
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<Sort>({ field: 'created_at', dir: -1 });
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);

  const list = usePagedList<AdminUser>(async () => {
    const d = await api<{ users: AdminUser[]; total: number; pages: number }>(
      `/users?page=${page}&limit=25&q=${encodeURIComponent(query)}&sort=${sortQuery(sort)}`);
    return { items: d.users, total: d.total, pages: d.pages };
  }, [api, page, query, sort.field, sort.dir]);

  const patch = (id: string, change: Partial<AdminUser>) =>
    list.setItems(rows => rows.map(r => (r._id === id ? { ...r, ...change } : r)));

  /** Optimistic: apply, send, roll back with a toast if the server says no. */
  const send = async (u: AdminUser, action: Action) => {
    const before = list.items;
    if (action === 'delete') { list.setItems(rows => rows.filter(r => r._id !== u._id)); list.setTotal(t => t - 1); }
    else if (action === 'verify_email') patch(u._id, { email_verified: true });
    else if (action === 'toggle_admin') patch(u._id, { is_admin: !u.is_admin });
    else patch(u._id, { telegram_id: undefined });
    try {
      await api(`/users/${u._id}`, action === 'delete'
        ? { method: 'DELETE' }
        : { method: 'PATCH', body: JSON.stringify({ action }) });
      onChanged();
      toast.success({
        delete: `Deleted ${u.email || 'user'}`, verify_email: 'Email marked as verified',
        toggle_admin: u.is_admin ? 'Admin access removed' : 'Admin access granted', unlink_telegram: 'Telegram unlinked',
      }[action]);
    } catch (e) {
      list.setItems(before);
      if (action === 'delete') list.setTotal(t => t + 1);
      throw e;
    }
  };

  const run = (u: AdminUser, action: Action) => {
    const who = <b className="font-medium text-black dark:text-white break-all">{u.email || u.first_name || 'this user'}</b>;
    if (action === 'verify_email') {
      void send(u, action).catch(e => toast.error(errMsg(e)));
      return;
    }
    if (action === 'toggle_admin') setConfirm({
      title: u.is_admin ? 'Remove admin access?' : 'Make this user an admin?',
      body: u.is_admin ? <>{who} will lose access to this panel right away.</> : <>{who} will be able to see every user and drop, delete them, and restart the API.</>,
      confirmLabel: u.is_admin ? 'Remove admin' : 'Make admin',
      danger: u.is_admin,
      run: () => send(u, action),
    });
    if (action === 'unlink_telegram') setConfirm({
      title: 'Unlink Telegram?',
      body: <>{who} is signed out of Telegram in VoidBox and Secure uploads are turned off until they link again. Their existing drops stay.</>,
      confirmLabel: 'Unlink Telegram',
      danger: true,
      run: () => send(u, action),
    });
    if (action === 'delete') setConfirm({
      title: 'Delete this user?',
      body: <>{who} and their {u.file_count} drop{u.file_count === 1 ? '' : 's'} ({formatSize(u.total_size)}) are removed for good. This can't be undone.</>,
      confirmLabel: 'Delete user',
      danger: true,
      run: () => send(u, action),
    });
  };

  const actions = (u: AdminUser, labelled: boolean) => {
    const me = u._id === meId;
    const btn = (key: Action, label: string, icon: React.ReactNode, show = true, danger = false) => show && (
      <button key={key} type="button" onClick={() => run(u, key)} title={label} aria-label={`${label}: ${u.email || u._id}`}
        className={labelled
          ? `inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] ${danger ? 'border-red-500/30 text-danger hover:bg-red-500/10' : 'border-black/10 dark:border-white/12 hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'}`
          : `${iconBtn} ${danger ? 'hover:!text-danger hover:!bg-red-500/10' : ''}`}>
        {icon}{labelled && label}
      </button>
    );
    return [
      btn('verify_email', 'Mark verified', <CheckCircle size={15} />, !u.email_verified),
      btn('toggle_admin', u.is_admin ? 'Remove admin' : 'Make admin', <Shield size={15} />, !(me && u.is_admin)),
      btn('unlink_telegram', 'Unlink Telegram', <Unlink size={15} />, !!u.telegram_id, true),
      btn('delete', 'Delete user', <Trash2 size={15} />, !me, true),
    ];
  };

  const badges = (u: AdminUser) => (
    <div className="flex flex-wrap gap-1.5">
      {u._id === meId && <Badge tone="accent">You</Badge>}
      {u.is_admin && <Badge tone="accent">Admin</Badge>}
      {u.email_verified ? <Badge>Verified</Badge> : <Badge tone="warn" title="Has not confirmed their email address">Unverified</Badge>}
      {u.telegram_id ? <Badge title="Telegram linked: Secure uploads available">Telegram</Badge> : null}
    </div>
  );

  const name = (u: AdminUser) => [u.first_name, u.last_name].filter(Boolean).join(' ');
  const skeletonRows = list.loading && !list.loaded;

  return (
    <section aria-label="Users" className={`${panel} overflow-hidden`}>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
        <SearchBox value={q} onChange={v => { setQ(v); setPage(1); }} label="Search by email" />
        {list.loading && list.loaded && <span className={`text-[13px] ${muted}`} role="status">Updating…</span>}
      </div>
      {list.error && <div className="px-4 pb-4 sm:px-5"><ErrorState message={`Couldn't load users. ${list.error}`} onRetry={() => void list.reload()} retrying={list.loading} /></div>}

      {/* Phone: cards */}
      <ul className="divide-y divide-black/[0.06] dark:divide-white/[0.07] border-t border-black/[0.07] dark:border-white/[0.08] md:hidden">
        {skeletonRows && Array.from({ length: 5 }, (_, i) => (
          <li key={i} className="space-y-2 px-4 py-4"><Skeleton className="h-4 w-48" /><Skeleton className="h-3 w-32" /></li>
        ))}
        {list.items.map(u => (
          <li key={u._id} className="min-w-0 space-y-2.5 px-4 py-4">
            <div className="min-w-0">
              <p className="truncate text-[15px] font-medium" title={u.email}>{u.email || '(no email)'}</p>
              <p className={`truncate text-[13px] ${muted}`}>{[name(u), `${u.file_count} drops · ${formatSize(u.total_size)}`, `joined ${formatDate(u.created_at)}`].filter(Boolean).join(' · ')}</p>
            </div>
            {badges(u)}
            <div className="flex flex-wrap gap-2">{actions(u, true)}</div>
          </li>
        ))}
      </ul>

      {/* Desktop: table */}
      <div className="hidden max-h-[68vh] overflow-auto md:block">
        <table className="w-full table-fixed text-[14px]">
          <colgroup><col /><col className="w-[220px]" /><col className="w-[120px]" /><col className="w-[130px]" /><col className="w-[190px]" /></colgroup>
          <thead><tr>
            <Th field="email" sort={sort} onSort={s => { setSort(s); setPage(1); }}>User</Th>
            <Th>Status</Th>
            <Th align="right">Drops</Th>
            <Th field="created_at" sort={sort} onSort={s => { setSort(s); setPage(1); }}>Joined</Th>
            <Th align="right">Actions</Th>
          </tr></thead>
          <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            {skeletonRows && Array.from({ length: 6 }, (_, i) => (
              <tr key={i}><td className="px-4 py-3.5"><Skeleton className="h-4 w-56" /></td><td className="px-4"><Skeleton className="h-4 w-28" /></td><td className="px-4"><Skeleton className="ml-auto h-4 w-12" /></td><td className="px-4"><Skeleton className="h-4 w-20" /></td><td /></tr>
            ))}
            {list.items.map(u => (
              <tr key={u._id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                <td className="min-w-0 px-4 py-3">
                  <p className="truncate font-medium" title={u.email}>{u.email || '(no email)'}</p>
                  {name(u) && <p className={`truncate text-[13px] ${muted}`} title={name(u)}>{name(u)}</p>}
                </td>
                <td className="px-4 py-3">{badges(u)}</td>
                <td className="px-4 py-3 text-right tabular"><p>{u.file_count}</p><p className={`text-[12.5px] ${muted}`}>{formatSize(u.total_size)}</p></td>
                <td className={`px-4 py-3 tabular ${muted}`}><time dateTime={u.created_at}>{formatDate(u.created_at)}</time></td>
                <td className="px-3 py-2"><div className="flex justify-end gap-0.5">{actions(u, false)}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.loaded && !list.items.length && !list.error && <EmptyState title={query ? 'No matching users' : 'No users yet'} hint={query ? `Nothing matches "${query}".` : undefined} />}
      {list.loaded && <Pager page={page} pages={list.pages} total={list.total} noun="user" onPage={setPage} />}
      {confirm && <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />}
    </section>
  );
}
