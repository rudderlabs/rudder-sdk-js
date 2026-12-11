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

  const entryByOrderNo = new Map<number, BatchPayloadData>();
  destEntries.forEach(entry => {
    entryByOrderNo.set(entry.orderNo, entry);
  });

  const resultsByOrderNo = new Map<number, TransformedEvent[]>();
  const handledOrderNos = new Set<number>();
  const unmatchedSuccesses: TransformedEvent[] = [];
  let fallbackWholeBatch = false;

  const pushMatchedResult = (orderNo: number, tEvent: TransformedEvent) => {
    const existing = resultsByOrderNo.get(orderNo);
    if (existing) {
      existing.push(tEvent);
    } else {
      resultsByOrderNo.set(orderNo, [tEvent]);
    }
    handledOrderNos.add(orderNo);
  };

  destTransformedResult?.payload.forEach((tEvent: TransformedPayload) => {
    if (tEvent.status === '200') {
      if (entryByOrderNo.has(tEvent.orderNo)) {
        pushMatchedResult(tEvent.orderNo, tEvent.event);
      } else {
        unmatchedSuccesses.push(tEvent.event);
      }
      return;
    }

    const reason = getTransformationFailureReason(tEvent.status);

    if (dest.propagateEventsUntransformedOnError === true) {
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

      const matchedEntry = entryByOrderNo.get(tEvent.orderNo);
      if (matchedEntry) {
        if (!handledOrderNos.has(matchedEntry.orderNo)) {
          pushMatchedResult(matchedEntry.orderNo, matchedEntry.event);
        }
      } else {
        // Unmatched orderNo (e.g. orderNo 0 from transformBatch errors before server fix):
        // fall back for remaining unhandled events in this batch for this destination.
        fallbackWholeBatch = true;
      }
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

  // Assemble in input orderNo order. If unmatched 200 results (e.g. orderNo 0 from transformBatch)
  // coexist with an unmatched error, skip whole-batch fallback so already-transformed events
  // are not re-sent untransformed as duplicates.
  const eventsToSend: TransformedEvent[] = [];
  const shouldFallbackUnhandled = fallbackWholeBatch && unmatchedSuccesses.length === 0;

  destEntries.forEach(entry => {
    const matchedResults = resultsByOrderNo.get(entry.orderNo);
    if (matchedResults) {
      eventsToSend.push(...matchedResults);
    } else if (shouldFallbackUnhandled) {
      eventsToSend.push(entry.event);
    }
  });

  if (unmatchedSuccesses.length > 0) {
    eventsToSend.push(...unmatchedSuccesses);
  }

  return eventsToSend;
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

const sendTransformedBatchToDestinations = (
  state: ApplicationState,
  pluginsManager: IPluginsManager,
  batchEntries: BatchPayloadData[],
  result: any,
  status: number | undefined,
  errorHandler?: IErrorHandler,
  logger?: ILogger,
) => {
  const validEntries: BatchPayloadData[] = [];
  const allDestinationIds = new Set<string>();

  batchEntries.forEach(entry => {
    // Items that don't carry destination IDs don't belong to this queue
    // and cannot be delivered to any destination
    if (!Array.isArray(entry.destinationIds)) {
      const errMessage = DMT_INVALID_DESTINATION_IDS_ERROR(ACTION_TO_DROP_EVENT);
      void errorHandler?.onError({
        error: new Error(errMessage),
        context: DMT_PLUGIN,
        customMessage: errMessage,
      });
      return;
    }

    validEntries.push(entry);
    entry.destinationIds.forEach(id => {
      allDestinationIds.add(id);
    });
  });

  if (validEntries.length === 0) {
    return;
  }

  const destinations: Destination[] = state.nativeDestinations.initializedDestinations.value.filter(
    d => d && allDestinationIds.has(getDestinationId(d)),
  );

  const loggedDestinations: string[] = [];
  destinations.forEach(dest => {
    try {
      const destinationId = getDestinationId(dest);
      const destEntries = validEntries.filter(entry =>
        entry.destinationIds.includes(destinationId),
      );
      const eventsToSend =
        status === 200
          ? handleStatus200ForDestination(
              dest,
              destinationId,
              destEntries,
              result,
              loggedDestinations,
              logger,
            )
          : handleRequestFailureForDestination(
              dest,
              destinationId,
              destEntries,
              status,
              loggedDestinations,
              logger,
            );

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

const sendTransformedEventToDestinations = (
  state: ApplicationState,
  pluginsManager: IPluginsManager,
  destinationIds: string[],
  result: any,
  status: number | undefined,
  event: RudderEvent,
  errorHandler?: IErrorHandler,
  logger?: ILogger,
) => {
  if (!Array.isArray(destinationIds)) {
    const errMessage = DMT_INVALID_DESTINATION_IDS_ERROR(ACTION_TO_DROP_EVENT);
    void errorHandler?.onError({
      error: new Error(errMessage),
      context: DMT_PLUGIN,
      customMessage: errMessage,
    });
    return;
  }

  const destinations: Destination[] = state.nativeDestinations.initializedDestinations.value.filter(
    d => d && destinationIds.includes(getDestinationId(d)),
  );

  const loggedDestinations: string[] = [];
  destinations.forEach(dest => {
    try {
      const destinationId = getDestinationId(dest);
      let eventsToSend: TransformedEvent[] = [];

      switch (status) {
        case 200: {
          eventsToSend = handleSingleEventStatus200(
            dest,
            destinationId,
            event,
            result,
            loggedDestinations,
            logger,
          );
          break;
        }
        // Transformation server access denied (legacy single-event behavior preserved)
        case 404: {
          logOncePerDestination(destinationId, loggedDestinations, () => {
            logger?.warn(DMT_SERVER_ACCESS_DENIED_WARNING(DMT_PLUGIN));
          });
          eventsToSend = [event];
          break;
        }
        default: {
          eventsToSend = handleRequestFailureForDestination(
            dest,
            destinationId,
            [{ orderNo: 1, destinationIds, event }],
            status,
            loggedDestinations,
            logger,
          );
          break;
        }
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
