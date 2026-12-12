// Keeps GSAP from burning frames when nothing animates.
// 1. GSAP's ticker requests a frame forever once it has run, even with no tweens: put it to sleep
//    after half a second of quiet (any new tween wakes it).
// 2. ScrollTrigger runs a permanent requestAnimationFrame loop while enabled (a Firefox repaint
//    workaround), on every page, even with zero triggers; each enable() adds another loop. It is
//    disabled whenever no trigger exists and re-enabled by scrollTriggerOn() before one is made.
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

let installed = false;
let scrollEnabled = true;

/** Call right before creating a ScrollTrigger (directly or via a timeline's scrollTrigger). */
export function scrollTriggerOn() {
  gsap.registerPlugin(ScrollTrigger);
  installGsapIdle();
  if (!scrollEnabled) { scrollEnabled = true; try { ScrollTrigger.enable(); } catch { /* not ready yet */ } }
}

export function installGsapIdle() {
  if (installed) return;
  installed = true;
  // Register first: disable() on a ScrollTrigger that was never set up throws. That throw used to
  // happen inside the very first tick, while the app's modules were still loading, so the whole app
  // failed to start (black screen on phones until a lucky reload).
  gsap.registerPlugin(ScrollTrigger);
  let quietFrames = 0;
  gsap.ticker.add(() => {
    const triggers = ScrollTrigger.getAll().length;
    if (!triggers && scrollEnabled) {
      scrollEnabled = false;
      try { ScrollTrigger.disable(); } catch { /* not ready yet (no document body): try next tick */ scrollEnabled = true; }
    }
    const busy = triggers > 0 || gsap.globalTimeline.getChildren(true, true, true).some((t) => t.isActive());
    if (busy) { quietFrames = 0; return; }
    if (++quietFrames > 30) { quietFrames = 0; gsap.ticker.sleep(); }
  });
  // Nothing may animate right after load (the loop above only runs on ticks): one tick starts it.
  // Deferred, so a tick never runs in the middle of module loading.
  setTimeout(() => gsap.ticker.wake(), 0);
}
