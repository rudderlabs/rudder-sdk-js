import { observeSummary } from '../../src/agentEvidence/summary';

describe('AgentEvidence - summary collector', () => {
  let clock: number;
  let nowSpy: jest.SpyInstance;
  let collector: ReturnType<typeof observeSummary>;

  beforeEach(() => {
    clock = 0;
    nowSpy = jest.spyOn(window.performance, 'now').mockImplementation(() => clock);
    document.body.innerHTML = `
      <input id="name" />
      <input id="pw" type="password" />
      <input id="card" autocomplete="cc-number" />
      <div data-rudder-evidence="exclude"><input id="custom" /></div>`;
    collector = observeSummary(window);
  });

  afterEach(() => {
    collector.stop();
    nowSpy.mockRestore();
  });

  const at = (t: number, target: EventTarget, event: Event) => {
    clock = t;
    target.dispatchEvent(event);
  };
  const mouse = (t: number, type: string, button = 0) =>
    at(t, window, new MouseEvent(type, { button }));
  const key = (t: number, id: string, type: string, code = 'KeyA', repeat = false) =>
    at(
      t,
      document.getElementById(id)!,
      new KeyboardEvent(type, { code, key: 'a', repeat, bubbles: true }),
    );

  it('counts short clicks, click holds and clicks without a preceding mouse move', () => {
    // Agent-like click: no move before it, held 1.5 ms.
    mouse(100, 'mousedown');
    mouse(101.5, 'mouseup');
    // Human-like click: a move 100 ms before it, held 90 ms.
    mouse(200, 'mousemove');
    mouse(300, 'mousedown');
    mouse(390, 'mouseup');

    expect(collector.take()).toMatchObject({
      clicks: 2,
      shortClicks: 1,
      clickHoldMsSum: 91.5,
      clickHoldMsMin: 1.5,
      mouseMoves: 1,
      clicksNoMove: 1,
    });
  });

  it('ignores drags, orphan mouseup events and pairs presses per button', () => {
    mouse(0, 'mouseup');
    mouse(10, 'mousedown', 0);
    mouse(3000, 'mouseup', 0);
    mouse(4000, 'mousedown', 2);
    mouse(4001, 'mouseup', 0);
    mouse(4002, 'mouseup', 2);

    expect(collector.take()).toMatchObject({ clicks: 1, shortClicks: 1, clickHoldMsMin: 2 });
  });

  it('counts key holds and burst key gaps without storing key values', () => {
    key(0, 'name', 'keydown', 'KeyA');
    key(0.3, 'name', 'keyup', 'KeyA');
    key(0.5, 'name', 'keydown', 'KeyB');
    key(0.8, 'name', 'keyup', 'KeyB');
    // A human-like key press after a 120 ms gap, held 90 ms.
    key(120.5, 'name', 'keydown', 'KeyC');
    key(210.5, 'name', 'keyup', 'KeyC');

    const delta = collector.take();
    expect(delta).toMatchObject({
      keys: 3,
      shortKeys: 2,
      keyHoldMsSum: 90.6,
      keyGaps: 2,
      burstKeyGaps: 1,
      keyGapMsSum: 120.5,
    });
    expect(JSON.stringify(delta)).not.toMatch(/Key[ABC]|"a"/);
  });

  it('skips auto-repeat key events and pauses longer than the gap limit', () => {
    key(0, 'name', 'keydown', 'KeyA');
    key(500, 'name', 'keydown', 'KeyA', true);
    key(600, 'name', 'keyup', 'KeyA');
    key(5000, 'name', 'keydown', 'KeyB');
    key(5080, 'name', 'keyup', 'KeyB');

    expect(collector.take()).toMatchObject({ keys: 2, keyGaps: 0, burstKeyGaps: 0 });
  });

  it('skips hold pairing when event.code is empty while keeping key gaps and ignoring event.key', () => {
    const press = (t: number, type: string, key: string) =>
      at(
        t,
        document.getElementById('name')!,
        new KeyboardEvent(type, { code: '', key, bubbles: true }),
      );
    // Overlapping presses without event.code must not pair across keys and create a false short hold.
    press(0, 'keydown', 'a');
    press(68, 'keydown', 'b');
    press(70, 'keyup', 'a');
    press(140, 'keyup', 'b');

    expect(collector.take()).toMatchObject({
      keys: 0,
      shortKeys: 0,
      keyHoldMsSum: 0,
      keyGaps: 1,
      burstKeyGaps: 0,
      keyGapMsSum: 68,
    });
  });

  it('drops key timing on password, card and customer-excluded fields and counts the presses', () => {
    key(0, 'pw', 'keydown');
    key(0.2, 'pw', 'keyup');
    key(1, 'card', 'keydown', 'Digit4');
    key(1.2, 'card', 'keyup', 'Digit4');
    key(2, 'custom', 'keydown', 'KeyB');
    key(2.2, 'custom', 'keyup', 'KeyB');

    expect(collector.take()).toMatchObject({
      keys: 0,
      shortKeys: 0,
      keyGaps: 0,
      excludedKeys: 3,
    });
  });

  it('counts paste and touch events', () => {
    at(1, document.getElementById('name')!, new Event('paste', { bubbles: true }));
    at(2, window, new Event('touchstart'));

    expect(collector.take()).toMatchObject({ pastes: 1, touchEvents: 1 });
  });

  it('drops key timing on a password field inside an open shadow root', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<input id="shadow-pw" type="password" />';
    const input = root.getElementById('shadow-pw')!;
    const press = (t: number, type: string) =>
      at(t, input, new KeyboardEvent(type, { code: 'KeyA', bubbles: true, composed: true }));
    press(0, 'keydown');
    press(0.2, 'keyup');

    expect(collector.take()).toMatchObject({ keys: 0, excludedKeys: 1 });
  });

  it('returns only the change since the previous take', () => {
    mouse(1, 'mousemove');
    mouse(2, 'mousedown');
    mouse(3, 'mouseup');
    collector.take();
    mouse(4, 'mousemove');

    expect(collector.take()).toMatchObject({ mouseMoves: 1, clicks: 0, clickHoldMsMin: null });
    expect(collector.elapsedMs()).toBe(4);
  });

  it('stops counting after stop()', () => {
    collector.stop();
    mouse(1, 'mousemove');

    expect(collector.take().mouseMoves).toBe(0);
  });
});
