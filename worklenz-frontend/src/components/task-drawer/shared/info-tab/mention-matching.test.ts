import { describe, expect, it } from 'vitest';
import { normalizeMentionText } from './mention-matching';

describe('mention matching', () => {
  it('normalizes mention text with locale-aware lowercasing', () => {
    expect(normalizeMentionText('Alice Chen')).toBe('alice chen');
    expect(normalizeMentionText('ΝΊΚΟΣ')).toBe('νίκος');
  });
});
