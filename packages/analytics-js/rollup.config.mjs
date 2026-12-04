import { cdnBuildMetadata } from '../../scripts/build-metadata.mjs';
import path from 'path';
import babel from '@rollup/plugin-babel';
import commonjs from '@rollup/plugin-commonjs';
import resolve from '@rollup/plugin-node-resolve';
import replace from '@rollup/plugin-replace';
import terser from '@rollup/plugin-terser';
import json from '@rollup/plugin-json';
import { visualizer } from 'rollup-plugin-visualizer';
import filesize from 'rollup-plugin-filesize';
import livereload from 'rollup-plugin-livereload';
import serve from 'rollup-plugin-serve';
import htmlTemplate from 'rollup-plugin-generate-html-template';
import typescript from 'rollup-plugin-typescript2';
import nodePolyfills from 'rollup-plugin-polyfill-node';
import { DEFAULT_EXTENSIONS } from '@babel/core';
import del from 'rollup-plugin-delete';
import dts from 'rollup-plugin-dts';
import alias from '@rollup/plugin-alias';
import federation from '@originjs/vite-plugin-federation';
import externalGlobals from 'rollup-plugin-external-globals';
import * as dotenv from 'dotenv';
import pkg from './package.json' with { type: 'json' };

dotenv.config({ quiet: true });
const baseCdnUrl = process.env.BASE_CDN_URL
  ? process.env.BASE_CDN_URL.replace(/\/+$/, '')
  : 'https://cdn.rudderlabs.com';
const isLegacyBuild = process.env.BROWSERSLIST_ENV !== 'modern';
const additionalWatchPaths = isLegacyBuild
  ? ['../analytics-js-plugins/src/**', '../analytics-js-common/src/**']
  : [];
const variantSubfolder = isLegacyBuild ? '/legacy' : '/modern';
const isLiteBuild = process.env.LITE_BUILD === 'true';
const bundledPluginsList = process.env.BUNDLED_PLUGINS;
const isDynamicCustomBuild = Boolean(bundledPluginsList);
const bundleAllPlugins = isLegacyBuild || bundledPluginsList === 'all';
const isContentScriptBuild = process.env.NO_EXTERNAL_HOST;
const isModuleFederatedBuild = !isDynamicCustomBuild && !isLegacyBuild && !isLiteBuild;
const sourceMapType =
  process.env.PROD_DEBUG === 'inline' ? 'inline' : process.env.PROD_DEBUG === 'true';
const cdnPath = isDynamicCustomBuild ? `dynamicCdnBundle` : `cdn`;
let remotePluginsBasePath = process.env.REMOTE_MODULES_BASE_PATH ?? `${baseCdnUrl}/v3`;
remotePluginsBasePath = remotePluginsBasePath?.endsWith('/')
  ? remotePluginsBasePath
  : `${remotePluginsBasePath}/`;
let destSDKBaseURL = process.env.DEST_SDK_BASE_URL ?? `${baseCdnUrl}/v3`;
destSDKBaseURL = destSDKBaseURL?.endsWith('/') ? destSDKBaseURL : `${destSDKBaseURL}/`;
const outDirNpmRoot = `dist/npm`;

