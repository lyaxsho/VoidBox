/** Same pulsing logo as the HTML boot screen (styles live in index.html), so loading never shows a blank page. */
export default function BootSplash() {
  return (
    <div id="vb-boot" role="status" aria-label="Loading VoidBox">
      <img src="/dark.png" alt="" width={44} height={44} />
    </div>
  );
}
