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
import typescript from 'rollup-plugin-typescript2';
import nodePolyfills from 'rollup-plugin-polyfill-node';
import { DEFAULT_EXTENSIONS } from '@babel/core';
import del from 'rollup-plugin-delete';
import dts from 'rollup-plugin-dts';
import alias from '@rollup/plugin-alias';
import * as dotenv from 'dotenv';
import pkg from './package.json' with { type: 'json' };

dotenv.config({ quiet: true });
const isLegacyBuild = process.env.BROWSERSLIST_ENV !== 'modern';
const variantSubfolder = isLegacyBuild ? '/legacy' : '/modern';
const sourceMapType =
  process.env.PROD_DEBUG === 'inline' ? 'inline' : process.env.PROD_DEBUG === 'true';
const outDirNpmRoot = `dist/npm`;
const outDirCDNRoot = `dist/cdn`;
const outDirNpm = `${outDirNpmRoot}${variantSubfolder}`;
const outDirCDN = `${outDirCDNRoot}${variantSubfolder}/plugins`;
const distName = 'rsa-plugins';
const modName = 'rudderAnalyticsRemotePlugins';
/**
 * A function that determines the file name of a plugin in the CDN bundle. The SDK imports the
 * plugins by this name, so it is fixed (also `.min` in unminified builds).
 * @param {string} pluginKey Key of the plugin in pluginsMap, e.g. `./BeaconQueue`
 * @returns {string} The file name, e.g. `rsa-plugins-remote-BeaconQueue.min.js`
 */
const getRemotePluginFileName = pluginKey => `${distName}-remote-${pluginKey.slice(2)}.min.js`;
const moduleType = process.env.MODULE_TYPE || 'cdn';
const isNpmPackageBuild = moduleType === 'npm';
const isCDNPackageBuild = moduleType === 'cdn';
const pluginsMap = {
  './AgentEvidence': './src/agentEvidence/index.ts',
  './BeaconQueue': './src/beaconQueue/index.ts',
  './CustomConsentManager': './src/customConsentManager/index.ts',
  './DeviceModeDestinations': './src/deviceModeDestinations/index.ts',
  './DeviceModeTransformation': './src/deviceModeTransformation/index.ts',
  './ExternalAnonymousId': './src/externalAnonymousId/index.ts',
  './GoogleLinker': './src/googleLinker/index.ts',
  './IubendaConsentManager': './src/iubendaConsentManager/index.ts',
  './KetchConsentManager': './src/ketchConsentManager/index.ts',
  './NativeDestinationQueue': './src/nativeDestinationQueue/index.ts',
  './OneTrustConsentManager': './src/oneTrustConsentManager/index.ts',
  './StorageEncryption': './src/storageEncryption/index.ts',
  './StorageEncryptionLegacy': './src/storageEncryptionLegacy/index.ts',
  './StorageMigrator': './src/storageMigrator/index.ts',
  './XhrQueue': './src/xhrQueue/index.ts',
};

export function getDefaultConfig(distName) {
  const version = process.env.VERSION || 'dev-snapshot';
  const isLocalServerEnabled = isCDNPackageBuild && process.env.DEV_SERVER;

  return {
    watch: {
      include: ['src/**'],
    },
    external: [...Object.keys(pkg.peerDependencies || {})],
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
        __PACKAGE_VERSION__: `'${version}'`,
        __MODULE_TYPE__: `'${moduleType}'`,
        __RS_BUGSNAG_RELEASE_STAGE__: `'${process.env.BUGSNAG_RELEASE_STAGE || 'production'}'`,
      }),
      alias({
        entries: [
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
        serve({
          contentBase: ['dist'],
          host: 'localhost',
          port: 3002,
          headers: {
            'Access-Control-Allow-Origin': '*',
          },
        }),
      isLocalServerEnabled && livereload(),
      isCDNPackageBuild && cdnBuildMetadata(pkg, isLegacyBuild ? 'legacy' : 'modern'),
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
    chunkFileNames: `${distName}-[name]${process.env.UGLIFY === 'true' ? '.min' : ''}.js`,
    dir: outDirCDN,
    format: 'esm',
    name: modName,
    sourcemap: sourceMapType,
    generatedCode: {
      preset: isLegacyBuild ? 'es5' : 'es2015',
    },
    // This will merge generated code chunks for common code based on provided logic
    manualChunks: function (id) {
      if (id.includes('shared-chunks')) {
        // file name without extension
        return path.basename(id).split('.')[0];
      }
    },
  },
];

const buildConfig = () => {
  return {
    ...getDefaultConfig(distName),
  };
};

const buildEntries = () => {
  // CDN: one ES module per plugin, which the SDK loads with a dynamic import of
  // `<pluginsCDNPath>/rsa-plugins-remote-<Plugin>.min.js`, next to the index of all plugins
  const input = isCDNPackageBuild
    ? {
        index: 'src/index.ts',
        ...Object.fromEntries(
          Object.entries(pluginsMap).map(([key, src]) => [
            getRemotePluginFileName(key).slice(0, -3),
            src,
          ]),
        ),
      }
    : 'src/index.ts';
  const outputFiles = isCDNPackageBuild
    ? { ...outputFilesCdn[0], entryFileNames: '[name].js' }
    : outputFilesNpm;

  return [
    {
      ...buildConfig(),
      input,
      output: outputFiles,
    },
    {
      input: `dist/dts/packages/analytics-js-plugins/src/index.d.ts`,
      plugins: [
        alias({
          entries: [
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
        dts(),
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
