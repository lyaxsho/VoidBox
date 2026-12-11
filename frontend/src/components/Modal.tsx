import { useLayoutEffect, useRef, type ReactNode } from 'react';

export default function Modal({ label, onClose, children, wide = false, className = '' }: { label: string; onClose: () => void; children: ReactNode; wide?: boolean; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className={`vb-modal w-full${wide ? ' vb-modal-wide' : ''}${className ? ` ${className}` : ''}`}
    >
      <div>{children}</div>
    </dialog>
  );
}
