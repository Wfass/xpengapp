const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
const { withNativeWind } = require('nativewind/metro');

const workspaceRoot = path.resolve(__dirname, '../..');
const base = getDefaultConfig(__dirname);

// monorepo：Metro 只默认监听项目目录，workspace 包在 ../../packages 下
const config = mergeConfig(base, {
  watchFolders: [workspaceRoot],
  resolver: {
    nodeModulesPaths: [
      path.resolve(__dirname, 'node_modules'),
      path.resolve(workspaceRoot, 'node_modules'),
    ],
  },
});

// rem 基准显式设为 16px：NativeWind 默认 14px，会把 h-12 渲染成 42dp，
// 全站热区整体缩水 12.5% 掉到 44dp 以下。
module.exports = withNativeWind(config, { input: './global.css', inlineRem: 16 });
