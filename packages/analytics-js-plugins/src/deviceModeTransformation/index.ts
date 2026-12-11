/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable no-param-reassign */
import type { ApplicationState } from '@rudderstack/analytics-js-common/types/ApplicationState';
import type {
  IPluginsManager,
  PluginName,
} from '@rudderstack/analytics-js-common/types/PluginsManager';
import type { RudderEvent } from '@rudderstack/analytics-js-common/types/Event';
import type { Destination } from '@rudderstack/analytics-js-common/types/Destination';
import type { IErrorHandler } from '@rudderstack/analytics-js-common/types/ErrorHandler';
import type { ILogger } from '@rudderstack/analytics-js-common/types/Logger';
import type { ExtensionPlugin } from '@rudderstack/analytics-js-common/types/PluginEngine';
import type { IHttpClient } from '@rudderstack/analytics-js-common/types/HttpClient';
import type { IStoreManager } from '@rudderstack/analytics-js-common/types/Store';
import {
  createBatchPayload,
  createPayload,
  getDestinationId,
  getNormalizedTransformationQueueOptions,
  getPayloadByteSize,
  sendTransformedBatchToDestinations,
  sendTransformedEventToDestinations,
} from './utilities';
import { getDMTDeliveryPayload } from '../utilities/eventsDelivery';
import { DMT_PLUGIN, QUEUE_NAME, REQUEST_TIMEOUT_MS } from './constants';
import { DMT_INVALID_DESTINATION_IDS_ERROR } from './logMessages';
import { RetryQueue } from '../utilities/retryQueue/RetryQueue';
import type { DoneCallback, IQueue, QueueProcessCallbackInfo } from '../types/plugins';
import type { TransformationQueueItemData, TransformationRetryQueueItemData } from './types';
import {
  isErrRetryable,
  isUndefined,
  MEMORY_STORAGE,
  QueueStatuses,
} from '../shared-chunks/common';

const pluginName: PluginName = 'DeviceModeTransformation';

const DeviceModeTransformation = (): ExtensionPlugin => ({
  name: pluginName,
  deps: [],
  initialize: (state: ApplicationState) => {
    state.plugins.loadedPlugins.value = [...state.plugins.loadedPlugins.value, pluginName];
  },
  transformEvent: {
    init(
      state: ApplicationState,
      pluginsManager: IPluginsManager,
      httpClient: IHttpClient,
      storeManager: IStoreManager,
      errorHandler?: IErrorHandler,
      logger?: ILogger,
    ) {
      const writeKey = state.lifecycle.writeKey.value as string;
      httpClient.setAuthHeader(writeKey);

      const finalQOpts = getNormalizedTransformationQueueOptions(
        state.loadOptions.value.transformationQueueOptions,
      );

      const eventsQueue = new RetryQueue(
        // adding write key to the queue name to avoid conflicts
        `${QUEUE_NAME}_${writeKey}`,
        finalQOpts,
        (
          item: TransformationRetryQueueItemData,
          done: DoneCallback,
          qItemProcessInfo: QueueProcessCallbackInfo,
        ) => {
          if (Array.isArray(item)) {
            const validItems: TransformationQueueItemData[] = [];
            item.forEach(entry => {
              if (!Array.isArray(entry?.destinationIds)) {
                const errMessage = DMT_INVALID_DESTINATION_IDS_ERROR('Dropping the event');
                void errorHandler?.onError({
                  error: new Error(errMessage),
                  context: DMT_PLUGIN,
                  customMessage: errMessage,
                });
              } else {
                validItems.push(entry);
              }
            });

            if (validItems.length === 0) {
              done(null);
              return;
            }

            const payload = createBatchPayload(validItems);

            httpClient.getAsyncData({
              url: `${state.lifecycle.activeDataplaneUrl.value}/transform`,
              options: {
                method: 'POST',
                data: getDMTDeliveryPayload(payload, logger) as string,
                sendRawData: true,
              },
              isRawResponse: true,
              timeout: REQUEST_TIMEOUT_MS,
              callback: (result, details) => {
                const isRetryable = isErrRetryable(details?.xhr?.status ?? 0);

                // If there is no error, or the error is not retryable, or the attempt number is the max retry attempts, then attempt send the events to the destinations
                if (
                  isUndefined(details?.error) ||
                  !isRetryable ||
                  qItemProcessInfo.retryAttemptNumber === qItemProcessInfo.maxRetryAttempts
                ) {
                  sendTransformedBatchToDestinations(
                    state,
                    pluginsManager,
                    payload.batch,
                    result,
                    details?.xhr?.status,
                    errorHandler,
                    logger,
                  );

                  done(null);
                } else {
                  // Requeue the batch as the error is retryable.
                  done(details);
                }
              },
            });

            return;
          }

          const payload = createPayload(item.event, item.destinationIds, item.token);

          httpClient.getAsyncData({
            url: `${state.lifecycle.activeDataplaneUrl.value}/transform`,
            options: {
              method: 'POST',
              data: getDMTDeliveryPayload(payload, logger) as string,
              sendRawData: true,
            },
            isRawResponse: true,
            timeout: REQUEST_TIMEOUT_MS,
            callback: (result, details) => {
              const isRetryable = isErrRetryable(details?.xhr?.status ?? 0);

              // If there is no error, or the error is not retryable, or the attempt number is the max retry attempts, then attempt send the event to the destinations
              if (
                isUndefined(details?.error) ||
                !isRetryable ||
                qItemProcessInfo.retryAttemptNumber === qItemProcessInfo.maxRetryAttempts
              ) {
                sendTransformedEventToDestinations(
                  state,
                  pluginsManager,
                  item.destinationIds,
                  result,
                  details?.xhr?.status,
                  item.event,
                  errorHandler,
                  logger,
                );

                done(null);
              } else {
                // Requeue the item as the error is retryable.
                done(details);
              }
            },
          });
        },
        storeManager,
        MEMORY_STORAGE,
        logger,
        (batchItems: TransformationQueueItemData[]): number =>
          getPayloadByteSize(getDMTDeliveryPayload(createBatchPayload(batchItems), logger) ?? ''),
      );

      return eventsQueue;
    },

    enqueue(
      state: ApplicationState,
      eventsQueue: IQueue,
      event: RudderEvent,
      destinations: Destination[],
    ) {
      // Collect unique destination IDs for transformation
      // For cloned destinations, getDestinationId returns originalId to ensure uniqueness
      const destinationIds: string[] = [];
      destinations.forEach(d => {
        const id = getDestinationId(d);
        if (!destinationIds.includes(id)) {
          destinationIds.push(id);
        }
      });

      const token = state.session.authToken.value;

      // Flush pending batch items first if authToken changed, since Custom-Authorization is per request
      const retryQueue = eventsQueue as RetryQueue;
      if (retryQueue.batch?.enabled) {
        const pendingBatch = retryQueue.getStorageEntry(QueueStatuses.BATCH_QUEUE);
        if (
          Array.isArray(pendingBatch) &&
          pendingBatch.length > 0 &&
          (pendingBatch[0]?.item as TransformationQueueItemData | undefined)?.token !== token
        ) {
          retryQueue.flushBatch();
        }
      }

      eventsQueue.addItem({
        event,
        destinationIds,
        token,
      } as TransformationQueueItemData);
    },
  },
});

export { DeviceModeTransformation };

export default DeviceModeTransformation;