// index.d.mts and index.d.cts each declare their own RudderAnalytics, so augmenting Window in both
// conflicts (TS2717) in programs that load both. Move the augmentation to one shared file that
// accepts either format's types, as ESM and CJS consumers construct different classes.
const sharedGlobalTypes = () => {
  let globalTypes;
  return {
    name: 'shared-global-types',
    renderChunk(code) {
      const block = /\ndeclare global \{\n {4}interface Window \{\n([\s\S]*?)\n {4}\}\n\}\n/;
      const match = code.match(block);
      if (!match) {
        this.error('Window augmentation not found in the bundled types');
      }
      const body = match[1].replace(/^ {4}/gm, '');
      const exported = [...code.matchAll(/^export (?:type )?\{([^}]+)\};$/gm)].flatMap(
        ([, names]) => names.split(',').map(name => name.trim()),
      );
      const sharedBody = exported.reduce(
        (acc, name) => acc.replace(new RegExp(`\\b${name}\\b`, 'g'), `Esm.${name} | Cjs.${name}`),
        body,
      );
      // An ESM file may import CJS types, so no resolution-mode attribute (TS 5.3+) is needed
      globalTypes = `import type * as Esm from './index.mjs';\nimport type * as Cjs from './index.cjs';\n\ndeclare global {\n  interface Window {\n${sharedBody}\n  }\n}\n\nexport {};\n`;
      return `/// <reference path="./global.d.ts" />\n${code.replace(block, '\n')}`;
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'global.d.ts', source: globalTypes });
    },
  };
};
const outDirCDNRoot = `dist/${cdnPath}`;
let outDirNpm = `${outDirNpmRoot}${variantSubfolder}`;
const outDirCDN = `${outDirCDNRoot}${variantSubfolder}`;
const distName = 'rsa';
const modName = 'rudderanalytics';
const remotePluginsExportsFilename = `rsa-plugins`;
const remotePluginsHostPromise = `Promise.resolve(window.RudderStackGlobals && window.RudderStackGlobals.app && window.RudderStackGlobals.app.pluginsCDNPath ? \`\${window.RudderStackGlobals.app.pluginsCDNPath}/${remotePluginsExportsFilename}.js\` : \`${remotePluginsBasePath}/${remotePluginsExportsFilename}.js\`)`;
const moduleType = process.env.MODULE_TYPE || 'cdn';
const lockDepsVersion = process.env.LOCK_DEPS_VERSION === 'true';
const isCDNPackageBuild = moduleType === 'cdn';
// The CDN modern core is only ever served by the loading snippet, whose feature probe admits
// Chrome/Edge 80, Firefox 74 and Safari/iOS 14 and up, so it can skip down-levelling `?.`/`??`.
// npm builds and the remote plugin chunks keep the browserslist floor: npm consumers pick the
// build at bundle time with no probe, and the plugins they fetch from the CDN skip their bundler.
const cdnModernTargets =
  isCDNPackageBuild && !isLegacyBuild && !isDynamicCustomBuild
    ? {
        chrome: '80',
        edge: '80',
        firefox: '74',
        safari: '14',
        ios: '14',
        opera: '67',
        samsung: '13',
      }
    : undefined;
let polyfillIoUrl = 'https://polyfill-fastly.io/v3/polyfill.min.js';

// For Chrome extension as content script any references in code to third party URLs
// throw violations at approval phase even if relevant code is not used
if (isContentScriptBuild) {
  polyfillIoUrl = '';
}

// Set paths for other bundling variant named exports contents
if (isContentScriptBuild) {
  outDirNpm = `${outDirNpm}/content-script`;
} else if (isLiteBuild) {
  outDirNpm = `${outDirNpm}/lite`;
} else if (isDynamicCustomBuild) {
  outDirNpm = `${outDirNpm}/bundled`;
}

// Compute the variant name based on build flags
const getVariantName = () => {
  // CDN builds will use window.rudderAnalyticsBuildType at runtime
  // So we inject a special marker that will be replaced at runtime
  if (isCDNPackageBuild) {
    return 'CDN_RUNTIME_VALUE'; // Special marker - will be handled in context.ts
  }

  const variantParts = [];

  // Add legacy prefix if applicable
  if (isLegacyBuild) {
    variantParts.push('legacy');
  }

  // Determine the variant type
  if (isContentScriptBuild) {
    variantParts.push('content-script');
  } else if (isLiteBuild) {
    variantParts.push('lite');
  } else if (bundledPluginsList === 'all') {
    variantParts.push('bundled');
  }

  // Return assembled variant name or 'modern'/'legacy' for default exports
  if (variantParts.length > 0) {
    return variantParts.join('-');
  }

  // Default export: legacy or modern
  return isLegacyBuild ? 'legacy' : 'modern';
};

const variantName = getVariantName();

