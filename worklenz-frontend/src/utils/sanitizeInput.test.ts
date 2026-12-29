import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeCommentContent, sanitizeRichTextDescription, stripHtmlTags } from './sanitizeInput';

describe('sanitizeCommentContent', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('allows safe formatting: bold, italic, strike, code, blockquote, lists', () => {
    const input = '<b>Bold</b> <i>Italic</i> <s>Strike</s> <code>inline</code> <blockquote>Quote</blockquote>';
    const output = sanitizeCommentContent(input);
    expect(output).toContain('<b>Bold</b>');
    expect(output).toContain('<i>Italic</i>');
    expect(output).toContain('<s>Strike</s>');
    expect(output).toContain('<code>inline</code>');
    expect(output).toContain('<blockquote>Quote</blockquote>');
  });

  it('allows safe checklists with taskItem and checkboxes', () => {
    const input = '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked /></label><div>Done</div></li></ul>';
    const output = sanitizeCommentContent(input);
    expect(output).toContain('data-type="taskList"');
    expect(output).toContain('data-type="taskItem"');
    expect(output).toContain('type="checkbox"');
  });

  it('allows safe hyperlinks and enforces rel/target', () => {
    const input = '<a href="https://example.com">Visit site</a>';
    const output = sanitizeCommentContent(input);
    expect(output).toContain('href="https://example.com"');
    expect(output).toContain('target="_blank"');
    expect(output).toContain('rel="noopener noreferrer nofollow"');
  });

  it('allows type colors via style or color', () => {
    const input = '<span style="color: #1890ff;">Blue text</span>';
    const output = sanitizeCommentContent(input);
    expect(output).toContain('color: #1890ff');
  });

  it('keeps only validated color declarations from style attributes', () => {
    const input =
      '<span style="color: #1890ff; position: fixed; top: 0; left: 0; z-index: 99999;">Text</span>';
    const output = sanitizeCommentContent(input);
    expect(output).toContain('color: #1890ff');
    expect(output).not.toContain('position');
    expect(output).not.toContain('z-index');
  });

  it('strips url(...) payloads from style attributes', () => {
    const input = '<span style="background: url(//evil.example/pixel.png); color: red;">Text</span>';
    const output = sanitizeCommentContent(input);
    expect(output).toContain('color: red');
    expect(output).not.toContain('url(');
    expect(output).not.toContain('evil.example');
  });

  it('strips expression(...) payloads from style attributes', () => {
    const input = '<span style="width: expression(alert(1)); color: green;">Text</span>';
    const output = sanitizeCommentContent(input);
    expect(output).toContain('color: green');
    expect(output).not.toContain('expression');
  });

  it('filters styles on every allowed tag, not just spans', () => {
    const input =
      '<div style="position: fixed; bottom: 0; color: blue;">Pinned</div><b style="display: none; color: red;">Hidden</b>';
    const output = sanitizeCommentContent(input);
    expect(output).not.toContain('position');
    expect(output).not.toContain('display');
    expect(output).toContain('color: blue');
    expect(output).toContain('color: red');
  });

  it('enforces transformations when no global document is available', () => {
    vi.stubGlobal('document', undefined);
    const input =
      '<span class="mention evil" style="color: #1890ff; position: fixed;">@John</span>' +
      '<input type="text" /><a href="https://example.com">Link</a>';
    const output = sanitizeCommentContent(input);
    expect(output).toContain('color: #1890ff');
    expect(output).not.toContain('position');
    expect(output).toContain('class="mention"');
    expect(output).not.toContain('evil');
    expect(output).toContain('type="checkbox"');
    expect(output).toContain('target="_blank"');
    expect(output).toContain('rel="noopener noreferrer nofollow"');
  });

  it('strips protocol-relative URLs from links', () => {
    const input = '<a href="//evil.example/phish">Click</a>';
    const output = sanitizeCommentContent(input);
    expect(output).not.toContain('evil.example');
  });

  it('keeps same-origin relative links but strips backslash and scheme-less host variants', () => {
    expect(sanitizeCommentContent('<a href="/docs/page?x=1">Docs</a>')).toContain('href="/docs/page?x=1"');
    const output = sanitizeCommentContent(
      '<a href="/\\evil.example">A</a><a href="\\\\evil.example">B</a><a href="javascript:alert(1)">C</a>'
    );
    expect(output).not.toContain('evil.example');
    expect(output).not.toContain('javascript');
  });

  it('strips dangerous scripts and malicious event handlers', () => {
    const input = '<script>alert(1)</script><img src="x" onerror="alert(1)" /><a href="javascript:alert(1)">Click</a>';
    const output = sanitizeCommentContent(input);
    expect(output).not.toContain('<script>');
    expect(output).not.toContain('onerror');
    expect(output).not.toContain('javascript:');
  });

  it('restricts classes to the editor allowlist and removes unknown classes', () => {
    const input = '<span class="mention fixed inset-0">@John</span><div class="rich-task-item-content evil-class">content</div><p class="unauthorized">text</p><blockquote class="rich-blockquote">quote</blockquote>';
    const output = sanitizeCommentContent(input);
    expect(output).toContain('class="mention"');
    expect(output).not.toContain('fixed');
    expect(output).not.toContain('inset-0');
    expect(output).toContain('class="rich-task-item-content"');
    expect(output).not.toContain('evil-class');
    expect(output).not.toContain('unauthorized');
    expect(output).toContain('class="rich-blockquote"');
  });

  it('allows GFM headings, hr, and tables in comments', () => {
    const input =
      '<h1>H1</h1><h2>H2</h2><hr><table><thead><tr><th align="left">Col</th></tr></thead><tbody><tr><td colspan="1" rowspan="1">Val</td></tr></tbody></table>';
    const output = sanitizeCommentContent(input);
    expect(output).toContain('<h1>H1</h1>');
    expect(output).toContain('<h2>H2</h2>');
    expect(output).toContain('<hr>');
    expect(output).toContain('<table>');
    expect(output).toContain('<th align="left">Col</th>');
    expect(output).toContain('<td colspan="1" rowspan="1">Val</td>');
  });
});

