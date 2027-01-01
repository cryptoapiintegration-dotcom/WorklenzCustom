import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildQuoteHtml, getExcerpt, markDeletedQuotes, readQuoteSelection } from './quote-utils';

const mount = (html: string) => {
  document.body.innerHTML = html;
  return document.body;
};

const select = (start: Node, startOffset: number, end: Node, endOffset: number) => {
  const range = document.createRange();
  range.setStart(start, startOffset);
  range.setEnd(end, endOffset);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
};

const excerptOf = (html: string) => {
  const root = mount(`<div id="s">${html}</div>`).firstElementChild!;
  const range = document.createRange();
  range.selectNodeContents(root);
  return getExcerpt(range);
};

// The shared test setup stubs window.getSelection; these tests need the real one.
beforeEach(() => {
  vi.mocked(window.getSelection).mockImplementation(() => document.getSelection());
});

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  document.body.innerHTML = '';
});

describe('getExcerpt', () => {
  it('adds nothing for an anchor without a text or an address', () => {
    const anchors = '<a name="install"></a><a href=""></a><a href="https://example.com"></a>';
    expect(excerptOf(`<p>Install ${anchors}steps for Linux</p>`)).toBe('Install steps for Linux');
  });

  const filler = 'a'.repeat(490);
  const long = `https://example.com/${'x'.repeat(500)}`;
  it.each([
    ['leaves out an address that does not fit', `${filler} https://example.com/long`, `${filler}…`],
    [
      'keeps an address that ends at the limit apart from the ellipsis',
      `${'a'.repeat(479)} https://example.com/ tail`,
      `${'a'.repeat(479)} https://example.com/ …`,
    ],
    [
      'keeps the ellipsis apart from an address before the one left out',
      `https://example.com/${'a'.repeat(470)}\nhttps://example.com/long`,
      `https://example.com/${'a'.repeat(470)} …`,
    ],
    ['keeps a long address that starts the text whole', `${long} tail`, `${long} …`],
    ['adds no ellipsis when a long address is the whole text', long, long],
  ])('%s', (_case, text, excerpt) => {
    expect(excerptOf(`<p>${text}</p>`)).toBe(excerpt);
  });

  it('quotes a shortened link by its full address, also when only the link is selected', () => {
    const link = '<a href="https://unpkg.com/@types/node">unpkg.com/@types/node</a>';
    expect(excerptOf(`<p>see ${link} now</p>`)).toBe('see https://unpkg.com/@types/node now');
    const text = mount(`<p>see ${link}</p>`).querySelector('a')!.firstChild!;
    const range = document.createRange();
    range.selectNodeContents(text);
    expect(getExcerpt(range)).toBe('https://unpkg.com/@types/node');
    range.setStart(text, 'unpkg.com/'.length);
    expect(getExcerpt(range)).toBe('@types/node');
  });

  it.each([
    ['blocks and line breaks', '<p>one<br>two</p>\n<ul><li>three</li></ul>', 'one\ntwo\nthree'],
    ['nested quotes', '<blockquote><p>old</p></blockquote><p>new</p>', 'new'],
    [
      'closed collapsible blocks',
      '<p>before</p><details><summary>title</summary><p>hidden</p>loose</details><p>after</p>',
      'before\ntitle\nafter',
    ],
    [
      'open collapsible blocks',
      '<details open><summary>title</summary>body</details>',
      'title\nbody',
    ],
    ['mentions', '<p>ask <span class="mentions">@Bob</span></p>', 'ask @Bob'],
    ['long text', `<p>${'a'.repeat(499)}😀tail</p>`, `${'a'.repeat(499)}😀…`],
  ])('handles %s', (_case, html, expected) => {
    expect(excerptOf(html)).toBe(expected);
  });

  it('drops the hidden body of a closed block when the range starts in its title', () => {
    const block = mount(
      '<details><summary>title</summary><p>hidden</p></details>'
    ).firstElementChild!;
    const range = document.createRange();
    range.setStart(block.querySelector('summary')!.firstChild!, 0);
    range.setEnd(block, block.childNodes.length);
    expect(getExcerpt(range)).toBe('title');
  });
});

describe('readQuoteSelection', () => {
  const page = () =>
    mount(
      '<div data-quote-source="comment"><p>inside</p></div>' +
        '<div><button>Resolve</button> <button>Assign</button></div>' +
        '<p id="next">outside</p><div id="x">plain</div>'
    );

  it('accepts a triple click that ends past the buttons of the comment footer', () => {
    const root = page();
    const inside = root.querySelector('[data-quote-source] p')!.firstChild!;
    const found = readQuoteSelection(select(inside, 0, root.querySelector('#next')!, 0));
    expect(found && getExcerpt(found.range)).toBe('inside');
  });

  it.each([
    ['runs past the quotable text', '[data-quote-source] p', '#next'],
    ['is outside any quotable text', '#x', '#x'],
  ])('rejects a selection that %s', (_case, from, to) => {
    const root = page();
    const start = root.querySelector(from)!.firstChild!;
    const end = root.querySelector(to)!.firstChild!;
    expect(readQuoteSelection(select(start, 0, end, 3))).toBeNull();
  });

  it.each([
    ['comment', false],
    ['description', true],
  ])('offers a quote for text of a blockquote in a %s: %s', (source, isOffered) => {
    const root = mount(
      `<div data-quote-source="${source}"><blockquote><p>older words</p></blockquote></div>`
    );
    const words = root.querySelector('p')!.firstChild!;
    expect(readQuoteSelection(select(words, 0, words, 5)) !== null).toBe(isOffered);
  });
});

describe('buildQuoteHtml', () => {
  it('escapes the author and the excerpt and links to the comment', () => {
    expect(buildQuoteHtml({ commentId: 'c-1', author: 'A <B>' }, '<img>\n"x"')).toBe(
      '<blockquote><p><a href="/worklenz/c/c-1">A &lt;B&gt;</a></p><p>&lt;img&gt;<br>&quot;x&quot;</p></blockquote>'
    );
  });

  it('titles a description quote without a link', () => {
    expect(buildQuoteHtml({ descriptionLabel: 'Task description' }, 'text')).toBe(
      '<blockquote><p><strong>Task description</strong></p><p>text</p></blockquote>'
    );
  });
});

describe('markDeletedQuotes', () => {
  it.each([
    ['separate paragraphs', '</p><p>'],
    ['one paragraph (Markdown draft)', '<br>'],
  ])('hides the excerpt of a deleted comment: %s', (_case, separator) => {
    const quote = (id: string) =>
      `<blockquote><p><a href="/worklenz/c/${id}">Bob</a>${separator}secret-${id}</p></blockquote>`;
    const result = markDeletedQuotes(
      `${quote('gone')}${quote('kept')}<p>reply</p>`,
      new Set(['gone']),
      'This message was deleted'
    );
    expect(result).not.toContain('secret-gone');
    expect(result).toContain(
      '<blockquote><p><a href="/worklenz/c/gone">Bob</a></p><p><em>This message was deleted</em></p></blockquote>'
    );
    expect(result).toContain('secret-kept');
  });

  it('finds a quote posted from Markdown, where line breaks surround the author paragraph', () => {
    const result = markDeletedQuotes(
      '<blockquote><br><p><a href="/worklenz/c/gone">Bob</a><br>secret</p><br></blockquote>',
      new Set(['gone']),
      'This message was deleted'
    );
    expect(result).not.toContain('secret');
    expect(result).toContain('This message was deleted');
  });
});
