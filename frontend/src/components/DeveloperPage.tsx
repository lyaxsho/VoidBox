import { useEffect, useState, type FormEvent } from 'react';
import './modals.css';
import { Check, Copy, KeyRound, Plus } from './icons';
import { BASE_URL, createToken, listTokens, revokeToken, type ApiTokenInfo } from '../lib/api';
import { copyText, shortWhen } from './ShareLinks';
import { useToast } from './Toast';
import ConfirmIdentity from './ConfirmIdentity';
import CliSteps from './CliSteps';

const SCOPE_HINT: Record<string, string> = { 'files:read': 'list, info, download', 'files:write': 'upload, edit, delete', share: 'make and revoke share links' };
const EXPIRY: [string, number][] = [['30 days', 30], ['90 days', 90], ['1 year', 365], ['Never', 0]];

/** Settings → Developer (docs/links-mockups §5): personal access tokens + API docs. */
export default function DeveloperPage({ email, hasPassword }: { email: string; hasPassword: boolean }) {
  const toast = useToast();
  const [tokens, setTokens] = useState<ApiTokenInfo[] | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['files:read']);
  const [days, setDays] = useState(90);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  /** The server wants to know it's them before it makes this token. */
  const [asking, setAsking] = useState(false);
  const load = () => listTokens().then((r) => setTokens(r.tokens), (e) => setError(e.message));
  useEffect(() => { void load(); }, []);

  const create = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!name.trim() || !scopes.length || busy) return;
    setBusy(true);
    try {
      const t = await createToken({ name: name.trim(), scopes, ...(days && { expires_days: days }) });
      setShown(t.token); setCopied(false); setForm(false); setName(''); void load();
    } catch (err: any) { if (err.data?.code === 'confirm_needed') setAsking(true); else toast.error(err.message); } finally { setBusy(false); }
  };
  const revoke = async (id: string) => {
    try { await revokeToken(id); setConfirm(null); toast.success('Token revoked.'); void load(); } catch (err: any) { toast.error(err.message); }
  };
  const ended = (t: ApiTokenInfo) => !!t.revoked_at || (!!t.expires_at && new Date(t.expires_at).getTime() < Date.now());

  return (<>
    {asking && <ConfirmIdentity why={scopes.includes('files:write') ? 'This token will be able to open and change your files.' : scopes.includes('files:read') ? 'This token will be able to open your files.' : 'This token will be able to make links to your files.'}
      submit="Confirm and create" email={email} hasPassword={hasPassword} onClose={() => setAsking(false)} onConfirmed={() => { setAsking(false); void create(); }} />}
    <section className="vbm px-5 md:px-12 py-8 xl:py-10 text-black dark:text-white">
      <div className="max-w-[1180px] mx-auto [&>*]:max-w-[860px]">
        <p className="text-[13px] text-black/50 dark:text-white/50">Settings</p>
        <h1 className="font-serif font-normal text-[44px] xl:text-[56px] leading-[1.02] tracking-[-0.025em]">Developer</h1>
        <p className="mt-2 text-[15px] text-black/55 dark:text-white/55">Tokens for the VoidBox CLI and your own scripts.</p>

        <div className="vbl-card mt-6">
          <div className="flex items-center gap-3">
            <h2 className="text-[16px] font-medium">Personal access tokens</h2>
            {!form && <button type="button" className="vbm-btn sm vbl-go ml-auto" onClick={() => { setForm(true); setShown(null); }}><Plus size={14} />New token</button>}
          </div>
          {shown && (
            <div className="vbl-form" role="status">
              <p className="text-[13.5px] font-medium">Copy it now. You won’t be able to see it again.</p>
              <div className="mt-2 flex items-center gap-2">
                <code className="vbl-mono flex-1 min-w-0 rounded-lg px-3 py-2 bg-black/5 dark:bg-white/5">{shown}</code>
                <button type="button" className={'vbm-btn sm' + (copied ? ' vbm-btn-ok' : '')} onClick={async () => setCopied(await copyText(shown))}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copied' : 'Copy'}</button>
              </div>
              <p className="vbm-row-t2 mt-2">Run <span className="vbl-mono whitespace-nowrap">voidbox login</span> and paste it, or send it as <span className="vbl-mono whitespace-nowrap">Authorization: Bearer …</span>. Only its hash is stored.</p>
              <button type="button" className="vbm-text mt-1" onClick={() => setShown(null)}>Done</button>
            </div>
          )}
          {form && (
            <form className="vbl-form" onSubmit={create}>
              <label className="vbm-label" htmlFor="vbd-name">Name</label>
              <div className="vbm-field"><input id="vbd-name" autoFocus value={name} maxLength={80} placeholder="e.g. laptop CLI" onChange={(e) => setName(e.target.value)} /></div>
              <span className="vbm-label mt-3">Scopes</span>
              <div className="flex flex-col gap-1.5">
                {Object.entries(SCOPE_HINT).map(([s, hint]) => (
                  <label key={s} className="vbl-check"><input type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes((cur) => e.target.checked ? [...cur, s] : cur.filter((x) => x !== s))} />
                    <span className="vbl-mono">{s}</span><span className="vbm-row-t2">{hint}</span></label>
                ))}
              </div>
              <span className="vbm-label mt-3">Expires</span>
              <div className="vbl-seg">{EXPIRY.map(([t, d]) => <button key={t} type="button" className={days === d ? 'on' : ''} aria-pressed={days === d} onClick={() => setDays(d)}>{t}</button>)}</div>
              <div className="mt-3.5 flex justify-end gap-2">
                <button type="button" className="vbm-btn sm" onClick={() => setForm(false)}>Cancel</button>
                <button type="submit" className="vbm-btn sm vbl-go" disabled={busy || !name.trim() || !scopes.length}>{busy ? 'Creating…' : 'Create token'}</button>
              </div>
            </form>
          )}
          {error ? <p className="mt-3 text-[14px]">{error}</p> : !tokens ? <p role="status" className="vbm-sub mt-3">Loading tokens…</p>
            : !tokens.length ? <p className="vbm-sub mt-3">No tokens yet.</p> : (
            <ul className="vbl-list">
              {tokens.map((t) => (
                <li key={t.id} className={'vbl-row' + (ended(t) ? ' ended' : '')}>
                  <span className="vbl-ic"><KeyRound size={15} /></span>
                  <span className="vbm-row-t min-w-0">
                    <span className="vbm-row-t1 truncate">{t.name} <span className="vbl-tok">{t.prefix}…</span></span>
                    <span className="vbl-chips">
                      {t.scopes.map((s) => <span key={s} className="vbl-chip">{s}</span>)}
                      <span className="vbm-row-t2">{t.revoked_at ? 'Revoked' : t.expires_at ? `Expires ${shortWhen(t.expires_at)}` : 'No expiry'} · {t.last_used_at ? `used ${shortWhen(t.last_used_at)}` : 'never used'}</span>
                    </span>
                  </span>
                  {!ended(t) && <span className="vbl-acts">{confirm === t.id ? (<>
                    <button type="button" className="vbm-text" onClick={() => setConfirm(null)}>Keep</button>
                    <button type="button" className="vbm-btn sm danger" onClick={() => void revoke(t.id)}>Revoke</button>
                  </>) : <button type="button" className="vbm-text vbl-danger" onClick={() => setConfirm(t.id)}>Revoke</button>}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="vbl-card mt-5">
          <h2 className="mb-4 text-[16px] font-medium">Use VoidBox from the command line</h2>
          <CliSteps />
        </div>

        <div className="vbl-card mt-5">
          <h2 className="text-[16px] font-medium">API</h2>
          <dl className="mt-3 grid grid-cols-[110px_1fr] gap-y-2 text-[13.5px]">
            <dt className="vbm-row-t2">Base URL</dt><dd className="vbl-mono">{BASE_URL}</dd>
            <dt className="vbm-row-t2">Auth</dt><dd className="vbl-mono">Authorization: Bearer vbp_…</dd>
            <dt className="vbm-row-t2">Retries</dt><dd>Send a unique <span className="vbl-mono">Idempotency-Key</span> on POST / PATCH / DELETE: the same key within 24 h returns the first answer instead of doing it twice.</dd>
          </dl>
          <a href="/docs" target="_blank" rel="noreferrer" className="vbm-btn sm mt-4 inline-flex">Open API docs</a>
        </div>
      </div>
    </section>
  </>);
}
