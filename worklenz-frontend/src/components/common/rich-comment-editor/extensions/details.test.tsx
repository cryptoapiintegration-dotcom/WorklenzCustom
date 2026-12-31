import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Editor } from '@tiptap/core';

import { RichCommentEditor } from '../RichCommentEditor';
import { htmlToMarkdown, markdownToHtml } from '@/utils/markdown';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? _key),
    i18n: { language: 'en' },
  }),
}));

const emptyRects = Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const MENTION =
  '<span class="mention" data-type="mention" data-id="u-1" data-label="Alice Smith">@Alice Smith</span>';

/** The shape the API stores for a Markdown two-layer report. */
const REPORT = `<details open="">
<summary>Report by ${MENTION} with <a href="https://example.com">link</a></summary>
<p><strong>bold</strong></p>
<ul>
<li>one</li>
<li>two</li>
</ul>
<pre><code class="language-js">const a = 1;

const b = 2;
</code></pre>
</details>`;

const loadEditor = async (value: string): Promise<Editor> => {
  const { unmount } = render(<RichCommentEditor value={value} ariaLabel="Comment" />);
  const textbox = await screen.findByRole('textbox', { name: 'Comment' });
  const { editor } = textbox as HTMLElement & { editor: Editor };
  // Detach the React tree but keep the document readable for assertions.
  const html = editor.getHTML();
  unmount();
  return { getHTML: () => html } as Editor;
};

const parse = (html: string) => {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
};

const expectReportKept = (html: string) => {
  const root = parse(html);
  const blocks = root.querySelectorAll('details');
  expect(blocks).toHaveLength(1);
  expect(blocks[0].hasAttribute('open')).toBe(true);
  const summary = blocks[0].querySelector(':scope > summary');
  expect(summary?.querySelector('[data-type="mention"]')?.getAttribute('data-id')).toBe('u-1');
  expect(summary?.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
  expect(blocks[0].querySelector('strong')?.textContent).toBe('bold');
  expect(blocks[0].querySelectorAll('li')).toHaveLength(2);
  expect(blocks[0].querySelector('pre code')?.textContent).toMatch(/const a = 1;\n\nconst b = 2;/);
  const emptyParagraphs = Array.from(blocks[0].querySelectorAll('p')).filter(
    p => !p.textContent?.trim()
  );
  expect(emptyParagraphs).toHaveLength(0);
};

describe('collapsible blocks in the visual editor', () => {
  it('keeps the block, open state, summary content and code, and a second save changes nothing', async () => {
    const first = (await loadEditor(REPORT)).getHTML();
    expectReportKept(first);

    const second = (await loadEditor(first)).getHTML();
    expect(second).toBe(first);
  });

  it('keeps a closed block closed', async () => {
    const html = (
      await loadEditor('<details><summary>More</summary><p>body</p></details>')
    ).getHTML();
    expect(parse(html).querySelector('details')?.hasAttribute('open')).toBe(false);
    expect(parse(html).querySelector('details p')?.textContent).toBe('body');
  });

  it('keeps the body inside a block that has no summary', async () => {
    const html = (await loadEditor('<details><p>first</p><p>second</p></details>')).getHTML();
    const block = parse(html).querySelector('details');
    expect(block?.querySelector(':scope > summary')?.textContent).toBe('');
    expect(Array.from(block!.querySelectorAll('p'), p => p.textContent)).toEqual([
      'first',
      'second',
    ]);
  });

  it('keeps nested blocks and plain text bodies', async () => {
    const html = (
      await loadEditor(
        '<details><summary>outer</summary><details><summary>inner</summary>deep</details></details>'
      )
    ).getHTML();
    const inner = parse(html).querySelector('details details');
    expect(inner?.querySelector('summary')?.textContent).toBe('inner');
    expect(inner?.textContent).toBe('innerdeep');
  });

  it.each(['\u{1F50D}', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', 'e\u0301', 'x'])(
    'removes the whole last character of a summary on Backspace: %s',
    async character => {
      render(
        <RichCommentEditor
          value={`<details open><summary>${MENTION} passed ${character}</summary><p>body</p></details>`}
          ariaLabel="Comment"
        />
      );
      const textbox = await screen.findByRole('textbox', { name: 'Comment' });
      const { editor } = textbox as HTMLElement & { editor: Editor };
      let end = 0;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'detailsSummary') end = pos + node.nodeSize - 1;
      });

      editor.commands.setTextSelection(end);
      editor.commands.keyboardShortcut('Backspace');

      const summary = parse(editor.getHTML()).querySelector('summary');
      expect(summary?.textContent).toBe('@Alice Smith passed ');
      expect(editor.state.selection.from).toBe(end - character.length);
    }
  );

  it('localises the toggle button of the block', async () => {
    render(<RichCommentEditor value={REPORT} ariaLabel="Comment" />);
    expect(await screen.findByRole('button', { name: /details$/ })).toHaveAttribute('aria-label');
  });
});

