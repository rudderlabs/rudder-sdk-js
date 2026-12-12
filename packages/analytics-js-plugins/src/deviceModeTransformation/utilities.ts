import type { RudderEvent } from '@rudderstack/analytics-js-common/types/Event';
import type { Nullable } from '@rudderstack/analytics-js-common/types/Nullable';
import type { Destination } from '@rudderstack/analytics-js-common/types/Destination';
import type { ApplicationState } from '@rudderstack/analytics-js-common/types/ApplicationState';
import type { IPluginsManager } from '@rudderstack/analytics-js-common/types/PluginsManager';
import type { IErrorHandler } from '@rudderstack/analytics-js-common/types/ErrorHandler';
import type { ILogger } from '@rudderstack/analytics-js-common/types/Logger';
import type {
  BatchOpts,
  QueueOpts,
  TransformationQueueOpts,
} from '@rudderstack/analytics-js-common/types/LoadOptions';
import type {
  BatchPayloadData,
  TransformationQueueItemData,
  TransformationRequestPayload,
  TransformationResponsePayload,
  TransformedBatch,
  TransformedEvent,
  TransformedPayload,
} from './types';
import {
  DEFAULT_DMT_BATCH_FLUSH_INTERVAL_MS,
  DEFAULT_DMT_MAX_BATCH_ITEMS,
  DEFAULT_TRANSFORMATION_QUEUE_OPTIONS,
  DMT_PLUGIN,
} from './constants';
import {
  DMT_EXCEPTION,
  DMT_INVALID_DESTINATION_IDS_ERROR,
  DMT_REQUEST_FAILED_ERROR,
  DMT_SERVER_ACCESS_DENIED_WARNING,
  DMT_TRANSFORMATION_UNSUCCESSFUL_ERROR,
} from './logMessages';
import { isNonEmptyObject, isObjectLiteralAndNotNull } from '../shared-chunks/common';

const NATIVE_DEST_EXT_POINT = 'destinationsEventsQueue.enqueueEventToDestination';
const ACTION_TO_SEND_UNTRANSFORMED_EVENT = 'Sending untransformed event';
const ACTION_TO_DROP_EVENT = 'Dropping the event';

const isPositiveFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(Math.round(value)) && value > 0;

/**
 * Normalizes device-mode transformation queue options.
 * Batching is opt-in and disabled unless `transformationQueueOptions.batch.enabled === true`.
 */
const getNormalizedTransformationQueueOptions = (
  transformationQueueOptions?: TransformationQueueOpts,
): QueueOpts => {
  const baseOptions: QueueOpts = { ...DEFAULT_TRANSFORMATION_QUEUE_OPTIONS };

  if (
    !isObjectLiteralAndNotNull(transformationQueueOptions) ||
    !isObjectLiteralAndNotNull(transformationQueueOptions.batch) ||
    transformationQueueOptions.batch.enabled !== true
  ) {
    return baseOptions;
  }

  const batchInput = transformationQueueOptions.batch;
  const batch: BatchOpts = {
    enabled: true,
    maxItems:
      Number.isInteger(batchInput.maxItems) && (batchInput.maxItems as number) > 0
        ? (batchInput.maxItems as number)
        : DEFAULT_DMT_MAX_BATCH_ITEMS,
    flushInterval: isPositiveFiniteNumber(batchInput.flushInterval)
      ? batchInput.flushInterval
      : DEFAULT_DMT_BATCH_FLUSH_INTERVAL_MS,
    ...(isPositiveFiniteNumber(batchInput.maxSize) ? { maxSize: batchInput.maxSize } : {}),
  };

  return {
    ...baseOptions,
    batch,
  };
};

/**
 * Generates a transformation request payload for one or more queued events.
 * Uses a per-request 1-based counter for `orderNo` so each event in a batch is uniquely identified.
 */
const createBatchPayload = (
  items: TransformationQueueItemData[],
): TransformationRequestPayload => ({
  metadata: {
    'Custom-Authorization': items.length > 0 ? items[0]!.token : null,
  },
  batch: items.map((item, index) => ({
    orderNo: index + 1,
    destinationIds: item.destinationIds,
    event: item.event,
  })),
});

/**
 * A helper function that will take rudderEvent and generate
 * a batch payload that will be sent to transformation server
 *
 */
const createPayload = (
  event: RudderEvent,
  destinationIds: string[],
  token: Nullable<string>,
): TransformationRequestPayload => createBatchPayload([{ event, destinationIds, token }]);

/**
 * Helper function to get destination identifier consistently
 */
const getDestinationId = (dest: Destination): string => dest.originalId ?? dest.id;

/**
 * Helper function to log once per destination to avoid duplicate messages
 */
