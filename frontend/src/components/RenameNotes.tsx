import { AlertTriangle } from './icons';
import { nameProblem, tidyName, typeChange } from '../lib/fileName';

/** Under a file's rename field: why the name can't be used, or that its type changes. */
export default function RenameNotes({ from, to, id }: { from: string; to: string; id: string }) {
  const problem = nameProblem(to);
  const change = !problem && tidyName(to) ? typeChange(from, to) : null;
  return (
    <div id={id} aria-live="polite" className="empty:hidden">
      {problem ? <p className="text-[13px] leading-snug text-danger">{problem}</p>
        : change && (
          <p className="flex gap-2.5 rounded-xl bg-[#f5b14c]/10 px-3 py-2.5 text-[13px] leading-snug text-[#8a5300] dark:text-[#f5c57c]">
            <AlertTriangle size={16} className="mt-px shrink-0" />
            <span className="min-w-0">
              {change.to ? <>The file type changes from <b className="font-medium text-black dark:text-white">{change.from}</b> to <b className="font-medium text-black dark:text-white">{change.to}</b>.</>
                : <>The name loses its file type, <b className="font-medium text-black dark:text-white">{change.from}</b>.</>} It may not open in the right app.
            </span>
          </p>
        )}
    </div>
  );
}