describe('pasting and dropping into a block title', () => {
  const BLOCK =
    '<details><summary>Title</summary><div data-type="detailsContent"><p>Body</p></div></details>';

  const openEditor = async () => {
    const view = render(<RichCommentEditor value={BLOCK} ariaLabel="Comment" />);
    const textbox = await screen.findByRole('textbox', { name: 'Comment' });
    const { editor } = textbox as HTMLElement & { editor: Editor };
    let titleEnd = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'detailsSummary') titleEnd = pos + node.nodeSize - 1;
    });
    return { editor, titleEnd, unmount: view.unmount };
  };

  const clipboard = (data: Record<string, string>) => ({
    getData: (type: string) => data[type] ?? '',
  });

  /** The block stays whole: one title, the body in it and nothing after it. */
  const expectTitle = (editor: Editor, title: string) => {
    const root = parse(editor.getHTML());
    expect(root.querySelectorAll('details')).toHaveLength(1);
    expect(root.querySelector('summary')?.textContent).toBe(title);
    expect(root.querySelector('details > div')?.innerHTML).toBe('<p>Body</p>');
    expect(Array.from(root.children, child => child.tagName + child.textContent).slice(1)).toEqual(
      editor.state.doc.childCount > 1 ? ['P'] : []
    );
  };

  it.each([
    ['a line with a newline', { 'text/plain': 'one\n' }, 'Titleone'],
    ['a line with a CRLF', { 'text/plain': 'one\r\n' }, 'Titleone'],
    ['two lines', { 'text/plain': 'one\ntwo' }, 'Titleone two'],
    ['paragraphs', { 'text/html': '<p>one</p><p>two</p>' }, 'Titleone two'],
    ['a list', { 'text/html': '<ul><li>one</li><li>two</li></ul>' }, 'Titleone two'],
    ['a code block', { 'text/html': '<pre><code>one\ntwo\n</code></pre>' }, 'Titleone two '],
    [
      'a whole block',
      { 'text/html': '<details><summary>one</summary><p>two<br>three</p></details>' },
      'Titleone two three',
    ],
    ['a Markdown list', { 'text/plain': '- one\n- two\n' }, 'Titleone two'],
    ['a Markdown heading', { 'text/plain': '# one\n' }, 'Titleone'],
    ['two Markdown paragraphs', { 'text/plain': '**one**\n\ntwo' }, 'Titleone two'],
    ['a numbered line', { 'text/plain': '1. Prepare' }, 'Title1. Prepare'],
    ['a line with initials', { 'text/plain': 'A. Smith' }, 'TitleA. Smith'],
    [
      'a paragraph copied whole',
      { 'text/html': '<p data-pm-slice="0 0 []">one</p>', 'text/plain': 'one' },
      'Titleone',
    ],
    [
      'a heading copied whole',
      { 'text/html': '<h2 data-pm-slice="0 0 []">one</h2>', 'text/plain': 'one' },
      'Titleone',
    ],
    [
      'one line from VS Code',
      { 'text/plain': 'one', 'vscode-editor-data': '{"mode":"javascript"}' },
      'Titleone',
    ],
  ])('keeps %s in the title', async (_name, data, title) => {
    const { editor, titleEnd, unmount } = await openEditor();
    editor.commands.setTextSelection(titleEnd);

    fireEvent.paste(editor.view.dom, { clipboardData: clipboard(data) });

    expectTitle(editor, title);
    unmount();
  });

  it('keeps the formatting of pasted Markdown in the title', async () => {
    const { editor, titleEnd, unmount } = await openEditor();
    editor.commands.setTextSelection(titleEnd);

    fireEvent.paste(editor.view.dom, { clipboardData: clipboard({ 'text/plain': ' **one**\n' }) });

    expect(parse(editor.getHTML()).querySelector('summary strong')?.textContent).toBe('one');
    unmount();
  });

  it('keeps the selected words when the pasted content has no text', async () => {
    const { editor, titleEnd, unmount } = await openEditor();
    editor.commands.setTextSelection({ from: titleEnd - 5, to: titleEnd });

    fireEvent.paste(editor.view.dom, { clipboardData: clipboard({ 'text/html': '<hr><hr>' }) });

    expectTitle(editor, 'Title');
    unmount();
  });

  it.each(['https://example.com', 'www.example.com'])(
    'turns the selected words of a title into a link when %s is pasted over them',
    async url => {
      const { editor, titleEnd, unmount } = await openEditor();
      editor.commands.setTextSelection({ from: titleEnd - 5, to: titleEnd });

      fireEvent.paste(editor.view.dom, { clipboardData: clipboard({ 'text/plain': url }) });

      expect(parse(editor.getHTML()).querySelector('summary a')?.textContent).toBe('Title');
      unmount();
    }
  );

  it.each(['---', '___ ', '*** ', '[ ] '])(
    'keeps %j typed at the start of a title as text',
    async text => {
      const { editor, titleEnd, unmount } = await openEditor();
      editor.commands.deleteRange({ from: titleEnd - 5, to: titleEnd });

      // The way ProseMirror hands typed characters to input rules.
      for (const char of text) {
        const { from, to } = editor.state.selection;
        const insert = () => editor.state.tr.insertText(char, from, to);
        if (!editor.view.someProp('handleTextInput', f => f(editor.view, from, to, char, insert))) {
          editor.view.dispatch(insert());
        }
      }

      expectTitle(editor, text);
      unmount();
    }
  );

  it('does not insert a table into a title from the toolbar', async () => {
    const { editor, titleEnd, unmount } = await openEditor();
    editor.commands.setTextSelection(titleEnd);

    fireEvent.click(screen.getByRole('button', { name: 'More formatting' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Table' }));

    expectTitle(editor, 'Title');
    unmount();
  });

  it('keeps a whole block that is dragged onto its own title', async () => {
    const { editor, titleEnd, unmount } = await openEditor();
    editor.commands.setNodeSelection(0);
    editor.view.dragging = { slice: editor.state.selection.content(), move: true };
    vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: titleEnd, inside: -1 });

    fireEvent.drop(editor.view.dom, { dataTransfer: clipboard({}) });

    expectTitle(editor, 'Title');
    unmount();
  });

  it.each(['copy', 'cut'] as const)(
    'keeps the hidden body on %s of a selection that starts at the toggle button',
    async type => {
      const { editor, unmount } = await openEditor();
      editor.commands.setNodeSelection(0);
      const setData = vi.fn();
      const toggle = editor.view.dom.querySelector('[data-type="details"] > button')!;

      fireEvent[type](toggle, { clipboardData: { setData, clearData: vi.fn() } });

      expect(setData).toHaveBeenCalledWith('text/html', expect.stringContaining('<p>Body</p>'));
      expect(editor.getHTML().includes('Body')).toBe(type === 'copy');
      unmount();
    }
  );

  it('keeps dropped paragraphs in the title', async () => {
    const { editor, titleEnd, unmount } = await openEditor();
    vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: titleEnd, inside: -1 });

    fireEvent.drop(editor.view.dom, {
      dataTransfer: clipboard({ 'text/html': '<p>one</p><p>two</p>' }),
    });

    expectTitle(editor, 'Titleone two');
    unmount();
  });

  it('moves dragged paragraphs into the title as one line', async () => {
    const { editor, titleEnd, unmount } = await openEditor();
    const end = editor.state.doc.content.size;
    editor.commands.insertContentAt(end, '<p>one</p><p>two</p>');
    editor.commands.setTextSelection({ from: end + 1, to: end + 9 });
    editor.view.dragging = { slice: editor.state.selection.content(), move: true };
    vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: titleEnd, inside: -1 });

    fireEvent.drop(editor.view.dom, { dataTransfer: clipboard({}) });

    expect(parse(editor.getHTML()).querySelector('summary')?.textContent).toBe('Titleone two');
    expect(editor.getText()).not.toMatch(/two[\s\S]*two/);
    unmount();
  });
});

