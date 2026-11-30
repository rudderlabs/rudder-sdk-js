import { classifyRenderer, observeHostedEnv } from '../../src/agentEvidence/hostedEnv';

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