// Configuration to exclude plugin imports for generated bundle
const getExternalsConfig = () => {
  const externalGlobalsConfig = {};

  if (isModuleFederatedBuild) {
    externalGlobalsConfig['./bundledBuildPluginImports'] = '{}';
    return externalGlobalsConfig;
  } else {
    externalGlobalsConfig['./federatedModulesBuildPluginImports'] = '{}';
  }

  if (bundledPluginsList === 'all') {
    return externalGlobalsConfig;
  }

  // Lite build: exclude agent evidence, device mode, storage legacy, and linker plugins
  if (isLiteBuild) {
    externalGlobalsConfig['@rudderstack/analytics-js-plugins/agentEvidence'] = '{}';
    externalGlobalsConfig['@rudderstack/analytics-js-plugins/deviceModeDestinations'] = '{}';
    externalGlobalsConfig['@rudderstack/analytics-js-plugins/deviceModeTransformation'] = '{}';
    externalGlobalsConfig['@rudderstack/analytics-js-plugins/nativeDestinationQueue'] = '{}';
    externalGlobalsConfig['@rudderstack/analytics-js-plugins/googleLinker'] = '{}';
    externalGlobalsConfig['@rudderstack/analytics-js-plugins/storageEncryptionLegacy'] = '{}';
    externalGlobalsConfig['@rudderstack/analytics-js-plugins/storageMigrator'] = '{}';
    return externalGlobalsConfig;
  }

  if (isDynamicCustomBuild) {
    if (!bundledPluginsList.includes('BeaconQueue')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/beaconQueue'] = '{}';
    }

    if (!bundledPluginsList.includes('AgentEvidence')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/agentEvidence'] = '{}';
    }

    if (!bundledPluginsList.includes('CustomConsentManager')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/customConsentManager'] = '{}';
    }

    if (!bundledPluginsList.includes('DeviceModeDestinations')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/deviceModeDestinations'] = '{}';
    }

    if (!bundledPluginsList.includes('DeviceModeTransformation')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/deviceModeTransformation'] = '{}';
    }

    if (!bundledPluginsList.includes('ExternalAnonymousId')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/externalAnonymousId'] = '{}';
    }

    if (!bundledPluginsList.includes('GoogleLinker')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/googleLinker'] = '{}';
    }

    if (!bundledPluginsList.includes('IubendaConsentManager')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/iubendaConsentManager'] = '{}';
    }

    if (!bundledPluginsList.includes('KetchConsentManager')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/ketchConsentManager'] = '{}';
    }

    if (!bundledPluginsList.includes('NativeDestinationQueue')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/nativeDestinationQueue'] = '{}';
    }

    if (!bundledPluginsList.includes('OneTrustConsentManager')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/oneTrustConsentManager'] = '{}';
    }

    if (!bundledPluginsList.includes('StorageEncryption')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/storageEncryption'] = '{}';
    }

    if (!bundledPluginsList.includes('StorageEncryptionLegacy')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/storageEncryptionLegacy'] = '{}';
    }

    if (!bundledPluginsList.includes('StorageMigrator')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/storageMigrator'] = '{}';
    }

    if (!bundledPluginsList.includes('XhrQueue') && bundledPluginsList.includes('BeaconQueue')) {
      externalGlobalsConfig['@rudderstack/analytics-js-plugins/xhrQueue'] = '{}';
    }
  }

  return externalGlobalsConfig;
};

// Output in console to assist debugging bundle builds
const configSummaryOutput = () => {
  if (isLiteBuild) {
    const excludedPlugins = Object.keys(getExternalsConfig());
    console.log(
      `Lite Bundle. Excluding plugins (via externals config): ${excludedPlugins.join(', ')}`,
    );
  } else if (isDynamicCustomBuild) {
    console.log(`Custom Bundle. Including plugins: ${bundledPluginsList}`);
  }

  if (isLegacyBuild) {
    console.log(`Legacy Bundle.`);
  }

  if (isModuleFederatedBuild) {
    console.log(`Federated Modules Bundle.`);
  }

  console.log(`Replaces imports in build time: `, getExternalsConfig());
};

