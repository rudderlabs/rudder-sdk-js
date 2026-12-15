import Wingify from '../../../src/integrations/Wingify/browser';
import { integrations } from '../../../src/integrations/index';

const destinationInfo = {
  areTransformationsConnected: false,
  destinationId: 'sample-destination-id',
};

const mockWingify = new Wingify(
  {
    accountId: '654331',
    settingsTolerance: 2000,
  },
  { loglevel: 'debug', loadOnlyIntegrations: { Wingify: { loadIntegration: true } } },
  destinationInfo,
);

describe('Wingify registry', () => {
  test('should be registered in integrations map', () => {
    expect(integrations.WINGIFY).toBeDefined();
    expect(typeof integrations.WINGIFY).toBe('function');
  });
});

describe('Wingify init tests', () => {
  let wingify;

  test('Testing init call of Wingify', () => {
    const appendedNodes = [];
    const appendChildSpy = jest.spyOn(document.head, 'appendChild').mockImplementation(node => {
      appendedNodes.push(node);
      return node;
    });

    wingify = new Wingify(
      {
        accountId: '654331',
        settingsTolerance: 2000,
      },
      { loglevel: 'debug', loadOnlyIntegrations: { Wingify: { loadIntegration: true } } },
      destinationInfo,
    );
    delete window.Wingify;
    delete window.WINGIFY;
    wingify.init();

    expect(window.Wingify).toBeDefined();
    expect(typeof window.Wingify.event).toBe('function');
    expect(typeof window.Wingify.visitor).toBe('function');
    expect(window.WINGIFY).toBeUndefined();

    const script = appendedNodes.find(
      node => node.tagName === 'SCRIPT' && node.src === 'https://edge.wingify.net/tag/654331.js',
    );
    expect(script).toBeDefined();

    appendChildSpy.mockRestore();
    delete window._wingify_code;
  });

  test('loads SmartCode for the default All integrations option', () => {
    const appendedNodes = [];
    const appendChildSpy = jest.spyOn(document.head, 'appendChild').mockImplementation(node => {
      appendedNodes.push(node);
      return node;
    });
    delete window._wingify_code;

    const wingify = new Wingify(
      { accountId: '654331', settingsTolerance: 2000 },
      { loglevel: 'debug', loadOnlyIntegrations: { All: true }, loadIntegration: true },
      destinationInfo,
    );
    wingify.init();

    expect(wingify.config.loadSmartCode).toBe(true);
    expect(wingify.isReady()).toBe(true);
    expect(
      appendedNodes.some(
        node => node.tagName === 'SCRIPT' && node.src === 'https://edge.wingify.net/tag/654331.js',
      ),
    ).toBe(true);

    appendChildSpy.mockRestore();
    delete window._wingify_code;
  });

  test('does not load SmartCode when the destination option is off, and still exports events', () => {
    const appendChildSpy = jest.spyOn(document.head, 'appendChild');
    delete window.Wingify;
    delete window._wingify_code;

    const wingify = new Wingify(
      { accountId: '654331', settingsTolerance: 2000, loadSmartCode: false },
      { loglevel: 'debug', loadOnlyIntegrations: { All: true }, loadIntegration: true },
      destinationInfo,
    );
    wingify.init();

    expect(appendChildSpy).not.toHaveBeenCalled();
    expect(wingify.isReady()).toBe(true);
    wingify.track({
      message: { event: 'Order Completed', properties: { total: 0, revenue: 10 } },
    });
    expect(window.Wingify.event).toBeDefined();
    const queued = window.Wingify.filter(entry => entry[0] === 'event');
    expect(queued).toEqual([
      [
        'event',
        'rudder.Order Completed',
        { total: 0, revenue: 10 },
        { source: 'rudderstack', ogName: 'Order Completed' },
      ],
    ]);
    expect(window.Wingify.some(entry => entry[0] === 'track.revenueConversion')).toBe(false);

    appendChildSpy.mockRestore();
  });

  test('a global loadIntegration false skips SmartCode even when the destination asks to load it', () => {
    const appendChildSpy = jest.spyOn(document.head, 'appendChild');
    delete window._wingify_code;

    const wingify = new Wingify(
      { accountId: '654331', settingsTolerance: 2000, loadSmartCode: true },
      {
        loglevel: 'debug',
        loadIntegration: false,
        loadOnlyIntegrations: { Wingify: { loadIntegration: true } },
      },
      destinationInfo,
    );
    wingify.init();

    expect(appendChildSpy).not.toHaveBeenCalled();
    expect(wingify.isReady()).toBe(true);

    appendChildSpy.mockRestore();
  });
});

