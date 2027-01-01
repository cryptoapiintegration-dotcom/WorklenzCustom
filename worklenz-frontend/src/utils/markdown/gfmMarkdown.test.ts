import { describe, expect, it } from 'vitest';
import { htmlToMarkdown, looksLikeMarkdown, markdownToHtml, normalizeTaskListsInDom } from './gfmMarkdown';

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
    expect(looksLikeMarkdown('#hashtag')).toBe(false);
    expect(looksLikeMarkdown('foo-bar-baz')).toBe(false);
    expect(looksLikeMarkdown('')).toBe(false);
  });

  it('preserves data-id for unknown or ambiguous mentions during HTML <-> Markdown round-trip', () => {
    const known = [
      { id: 'u-1', name: 'Alice Smith' },
      { id: 'u-2', name: 'Bob' },
      { id: 'u-3', name: 'Bob' },
    ];
    const html = [
      '<p>',
      '<span class="mention" data-type="mention" data-id="u-1" data-label="Alice Smith">@Alice Smith</span> ',
      '<span class="mention" data-type="mention" data-id="u-3" data-label="Bob">@Bob</span> ',
      '<span class="mention" data-type="mention" data-id="u-99" data-label="Eleventh Member">@Eleventh Member</span>',
      '</p>',
    ].join('');

    const md = htmlToMarkdown(html, { mentionOptions: known });
    expect(md).toContain('@Alice Smith');
    expect(md).not.toContain('data-id="u-1"');
    expect(md).toContain('data-id="u-3"');
    expect(md).toContain('data-id="u-99"');

    const restored = markdownToHtml(md, { target: 'comment', mentionOptions: known });
    expect(restored).toContain('data-id="u-1"');
    expect(restored).toContain('data-id="u-3"');
    expect(restored).toContain('data-id="u-99"');
  });

  it('preserves validated text color and <u> tags across round-trip', () => {
    const html = '<p><span style="color: #1890ff;">Blue</span> and <u>underlined</u></p>';
    const md = htmlToMarkdown(html);
    expect(md).toContain('<span style="color: #1890ff;">Blue</span>');
    expect(md).toContain('<u>underlined</u>');

    const commentHtml = markdownToHtml(md, { target: 'comment' });
    expect(commentHtml).toContain('color: #1890ff');
    expect(commentHtml).toContain('<u>underlined</u>');

    const descHtml = markdownToHtml(md, { target: 'description' });
    expect(descHtml).not.toContain('style=');
    expect(descHtml).toContain('<u>underlined</u>');
  });

  it('preserves table column alignments and ignores nested table rows', () => {
    const html = [
      '<table>',
      '<thead><tr><th align="left">L</th><th align="center">C</th><th align="right">R</th></tr></thead>',
      '<tbody><tr><td><table><tr><td>Nested</td></tr></table></td><td>Mid</td><td>End</td></tr></tbody>',
      '</table>',
    ].join('');

    const md = htmlToMarkdown(html);
    expect(md).toContain('| :--- | :---: | ---: |');
    expect(md).not.toContain('| Nested |');
    expect(md).toContain('| Mid | End |');
  });

  it('splits mixed task lists in normalizeTaskListsInDom and scopes nested checkboxes on serialization', () => {
    const container = document.createElement('div');
    container.innerHTML = '<ul><li><input type="checkbox" checked /> Done</li><li>Plain item</li><li><input type="checkbox" /> Todo</li></ul>';
    normalizeTaskListsInDom(container);

    const lists = Array.from(container.children).filter(el => el.tagName === 'UL');
    expect(lists).toHaveLength(3);
    expect(lists[0].getAttribute('data-type')).toBe('taskList');
    expect(lists[1].getAttribute('data-type')).toBeNull();
    expect(lists[2].getAttribute('data-type')).toBe('taskList');

    const nestedHtml = [
      '<ul data-type="taskList">',
      '<li data-type="taskItem" data-checked="false">',
      '<label><input type="checkbox" /></label>',
      '<div><p>Parent</p><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked /></label><div><p>Child</p></div></li></ul></div>',
      '</li>',
      '</ul>',
    ].join('');
    const nestedMd = htmlToMarkdown(nestedHtml);
    expect(nestedMd).toContain('- [ ] Parent');
    expect(nestedMd).toContain('  - [x] Child');
  });

  it('strips contenteditable="true" on all tags while keeping contenteditable="false" on label', () => {
    const html = markdownToHtml('<div contenteditable="true">Hack</div><label contenteditable="false">Ok</label><label contenteditable="true">Bad</label>', {
      target: 'comment',
    });
    expect(html).not.toContain('contenteditable="true"');
    expect(html).toContain('<label contenteditable="false">Ok</label>');
  });

  it('keeps typed tags and entities as text through Markdown', () => {
    const text = 'Use Array<string> in <div> wrappers, a < b, R&D and a literal &lt; entity';
    const source = document.createElement('p');
    source.textContent = text;

    const rendered = document.createElement('div');
    rendered.innerHTML = markdownToHtml(htmlToMarkdown(source.outerHTML), { target: 'comment' });

    expect(rendered.textContent?.trim()).toBe(text);
  });
});