describe('hidden text of a closed block', () => {
  const DOC = '<p>before</p><details><summary>ab</summary><p>hidden</p></details><p>after</p>';

  const openEditor = async (value = DOC) => {
    const view = render(<RichCommentEditor value={value} ariaLabel="Comment" />);
    const textbox = await screen.findByRole('textbox', { name: 'Comment' });
    const { editor } = textbox as HTMLElement & { editor: Editor };
    const at = { block: 0, blockEnd: 0, title: 0, titleEnd: 0, next: 0 };
    editor.state.doc.forEach((node, pos) => {
      if (node.type.name === 'details') {
        at.block = pos;
        at.blockEnd = pos + node.nodeSize;
        at.title = pos + 2;
        at.titleEnd = pos + 2 + node.child(0).content.size;
        at.next = at.blockEnd + 1;
      }
    });
    const press = (key: string) => fireEvent.keyDown(editor.view.dom, { key });
    return { editor, at, press, unmount: view.unmount };
  };

  type Opened = Awaited<ReturnType<typeof openEditor>>;

  const select = ({ editor }: Opened, from: number, to = from) =>
    editor.commands.setTextSelection({ from, to });

  it.each<[string, (opened: Opened) => void]>([
    [
      'Delete over a selection that leaves the title',
      opened => {
        select(opened, opened.at.titleEnd, opened.at.next);
        opened.press('Delete');
      },
    ],
    [
      'Delete over a selection from the title start into the next line',
      opened => {
        select(opened, opened.at.title, opened.at.next);
        opened.press('Delete');
      },
    ],
    [
      'text over a selection that leaves the title',
      opened => {
        select(opened, opened.at.title + 1, opened.at.next + 2);
        opened.editor.commands.insertContent('x');
      },
    ],
    [
      'a heading over a selection that leaves the title',
      opened => {
        select(opened, opened.at.titleEnd, opened.at.next);
        opened.editor.commands.toggleHeading({ level: 2 });
      },
    ],
    [
      'Backspace at the start of the title',
      opened => {
        select(opened, opened.at.title);
        opened.press('Backspace');
      },
    ],
    [
      'the command that takes the block apart',
      opened => {
        select(opened, opened.at.titleEnd);
        opened.editor.commands.unsetDetails();
      },
    ],
  ])('stays after %s', async (_name, edit) => {
    const opened = await openEditor();

    edit(opened);

    const root = parse(opened.editor.getHTML());
    expect(root.querySelector('details > div')?.innerHTML).toBe('<p>hidden</p>');
    expect(root.querySelector('summary')?.textContent).not.toContain('after');
    expect(root.textContent).toContain('after');
    opened.unmount();
  });

  it.each<[string, (opened: Opened) => void]>([
    [
      'the block is selected with Backspace at the start of its title',
      opened => {
        select(opened, opened.at.title);
        opened.press('Backspace');
        opened.press('Backspace');
      },
    ],
    [
      'the block is selected as a whole',
      opened => {
        opened.editor.commands.setNodeSelection(opened.at.block);
        opened.press('Delete');
      },
    ],
    [
      'the selection runs from the line before it to the line after it',
      opened => {
        select(opened, 3, opened.at.next + 2);
        opened.press('Delete');
      },
    ],
    [
      'everything is selected',
      opened => {
        opened.editor.commands.selectAll();
        opened.press('Delete');
      },
    ],
  ])('goes with its block when %s, and undo brings it back', async (_name, edit) => {
    const opened = await openEditor();

    edit(opened);
    expect(parse(opened.editor.getHTML()).querySelector('details')).toBeNull();

    opened.editor.commands.undo();
    expect(parse(opened.editor.getHTML()).querySelector('details > div')?.textContent).toBe(
      'hidden'
    );
    opened.unmount();
  });

  it('does not stop new content from being loaded while the caret is in a title', async () => {
    const opened = await openEditor();
    select(opened, opened.at.titleEnd);

    opened.editor.commands.setContent('<p>loaded</p>');

    expect(opened.editor.getText().trim()).toBe('loaded');
    opened.unmount();
  });

  it.each([
    ['a heading', '<h3>Release 2.0</h3>', 'Release 2.0'],
    ['paragraphs', '\n<p>Release</p>\n<p>2.0</p>\n', 'Release 2.0'],
    ['a list next to text', 'Release<ul><li>2.0</li></ul>', 'Release 2.0'],
  ])('keeps %s written in a title in the title', async (_name, summary, title) => {
    const opened = await openEditor(`<details><summary>${summary}</summary><p>body</p></details>`);

    const root = parse(opened.editor.getHTML());
    expect(root.querySelector('summary')?.textContent?.trim()).toBe(title);
    expect(root.querySelector('details > div')?.innerHTML).toBe('<p>body</p>');
    opened.unmount();
  });
});

