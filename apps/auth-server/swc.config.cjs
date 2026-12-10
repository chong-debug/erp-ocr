// Shared by production builds, the development watcher and tests: mini-di needs decorator metadata.
/** @type {import('unplugin-swc').Options} */
module.exports = {
  jsc: {
    parser: { syntax: 'typescript', decorators: true },
    transform: { legacyDecorator: true, decoratorMetadata: true, useDefineForClassFields: false },
    target: 'es2022',
  },
};
