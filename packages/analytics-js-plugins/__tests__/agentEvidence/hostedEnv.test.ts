import {
  classifyRenderer,
  getGpu,
  observeHostedEnv,
  readRenderer,
} from '../../src/agentEvidence/hostedEnv';

describe('AgentEvidence - hosted environment block', () => {
  it('keeps only the GPU class and vendor family', () => {
    expect(
      classifyRenderer(
        'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)',
      ),
    ).toEqual({ class: 'software', vendorFamily: 'google' });
    expect(classifyRenderer('ANGLE (Apple, ANGLE Metal Renderer: Apple M5)')).toEqual({
      class: 'hardware',
      vendorFamily: 'apple',
    });
    expect(classifyRenderer(null)).toEqual({ class: 'unavailable', vendorFamily: 'unknown' });
  });

  it('matches short vendor tokens as whole words only', () => {
    expect(
      classifyRenderer('ANGLE (Imagination Technologies, PowerVR B-Series)').vendorFamily,
    ).toBe('other');
    expect(classifyRenderer('ATI Radeon HD 5700 Series').vendorFamily).toBe('amd');
    expect(classifyRenderer('ANGLE (AMD, AMD Radeon Pro 5500M)').vendorFamily).toBe('amd');
    expect(classifyRenderer('ANGLE (ARM, Mali-G78)').vendorFamily).toBe('arm');
  });

  it('produces a small block with frame, focus, trusted input counts and webdriver', () => {
    const observer = observeHostedEnv(window);
    const block = observer.snapshot();
    observer.stop();
    expect(block.schemaVersion).toBe(1);
    expect(block.collectorVersion).toBe('hosted-env-1');
    expect(block.frame).toHaveLength(10);
    expect(block.inputs).toEqual({ trusted: 0, unfocused: 0 });
    expect(typeof block.automation.webdriver).toBe('boolean');
    expect(new TextEncoder().encode(JSON.stringify(block)).length).toBeLessThan(600);
  });

  it('ignores untrusted (script-created) input events', () => {
    const observer = observeHostedEnv(window);
    window.dispatchEvent(new Event('pointerdown'));
    expect(observer.snapshot().inputs.trusted).toBe(0);
    observer.stop();
  });
});

describe('AgentEvidence - WebGL renderer probe', () => {
  const RENDERER = 0x1f01;
  const UNMASKED_RENDERER_WEBGL = 0x9246;

  const fakeEnv = (renderer: string, unmasked?: string) => {
    const requested: string[] = [];
    const loseContext = jest.fn();
    const gl = {
      RENDERER,
      getParameter: (name: number) => {
        if (name === RENDERER) return renderer;
        if (name === UNMASKED_RENDERER_WEBGL) return unmasked;
        return null;
      },
      getExtension: (name: string) => {
        requested.push(name);
        if (name === 'WEBGL_debug_renderer_info')
          return unmasked ? { UNMASKED_RENDERER_WEBGL } : null;
        if (name === 'WEBGL_lose_context') return { loseContext };
        return null;
      },
    };
    const createElement = jest.fn(() => ({ getContext: () => gl }));
    const env = { document: { createElement } } as unknown as typeof window;
    return { env, requested, loseContext, createElement };
  };

  it('uses a non-generic gl.RENDERER without the debug extension (Firefox)', () => {
    const { env, requested, loseContext } = fakeEnv('Apple M1, or similar');

    expect(readRenderer(env)).toBe('Apple M1, or similar');
    expect(requested).not.toContain('WEBGL_debug_renderer_info');
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('asks for the unmasked renderer only when gl.RENDERER is generic (Chrome, Safari)', () => {
    const { env, requested, loseContext } = fakeEnv('WebKit WebGL', 'ANGLE (Apple, Apple M5)');

    expect(readRenderer(env)).toBe('ANGLE (Apple, Apple M5)');
    expect(requested).toContain('WEBGL_debug_renderer_info');
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('returns unavailable when gl.RENDERER is generic and the debug extension is missing or still generic', () => {
    const missing = fakeEnv('WebKit WebGL');
    expect(readRenderer(missing.env)).toBeNull();
    expect(getGpu(missing.env)).toEqual({ class: 'unavailable', vendorFamily: 'unknown' });
    expect(missing.requested).toContain('WEBGL_debug_renderer_info');
    expect(missing.loseContext).toHaveBeenCalledTimes(2);

    const stillGeneric = fakeEnv('Mozilla', 'Mozilla');
    expect(readRenderer(stillGeneric.env)).toBeNull();
    expect(getGpu(stillGeneric.env)).toEqual({ class: 'unavailable', vendorFamily: 'unknown' });
  });

  it('reads the GPU once per page and reuses it on collector restarts', () => {
    const { env, createElement } = fakeEnv('WebKit WebGL', 'SwiftShader Device');

    expect(getGpu(env)).toEqual({ class: 'software', vendorFamily: 'google' });
    expect(getGpu(env)).toEqual({ class: 'software', vendorFamily: 'google' });
    expect(createElement).toHaveBeenCalledTimes(1);
  });
});
