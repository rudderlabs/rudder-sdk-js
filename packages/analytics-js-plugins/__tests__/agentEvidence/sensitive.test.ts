import { shouldDropKeyTiming } from '../../src/agentEvidence/sensitive';

describe('AgentEvidence - key timing check', () => {
  let seen: boolean[];
  const record = (event: Event) => seen.push(shouldDropKeyTiming(event));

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

  it('measures ordinary text controls', () => {
    document.body.innerHTML = '<input id="name" /><textarea id="notes"></textarea>';
    press(document.getElementById('name')!);
    press(document.getElementById('notes')!);

    expect(seen).toEqual([false, false]);
  });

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

  it('fails closed for closed shadow roots and for origins that are not text controls', () => {
    document.body.innerHTML = '<div id="closed-host"></div><button id="button">Buy</button>';
    const closedRoot = document.getElementById('closed-host')!.attachShadow({ mode: 'closed' });
    closedRoot.innerHTML = '<input id="secret" type="password" />';

    press(closedRoot.getElementById('secret')!);
    press(document.getElementById('button')!);
    press(document.body);

    expect(seen).toEqual([true, true, true]);
  });

  it('walks parent nodes when composedPath and Element.closest are not available', () => {
    // Plain objects stand in for IE11 nodes: no composedPath on the event and no closest on the nodes.
    const excludedContainer = {
      getAttribute: (name: string) => (name === 'data-rudder-evidence' ? 'exclude' : null),
    };
    const node = (props: Record<string, unknown>) => ({
      tagName: 'INPUT',
      type: 'text',
      getAttribute: () => null,
      parentNode: null,
      ...props,
    });
    const eventFor = (target: unknown) => ({ target }) as unknown as Event;

    expect(shouldDropKeyTiming(eventFor(node({ parentNode: excludedContainer })))).toBe(true);
    expect(shouldDropKeyTiming(eventFor(node({ type: 'password' })))).toBe(true);
    expect(shouldDropKeyTiming(eventFor(node({})))).toBe(false);
    expect(shouldDropKeyTiming(eventFor(node({ tagName: 'DIV', isContentEditable: true })))).toBe(
      false,
    );
    expect(shouldDropKeyTiming(eventFor(null))).toBe(true);
  });
});