describe('collapsible blocks', () => {
  it('treats pasted text starting with <details as Markdown', () => {
    expect(looksLikeMarkdown('<details>\n<summary>S</summary>\n\nbody\n\n</details>')).toBe(true);
    expect(looksLikeMarkdown('  <details open><summary>S</summary></details>')).toBe(true);
    expect(looksLikeMarkdown('the <details> element')).toBe(false);
  });

  it('keeps the block as raw HTML and converts the body to Markdown', () => {
    const markdown = htmlToMarkdown(
      '<details open=""><summary><strong>S</strong></summary><div><p><em>body</em></p></div></details><p>after</p>'
    );

    expect(markdown).toBe(
      '<details open>\n<summary><strong>S</strong></summary>\n\n*body*\n\n</details>\n\nafter'
    );
  });
});

describe('htmlToMarkdown keeps typed text as it is', () => {
  const roundtrip = (html: string) => {
    const result = document.createElement('div');
    result.innerHTML = markdownToHtml(htmlToMarkdown(html));
    return result;
  };

  it.each([
    'https://example.com/file/d/1AbC_',
    'https://example.com/pkg/__init__',
    'https://example.com/~',
    'https://example.com/a*',
    'https://example.com/(a_)',
    'https://example.com/?x=1&copy=2_',
    'www.example.com/file/d/1AbC_',
    'www.example.com/__init__',
    'www.example.com/~',
    'www.example.com/a*',
    'www.example.com/(a_)',
    'www.example.com/?x=1&copy=2_',
  ])('links the whole address %s, also next to punctuation', url => {
    const text = url.replace(/&/g, '&amp;');
    const result = roundtrip(`<p>see ${text}. (${text}) done</p>`);
    const links = Array.from(result.querySelectorAll('a'), a => decodeURI(a.getAttribute('href')!));
    const href = url.startsWith('www.') ? `http://${url}` : url;
    expect(links).toEqual([href, href]);
    expect(result.textContent).toBe(`see ${url}. (${url}) done`);
  });

  it.each(['awww.so_cute_', 'me@www.example.com_', 'really!www.example.com_'])(
    'makes no link or image of the "www." inside %s',
    text => {
      expect(htmlToMarkdown(`<p>${text}</p>`)).not.toContain('](');
    }
  );

  it.each([
    '~~a~~ and ~b~',
    '|a|<br>|-|<br>|b|',
    'a | b<br>--|:-:<br>c | d',
    '~~~<br>not a code block',
  ])('neither strikes through nor builds a table or a code block from %s', text => {
    const result = roundtrip(`<p>${text}</p>`);
    expect(result.querySelector('del, table, pre')).toBeNull();
    const typed = document.createElement('p');
    typed.innerHTML = text;
    expect(result.textContent!.replace(/\n/g, '')).toBe(typed.textContent);
  });
});