describe('collapsible blocks in Markdown mode', () => {
  it('survives Visual -> Markdown -> Visual', async () => {
    const saved = (await loadEditor(REPORT)).getHTML();
    const markdown = htmlToMarkdown(saved, {
      mentionOptions: [{ id: 'u-1', name: 'Alice Smith' }],
    });

    expect(markdown).toMatch(/^<details open>\n<summary>Report by .*<\/summary>\n\n/);
    expect(markdown).toContain('**bold**');
    expect(markdown).toContain('```js\nconst a = 1;\n\nconst b = 2;\n```');
    expect(markdown.endsWith('</details>')).toBe(true);

    const restored = markdownToHtml(markdown, {
      mentionOptions: [{ id: 'u-1', name: 'Alice Smith' }],
    });
    expectReportKept((await loadEditor(restored)).getHTML());
  });

  it('keeps a block in a table cell unchanged over two round trips', async () => {
    const block = `<details open=""><summary>S *a* _b_ [x](y) |</summary><div data-type="detailsContent"><p>2*3*4 and ~~plain~~ \\ text</p><pre><code>a|b\n\n  see(\`https://example.com\`)\n</code></pre></div></details>`;
    const original = (
      await loadEditor(
        `<table><tbody><tr><th><p>H</p></th></tr><tr><td><p>intro</p>${block}<p>after</p></td></tr></tbody></table>`
      )
    ).getHTML();

    const markdown = htmlToMarkdown(original);
    const once = (await loadEditor(markdownToHtml(markdown))).getHTML();
    const twice = (await loadEditor(markdownToHtml(htmlToMarkdown(once)))).getHTML();

    expect(markdown).toMatch(/^\| intro<details open="">.*<\/details>after \|$/m);
    expect(once).toBe(original);
    expect(twice).toBe(original);
  });

  it('keeps a line break written as code next to a block tag in a table cell', () => {
    const table = markdownToHtml('| H |\n| --- |\n| `<br><details>` and `</details><br>` |');

    expect(markdownToHtml(htmlToMarkdown(table))).toBe(table);
    expect(Array.from(parse(table).querySelectorAll('code'), code => code.textContent)).toEqual([
      '<br><details>',
      '</details><br>',
    ]);
  });

  it('turns a block typed in Markdown into HTML with formatted body', () => {
    const html = markdownToHtml(
      '<details>\n<summary>Steps</summary>\n\n**bold**\n\n- item\n\n```\nx\n\ny\n```\n\n</details>'
    );
    const block = parse(html).querySelector('details');
    expect(block?.querySelector('summary')?.textContent).toBe('Steps');
    expect(block?.querySelector('strong')?.textContent).toBe('bold');
    expect(block?.querySelector('li')?.textContent).toBe('item');
    expect(block?.querySelector('pre code')?.textContent).toBe('x\n\ny\n');
  });
});
