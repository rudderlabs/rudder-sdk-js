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
  TransformedEvent,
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

// Browser timers use a signed 32-bit delay. Larger values can fire immediately.
const MAX_TIMER_DELAY_MS = 2147483647;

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
    flushInterval:
      isPositiveFiniteNumber(batchInput.flushInterval) &&
      batchInput.flushInterval <= MAX_TIMER_DELAY_MS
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

const handleStatus200ForDestination = (
  dest: Destination,
  destinationId: string,
  input: BatchPayloadData[] | BatchPayloadData,
  result: string,
  loggedDestinations: string[],
  logger?: ILogger,
): TransformedEvent[] => {
  const response: TransformationResponsePayload = JSON.parse(result);
  const payload =
    response.transformedBatch.find(entry => entry.id === destinationId)?.payload ?? [];
  const propagate = dest.propagateEventsUntransformedOnError === true;
  const failure = payload.find(entry => entry.status !== '200');
  const logFailure = (ambiguous = false) => {
    if (!failure) {
      return;
    }
    logOncePerDestination(destinationId, loggedDestinations, () => {
      const sendOriginal = propagate && !ambiguous;
      const action = sendOriginal ? ACTION_TO_SEND_UNTRANSFORMED_EVENT : ACTION_TO_DROP_EVENT;
      logger?.[sendOriginal ? 'warn' : 'error'](
        DMT_TRANSFORMATION_UNSUCCESSFUL_ERROR(
          DMT_PLUGIN,
          dest.displayName,
          destinationId,
          failure.status === '410' ? 'Transformation is not available' : 'Unknown',
          ambiguous ? 'Dropping unmatched failures to avoid duplicate delivery' : action,
        ),
      );
    });
  };

  const eventsToSend: TransformedEvent[] = [];
  if (!Array.isArray(input)) {
    // Preserve server response order and per-result fallback for unbatched requests.
    logFailure();
    payload.forEach(entry => {
      if (entry.status === '200') {
        eventsToSend.push(entry.event);
      } else if (propagate) {
        eventsToSend.push(input.event);
      }
    });
    return eventsToSend;
  }

  // Keep a slot for every targeted input, including filtered results.
  const results = new Map<number, TransformedEvent[]>();
  input.forEach(({ orderNo }) => results.set(orderNo, []));
  const failures = new Set<number>();
  const unmatchedSuccesses: TransformedEvent[] = [];
  let unmatchedFailure = false;

  payload.forEach(tEvent => {
    const matched = results.get(tEvent.orderNo);
    if (tEvent.status === '200') {
      (matched ?? unmatchedSuccesses).push(tEvent.event);
    } else if (matched) {
      failures.add(tEvent.orderNo);
    } else {
      unmatchedFailure = true;
    }
  });

  // An unmatched success can belong to any input. Replaying all originals could duplicate it.
  const ambiguous = unmatchedFailure && unmatchedSuccesses.length > 0;
  logFailure(ambiguous);
  input.forEach(({ orderNo, event }) => {
    const matched = results.get(orderNo)!;
    if (matched.length > 0) {
      eventsToSend.push(...matched);
    }
    if (
      propagate &&
      (failures.has(orderNo) || (matched.length === 0 && unmatchedFailure && !ambiguous))
    ) {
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
  const propagate = dest.propagateEventsUntransformedOnError === true;
  logOncePerDestination(destinationId, loggedDestinations, () => {
    logger?.[propagate ? 'warn' : 'error'](
      DMT_REQUEST_FAILED_ERROR(
        DMT_PLUGIN,
        dest.displayName,
        destinationId,
        status,
        propagate ? ACTION_TO_SEND_UNTRANSFORMED_EVENT : ACTION_TO_DROP_EVENT,
      ),
    );
  });
  return propagate ? destEntries.map(entry => entry.event) : [];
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

const hasValidDestinationIds = (
  entry: BatchPayloadData | TransformationQueueItemData,
  errorHandler?: IErrorHandler,
): boolean => {
  if (Array.isArray(entry?.destinationIds)) {
    return true;
  }
  const errMessage = DMT_INVALID_DESTINATION_IDS_ERROR(ACTION_TO_DROP_EVENT);
  void errorHandler?.onError({
    error: new Error(errMessage),
    context: DMT_PLUGIN,
    customMessage: errMessage,
  });
  return false;
};

const sendTransformedEventsToDestinations = (
  state: ApplicationState,
  pluginsManager: IPluginsManager,
  input: BatchPayloadData[] | BatchPayloadData,
  result: any,
  status: number | undefined,
  errorHandler?: IErrorHandler,
  logger?: ILogger,
) => {
  // A one-item batch still uses the batch fallback policy, including for HTTP 404.
  const entries = (Array.isArray(input) ? input : [input]).filter(entry =>
    hasValidDestinationIds(entry, errorHandler),
  );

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
        eventsToSend = handleStatus200ForDestination(
          dest,
          destinationId,
          Array.isArray(input) ? destEntries : input,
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

// Blob encodes string parts as UTF-8 even in browsers that lack TextEncoder.
const getPayloadByteSize = (payload: string): number =>
  typeof TextEncoder === 'function'
    ? new TextEncoder().encode(payload).length
    : new Blob([payload]).size;

export {
  getNormalizedTransformationQueueOptions,
  getPayloadByteSize,
  createBatchPayload,
  hasValidDestinationIds,
  sendTransformedEventsToDestinations,
  logOncePerDestination,
  getDestinationId,
};
