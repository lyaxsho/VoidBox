import type { ReactNode } from 'react';
import { useMaxUploadText } from '../hooks/useMaxUpload';
import { Check, Lock, Upload } from './icons';
import WaitingFiles, { type Waiting } from './WaitingFiles';

/** The Upload page for someone who isn't signed in: it says so before they choose anything. */
export default function UploadGate({ art, waiting, onSignIn, onForget }: { art: ReactNode; waiting: Waiting | null; onSignIn?: () => void; onForget: () => void }) {
  const max = useMaxUploadText();
  const btn = 'inline-flex min-h-[52px] items-center justify-center whitespace-nowrap rounded-[14px] px-6 text-[16px] w-full sm:w-auto';
  return (
    <div className="relative flex w-full flex-col items-center gap-2 text-center">
      {art}
      <h2 className="mt-1.5 font-serif text-[29px] font-normal leading-[1.15] tracking-[-0.015em] sm:text-[34px]">Sign in to upload</h2>
      <p className="max-w-[46ch] text-[16px] leading-normal text-black/60 dark:text-white/60">Your files need a home, so uploading takes a free account. It’s one email and a code.</p>
      {waiting && <WaitingFiles waiting={waiting} className="mt-3 w-full max-w-[480px]">
        <button type="button" onClick={onForget} className="-my-1 h-10 flex-none rounded-[10px] px-2.5 text-[13px] font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.1]">Remove</button>
      </WaitingFiles>}
      <div className="mt-4 flex w-full flex-wrap justify-center gap-3">
        <button type="button" onClick={onSignIn} className={`${btn} bg-gradient-to-b from-[#e2deff] to-[#b9b1f5] font-semibold text-[#0b0a14] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] hover:brightness-105`}>Create a free account</button>
        <button type="button" onClick={onSignIn} className={`${btn} border border-black/15 font-medium hover:bg-black/[0.04] dark:border-white/15 dark:hover:bg-white/[0.06]`}>Sign in</button>
      </div>
      <ul className="mt-[18px] flex flex-col self-start text-left sm:flex-row sm:flex-wrap sm:justify-center sm:self-auto gap-x-[26px] gap-y-2.5 text-[14.5px] text-black/60 dark:text-white/60 [&_li]:inline-flex [&_li]:items-center [&_li]:gap-2 sm:[&_li]:whitespace-nowrap [&_svg]:flex-none [&_svg]:text-[#5d52c4] dark:[&_svg]:text-[#cfc9ff]">
        <li><Check size={17} aria-hidden="true" />Free, with no limit on storage</li>
        <li><Upload size={17} aria-hidden="true" />Up to {max} per file</li>
        <li><Lock size={17} aria-hidden="true" />You choose who can open it</li>
      </ul>
    </div>
  );
}
