const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Bundle Blender-authored binary glTF (.glb) and .gltf 3D assets across iOS, Android, and Web
config.resolver.assetExts.push('glb', 'gltf');

module.exports = config;
