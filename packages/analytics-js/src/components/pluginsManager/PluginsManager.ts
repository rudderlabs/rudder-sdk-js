import { batch, effect } from '@preact/signals-core';
import type {
  ExtensionPlugin,
  IPluginEngine,
} from '@rudderstack/analytics-js-common/types/PluginEngine';
import { getNonCloudDestinations } from '@rudderstack/analytics-js-common/utilities/destinations';
import type {
  IPluginsManager,
  PluginName,
} from '@rudderstack/analytics-js-common/types/PluginsManager';
import type { IErrorHandler, SDKError } from '@rudderstack/analytics-js-common/types/ErrorHandler';
import type { ILogger } from '@rudderstack/analytics-js-common/types/Logger';
import type { Nullable } from '@rudderstack/analytics-js-common/types/Nullable';
import { PLUGINS_MANAGER } from '@rudderstack/analytics-js-common/constants/loggerContexts';
import { isDefined, isFunction } from '@rudderstack/analytics-js-common/utilities/checks';
import {
  DEPRECATED_PLUGIN_WARNING,
  generateMisconfiguredPluginsWarning,
  NO_PLUGIN_FACTORY_EXPORTED_REASON,
  UNAVAILABLE_PLUGINS_ERROR,
  REMOTE_PLUGIN_LOAD_ERROR,
  UNKNOWN_PLUGINS_WARNING,
} from '../../constants/logMessages';
import { getRemotePluginUrl } from './federatedModulesBuildPluginImports';
import { setExposedGlobal } from '../utilities/globals';
import { state } from '../../state';
import {
  ConsentManagersToPluginNameMap,
  StorageEncryptionVersionsToPluginNameMap,
  DataPlaneEventsTransportToPluginNameMap,
} from '../configManager/constants';
import { deprecatedPluginsList, pluginNamesList } from './pluginNames';
import {
  getMandatoryPluginsMap,
  pluginsInventory,
  remotePluginsInventory,
} from './pluginsInventory';
import type { PluginsGroup } from './types';

// TODO: we may want to add chained plugins that pass their value to the next one
// TODO: add retry mechanism for getting remote plugins
// TODO: add timeout error mechanism for marking remote plugins that failed to load as failed in state
class PluginsManager implements IPluginsManager {
  engine: IPluginEngine;
  errorHandler: IErrorHandler;
  logger: ILogger;

  constructor(engine: IPluginEngine, errorHandler: IErrorHandler, logger: ILogger) {
    this.engine = engine;

    this.errorHandler = errorHandler;
    this.logger = logger;
    this.onError = this.onError.bind(this);
  }

  /**
   * Orchestrate the plugin loading and registering
   */
  init() {
    state.lifecycle.status.value = 'pluginsLoading';
    // Expose pluginsCDNPath to global object, so it can be used in the promise that determines
    // remote plugin cdn path to support proxied plugin remotes
    if (!__PLUGINS_BUNDLED__) {
      setExposedGlobal('pluginsCDNPath', state.lifecycle.pluginsCDNPath.value);
    }
    this.setActivePlugins();
    this.registerLocalPlugins();
    void this.registerRemotePlugins();
    this.attachEffects();
  }

  /**
   * Update state based on plugin loaded status
   */
  // eslint-disable-next-line class-methods-use-this
  attachEffects() {
    effect(() => {
      const isAllPluginsReady =
        state.plugins.activePlugins.value.length === 0 ||
        state.plugins.loadedPlugins.value.length + state.plugins.failedPlugins.value.length ===
          state.plugins.totalPluginsToLoad.value;

      if (isAllPluginsReady) {
        batch(() => {
          state.plugins.ready.value = true;
          // TODO: decide what to do if a plugin fails to load for any reason.
          //  Should we stop here or should we progress?
          state.lifecycle.status.value = 'pluginsReady';
        });
      }
    });
  }

