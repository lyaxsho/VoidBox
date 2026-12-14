// Decorative WebGL (full-screen shader backdrops) is only worth it on a real GPU. Without one the
// browser draws WebGL in software (SwiftShader, llvmpipe, Microsoft Basic Render): the dashboard fell
// to ~8 fps and every click took ~1.8 s. Checked once per page load.

let cached: boolean | undefined;

export function hasFastGpu(): boolean {
  if (cached !== undefined) return cached;
  cached = false;
  try {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (memory !== undefined && memory < 4) return cached;
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return cached;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    cached = !/swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen/i.test(renderer);
  } catch { cached = false; }
  return cached;
}
