import { HOSTED_ENV_VERSION } from './constants';
import type { HostedEnvBlock } from './types';

const SOFTWARE =
  /SwiftShader|llvmpipe|softpipe|Software Rasterizer|Microsoft Basic Render|Mesa OffScreen/i;
const VENDORS: [string, RegExp][] = [
  ['apple', /Apple/i],
  ['nvidia', /NVIDIA|GeForce|Quadro/i],
  // Short tokens need word boundaries: 'ATI' is part of 'Imagination' (PowerVR).
  ['amd', /\bAMD\b|Radeon|\bATI\b/i],
  ['intel', /Intel/i],
  ['qualcomm', /Adreno|Qualcomm/i],
  ['arm', /Mali|\bARM\b/i],
  ['google', /Google|SwiftShader/i],
  ['mesa', /Mesa|llvmpipe/i],
];

// Only the class and vendor family leave the browser, never the raw renderer string.
const classifyRenderer = (renderer: unknown): HostedEnvBlock['gpu'] => {
  if (typeof renderer !== 'string' || !renderer)
    return { class: 'unavailable', vendorFamily: 'unknown' };
  return {
    class: SOFTWARE.test(renderer) ? 'software' : 'hardware',
    vendorFamily: VENDORS.find(([, re]) => re.test(renderer))?.[0] ?? 'other',
  };
};

// Chrome and Safari mask `gl.RENDERER` with this generic value. Old Firefox versions return "Mozilla".
const GENERIC_RENDERER = /^(WebKit WebGL|Mozilla)$/i;

const releaseContext = (gl: WebGLRenderingContext | null) => {
  try {
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // Nothing to release.
  }
};

/**
 * Reads the GPU renderer string once. Current Firefox returns a sanitized real renderer in
 * `gl.RENDERER` and logs a deprecation warning for `WEBGL_debug_renderer_info`, so the debug
 * extension is requested only when the renderer is generic. Browsers limit the number of live
 * WebGL contexts, so the probe context is released right after the read.
 */
const readRenderer = (env: typeof window): string | null => {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = env.document.createElement('canvas').getContext('webgl') as WebGLRenderingContext | null;
    if (!gl) return null;
    const renderer = gl.getParameter(gl.RENDERER);
    if (typeof renderer === 'string' && renderer && !GENERIC_RENDERER.test(renderer)) {
      return renderer;
    }
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    if (!info) return null;
    const unmasked = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    return typeof unmasked === 'string' && unmasked && !GENERIC_RENDERER.test(unmasked)
      ? unmasked
      : null;
  } catch {
    return null;
  } finally {
    releaseContext(gl);
  }
};

// The GPU does not change during a page, so collector restarts reuse the first reading.
const gpuCache = new WeakMap<object, HostedEnvBlock['gpu']>();

const getGpu = (env: typeof window): HostedEnvBlock['gpu'] => {
  let gpu = gpuCache.get(env);
  if (!gpu) {
    gpu = classifyRenderer(readRenderer(env));
    gpuCache.set(env, gpu);
  }
  return gpu;
};

// Number.isInteger is false for NaN and Infinity. The legacy build polyfills it; it does not polyfill Number.isFinite.
const toInt = (value: unknown): number | null => {
  const rounded = typeof value === 'number' ? Math.round(value) : Number.NaN;
  return Number.isInteger(rounded) ? rounded : null;
};

/**
 * Low-entropy environment block for the hosted-browser output.
 */
const observeHostedEnv = (env: typeof window = globalThis as typeof window) => {
  const gpu = getGpu(env);
  const hasFocus = () =>
    typeof env.document.hasFocus === 'function' ? env.document.hasFocus() : null;
  const focusAtLoad = hasFocus();
  let trusted = 0;
  let unfocused = 0;
  const onInput = (event: Event) => {
    if (!event.isTrusted) return;
    trusted += 1;
    if (hasFocus() === false) unfocused += 1;
  };
  const types = ['pointerdown', 'keydown'];
  types.forEach(type => env.addEventListener(type, onInput, { passive: true, capture: true }));

  return {
    snapshot(): HostedEnvBlock {
      const s = env.screen || ({} as Screen);
      const n = env.navigator as Navigator & {
        deviceMemory?: number;
        connection?: { rtt?: number };
      };
      const rtt = n.connection?.rtt;
      return {
        schemaVersion: 1,
        collectorVersion: HOSTED_ENV_VERSION,
        gpu,
        frame: [
          s.width,
          s.height,
          s.availWidth,
          s.availHeight,
          env.outerWidth,
          env.outerHeight,
          env.innerWidth,
          env.innerHeight,
          env.screenX,
          env.screenY,
        ].map(toInt),
        dpr:
          typeof env.devicePixelRatio === 'number'
            ? Math.round(env.devicePixelRatio * 100) / 100
            : null,
        hardwareConcurrency: toInt(n.hardwareConcurrency),
        deviceMemory: typeof n.deviceMemory === 'number' ? n.deviceMemory : null,
        rttBucket: typeof rtt === 'number' ? Math.min(1000, Math.round(rtt / 50) * 50) : null,
        focusAtLoad,
        inputs: { trusted, unfocused },
        automation: { webdriver: n.webdriver === true },
      };
    },
    stop() {
      types.forEach(type => env.removeEventListener(type, onInput, { capture: true }));
    },
  };
};

export { observeHostedEnv, classifyRenderer, readRenderer, getGpu };
