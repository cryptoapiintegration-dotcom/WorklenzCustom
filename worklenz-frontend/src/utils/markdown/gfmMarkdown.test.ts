import { describe, expect, it } from 'vitest';
import { htmlToMarkdown, looksLikeMarkdown, markdownToHtml } from './gfmMarkdown';

describe('gfmMarkdown', () => {
  const mentionOptions = [
    { id: 'u-1', name: 'Alice Smith' },
    { id: 'u-2', name: 'Bob' },
  ];

  it('converts GFM Markdown to sanitized HTML including tables, headings, hr, and task lists', () => {
    const md = [
      '# Title',
      '',
      '---',
      '',
      '| Name | Status |',
      '| --- | --- |',
      '| Task 1 | Done |',
      '',
      '- [ ] Open item',
      '- [x] Closed item',
      '',
      'Hello @Alice Smith!',
    ].join('\n');

    const html = markdownToHtml(md, { target: 'comment', mentionOptions });

    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<hr>');
    expect(html).toContain('<table>');
    expect(html).toContain('<th>Name</th>');
    expect(html).toContain('<td>Task 1</td>');
    expect(html).toContain('data-type="taskList"');
    expect(html).toContain('data-type="taskItem"');
    expect(html).toContain('data-checked="false"');
    expect(html).toContain('data-checked="true"');
    expect(html).toContain('data-type="mention"');
    expect(html).toContain('data-id="u-1"');
    expect(html).toContain('@Alice Smith');
  });

  it('does not turn @mentions inside code or links into mention spans', () => {
    const md = 'Check `@Bob` and [link](https://example.com/@Bob) and @Bob';
    const html = markdownToHtml(md, { target: 'comment', mentionOptions });

    expect(html).toContain('<code>@Bob</code>');
    expect(html).toContain('href="https://example.com/@Bob"');
    expect(html).toContain('<span class="mention" data-type="mention" data-id="u-2" data-label="Bob">@Bob</span>');
  });

  it('strips XSS payloads from Markdown', () => {
    const md = [
      '<script>alert(1)</script>',
      '<img src="x" onerror="alert(1)" />',
      '[Click](javascript:alert(1))',
      '[Proto](//evil.example/phish)',
      '<span style="position: fixed; color: red;">Text</span>',
    ].join('\n\n');

    const commentHtml = markdownToHtml(md, { target: 'comment' });
    expect(commentHtml).not.toContain('<script>');
    expect(commentHtml).not.toContain('onerror');
    expect(commentHtml).not.toContain('javascript:');
    expect(commentHtml).not.toContain('evil.example');
    expect(commentHtml).not.toContain('position');
    expect(commentHtml).toContain('color: red');

    const descHtml = markdownToHtml(md, { target: 'description' });
    expect(descHtml).not.toContain('style=');
  });

  it('round-trips HTML to GFM Markdown preserving tables, checklists, code blocks, and mentions', () => {
    const html = [
      '<h2>Summary</h2>',
      '<p>Hi <span class="mention" data-type="mention" data-id="u-1" data-label="Alice Smith">@Alice Smith</span>, see <s>old</s> <strong>new</strong>:</p>',
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked></label><div class="rich-task-item-content"><p>Done</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div class="rich-task-item-content"><p>Todo</p></div></li></ul>',
      '<table><thead><tr><th>Col A</th><th>Col B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
      '<pre><code class="language-ts">const x = 1;</code></pre>',
      '<hr>',
    ].join('');

    const md = htmlToMarkdown(html);
    expect(md).toContain('## Summary');
    expect(md).toContain('@Alice Smith');
    expect(md).toContain('~~old~~');
    expect(md).toContain('**new**');
    expect(md).toContain('- [x] Done');
    expect(md).toContain('- [ ] Todo');
    expect(md).toContain('| Col A | Col B |');
    expect(md).toContain('| --- | --- |');
    expect(md).toContain('| 1 | 2 |');
    expect(md).toContain('```ts');
    expect(md).toContain('const x = 1;');
    expect(md).toContain('---');
  });

  it('detects GFM Markdown without false positives on plain text and URLs', () => {
    expect(looksLikeMarkdown('# Heading')).toBe(true);
    expect(looksLikeMarkdown('- [ ] Task item')).toBe(true);
    expect(looksLikeMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |')).toBe(true);
    expect(looksLikeMarkdown('```js\nconsole.log(1)\n```')).toBe(true);
    expect(looksLikeMarkdown('See [docs](https://example.com/docs)')).toBe(true);
    expect(looksLikeMarkdown('**important** update')).toBe(true);
    expect(looksLikeMarkdown('- one\n- two')).toBe(true);

    expect(looksLikeMarkdown('Just a normal comment.')).toBe(false);
    expect(looksLikeMarkdown('https://example.com/some_path_with_underscores?a=1&b=2')).toBe(false);
    expect(looksLikeMarkdown('')).toBe(false);
  });
});
