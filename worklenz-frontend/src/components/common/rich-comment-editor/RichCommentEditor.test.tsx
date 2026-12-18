import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskList, TaskItem } from './extensions/task-list';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? _key),
    i18n: { language: 'en' },
  }),
}));

import { AlignedTableCell, AlignedTableHeader, getRichCommentCssVars, MarkdownLink, RichCommentEditor, SAFE_URL_REGEX } from './RichCommentEditor';
import { Table, TableRow } from '@tiptap/extension-table';
import { theme } from 'antd';

const emptyRects = Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const sampleMembers = [
  { id: 'u-1', name: 'Alice Smith' },
  { id: 'u-2', name: 'Bob Jones' },
];

describe('RichCommentEditor', () => {
  it('renders all 10 requested formatting buttons and an accessible textbox', async () => {
    render(
      <RichCommentEditor
        value=""
        onChange={vi.fn()}
        mentionOptions={sampleMembers}
        placeholder="Add a comment..."
        ariaLabel="Task comment"
      />
    );

    expect(await screen.findByRole('textbox', { name: 'Task comment' })).toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: 'Formatting' })).toBeInTheDocument();

    const expectedButtons = [
      'Bold',
      'Italic',
      'Strikethrough',
      'Code block',
      'Quote block',
      'Link',
      'Text color',
      'Checklist',
      'Numbered list',
      'Bullet list',
    ];

    for (const name of expectedButtons) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('updates HTML when formatting buttons are clicked', async () => {
    const onChange = vi.fn();
    render(
      <RichCommentEditor
        value="<p>Test item</p>"
        onChange={onChange}
        mentionOptions={sampleMembers}
        placeholder="Add a comment..."
        ariaLabel="Task comment"
      />
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Bullet list' }));

    await waitFor(() => {
      const lastCall = onChange.mock.calls.at(-1)?.[0];
      expect(lastCall?.html).toContain('<ul>');
      expect(lastCall?.html).toContain('Test item');
    });
  });

  it('formats checklists with taskList node', async () => {
    const onChange = vi.fn();
    render(
      <RichCommentEditor
        value="<p>My task</p>"
        onChange={onChange}
        mentionOptions={sampleMembers}
        placeholder="Add a comment..."
        ariaLabel="Task comment"
      />
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Checklist' }));

    await waitFor(() => {
      const lastCall = onChange.mock.calls.at(-1)?.[0];
      expect(lastCall?.html).toContain('data-type="taskList"');
    });
  });

  it('fires onSubmit when Ctrl+Enter is pressed', async () => {
    const onSubmit = vi.fn();
    render(
      <RichCommentEditor
        value="<p>Hello world</p>"
        onChange={vi.fn()}
        onSubmit={onSubmit}
        ariaLabel="Task comment"
      />
    );

    const textbox = await screen.findByRole('textbox', { name: 'Task comment' });
    fireEvent.keyDown(textbox, { key: 'Enter', ctrlKey: true });

    expect(onSubmit).toHaveBeenCalled();
  });

  it('parses legacy span.mentions into mention nodes', async () => {
    render(
      <RichCommentEditor
        value='<p>Hello <span class="mentions">@Alex Doe</span> please check</p>'
        onChange={vi.fn()}
        mentionOptions={sampleMembers}
        ariaLabel="Task comment"
      />
    );

    await waitFor(() => {
      expect(screen.getByText('@Alex Doe')).toBeInTheDocument();
    });
  });

  it('inserts a GFM table when Table button is clicked', async () => {
    const onChange = vi.fn();
    render(
      <RichCommentEditor
        value="<p>Intro</p>"
        onChange={onChange}
        mentionOptions={sampleMembers}
        ariaLabel="Task comment"
      />
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Table' }));

    await waitFor(() => {
      const lastCall = onChange.mock.calls.at(-1)?.[0];
      expect(lastCall?.html).toContain('<table');
      expect(lastCall?.html).toContain('<th>');
    });
  });

  it('switches between Visual, Markdown, and Preview modes', async () => {
    const onChange = vi.fn();
    render(
      <RichCommentEditor
        value="<p>Hello <strong>world</strong></p>"
        onChange={onChange}
        mentionOptions={sampleMembers}
        ariaLabel="Task comment"
      />
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));

    const textarea = await screen.findByRole('textbox', { name: 'Task comment' });
    expect((textarea as HTMLTextAreaElement).value).toContain('Hello **world**');

    fireEvent.change(textarea, { target: { value: '## Heading\n\n- [x] Done' } });

    await waitFor(() => {
      const lastCall = onChange.mock.calls.at(-1)?.[0];
      expect(lastCall?.html).toContain('<h2>Heading</h2>');
      expect(lastCall?.html).toContain('data-checked="true"');
    });

    await userEvent.click(screen.getByRole('button', { name: /Preview/i }));
    expect(screen.getByText('Heading').tagName).toBe('H2');

    await userEvent.click(screen.getByRole('button', { name: 'Visual' }));
    expect(await screen.findByRole('button', { name: 'Bold' })).toBeInTheDocument();
  });

  it('extracts mentions from generated HTML in Markdown mode without false positives in code or links', async () => {
    const onChange = vi.fn();
    render(
      <RichCommentEditor
        value=""
        onChange={onChange}
        mentionOptions={sampleMembers}
        ariaLabel="Task comment"
      />
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));
    const textarea = await screen.findByRole('textbox', { name: 'Task comment' });

    fireEvent.change(textarea, {
      target: { value: 'Ignore `@Bob Jones` and [link](https://example.com/@Bob%20Jones), ping @Alice Smith' },
    });

    await waitFor(() => {
      const lastCall = onChange.mock.calls.at(-1)?.[0];
      expect(lastCall?.mentions).toEqual([{ id: 'u-1', name: 'Alice Smith' }]);
    });
  });

  it('converts pasted plain-text Markdown in Visual mode but leaves plain text untouched', async () => {
    const onChange = vi.fn();
    render(
      <RichCommentEditor
        value=""
        onChange={onChange}
        mentionOptions={sampleMembers}
        ariaLabel="Task comment"
      />
    );

    const textbox = await screen.findByRole('textbox', { name: 'Task comment' });

    fireEvent.paste(textbox, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? '## Pasted\n\n- [ ] Item' : ''),
      },
    });

    await waitFor(() => {
      const lastCall = onChange.mock.calls.at(-1)?.[0];
      expect(lastCall?.html).toContain('<h2>Pasted</h2>');
      expect(lastCall?.html).toContain('data-type="taskList"');
    });
  });

  it('converts live "- [ ] " and "- [x] " shortcuts inside a bullet list into taskItem checklists', () => {
    const getFirstParagraphEnd = (editorInstance: Editor) => {
      let targetPos = 0;
      editorInstance.state.doc.descendants((node, pos) => {
        if (!targetPos && node.type.name === 'paragraph') {
          targetPos = pos + 1 + node.content.size;
          return false;
        }
        return true;
      });
      return targetPos;
    };

    const editor = new Editor({
      extensions: [StarterKit, TaskList, TaskItem],
      content: '<ul><li><p>[ ]</p></li></ul>',
    });

    const endPos = getFirstParagraphEnd(editor);
    editor.commands.setTextSelection(endPos);
    editor.view.someProp('handleTextInput', fn => fn(editor.view, endPos, endPos, ' '));

    expect(editor.getHTML()).toContain('data-type="taskList"');
    expect(editor.getHTML()).toContain('data-type="taskItem"');
    expect(editor.getHTML()).toContain('data-checked="false"');

    editor.commands.setContent('<ul><li><p>[x]</p></li></ul>');
    const checkedPos = getFirstParagraphEnd(editor);
    editor.commands.setTextSelection(checkedPos);
    editor.view.someProp('handleTextInput', fn => fn(editor.view, checkedPos, checkedPos, ' '));

    expect(editor.getHTML()).toContain('data-type="taskList"');
    expect(editor.getHTML()).toContain('data-checked="true"');

    editor.destroy();
  });

  it('pastes Markdown from wrapper HTML (VS Code / Slack) and leaves plain text, URLs, and code blocks untouched', async () => {
    const onChange = vi.fn();
    render(
      <RichCommentEditor
        value=""
        onChange={onChange}
        mentionOptions={sampleMembers}
        ariaLabel="Task comment"
      />
    );

    const textbox = await screen.findByRole('textbox', { name: 'Task comment' });

    // Wrapper-only HTML should not cancel Markdown smart paste
    fireEvent.paste(textbox, {
      clipboardData: {
        getData: (type: string) =>
          type === 'text/html'
            ? '<div><span>## From VS Code</span></div>'
            : type === 'text/plain'
              ? '## From VS Code'
              : '',
      },
    });

    await waitFor(() => {
      const lastCall = onChange.mock.calls.at(-1)?.[0];
      expect(lastCall?.html).toContain('<h2>From VS Code</h2>');
    });

    // Plain text and URLs do not trigger Markdown conversion
    fireEvent.paste(textbox, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? 'plain_text_not_italic' : ''),
      },
    });
    expect(onChange.mock.calls.at(-1)?.[0]?.html).not.toContain('<em>');

    // Pasting Markdown inside a codeBlock does not convert to HTML
    await userEvent.click(screen.getByRole('button', { name: 'Code block' }));
    const callsBeforeCodePaste = onChange.mock.calls.length;
    fireEvent.paste(textbox, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? '## Not a heading' : ''),
      },
    });
    if (onChange.mock.calls.length > callsBeforeCodePaste) {
      expect(onChange.mock.calls.at(-1)?.[0]?.html).not.toContain('<h2>');
    }
  });

  it('fires onSubmit on Ctrl+Enter in Markdown mode and sanitizes XSS in Preview', async () => {
    const onSubmit = vi.fn();
    render(
      <RichCommentEditor
        value=""
        onChange={vi.fn()}
        onSubmit={onSubmit}
        ariaLabel="Task comment"
      />
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));
    const textarea = await screen.findByRole('textbox', { name: 'Task comment' });

    fireEvent.change(textarea, {
      target: { value: '<script>alert(1)</script><img src=x onerror=alert(1)>\n\n[Bad](javascript:alert(1)) **Safe**' },
    });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: /Preview/i }));
    const preview = document.querySelector('.rich-comment-markdown-preview');
    expect(preview?.innerHTML).toContain('<strong>Safe</strong>');
    expect(preview?.innerHTML).not.toContain('<script>');
    expect(preview?.innerHTML).not.toContain('onerror');
    expect(preview?.innerHTML).not.toContain('javascript:');
  });

  it('resets charCount on external value="" in Markdown mode and syncs parent on Visual switch', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <RichCommentEditor
        value="<p>Initial</p>"
        controlled
        maxLength={500}
        onChange={onChange}
        ariaLabel="Task comment"
      />
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));
    const textarea = await screen.findByRole('textbox', { name: 'Task comment' });
    fireEvent.change(textarea, { target: { value: 'Hello **sync**' } });
    expect(screen.getByText(/\/500/)).not.toHaveTextContent('0/500');

    rerender(
      <RichCommentEditor
        value=""
        controlled
        maxLength={500}
        onChange={onChange}
        ariaLabel="Task comment"
      />
    );

    await waitFor(() => {
      expect(screen.getByText('0/500')).toBeInTheDocument();
    });

    fireEvent.change(textarea, { target: { value: 'Updated' } });
    await userEvent.click(screen.getByRole('button', { name: 'Visual' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Bold' })).toBeInTheDocument();
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ html: '<p>Updated</p>', text: 'Updated' })
      );
    });
  });

  it('converts [text](url) via live input rule for safe URLs and relative paths', () => {
    const editor = new Editor({
      extensions: [
        StarterKit.configure({ link: false }),
        MarkdownLink.configure({ validate: href => SAFE_URL_REGEX.test(href) }),
      ],
      content: '<p>[Docs](/docs</p>',
    });

    let endPos = 0;
    editor.state.doc.descendants((node, pos) => {
      if (!endPos && node.type.name === 'paragraph') {
        endPos = pos + 1 + node.content.size;
        return false;
      }
      return true;
    });
    editor.commands.setTextSelection(endPos);
    editor.view.someProp('handleTextInput', fn => fn(editor.view, endPos, endPos, ')', () => editor.state.tr));

    expect(editor.getHTML()).toContain('href="/docs"');
    expect(editor.getHTML()).toContain('>Docs</a>');

    editor.commands.setContent('<p>[Bad](//evil.example/x</p>');
    let badPos = 0;
    editor.state.doc.descendants((node, pos) => {
      if (!badPos && node.type.name === 'paragraph') {
        badPos = pos + 1 + node.content.size;
        return false;
      }
      return true;
    });
    editor.commands.setTextSelection(badPos);
    editor.view.someProp('handleTextInput', fn => fn(editor.view, badPos, badPos, ')', () => editor.state.tr));

    expect(editor.getHTML()).not.toContain('href=');
    editor.destroy();
  });

  it('preserves table cell align attribute (left, center, right) in TipTap round-trip', () => {
    const editor = new Editor({
      extensions: [
        StarterKit,
        Table,
        TableRow,
        AlignedTableHeader,
        AlignedTableCell,
      ],
      content:
        '<table><thead><tr><th align="left">L</th><th align="center">C</th><th align="right">R</th></tr></thead><tbody><tr><td align="left">1</td><td align="center">2</td><td align="right">3</td></tr></tbody></table>',
    });

    const html = editor.getHTML();
    expect(html).toContain('align="left"');
    expect(html).toContain('align="center"');
    expect(html).toContain('align="right"');
    editor.destroy();
  });

  it('derives getRichCommentCssVars from Ant Design theme tokens without hardcoded hex values', () => {
    const token = {
      ...theme.defaultConfig.token,
      colorBgContainer: '#123456',
      colorText: '#234567',
      colorTextSecondary: '#345678',
      colorTextTertiary: '#456789',
      colorBorder: '#56789a',
      colorBorderSecondary: '#6789ab',
      colorPrimary: '#789abc',
      colorPrimaryHover: '#89abcd',
      colorPrimaryActive: '#9abcde',
      controlOutline: 'rgba(1,2,3,0.1)',
      colorTextPlaceholder: '#abcdef',
      colorFillTertiary: '#fedcba',
      colorPrimaryBg: '#edcba9',
      colorBgLayout: '#dcba98',
      colorFillAlter: '#cba987',
      colorBgElevated: '#ba9876',
      colorInfoBg: '#a98765',
      colorInfoTextHover: '#987654',
      colorInfoTextActive: '#876543',
      colorError: '#765432',
      colorBgContainerDisabled: '#654321',
      colorFillQuaternary: '#543210',
      boxShadowSecondary: '0 2px 4px rgba(0,0,0,0.1)',
    } as unknown as ReturnType<typeof theme.useToken>['token'];

    const lightVars = getRichCommentCssVars(token, 'light') as Record<string, string>;
    expect(lightVars['--rce-bg']).toBe('#123456');
    expect(lightVars['--rce-border']).toBe('#56789a');
    expect(lightVars['--rce-border-secondary']).toBe('#6789ab');
    expect(lightVars['--rce-focus-outline']).toBe('#9abcde');
    expect(lightVars['--rce-pre-bg']).toBe('#cba987');
    expect(lightVars['--rce-pre-text']).toBe('#234567');

    const darkVars = getRichCommentCssVars(token, 'dark') as Record<string, string>;
    expect(darkVars['--rce-focus-outline']).toBe('#89abcd');
    expect(darkVars['--rce-pre-bg']).toBe('#dcba98');
  });
});