const logOncePerDestination = (
  destinationId: string,
  loggedDestinations: string[],
  logFn: () => void,
): void => {
  if (!loggedDestinations.includes(destinationId)) {
    loggedDestinations.push(destinationId);
    logFn();
  }
};

const getTransformationFailureReason = (status: string): string =>
  status === '410' ? 'Transformation is not available' : 'Unknown';

const handleStatus200ForDestination = (
  dest: Destination,
  destinationId: string,
  destEntries: BatchPayloadData[],
  result: any,
  loggedDestinations: string[],
  logger?: ILogger,
): TransformedEvent[] => {
  const response: TransformationResponsePayload = JSON.parse(result);
  const destTransformedResult = response.transformedBatch.find(
    (e: TransformedBatch) => e.id === destinationId,
  );

  // Keep a slot for every targeted input, including filtered results.
  const results = new Map<number, TransformedEvent[]>();
  destEntries.forEach(({ orderNo }) => results.set(orderNo, []));
  const failures = new Set<number>();
  const unmatchedSuccesses: TransformedEvent[] = [];
  let unmatchedFailure = false;
  let failure: TransformedPayload | undefined;

  destTransformedResult?.payload.forEach(tEvent => {
    const matched = results.get(tEvent.orderNo);
    if (tEvent.status === '200') {
      (matched ?? unmatchedSuccesses).push(tEvent.event);
    } else {
      failure ??= tEvent;
      if (matched) {
        failures.add(tEvent.orderNo);
      } else {
        unmatchedFailure = true;
      }
    }
  });

  // An unmatched success can belong to any input. Replaying all originals could duplicate it.
  const propagate = dest.propagateEventsUntransformedOnError === true;
  const ambiguous = unmatchedFailure && unmatchedSuccesses.length > 0;
  if (failure) {
    const reason = getTransformationFailureReason(failure.status);
    logOncePerDestination(destinationId, loggedDestinations, () => {
      if (propagate && !ambiguous) {
        logger?.warn(
          DMT_TRANSFORMATION_UNSUCCESSFUL_ERROR(
            DMT_PLUGIN,
            dest.displayName,
            destinationId,
            reason,
            ACTION_TO_SEND_UNTRANSFORMED_EVENT,
          ),
        );
      } else {
        logger?.error(
          DMT_TRANSFORMATION_UNSUCCESSFUL_ERROR(
            DMT_PLUGIN,
            dest.displayName,
            destinationId,
            reason,
            ambiguous
              ? 'Dropping unmatched failures to avoid duplicate delivery'
              : ACTION_TO_DROP_EVENT,
          ),
        );
      }
    });
  }

  const eventsToSend: TransformedEvent[] = [];
  destEntries.forEach(({ orderNo, event }) => {
    const matched = results.get(orderNo)!;
    if (matched.length > 0) {
      eventsToSend.push(...matched);
    } else if (propagate && (failures.has(orderNo) || (unmatchedFailure && !ambiguous))) {
      eventsToSend.push(event);
    }
  });
  return eventsToSend.concat(unmatchedSuccesses);
};

const handleRequestFailureForDestination = (
  dest: Destination,
  destinationId: string,
  destEntries: BatchPayloadData[],
  status: number | undefined,
  loggedDestinations: string[],
  logger?: ILogger,
): TransformedEvent[] => {
  if (dest.propagateEventsUntransformedOnError === true) {
    logOncePerDestination(destinationId, loggedDestinations, () => {
      logger?.warn(
        DMT_REQUEST_FAILED_ERROR(
          DMT_PLUGIN,
          dest.displayName,
          destinationId,
          status,
          ACTION_TO_SEND_UNTRANSFORMED_EVENT,
        ),
      );
    });
    return destEntries.map(entry => entry.event);
  }

  logOncePerDestination(destinationId, loggedDestinations, () => {
    logger?.error(
      DMT_REQUEST_FAILED_ERROR(
        DMT_PLUGIN,
        dest.displayName,
        destinationId,
        status,
        ACTION_TO_DROP_EVENT,
      ),
    );
  });
  return [];
};

const deliverEventsToDestination = (
  state: ApplicationState,
  pluginsManager: IPluginsManager,
  dest: Destination,
  eventsToSend: TransformedEvent[],
  errorHandler?: IErrorHandler,
  logger?: ILogger,
) => {
  eventsToSend.forEach((tEvent?: TransformedEvent) => {
    if (isNonEmptyObject(tEvent)) {
      pluginsManager.invokeSingle(NATIVE_DEST_EXT_POINT, state, tEvent, dest, errorHandler, logger);
    }
  });
};

