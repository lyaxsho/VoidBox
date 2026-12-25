/** The key that goes with a letter: Command on a Mac or iPad, Ctrl elsewhere. */
export const isApple = (platform = typeof navigator === 'undefined' ? '' : navigator.platform) => /mac|iphone|ipad/i.test(platform);
/** "Ctrl K" or "⌘K", as shown on a key. */
export const modKey = (letter: string, apple = isApple()) => (apple ? `⌘${letter}` : `Ctrl ${letter}`);

const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** Someone is writing here, so the key belongs to them. */
export const isTyping = (target: EventTarget | null) => target instanceof Element && !!target.closest(TYPING);
export const dialogOpen = () => !!document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]');
