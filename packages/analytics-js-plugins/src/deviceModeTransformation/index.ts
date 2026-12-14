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
  getDestinationId,
  getNormalizedTransformationQueueOptions,
  getPayloadByteSize,
  hasValidDestinationIds,
  sendTransformedEventsToDestinations,
} from './utilities';
import { getDMTDeliveryPayload } from '../utilities/eventsDelivery';
import { QUEUE_NAME, REQUEST_TIMEOUT_MS } from './constants';
import { RetryQueue } from '../utilities/retryQueue/RetryQueue';
import type { DoneCallback, IQueue, QueueItem, QueueProcessCallbackInfo } from '../types/plugins';
import { BATCH_QUEUE_ITEM_TYPE } from '../utilities/retryQueue/constants';
import type { TransformationQueueItemData, TransformationRetryQueueItemData } from './types';
import {
  isErrRetryable,
  isUndefined,
  MEMORY_STORAGE,
  QueueStatuses,
} from '../shared-chunks/common';

const pluginName: PluginName = 'DeviceModeTransformation';

class TransformationQueue extends RetryQueue {
  override flushBatchOnPageLeave() {
    if (globalThis.document) {
      super.flushBatchOnPageLeave();
    }
  }

  override getBatchDispatchInfo(items: QueueItem[]) {
    const maxItems = this.batch.maxItems!;
    if (items.length > maxItems) {
      return { criteriaMet: false, criteriaExceeded: true };
    }
    const size = this.batchSizeCalcCb!(items.map(({ item }) => item));
    const oversized = size > this.batch.maxSize!;
    return {
      criteriaMet: oversized
        ? items.length === 1
        : size === this.batch.maxSize || items.length === maxItems,
      criteriaExceeded: items.length > 1 && oversized,
    };
  }

  override handleNewItemForBatch(entry: QueueItem) {
    const batchEntry = super.handleNewItemForBatch(entry);
    if (batchEntry) {
      const pending = this.getStorageEntry(QueueStatuses.BATCH_QUEUE) as QueueItem[] | null;
      if (pending?.length === 1 && this.getBatchDispatchInfo(pending).criteriaMet) {
        const singleton = pending[0]!;
        // Clear the retained singleton before dispatching the prefix, which can reenter enqueue.
        this.setStorageEntry(QueueStatuses.BATCH_QUEUE, []);
        this.pushToMainQueue(batchEntry);
        return this.genQueueItem(
          [singleton.item] as TransformationQueueItemData[],
          BATCH_QUEUE_ITEM_TYPE,
          singleton.reclaimed,
        );
      }
    }
    return batchEntry;
  }
}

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

      const Queue = finalQOpts.batch?.enabled ? TransformationQueue : RetryQueue;
      const eventsQueue = new Queue(
        // adding write key to the queue name to avoid conflicts
        `${QUEUE_NAME}_${writeKey}`,
        finalQOpts,
        (
          item: TransformationRetryQueueItemData,
          done: DoneCallback,
          qItemProcessInfo: QueueProcessCallbackInfo,
        ) => {
          const entries = Array.isArray(item) ? item : [item];
          const validItems = entries.filter(entry => hasValidDestinationIds(entry, errorHandler));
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

              if (
                !isUndefined(details?.error) &&
                isRetryable &&
                qItemProcessInfo.retryAttemptNumber !== qItemProcessInfo.maxRetryAttempts
              ) {
                done(details);
                return;
              }

              sendTransformedEventsToDestinations(
                state,
                pluginsManager,
                Array.isArray(item) ? payload.batch : payload.batch[0]!,
                result,
                details?.xhr?.status,
                errorHandler,
                logger,
              );
              done(null);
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
