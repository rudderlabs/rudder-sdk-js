import type { Destination } from '../types/Destination';

/**
 * A function to filter and return non cloud mode destinations
 * A destination is considered non cloud mode if it is not a cloud mode destination or if it is a hybrid mode destination
 * @param destination
 *
 * @returns boolean
 */
const isNonCloudDestination = (destination: Destination): boolean =>
  Boolean(
    destination.config.connectionMode !== 'cloud' ||
    destination.config.useNativeSDKToSend === true || // the legacy flag indicates device mode when true
    destination.config.useNativeSDK === true,
  );

// The legacy flag only applies when connectionMode is absent
const isHybridModeDestination = (destination: Destination): boolean =>
  destination.config.connectionMode
    ? destination.config.connectionMode === 'hybrid'
    : destination.config.useNativeSDKToSend === false;

/**
 * A function to filter and return non cloud mode destinations
 * @param destinations
 *
 * @returns destinations
 */
const getNonCloudDestinations = (destinations: Destination[]): Destination[] | [] =>
  destinations.filter(isNonCloudDestination);

/**
 * A function to get the user friendly id for a destination
 * Replaces all spaces with hyphens and appends the id to the display name
 * @param displayName The display name of the destination
 * @param id The id of the destination
 *
 * @returns the user friendly id
 */
const getDestinationUserFriendlyId = (displayName: string, id: string): string =>
  // displayName comes from the source config response, so it is not guaranteed to be a string
  `${String(displayName ?? '').replace(/ /g, '-')}___${id}`;

export {
  isNonCloudDestination,
  getNonCloudDestinations,
  isHybridModeDestination,
  getDestinationUserFriendlyId,
};
