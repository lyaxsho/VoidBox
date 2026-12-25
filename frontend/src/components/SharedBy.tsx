import { Users } from './icons';

/** Who sent it, on every page a receiver opens. The name they use in VoidBox, never their email; without one, "Shared with you". */
export default function SharedBy({ name, line, heading: Tag = 'p' }: { name?: string | null; line?: string; heading?: 'h1' | 'p' }) {
  const initials = (name ?? '').split(' ').filter(Boolean).map((w) => [...w][0]).filter((_, i, all) => i === 0 || i === all.length - 1).join('').toUpperCase();
  return (
    <div className="vbs-from">
      <span className="vbs-av" aria-hidden="true">{initials || <Users size={18} />}</span>
      <span className="min-w-0 flex-1">
        <Tag className="[overflow-wrap:anywhere]">{name ? <><b>{name}</b> shared this with you</> : <b>Shared with you</b>}</Tag>
        {line && <span className="vbs-line">{line}</span>}
      </span>
    </div>
  );
}
