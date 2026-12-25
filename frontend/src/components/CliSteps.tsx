import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from './icons';
import { copyText } from './ShareLinks';
import { useToast } from './Toast';

const STEPS = [
  ['Install it.', 'You need Node 20 or newer.', 'npm install -g voidbox-cli'],
  ['Sign in.', 'It asks for a token. Make one in Settings, Developer.', 'voidbox login'],
  ['Send a file.', 'You get a link back.', 'voidbox put "holiday video.mp4" --link'],
];

/** One line of code with a copy button. */
export function CopyLine({ text }: { text: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    if (!await copyText(text)) { toast.error('Couldn’t copy. Select the text and copy it yourself.'); return; }
    setCopied(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="flex min-h-[52px] items-center gap-2.5 rounded-[14px] border border-black/10 bg-black/[0.045] py-1 pl-4 pr-1 dark:border-white/[0.11] dark:bg-white/[0.055]">
      <code className="min-w-0 flex-1 py-2 font-mono text-[14px] leading-normal [overflow-wrap:anywhere]">{text}</code>
      <button type="button" onClick={() => void copy()} aria-label={copied ? 'Copied' : `Copy: ${text}`} title={copied ? 'Copied' : 'Copy'}
        className="grid size-[46px] shrink-0 place-items-center rounded-[11px] text-black/60 hover:bg-[#6f64d6]/[0.12] hover:text-black dark:text-white/60 dark:hover:bg-[#cfc9ff]/[0.13] dark:hover:text-white">
        {copied ? <Check size={17} /> : <Copy size={17} />}
      </button>
    </div>
  );
}

/** Installing and using the command line tool: on /docs and in Settings → Developer. */
export default function CliSteps() {
  return (
    <ol className="grid gap-[18px]">
      {STEPS.map(([title, text, command], i) => (
        <li key={command} className="grid gap-2">
          <p className="text-[14.5px] text-black/60 dark:text-white/60"><b className="font-medium text-black dark:text-white">{i + 1}. {title}</b> {text}</p>
          <CopyLine text={command} />
        </li>
      ))}
    </ol>
  );
}