const handleSingleEventStatus200 = (
  dest: Destination,
  destinationId: string,
  event: RudderEvent,
  result: any,
  loggedDestinations: string[],
  logger?: ILogger,
): TransformedEvent[] => {
  const eventsToSend: TransformedEvent[] = [];
  const response: TransformationResponsePayload = JSON.parse(result);
  const destTransformedResult = response.transformedBatch.find(
    (e: TransformedBatch) => e.id === destinationId,
  );
  destTransformedResult?.payload.forEach((tEvent: TransformedPayload) => {
    if (tEvent.status === '200') {
      eventsToSend.push(tEvent.event);
      return;
    }

    const reason = getTransformationFailureReason(tEvent.status);
    if (dest.propagateEventsUntransformedOnError === true) {
      eventsToSend.push(event);
      logOncePerDestination(destinationId, loggedDestinations, () => {
        logger?.warn(
          DMT_TRANSFORMATION_UNSUCCESSFUL_ERROR(
            DMT_PLUGIN,
            dest.displayName,
            destinationId,
            reason,
            ACTION_TO_SEND_UNTRANSFORMED_EVENT,
          ),
        );
      });
    } else {
      logOncePerDestination(destinationId, loggedDestinations, () => {
        logger?.error(
          DMT_TRANSFORMATION_UNSUCCESSFUL_ERROR(
            DMT_PLUGIN,
            dest.displayName,
            destinationId,
            reason,
            ACTION_TO_DROP_EVENT,
          ),
        );
      });
    }
  });
  return eventsToSend;
};

const sendTransformedBatchToDestinations = (
  state: ApplicationState,
  pluginsManager: IPluginsManager,
  input: BatchPayloadData[] | BatchPayloadData,
  result: any,
  status: number | undefined,
  errorHandler?: IErrorHandler,
  logger?: ILogger,
) => {
  // A one-item batch still uses the batch fallback policy, including for HTTP 404.
  const entries = (Array.isArray(input) ? input : [input]).filter(entry => {
    if (Array.isArray(entry.destinationIds)) {
      return true;
    }
    const errMessage = DMT_INVALID_DESTINATION_IDS_ERROR(ACTION_TO_DROP_EVENT);
    void errorHandler?.onError({
      error: new Error(errMessage),
      context: DMT_PLUGIN,
      customMessage: errMessage,
    });
    return false;
  });

  const destinations = state.nativeDestinations.initializedDestinations.value;
  const loggedDestinations: string[] = [];
  destinations.forEach(dest => {
    if (!dest) {
      return;
    }
    const destinationId = getDestinationId(dest);
    const destEntries = entries.filter(entry => entry.destinationIds.includes(destinationId));
    if (destEntries.length === 0) {
      return;
    }

    try {
      let eventsToSend: TransformedEvent[];
      if (status === 200) {
        eventsToSend = Array.isArray(input)
          ? handleStatus200ForDestination(
              dest,
              destinationId,
              destEntries,
              result,
              loggedDestinations,
              logger,
            )
          : handleSingleEventStatus200(
              dest,
              destinationId,
              input.event,
              result,
              loggedDestinations,
              logger,
            );
      } else if (status === 404 && !Array.isArray(input)) {
        logOncePerDestination(destinationId, loggedDestinations, () => {
          logger?.warn(DMT_SERVER_ACCESS_DENIED_WARNING(DMT_PLUGIN));
        });
        eventsToSend = [input.event];
      } else {
        eventsToSend = handleRequestFailureForDestination(
          dest,
          destinationId,
          destEntries,
          status,
          loggedDestinations,
          logger,
        );
      }

      deliverEventsToDestination(state, pluginsManager, dest, eventsToSend, errorHandler, logger);
    } catch (err) {
      void errorHandler?.onError({
        error: err,
        context: DMT_PLUGIN,
        customMessage: DMT_EXCEPTION(dest.displayName, dest.id),
      });
    }
  });
};

const sendTransformedEventToDestinations = (
  state: ApplicationState,
  pluginsManager: IPluginsManager,
  destinationIds: string[],
  result: any,
  status: number | undefined,
  event: RudderEvent,
  errorHandler?: IErrorHandler,
  logger?: ILogger,
) =>
  sendTransformedBatchToDestinations(
    state,
    pluginsManager,
    { orderNo: 1, destinationIds, event },
    result,
    status,
    errorHandler,
    logger,
  );

const getUtf8ByteLengthFallback = (value: string): number => {
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
};

const getPayloadByteSize = (payload: string): number =>
  typeof TextEncoder === 'function'
    ? new TextEncoder().encode(payload).length
    : getUtf8ByteLengthFallback(payload);

export {
  getNormalizedTransformationQueueOptions,
  getPayloadByteSize,
  createBatchPayload,
  createPayload,
  sendTransformedBatchToDestinations,
  sendTransformedEventToDestinations,
  logOncePerDestination,
  getDestinationId,
};