describe('Wingify Track Event', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(mockWingify, 'init').mockImplementation(() => {
      window.Wingify = {
        push: jest.fn(),
        event: jest.fn(),
      };
      return Promise.resolve(window.Wingify);
    });
  });

  test('Track call without parameters', async () => {
    mockWingify.init();
    mockWingify.track({
      message: {
        context: {},
        event: 'buttonClicked',
      },
    });
    expect(window.Wingify.event).toHaveBeenCalled();
    expect(window.Wingify.event).toHaveBeenCalledWith(
      'rudder.buttonClicked',
      {},
      {
        ogName: 'buttonClicked',
        source: 'rudderstack',
      },
    );
  });

  test('Track call with parameters', async () => {
    mockWingify.init();
    mockWingify.track({
      message: {
        context: {},
        event: 'checkoutCompleted',
        properties: {
          category: 'Food',
          currency: 'INR',
          total: 123,
        },
      },
    });
    expect(window.Wingify.event).toHaveBeenCalled();
    expect(window.Wingify.event).toHaveBeenCalledWith(
      'rudder.checkoutCompleted',
      {
        category: 'Food',
        currency: 'INR',
        total: 123,
      },
      {
        ogName: 'checkoutCompleted',
        source: 'rudderstack',
      },
    );
  });
});

describe('Wingify Identify Event', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(mockWingify, 'init').mockImplementation(() => {
      window.Wingify = {
        push: jest.fn(),
        visitor: jest.fn(),
      };
      return Promise.resolve(window.Wingify);
    });
  });

  test('Visitor call with attributes', async () => {
    mockWingify.init();
    mockWingify.identify({
      message: {
        userId: 'rudder01',
        context: {
          traits: {
            email: 'abc@rudderstack.com',
            isRudderEvents: true,
          },
        },
      },
    });
    expect(window.Wingify.visitor).toHaveBeenCalledWith(
      {
        email: 'abc@rudderstack.com',
        isRudderEvents: true,
      },
      {
        source: 'rudderstack',
      },
    );
  });

  test('Visitor call with top-level traits when context has no traits', async () => {
    mockWingify.init();
    mockWingify.identify({
      message: {
        userId: 'rudder01',
        context: {},
        traits: {
          plan: 'enterprise',
        },
      },
    });
    expect(window.Wingify.visitor).toHaveBeenCalledWith(
      {
        plan: 'enterprise',
      },
      {
        source: 'rudderstack',
      },
    );
  });

  test('skips the call when the loaded SmartCode has no visitor function', () => {
    window.Wingify = { push: jest.fn(), event: jest.fn() };
    expect(() =>
      mockWingify.identify({ message: { userId: 'rudder01', traits: { plan: 'enterprise' } } }),
    ).not.toThrow();
    expect(window.Wingify.push).not.toHaveBeenCalled();
  });
});

describe('Wingify Track Event validation', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(mockWingify, 'init').mockImplementation(() => {
      window.Wingify = {
        push: jest.fn(),
        event: jest.fn(),
      };
      return Promise.resolve(window.Wingify);
    });
  });

  test('Track call with whitespace-only event name is rejected', () => {
    mockWingify.init();
    mockWingify.track({
      message: {
        context: {},
        event: '   ',
      },
    });
    expect(window.Wingify.event).not.toHaveBeenCalled();
  });
});
