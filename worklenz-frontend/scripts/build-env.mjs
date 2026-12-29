// Shared by vite.config.ts and the build wrapper, so the heap matches the requested output.
export const needsSourcemaps = env =>
  Boolean(env.VITE_SENTRY_AUTH_TOKEN) || env.VITE_GENERATE_SOURCEMAP === 'true';

// 2048 MB keeps a plain build within a 4 GiB workspace; a build with source maps needs more.
export const buildHeapMb = env => env.BUILD_HEAP_MB || (needsSourcemaps(env) ? '4096' : '2048');
