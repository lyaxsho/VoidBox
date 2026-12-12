// Phones: keep bottom sheets and inputs above the on-screen keyboard.
// - `html.vb-typing` while a text field has focus on a touch screen: the floating bottom nav hides,
//   so it doesn't ride up on top of the keyboard and cover the field being typed in.
// - `--vb-kb` = how much of the layout viewport the keyboard covers. Android Chrome resizes the
//   page itself (viewport meta `interactive-widget=resizes-content`), so this stays 0 there; iOS
//   Safari overlays the keyboard instead, and sheets use this value to lift above it.

const TEXT_INPUT = /^(text|search|email|password|tel|url|number|date|datetime-local|month|time|week)$/;

function isTextField(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly;
  if (el instanceof HTMLInputElement) return TEXT_INPUT.test(el.type || 'text') && !el.readOnly;
  return (el as HTMLElement).isContentEditable === true;
}

export function installKeyboardInset() {
  if (typeof window === 'undefined' || !window.matchMedia?.('(pointer: coarse)').matches) return;
  const root = document.documentElement;

  const syncTyping = () => {
    root.classList.toggle('vb-typing', isTextField(document.activeElement));
  };
  // focusout fires before focus lands on the next field: check after it settles.
  document.addEventListener('focusin', syncTyping);
  document.addEventListener('focusout', () => setTimeout(syncTyping, 0));

  const vv = window.visualViewport;
  if (!vv) return;
  let frame = 0;
  const syncInset = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const covered = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      // Small differences are browser chrome (URL bar) or pinch zoom, not a keyboard.
      root.style.setProperty('--vb-kb', covered > 80 && vv.scale <= 1.01 ? `${covered}px` : '0px');
    });
  };
  vv.addEventListener('resize', syncInset);
  vv.addEventListener('scroll', syncInset);
  syncInset();
}