  /**
   * Determine the list of plugins that should be loaded based on sourceConfig & load options
   */
  // eslint-disable-next-line class-methods-use-this
  getPluginsToLoadBasedOnConfig(): PluginName[] {
    // This contains the default plugins if load option has been omitted by user
    let pluginsToLoadFromConfig = state.plugins.pluginsToLoadFromConfig.value as PluginName[];

    if (!pluginsToLoadFromConfig) {
      return [];
    }

    // Filter deprecated plugins
    pluginsToLoadFromConfig = pluginsToLoadFromConfig.filter(pluginName => {
      if (deprecatedPluginsList.includes(pluginName)) {
        this.logger.warn(DEPRECATED_PLUGIN_WARNING(PLUGINS_MANAGER, pluginName));
        return false;
      }
      return true;
    });

    const pluginGroupsToProcess: PluginsGroup[] = [
      {
        configurationStatus: () => isDefined(state.dataPlaneEvents.eventsQueuePluginName.value),
        configurationStatusStr: 'Data plane events delivery is enabled',
        activePluginName: state.dataPlaneEvents.eventsQueuePluginName.value,
        supportedPlugins: Object.values(DataPlaneEventsTransportToPluginNameMap),
        shouldAddMissingPlugins: true,
      },
      {
        configurationStatus: () =>
          getNonCloudDestinations(state.nativeDestinations.configuredDestinations.value).length > 0,
        configurationStatusStr: 'Device mode destinations are connected to the source',
        supportedPlugins: ['DeviceModeDestinations', 'NativeDestinationQueue'] as PluginName[],
      },
      {
        configurationStatus: () =>
          getNonCloudDestinations(state.nativeDestinations.configuredDestinations.value).some(
            destination => destination.shouldApplyDeviceModeTransformation,
          ),
        configurationStatusStr:
          'Device mode transformations are enabled for at least one destination',
        supportedPlugins: ['DeviceModeTransformation'] as PluginName[],
      },
      {
        configurationStatus: () => isDefined(state.consents.activeConsentManagerPluginName.value),
        configurationStatusStr: 'Consent management is enabled',
        activePluginName: state.consents.activeConsentManagerPluginName.value,
        supportedPlugins: Object.values(ConsentManagersToPluginNameMap),
      },
      {
        configurationStatus: () => isDefined(state.storage.encryptionPluginName.value),
        configurationStatusStr: 'Storage encryption is enabled',
        activePluginName: state.storage.encryptionPluginName.value,
        supportedPlugins: Object.values(StorageEncryptionVersionsToPluginNameMap),
      },
      {
        configurationStatus: () => state.loadOptions.value.agentEvidence?.enabled === true,
        configurationStatusStr: 'Agent evidence collection is enabled',
        supportedPlugins: ['AgentEvidence'] as PluginName[],
        shouldAddMissingPlugins: true,
      },
      {
        configurationStatus: () => state.storage.migrate.value,
        configurationStatusStr: 'Storage migration is enabled',
        supportedPlugins: ['StorageMigrator'],
      },
    ];

    const addMissingPlugins = false;
    pluginGroupsToProcess.forEach(group => {
      if (group.configurationStatus()) {
        pluginsToLoadFromConfig = pluginsToLoadFromConfig.filter(
          group.activePluginName
            ? pluginName =>
                !(
                  pluginName !== group.activePluginName &&
                  group.supportedPlugins.includes(pluginName)
                )
            : pluginName => isDefined(pluginName), // pass through
        );

        this.addMissingPlugins(group, addMissingPlugins, pluginsToLoadFromConfig);
      } else {
        pluginsToLoadFromConfig = pluginsToLoadFromConfig.filter(
          group.basePlugins !== undefined
            ? pluginName =>
                !(
                  (group.basePlugins as PluginName[]).includes(pluginName) ||
                  group.supportedPlugins.includes(pluginName)
                )
            : pluginName => !group.supportedPlugins.includes(pluginName),
        );
      }
    });

    return [...(Object.keys(getMandatoryPluginsMap()) as PluginName[]), ...pluginsToLoadFromConfig];
  }