describe('sanitizeRichTextDescription', () => {
  it('allows GFM tags and strips style, script, and unsafe links', () => {
    const input =
      '<h3>Heading</h3><hr><table><tr><th>A</th></tr><tr><td>B</td></tr></table>' +
      '<span style="color: red; position: fixed;">Styled</span>' +
      '<script>alert(1)</script><a href="javascript:alert(1)">Bad</a><a href="https://worklenz.com">Good</a>';
    const output = sanitizeRichTextDescription(input);

    expect(output).toContain('<h3>Heading</h3>');
    expect(output).toContain('<hr>');
    expect(output).toContain('<table>');
    expect(output).not.toContain('style=');
    expect(output).not.toContain('<script>');
    expect(output).not.toContain('javascript:');
    expect(output).toContain('href="https://worklenz.com"');
    expect(output).toContain('target="_blank"');
    expect(output).toContain('rel="noopener noreferrer nofollow"');
  });
});

describe('stripHtmlTags', () => {
  it('returns plain text without executing markup from activity-log style payloads', () => {
    expect(stripHtmlTags('<img src=x onerror=alert(1)>hi')).toBe('hi');
    expect(stripHtmlTags('&lt;img src=x onerror=alert(1)&gt;')).toBe('<img src=x onerror=alert(1)>');
    expect(stripHtmlTags('R&amp;D')).toBe('R&D');
  });
});

describe.each([
  ['sanitizeCommentContent', sanitizeCommentContent],
  ['sanitizeRichTextDescription', sanitizeRichTextDescription],
])('%s with collapsible blocks', (_name, sanitize) => {
  it.each([
    ['<details open>', true],
    ['<details open="">', true],
    ['<details open="open">', true],
    ['<details open="true">', true],
    ['<details>', false],
  ])('keeps the block and the state of %s', (openingTag, isOpen) => {
    const out = sanitize(`${openingTag}<summary>Title</summary><p>Body</p></details>`);
    const template = document.createElement('template');
    template.innerHTML = out;
    const block = template.content.querySelector('details');

    expect(block?.querySelector('summary')?.textContent).toBe('Title');
    expect(block?.querySelector('p')?.textContent).toBe('Body');
    expect(block?.hasAttribute('open')).toBe(isOpen);
  });

  it('strips XSS vectors inside details and summary', () => {
    const out = sanitize(
      '<details ontoggle="alert(1)" onclick="alert(2)" style="x:y">' +
        '<summary onclick="alert(3)">S<img src="x" onerror="alert(4)"><a href="javascript:alert(5)">a</a></summary>' +
        '<script>alert(6)</script><img src="x" onerror="alert(7)"><a href="javascript:alert(8)">b</a>' +
        '</details>'
    );

    expect(out).toContain('<details>');
    expect(out).toContain('<summary>');
    expect(out).not.toMatch(/alert|ontoggle|onclick|onerror|javascript:|<script|<img/i);
  });

  it('allows open on details only', () => {
    expect(sanitize('<div open="open"><p open>x</p></div>')).toBe('<div><p>x</p></div>');
  });
});
