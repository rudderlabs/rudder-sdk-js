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

const readRenderer = (env: typeof window): string | null => {
  try {
    const gl = env.document
      .createElement('canvas')
      .getContext('webgl') as WebGLRenderingContext | null;
    if (!gl) return null;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  } catch {
    return null;
  }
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
  const gpu = classifyRenderer(readRenderer(env));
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

export { observeHostedEnv, classifyRenderer };