  private addMissingPlugins(
    group: PluginsGroup,
    addMissingPlugins: boolean,
    pluginsToLoadFromConfig: PluginName[],
  ) {
    const shouldAddMissingPlugins = group.shouldAddMissingPlugins || addMissingPlugins;
    let pluginsToConfigure;
    if (group.activePluginName) {
      pluginsToConfigure = [...(group.basePlugins || []), group.activePluginName] as PluginName[];
    } else {
      pluginsToConfigure = [...group.supportedPlugins];
    }

    const missingPlugins = pluginsToConfigure.filter(
      pluginName => !pluginsToLoadFromConfig.includes(pluginName),
    );
    if (missingPlugins.length > 0) {
      if (shouldAddMissingPlugins) {
        pluginsToLoadFromConfig.push(...missingPlugins);
      }

      this.logger.warn(
        generateMisconfiguredPluginsWarning(
          PLUGINS_MANAGER,
          group.configurationStatusStr,
          missingPlugins,
          shouldAddMissingPlugins,
        ),
      );
    }
  }

  /**
   * Determine the list of plugins that should be activated
   */
  setActivePlugins() {
    const pluginsToLoad = this.getPluginsToLoadBasedOnConfig();
    // Merging available mandatory and optional plugin name list
    const availablePlugins = [...Object.keys(pluginsInventory), ...pluginNamesList];
    const activePlugins: PluginName[] = [];
    const failedPlugins: string[] = [];

    pluginsToLoad.forEach(pluginName => {
      if (availablePlugins.includes(pluginName)) {
        activePlugins.push(pluginName);
      } else {
        failedPlugins.push(pluginName);
      }
    });

    if (failedPlugins.length > 0) {
      this.logger.warn(UNKNOWN_PLUGINS_WARNING(PLUGINS_MANAGER, failedPlugins));
    }

    batch(() => {
      state.plugins.totalPluginsToLoad.value = pluginsToLoad.length;
      state.plugins.activePlugins.value = activePlugins;
      state.plugins.failedPlugins.value = failedPlugins;
    });
  }

  /**
   * Register plugins that are direct imports to PluginEngine
   */
  registerLocalPlugins() {
    const unavailablePlugins: string[] = [];
    Object.entries(pluginsInventory).forEach(([pluginName, localPlugin]) => {
      if (state.plugins.activePlugins.value.includes(pluginName)) {
        if (isFunction(localPlugin)) {
          this.register([localPlugin()]);
        } else {
          unavailablePlugins.push(pluginName);
        }
      }
    });

    if (unavailablePlugins.length > 0) {
      state.plugins.failedPlugins.value = [
        ...state.plugins.failedPlugins.value,
        ...unavailablePlugins,
      ];
      this.logger.error(UNAVAILABLE_PLUGINS_ERROR(PLUGINS_MANAGER, unavailablePlugins));
    }
  }

