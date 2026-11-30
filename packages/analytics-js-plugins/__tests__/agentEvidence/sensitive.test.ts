import { isSensitiveEvent } from '../../src/agentEvidence/sensitive';

describe('AgentEvidence - sensitive field check', () => {
  let seen: boolean[];
  const record = (event: Event) => seen.push(isSensitiveEvent(event));

  beforeEach(() => {
    seen = [];
    window.addEventListener('keydown', record, true);
  });

  afterEach(() => {
    window.removeEventListener('keydown', record, true);
    document.body.innerHTML = '';
  });

  const press = (target: Element) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, composed: true }));

  it('matches sensitive autocomplete tokens anywhere in the attribute', () => {
    document.body.innerHTML = `
      <input id="card" autocomplete="section-checkout billing cc-number" />
      <input id="otp" autocomplete="section-auth one-time-code" />
      <input id="name" autocomplete="section-checkout billing name" />`;
    ['card', 'otp', 'name'].forEach(id => press(document.getElementById(id)!));

    expect(seen).toEqual([true, true, false]);
  });

  it('sees password fields and excluded ancestors inside open shadow roots', () => {
    document.body.innerHTML = `
      <div id="plain-host"></div>
      <div data-rudder-evidence="exclude"><div id="excluded-host"></div></div>`;
    const plainRoot = document.getElementById('plain-host')!.attachShadow({ mode: 'open' });
    plainRoot.innerHTML = '<input id="pw" type="password" /><input id="text" />';
    const excludedRoot = document.getElementById('excluded-host')!.attachShadow({ mode: 'open' });
    excludedRoot.innerHTML = '<input id="inner" />';

    press(plainRoot.getElementById('pw')!);
    press(plainRoot.getElementById('text')!);
    press(excludedRoot.getElementById('inner')!);

    expect(seen).toEqual([true, false, true]);
  });

  it('walks parent nodes when composedPath and Element.closest are not available', () => {
    // Plain objects stand in for IE11 nodes: no composedPath on the event and no closest on the nodes.
    const excludedContainer = {
      getAttribute: (name: string) => (name === 'data-rudder-evidence' ? 'exclude' : null),
    };
    const textInput = { type: 'text', getAttribute: () => null, parentNode: excludedContainer };
    const passwordInput = { type: 'password', getAttribute: () => null, parentNode: null };
    const otherInput = { type: 'text', getAttribute: () => null, parentNode: null };
    const eventFor = (target: unknown) => ({ target }) as unknown as Event;

    expect(isSensitiveEvent(eventFor(textInput))).toBe(true);
    expect(isSensitiveEvent(eventFor(passwordInput))).toBe(true);
    expect(isSensitiveEvent(eventFor(otherInput))).toBe(false);
    expect(isSensitiveEvent(eventFor(null))).toBe(false);
  });
});