export function getDefaultConfig(distName) {
  const version = process.env.VERSION || 'dev-snapshot';
  const isLocalServerEnabled = isCDNPackageBuild && process.env.DEV_SERVER;
  configSummaryOutput();

  return {
    watch: {
      include: ['src/**', ...additionalWatchPaths],
    },
    external: [/rudderAnalyticsRemotePlugins\/.*/, ...Object.keys(pkg.peerDependencies || {})],
    onwarn(warning, warn) {
      // Silence 'this' has been rewritten to 'undefined' warning
      // https://rollupjs.org/guide/en/#error-this-is-undefined
      if (warning.code === 'THIS_IS_UNDEFINED') {
        return;
      }

      warn(warning);
    },
    plugins: [
      replace({
        preventAssignment: true,
        __PLUGINS_BUNDLED__: bundleAllPlugins || isLiteBuild,
        __IS_LEGACY_BUILD__: isLegacyBuild,
        __IS_LITE_BUILD__: isLiteBuild,
        __PACKAGE_VERSION__: `'${version}'`,
        __MODULE_TYPE__: `'${moduleType}'`,
        __BUILD_VARIANT__: `'${variantName}'`,
        __LOCK_DEPS_VERSION__: lockDepsVersion,
        __RS_POLYFILLIO_SDK_URL__: `'${polyfillIoUrl || ''}'`,
        __RS_BUGSNAG_RELEASE_STAGE__: `'${process.env.BUGSNAG_RELEASE_STAGE || 'production'}'`,
        __BASE_CDN_URL__: `'${baseCdnUrl}'`,
        __REPOSITORY_URL__: `'${pkg.repository.url}'`,
      }),
      alias({
        entries: [
          {
            find: '@rudderstack/analytics-js',
            replacement: path.resolve('../analytics-js/src'),
          },
          {
            find: '@rudderstack/analytics-js-plugins',
            replacement: path.resolve('../analytics-js-plugins/src'),
          },
          {
            find: '@rudderstack/analytics-js-common',
            replacement: path.resolve('../analytics-js-common/src'),
          },
          {
            find: '@rudderstack/analytics-js-cookies',
            replacement: path.resolve('../analytics-js-cookies/src'),
          },
          {
            find: '@rudderstack/analytics-js-integrations',
            replacement: path.resolve('../analytics-js-integrations/src'),
          },
        ],
      }),
      resolve({
        jsnext: true,
        browser: true,
        preferBuiltins: false,
        extensions: ['.js', '.ts', '.mjs'],
      }),
      nodePolyfills({
        include: ['crypto'],
      }),
      commonjs({
        include: /node_modules/,
        requireReturnsDefault: 'auto',
      }),
      json(),
      typescript({
        tsconfig: './tsconfig.json',
        useTsconfigDeclarationDir: true,
      }),
      babel({
        compact: true,
        babelHelpers: 'bundled',
        exclude: ['node_modules/@babel/**', 'node_modules/core-js/**'],
        extensions: [...DEFAULT_EXTENSIONS, '.ts'],
        sourcemap: sourceMapType,
        ...(cdnModernTargets && { targets: cdnModernTargets }),
      }),
      externalGlobals(getExternalsConfig()),
      !isLegacyBuild &&
        federation({
          remotes: {
            rudderAnalyticsRemotePlugins: {
              // use promise to set the path to allow override via loadOption value in case of proxy
              // https://github.com/originjs/vite-plugin-federation#externaltype-urlpromise
              external: remotePluginsHostPromise,
              externalType: 'promise',
              format: 'esm',
            },
          },
        }),
      process.env.UGLIFY === 'true' &&
        terser({
          maxWorkers: 4,
          safari10: isLegacyBuild,
          ecma: isLegacyBuild ? 2015 : 2017,
          format: {
            comments: false,
          },
        }),
      filesize({
        showBrotliSize: true,
      }),
      process.env.VISUALIZER === 'true' &&
        visualizer({
          filename: `./stats/${distName}.html`,
          title: `Rollup Visualizer - ${distName}`,
          sourcemap: true,
          open: true,
          gzipSize: true,
          brotliSize: true,
        }),
      isLocalServerEnabled &&
        htmlTemplate({
          template: process.env.TEST_FILE_PATH || 'public/index.html',
          target: 'index.html',
          attrs: ['async'],
          replaceVars: {
            __WRITE_KEY__: process.env.WRITE_KEY,
            __DATAPLANE_URL__: process.env.DATAPLANE_URL,
            __CONFIG_SERVER_HOST__: process.env.CONFIG_SERVER_HOST,
            __DEST_SDK_BASE_URL__: destSDKBaseURL,
            __PLUGINS_BASE_URL__: remotePluginsBasePath,
            __SDK_BUNDLE_FILENAME__: distName,
            __CUSTOM_DEVICE_MODE_DESTINATION_ID__: process.env.CUSTOM_DEVICE_MODE_DESTINATION_ID,
          },
        }),
      isLocalServerEnabled &&
        serve({
          // Opens the demo page by default; pass NO_BROWSER_OPEN (see the start:*:no-open scripts)
          // to serve without opening a tab, e.g. for automated e2e runs.
          open: !process.env.NO_BROWSER_OPEN,
          openPage: `/${cdnPath}/${isLegacyBuild ? 'legacy' : 'modern'}/iife/index.html`,
          contentBase: ['dist'],
          host: 'localhost',
          port: 3001,
          headers: {
            'Access-Control-Allow-Origin': '*',
          },
        }),
      isLocalServerEnabled && livereload(),
      isCDNPackageBuild &&
        !isDynamicCustomBuild &&
        cdnBuildMetadata(pkg, isLegacyBuild ? 'legacy' : 'modern'),
    ],
  };
}

