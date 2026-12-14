import { Shield, AlertTriangle, Clock, HardDrive } from './icons';

interface SecureUploadGuideProps {
  secureEnabled: boolean;
}

export default function SecureUploadGuide({ secureEnabled }: SecureUploadGuideProps) {
  if (secureEnabled) {
    return (
      <div className="mb-6 rounded-xl border border-neutral-500/30 bg-neutral-500/5 p-4 text-sm text-neutral-700 dark:text-neutral-300">
        <div className="flex items-start gap-3">
          <Shield className="text-neutral-500 shrink-0 mt-0.5" size={20} />
          <div>
            <p className="font-medium text-neutral-900 dark:text-white mb-1">Secure Upload is on</p>
            <p>
              Files are stored in your personal Telegram channel (VoidBox Drive). You choose who can open
              each drop; when you share one, VoidBox’s server reads it from your channel and sends it to the
              people you allowed. Files up to 8 GB and streaming are supported.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mb-6 rounded-xl border border-neutral-500/30 bg-neutral-500/5 p-4 text-sm text-neutral-700 dark:text-neutral-300">
      <div className="flex items-start gap-3">
        <AlertTriangle className="text-neutral-500 shrink-0 mt-0.5" size={20} />
        <div className="space-y-2">
          <p className="font-medium text-neutral-900 dark:text-white">Standard upload (default)</p>
          <ul className="list-none space-y-1.5 text-neutral-600 dark:text-neutral-400">
            <li className="flex items-start gap-2">
              <HardDrive size={14} className="mt-1 shrink-0" />
              Files go through VoidBox shared storage — not your personal Telegram.
            </li>
            <li className="flex items-start gap-2">
              <Clock size={14} className="mt-1 shrink-0" />
              Under heavy load, uploads may wait in a queue before processing.
            </li>
            <li className="flex items-start gap-2">
              <AlertTriangle size={14} className="mt-1 shrink-0" />
              Everyone shares one VoidBox bot, so speeds may be slower than Secure Upload.
            </li>
          </ul>
          <p className="text-neutral-500 dark:text-neutral-500 pt-1">
            Turn on <strong>Secure Upload</strong> and link Telegram to store files in a private channel on
            your own Telegram. VoidBox opens them only for you and people you share them with.
          </p>
        </div>
      </div>
    </div>
  );
}
