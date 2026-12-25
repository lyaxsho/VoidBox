import type { ReactNode } from 'react';
import { File as FileIcon, Film, FolderOpen, Image } from './icons';

/** What someone dropped before signing in: the first name, and how many more. */
export interface Waiting { name: string; more: number; folder?: boolean; type?: string }

/** "holiday video.mp4 waits on this page. Sign in and it’s ready to send." `signedIn`: only the first sentence. */
export default function WaitingFiles({ waiting, className = '', signedIn, children }: { waiting: Waiting; className?: string; signedIn?: boolean; children?: ReactNode }) {
  const { name, more, folder, type = '' } = waiting;
  const Icon = folder ? FolderOpen : type.startsWith('video/') ? Film : type.startsWith('image/') ? Image : FileIcon;
  return (
    <div role="status" className={`flex items-center gap-3 rounded-[14px] bg-[rgba(111,100,214,0.12)] px-3.5 py-3 text-left text-[14px] leading-[1.45] text-black dark:bg-[rgba(207,201,255,0.13)] dark:text-white ${className}`}>
      <Icon size={20} className="flex-none" aria-hidden="true" />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <b className="font-medium">{name}</b>{more > 0 && ` and ${more} more`} {more > 0 ? 'wait' : 'waits'} on this page.{!signedIn && ` Sign in and ${more > 0 ? 'they’re' : 'it’s'} ready to send.`}
      </span>
      {children}
    </div>
  );
}
