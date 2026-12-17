import {
  getNonCloudDestinations,
  isNonCloudDestination,
  isHybridModeDestination,
  getDestinationUserFriendlyId,
} from '../../src/utilities/destinations';
import { destinations } from '../../__fixtures__/fixtures';
import type { Destination } from '../../src/types/Destination';

describe('Destination utilities', () => {
  describe('getNonCloudDestinations', () => {
    it('should get non-cloud destinations', () => {
      const actualOutcome = getNonCloudDestinations(destinations);
      expect(actualOutcome).toHaveLength(3);
    });
  });

  describe('isNonCloudDestination', () => {
    it('should detect if destination is non-cloud', () => {
      const hybridDestination = isNonCloudDestination(destinations[0] as Destination);
      expect(hybridDestination).toBeTruthy();

      const nativeDest = isNonCloudDestination(destinations[1] as Destination);
      expect(nativeDest).toBeTruthy();

      const cloudDest = isNonCloudDestination(destinations[2] as Destination);
      expect(cloudDest).toBeFalsy();
    });
  });

  describe('isHybridModeDestination', () => {
    it('should detect if a destination is hybrid', () => {
      const hybridDestination = isHybridModeDestination(destinations[0] as Destination);
      expect(hybridDestination).toBeTruthy();

      const cloudDest = isHybridModeDestination(destinations[2] as Destination);
      expect(cloudDest).toBeFalsy();
    });

    it('should not classify a device destination that sends via the native SDK as hybrid', () => {
      expect(isHybridModeDestination(destinations[1] as Destination)).toBe(false);
    });

    it('should classify a legacy destination that sends via the server as hybrid', () => {
      expect(isHybridModeDestination(destinations[3] as Destination)).toBe(true);
    });

    it('should ignore the legacy flag when connectionMode is set', () => {
      const destination = {
        config: { connectionMode: 'device', useNativeSDKToSend: false },
      } as unknown as Destination;
      expect(isHybridModeDestination(destination)).toBe(false);
    });
  });

  describe('getDestinationUserFriendlyId', () => {
    it('should get the user friendly id for a destination', () => {
      const userFriendlyId = getDestinationUserFriendlyId(
        destinations[0]!.displayName,
        destinations[0]!.id,
      );
      expect(userFriendlyId).toBe('GA4-for-JS-SDK-Hybrid___dummyDestinationId');

      const userFriendlyId2 = getDestinationUserFriendlyId(
        destinations[1]!.displayName,
        destinations[1]!.id,
      );
      expect(userFriendlyId2).toBe('GA4-for-JS-SDK-Device___dummyDestinationId2');
    });

    it.each([
      [undefined, '___dummyId'],
      [null, '___dummyId'],
      [42, '42___dummyId'],
    ])('should build the user friendly id when displayName is %p', (displayName, expected) => {
      // the source config response is not schema-checked, so this arrives non-string in the wild
      expect(getDestinationUserFriendlyId(displayName as any, 'dummyId')).toBe(expected);
    });

    it('should build the user friendly id on an engine without String.prototype.replaceAll', () => {
      // Restore the descriptor, not just the value: plain assignment after delete would
      // recreate replaceAll as enumerable and make later tests order-dependent.
      const descriptor = Object.getOwnPropertyDescriptor(String.prototype, 'replaceAll');
      // @ts-expect-error simulating a legacy JS engine where the polyfill did not load
      delete String.prototype.replaceAll;
      try {
        expect(getDestinationUserFriendlyId('GA4 for JS SDK Hybrid', 'dummyDestinationId')).toBe(
          'GA4-for-JS-SDK-Hybrid___dummyDestinationId',
        );
      } finally {
        Object.defineProperty(String.prototype, 'replaceAll', descriptor as PropertyDescriptor);
      }
    });
  });
});
