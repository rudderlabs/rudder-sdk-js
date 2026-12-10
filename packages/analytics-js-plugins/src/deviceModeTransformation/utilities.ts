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
  const eventsToSend: TransformedEvent[] = [];
  const response: TransformationResponsePayload = JSON.parse(result);
  const destTransformedResult = response.transformedBatch.find(
    (e: TransformedBatch) => e.id === destinationId,
  );

  const entryByOrderNo = new Map<number, BatchPayloadData>();
  destEntries.forEach(entry => {
    entryByOrderNo.set(entry.orderNo, entry);
  });

  const handledOrderNos = new Set<number>();
  let fallbackWholeBatch = false;

  destTransformedResult?.payload.forEach((tEvent: TransformedPayload) => {
    if (tEvent.status === '200') {
      eventsToSend.push(tEvent.event);
      if (entryByOrderNo.has(tEvent.orderNo)) {
        handledOrderNos.add(tEvent.orderNo);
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
          eventsToSend.push(matchedEntry.event);
          handledOrderNos.add(matchedEntry.orderNo);
        }
      } else {
        // Unmatched orderNo (e.g. orderNo 0 from transformBatch errors before server fix):
        // fall back for all remaining events in this batch for this destination.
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

  if (fallbackWholeBatch) {
    destEntries.forEach(entry => {
      if (!handledOrderNos.has(entry.orderNo)) {
        eventsToSend.push(entry.event);
        handledOrderNos.add(entry.orderNo);
      }
    });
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
      errorHandler?.onError({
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
      let eventsToSend: TransformedEvent[] = [];

      switch (status) {
        case 200: {
          eventsToSend = handleStatus200ForDestination(
            dest,
            destinationId,
            destEntries,
            result,
            loggedDestinations,
            logger,
          );
          break;
        }
        // Transformation server access denied
        case 404: {
          logOncePerDestination(destinationId, loggedDestinations, () => {
            logger?.warn(DMT_SERVER_ACCESS_DENIED_WARNING(DMT_PLUGIN));
          });
          eventsToSend = destEntries.map(entry => entry.event);
          break;
        }
        default: {
          eventsToSend = handleRequestFailureForDestination(
            dest,
            destinationId,
            destEntries,
            status,
            loggedDestinations,
            logger,
          );
          break;
        }
      }

      eventsToSend.forEach((tEvent?: TransformedEvent) => {
        if (isNonEmptyObject(tEvent)) {
          pluginsManager.invokeSingle(
            NATIVE_DEST_EXT_POINT,
            state,
            tEvent,
            dest,
            errorHandler,
            logger,
          );
        }
      });
    } catch (err) {
      errorHandler?.onError({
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
) => {
  sendTransformedBatchToDestinations(
    state,
    pluginsManager,
    [{ orderNo: 1, destinationIds, event }],
    result,
    status,
    errorHandler,
    logger,
  );
};

export {
  getNormalizedTransformationQueueOptions,
  createBatchPayload,
  createPayload,
  sendTransformedBatchToDestinations,
  sendTransformedEventToDestinations,
  logOncePerDestination,
  getDestinationId,
};
