import { describe, expect, it } from 'vitest';
import { linkifyUrls } from './commentContentUtils';

describe('linkifyUrls', () => {
  it('converts plain-text URLs into safe anchor tags', () => {
    const input = '<p>Visit https://example.com/docs?a=1&amp;b=2 for details.</p>';
    const output = linkifyUrls(input);

    expect(output).toContain('href="https://example.com/docs?a=1&amp;b=2"');
    expect(output).toContain('target="_blank"');
    expect(output).toContain('rel="noopener noreferrer nofollow"');
    expect(output).toContain('class="comment-link"');
    expect(output).toContain('>example.com/docs?a=1&amp;b=2</a>');
  });

  it('does not touch URLs inside <code>, <pre>, <a>, or HTML attributes', () => {
    const input = [
      '<p>Inline: <code>https://inline.example.com/path</code></p>',
      '<pre><code>curl https://pre.example.com/api</code></pre>',
      '<p>Link: <a href="https://existing.example.com" data-url="https://attr.example.com">https://existing.example.com</a></p>',
    ].join('');

    const output = linkifyUrls(input);

    expect(output).toContain('<code>https://inline.example.com/path</code>');
    expect(output).toContain('<pre><code>curl https://pre.example.com/api</code></pre>');
    expect(output).toContain('href="https://existing.example.com"');
    expect(output).toContain('>https://existing.example.com</a>');
    expect((output.match(/<a /g) || []).length).toBe(1);
  });
});
