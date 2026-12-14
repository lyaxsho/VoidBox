import { useState } from 'react';
import { useToast } from '../Toast';
import { Loader, Send, Trash2 } from '../icons';
import {
  Badge, ConfirmDialog, EmptyState, ErrorState, Pager, Skeleton, errMsg, formatDateTime,
  iconBtn, inputCls, muted, panel, primaryBtn, usePagedList, type AdminApi, type ConfirmSpec,
} from './shared';

interface Announcement { _id: string; title: string; content: string; created_at: string; active: boolean }

export default function AnnouncementsSection({ api }: { api: AdminApi }) {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState('');
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);

  const list = usePagedList<Announcement>(async () => {
    const d = await api<{ notifications: Announcement[]; total: number; pages: number }>(`/notifications?page=${page}&limit=20`);
    return { items: d.notifications, total: d.total, pages: d.pages };
  }, [api, page]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) { setFormError('Add a title and a message.'); return; }
    setConfirm({
      title: 'Send to everyone?',
      body: <>Every signed-in user sees <b className="font-medium text-black dark:text-white break-words">{title.trim()}</b> in their notifications right away.</>,
      confirmLabel: 'Send announcement',
      run: async () => {
        setSending(true); setFormError('');
        try {
          await api('/notifications', { method: 'POST', body: JSON.stringify({ title: title.trim(), content: content.trim() }) });
          setTitle(''); setContent('');
          toast.success('Announcement sent');
          if (page === 1) void list.reload(); else setPage(1);
        } finally { setSending(false); }
      },
    });
  };

  const toggle = async (n: Announcement) => {
    list.setItems(rows => rows.map(r => (r._id === n._id ? { ...r, active: !n.active } : r)));
    try {
      await api(`/notifications/${n._id}`, { method: 'PATCH', body: JSON.stringify({ active: !n.active }) });
      toast.success(n.active ? 'Hidden from users' : 'Shown to users again');
    } catch (e) {
      list.setItems(rows => rows.map(r => (r._id === n._id ? { ...r, active: n.active } : r)));
      toast.error(`Couldn't update: ${errMsg(e)}`);
    }
  };

  const askDelete = (n: Announcement) => setConfirm({
    title: 'Unsend this announcement?',
    body: <><b className="font-medium text-black dark:text-white break-words">{n.title}</b> disappears for every user immediately. This can't be undone; to hide it for now, use Hide instead.</>,
    confirmLabel: 'Unsend',
    danger: true,
    run: async () => {
      const before = list.items;
      list.setItems(rows => rows.filter(r => r._id !== n._id));
      list.setTotal(t => t - 1);
      try {
        await api(`/notifications/${n._id}`, { method: 'DELETE' });
        toast.success('Announcement unsent');
      } catch (e) {
        list.setItems(before); list.setTotal(t => t + 1);
        throw e;
      }
    },
  });

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
      <form onSubmit={submit} className={`${panel} flex flex-col gap-4 p-5 sm:p-6 self-start`} aria-labelledby="admin-compose">
        <div>
          <h2 id="admin-compose" className="font-serif text-[24px] leading-tight">New announcement</h2>
          <p className={`mt-1 text-[13.5px] ${muted}`}>Shown in every user's notification bell.</p>
        </div>
        <label className="flex flex-col gap-1.5 text-[13px] font-medium">
          Title
          <input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="e.g. Scheduled maintenance" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] font-medium">
          Message
          <textarea value={content} onChange={e => setContent(e.target.value)} rows={5} maxLength={2000} placeholder="What should people know?" className={`${inputCls} resize-y min-h-[110px]`} />
        </label>
        {formError && <p role="alert" className="text-[13px] text-danger">{formError}</p>}
        <button type="submit" disabled={sending} className={primaryBtn}>{sending ? <Loader size={14} /> : <Send size={14} />}{sending ? 'Sending…' : 'Send announcement'}</button>
      </form>

      <section aria-labelledby="admin-sent" className={`${panel} overflow-hidden min-w-0`}>
        <div className="px-4 pt-4 pb-3 sm:px-5">
          <h2 id="admin-sent" className="font-serif text-[24px] leading-tight">Sent</h2>
        </div>
        {list.error && <div className="px-4 pb-4 sm:px-5"><ErrorState message={`Couldn't load announcements. ${list.error}`} onRetry={() => void list.reload()} retrying={list.loading} /></div>}
        <ul className="divide-y divide-black/[0.06] dark:divide-white/[0.07] border-t border-black/[0.07] dark:border-white/[0.08]">
          {list.loading && !list.loaded && Array.from({ length: 3 }, (_, i) => (
            <li key={i} className="space-y-2 px-4 py-4 sm:px-5"><Skeleton className="h-4 w-48" /><Skeleton className="h-3 w-full max-w-md" /></li>
          ))}
          {list.items.map(n => (
            <li key={n._id} className="flex min-w-0 items-start gap-3 px-4 py-4 sm:px-5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 truncate font-medium" title={n.title}>{n.title}</p>
                  {n.active ? <Badge tone="accent">Visible</Badge> : <Badge tone="warn">Hidden</Badge>}
                </div>
                <p className={`mt-1 line-clamp-2 text-[13.5px] break-words ${muted}`} title={n.content}>{n.content}</p>
                <p className={`mt-1.5 text-[12.5px] ${muted}`}><time dateTime={n.created_at}>{formatDateTime(n.created_at)}</time></p>
              </div>
              <button type="button" onClick={() => void toggle(n)} aria-pressed={!n.active}
                className="h-9 shrink-0 rounded-full border border-black/10 dark:border-white/12 px-3 text-[13px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]">
                {n.active ? 'Hide' : 'Show'}
              </button>
              <button type="button" onClick={() => askDelete(n)} title="Unsend" aria-label={`Unsend ${n.title}`} className={`${iconBtn} hover:!text-danger hover:!bg-red-500/10`}><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
        {list.loaded && !list.items.length && !list.error && <EmptyState title="Nothing sent yet" hint="Announcements you send appear here." />}
        {list.loaded && <Pager page={page} pages={list.pages} total={list.total} noun="announcement" onPage={setPage} />}
      </section>
      {confirm && <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}
