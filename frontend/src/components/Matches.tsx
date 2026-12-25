import { pieces } from '../lib/search';

/** Text with every match marked. */
export default function Matches({ text, query }: { text: string; query: string }) {
  return <>{pieces(text, query).map((part, i) => (i % 2 ? <mark key={i} className="vb-match">{part}</mark> : part))}</>;
}