  /**
   * Register plugins that are dynamic imports to PluginEngine
   */
  registerRemotePlugins() {
    const remotePluginsList = remotePluginsInventory(
      state.plugins.activePlugins.value as PluginName[],
    );

    const loadFailures: unknown[] = [];
    // Kept separate from state.plugins.failedPlugins, which also collects
    // unknown plugins from setActivePlugins, unavailable local plugins from
    // registerLocalPlugins and registration failures from register(). Reporting
    // the global list would attribute those to this remote load incident.
    const failedRemotePlugins: string[] = [];

    return Promise.all(
      Object.keys(remotePluginsList).map(async remotePluginKey => {
        await remotePluginsList[remotePluginKey as PluginName]()
          .then((remotePluginModule: any) => {
            // An intercepted chunk can parse yet export nothing; calling the
            // undefined factory blind reports a per-build minified name.
            const pluginFactory = remotePluginModule?.default;
            if (!isFunction(pluginFactory)) {
              throw new Error(NO_PLUGIN_FACTORY_EXPORTED_REASON);
            }

            this.register([pluginFactory()]);
          })
          .catch(err => {
            // TODO: add retry here if dynamic import fails
            failedRemotePlugins.push(remotePluginKey);
            state.plugins.failedPlugins.value = [
              ...state.plugins.failedPlugins.value,
              remotePluginKey,
            ];

            // A rejection is not guaranteed to be an Error, so without the
            // fallback the log reads "- undefined".
            const reason = (err as Error)?.message ?? String(err);
            this.logger.error(REMOTE_PLUGIN_LOAD_ERROR(PLUGINS_MANAGER, remotePluginKey, reason));

            loadFailures.push(err);
          });
      }),
    )
      .then(() => {
        // Plugins are fetched together, so what fails one import (a blocker, a
        // CDN outage) usually fails them all. The fan-out is one incident and
        // gets one report, raised only after every import has settled so it
        // names all of them.
        //
        // An import that never settles therefore means no report. That is
        // deliberate: a dynamic import has no timeout of its own, and holding a
        // timer open to salvage a partial report would spend page resources on
        // error reporting, which is the lowest priority thing the SDK does.
        if (failedRemotePlugins.length === 0) {
          return;
        }

        // Grouping on the message would split one bug across many groups, as
        // browsers phrase import failures differently. Group on the URL of the
        // first failed plugin, in active plugins order, so it does not depend
        // on which import settled first.
        const firstFailedPlugin = Object.keys(remotePluginsList).find(pluginName =>
          failedRemotePlugins.includes(pluginName),
        ) as PluginName;

        this.onError(
          // Both arrays are filled in the same catch, so their indexes line up
          // and the error reported is the one of the plugin grouped on.
          loadFailures[failedRemotePlugins.indexOf(firstFailedPlugin)],
          `Failed to load plugins: ${failedRemotePlugins.join(', ')}`,
          getRemotePluginUrl(firstFailedPlugin),
        );
      })
      .catch(err => {
        this.onError(err);
      });
  }

  /**
   * Extension point invoke that allows multiple plugins to be registered to it with error handling
   */
  invokeMultiple<T = any>(extPoint?: string, ...args: any[]): Nullable<T>[] {
    try {
      return this.engine.invokeMultiple(extPoint, ...args);
    } catch (e) {
      this.onError(e, extPoint);
      return [];
    }
  }

  /**
   * Extension point invoke that allows a single plugin to be registered to it with error handling
   */
  invokeSingle<T = any>(extPoint?: string, ...args: any[]): Nullable<T> {
    try {
      return this.engine.invokeSingle(extPoint, ...args);
    } catch (e) {
      this.onError(e, extPoint);
      return null;
    }
  }

  /**
   * Plugin engine register with error handling
   */
  register(plugins: ExtensionPlugin[]) {
    plugins.forEach(plugin => {
      try {
        this.engine.register(plugin, state);
      } catch (e) {
        state.plugins.failedPlugins.value = [...state.plugins.failedPlugins.value, plugin.name];
        this.onError(e, `Failed to register plugin "${plugin.name}"`);
      }
    });
  }

  // TODO: Implement reset API instead
  unregisterLocalPlugins() {
    Object.keys(pluginsInventory).forEach(pluginKey => {
      try {
        this.engine.unregister(pluginKey);
      } catch (e) {
        this.onError(e, `Failed to unregister plugin "${pluginKey}"`);
      }
    });
  }

  /**
   * Handle errors
   */
  onError(error: unknown, customMessage?: string, groupingHash?: string | SDKError): void {
    void this.errorHandler.onError({
      error,
      context: PLUGINS_MANAGER,
      customMessage,
      groupingHash,
    });
  }
}

export { PluginsManager };
