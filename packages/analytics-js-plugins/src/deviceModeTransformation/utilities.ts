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

/**
 * Generates a transformation request payload for one or more queued events.
 * Uses a per-request 1-based counter for `orderNo` so each event in a batch is uniquely identified.
 */
const createPayload = (items: TransformationQueueItemData[]): TransformationRequestPayload => {
  const payload = {
    metadata: {
      'Custom-Authorization': items.length > 0 ? items[0]!.token : null,
    },
    batch: items.map((item, index) => ({
      orderNo: index + 1,
      destinationIds: item.destinationIds,
      event: item.event,
    })),
  };
  return payload;
};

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

const sendTransformedEventToDestinations = (
  state: ApplicationState,
  pluginsManager: IPluginsManager,
  input: BatchPayloadData[] | BatchPayloadData,
  result: any,
  status: number | undefined,
  errorHandler?: IErrorHandler,
  logger?: ILogger,
) => {
  const NATIVE_DEST_EXT_POINT = 'destinationsEventsQueue.enqueueEventToDestination';
  const ACTION_TO_SEND_UNTRANSFORMED_EVENT = 'Sending untransformed event';
  const ACTION_TO_DROP_EVENT = 'Dropping the event';

  const entries = (Array.isArray(input) ? input : [input]).filter(entry =>
    hasValidDestinationIds(entry, errorHandler),
  );

  const destinations: Destination[] = state.nativeDestinations.initializedDestinations.value;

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
      let eventsToSend: TransformedEvent[] = [];
      // A one-item batch still uses the batch fallback policy, including for HTTP 404.
      switch (status === 404 && Array.isArray(input) ? undefined : status) {
        case 200: {
          const response: TransformationResponsePayload = JSON.parse(result);
          const destTransformedResult = response.transformedBatch.find(
            (e: TransformedBatch) => e.id === destinationId,
          );
          const payload = destTransformedResult?.payload ?? [];
          const propagate = dest.propagateEventsUntransformedOnError === true;
          const failure = payload.find(entry => entry.status !== '200');
          const logFailure = (ambiguous = false) => {
            if (!failure) {
              return;
            }
            logOncePerDestination(destinationId, loggedDestinations, () => {
              const sendOriginal = propagate && !ambiguous;
              const action = sendOriginal
                ? ACTION_TO_SEND_UNTRANSFORMED_EVENT
                : ACTION_TO_DROP_EVENT;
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

          if (Array.isArray(input)) {
            eventsToSend = collectBatchEvents(destEntries, payload, propagate, logFailure);
            break;
          }

          logFailure();
          payload.forEach((tEvent: TransformedPayload) => {
            if (tEvent.status === '200') {
              eventsToSend.push(tEvent.event);
            } else if (propagate) {
              eventsToSend.push(input.event);
            }
          });

          break;
        }
        // Transformation server access denied
        case 404: {
          logOncePerDestination(destinationId, loggedDestinations, () => {
            logger?.warn(DMT_SERVER_ACCESS_DENIED_WARNING(DMT_PLUGIN));
          });
          eventsToSend.push(destEntries[0]!.event);
          break;
        }
        default: {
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
            eventsToSend = destEntries.map(entry => entry.event);
          } else {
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
          }
          break;
        }
      }
      eventsToSend?.forEach((tEvent?: TransformedEvent) => {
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
      void errorHandler?.onError({
        error: err,
        context: DMT_PLUGIN,
        customMessage: DMT_EXCEPTION(dest.displayName, dest.id),
      });
    }
  });
};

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

const collectBatchEvents = (
  input: BatchPayloadData[],
  payload: TransformedPayload[],
  propagate: boolean,
  logFailure: (ambiguous: boolean) => void,
): TransformedEvent[] => {
  const eventsToSend: TransformedEvent[] = [];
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

const hasValidDestinationIds = (
  entry: BatchPayloadData | TransformationQueueItemData,
  errorHandler?: IErrorHandler,
): boolean => {
  if (Array.isArray(entry?.destinationIds)) {
    return true;
  }
  const errMessage = DMT_INVALID_DESTINATION_IDS_ERROR('Dropping the event');
  void errorHandler?.onError({
    error: new Error(errMessage),
    context: DMT_PLUGIN,
    customMessage: errMessage,
  });
  return false;
};

// Blob encodes string parts as UTF-8 even in browsers that lack TextEncoder.
const getPayloadByteSize = (payload: string): number =>
  typeof TextEncoder === 'function'
    ? new TextEncoder().encode(payload).length
    : new Blob([payload]).size;

export {
  createPayload,
  sendTransformedEventToDestinations,
  logOncePerDestination,
  getDestinationId,
  getNormalizedTransformationQueueOptions,
  getPayloadByteSize,
  hasValidDestinationIds,
};
