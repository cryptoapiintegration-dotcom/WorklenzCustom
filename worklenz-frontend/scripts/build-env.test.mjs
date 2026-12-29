import { describe, expect, it } from 'vitest';
import { buildHeapMb } from './build-env.mjs';

describe('buildHeapMb', () => {
  it.each([
    ['a plain build', {}, '2048'],
    ['an empty Sentry token', { VITE_SENTRY_AUTH_TOKEN: '' }, '2048'],
    ['a Sentry upload', { VITE_SENTRY_AUTH_TOKEN: 'token' }, '4096'],
    ['source maps', { VITE_GENERATE_SOURCEMAP: 'true' }, '4096'],
    ['an explicit override', { VITE_GENERATE_SOURCEMAP: 'true', BUILD_HEAP_MB: '3072' }, '3072'],
  ])('sizes the heap for %s', (_, env, heapMb) => {
    expect(buildHeapMb(env)).toBe(heapMb);
  });
});