const outputFilesNpm = [
  {
    entryFileNames: `index.mjs`,
    dir: outDirNpm + '/esm/',
    format: 'esm',
    name: modName,
    sourcemap: sourceMapType,
    generatedCode: {
      preset: isLegacyBuild ? 'es5' : 'es2015',
    },
  },
  {
    entryFileNames: `index.cjs`,
    dir: outDirNpm + '/cjs',
    format: 'cjs',
    name: modName,
    sourcemap: sourceMapType,
    generatedCode: {
      preset: isLegacyBuild ? 'es5' : 'es2015',
    },
  },
  {
    entryFileNames: `index.js`,
    dir: outDirNpm + '/umd',
    format: 'umd',
    name: modName,
    sourcemap: sourceMapType,
    generatedCode: {
      preset: isLegacyBuild ? 'es5' : 'es2015',
    },
  },
];

const outputFilesCdn = [
  {
    entryFileNames: `${distName}${process.env.UGLIFY === 'true' ? '.min' : ''}.js`,
    dir: outDirCDN + '/iife',
    format: 'iife',
    name: modName,
    sourcemap: sourceMapType,
    generatedCode: {
      preset: isLegacyBuild ? 'es5' : 'es2015',
    },
  },
];

const buildConfig = () => {
  return {
    ...getDefaultConfig(distName),
  };
};

const buildEntries = () => {
  const outputFiles = isCDNPackageBuild ? outputFilesCdn : outputFilesNpm;

  if (isCDNPackageBuild) {
    return [
      {
        ...buildConfig(),
        input: 'src/browser.ts',
        output: outputFiles,
      },
    ];
  }

  return [
    {
      ...buildConfig(),
      input: 'src/index.ts',
      output: outputFiles,
    },
    {
      input: `dist/dts/packages/analytics-js/src/index.d.ts`,
      plugins: [
        alias({
          entries: [
            {
              find: '@rudderstack/analytics-js',
              replacement: path.resolve('./dist/dts/packages/analytics-js/src'),
            },
            {
              find: '@rudderstack/analytics-js-plugins',
              replacement: path.resolve('./dist/dts/packages/analytics-js-plugins/src'),
            },
            {
              find: '@rudderstack/analytics-js-common',
              replacement: path.resolve('./dist/dts/packages/analytics-js-common/src'),
            },
            {
              find: '@rudderstack/analytics-js-cookies',
              replacement: path.resolve('./dist/dts/packages/analytics-js-cookies/src'),
            },
            {
              find: '@rudderstack/analytics-js-integrations',
              replacement: path.resolve('./dist/dts/packages/analytics-js-integrations/src'),
            },
          ],
        }),
        // Published package has no dependencies, so inline the Signal type exposed via the state types
        dts({ includeExternal: ['@preact/signals-core'] }),
        sharedGlobalTypes(),
        del({ hook: 'buildEnd', targets: './dist/dts' }),
      ],
      output: [
        {
          file: `${outDirNpmRoot}/index.d.mts`,
          format: 'es',
        },
        {
          file: `${outDirNpmRoot}/index.d.cts`,
          format: 'es',
        },
      ],
    },
  ];
};

export default buildEntries();
