import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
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
import type { RichCommentEditorHandle, RichCommentEditorProps } from './RichCommentEditor';
import { createRef } from 'react';
import { act } from '@testing-library/react';
import { buildQuoteHtml } from '@/components/task-drawer/shared/info-tab/quote/quote-utils';
import { Table, TableRow } from '@tiptap/extension-table';
import { Drawer, theme } from 'antd';

const emptyRects = Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
document.elementFromPoint = () => null;

const sampleMembers = [
  { id: 'u-1', name: 'Alice Smith' },
  { id: 'u-2', name: 'Bob Jones' },
];

const openMore = async () =>
  userEvent.click(await screen.findByRole('button', { name: 'More formatting' }));

describe('RichCommentEditor', () => {
  it('renders all 10 formatting actions, the less frequent ones under More', async () => {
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

    for (const name of [
      'Bold',
      'Italic',
      'Strikethrough',
      'Link',
      'Bullet list',
      'Numbered list',
      'Checklist',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Code block' })).not.toBeInTheDocument();

    await openMore();
    for (const name of ['Code block', 'Quote block', 'Text color', 'Table']) {
      expect(await screen.findByRole('button', { name })).toBeInTheDocument();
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

    await openMore();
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
    editor.view.someProp('handleTextInput', fn =>
      fn(editor.view, endPos, endPos, ' ', () => editor.state.tr)
    );

    expect(editor.getHTML()).toContain('data-type="taskList"');
    expect(editor.getHTML()).toContain('data-type="taskItem"');
    expect(editor.getHTML()).toContain('data-checked="false"');

    editor.commands.setContent('<ul><li><p>[x]</p></li></ul>');
    const checkedPos = getFirstParagraphEnd(editor);
    editor.commands.setTextSelection(checkedPos);
    editor.view.someProp('handleTextInput', fn =>
      fn(editor.view, checkedPos, checkedPos, ' ', () => editor.state.tr)
    );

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
    await openMore();
    await userEvent.click(await screen.findByRole('button', { name: 'Code block' }));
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
    const { container, rerender } = render(
      <RichCommentEditor
        value="<p>Initial</p>"
        controlled
        maxLength={20}
        onChange={onChange}
        ariaLabel="Task comment"
      />
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));
    const textarea = await screen.findByRole('textbox', { name: 'Task comment' });
    fireEvent.change(textarea, { target: { value: 'Hello **sync**' } });
    expect(screen.getByText(/\/20$/)).toHaveClass('is-over');
    expect(container.querySelector('.rich-comment-editor-wrapper')).toHaveClass('has-error');

    rerender(
      <RichCommentEditor
        value=""
        controlled
        maxLength={20}
        onChange={onChange}
        ariaLabel="Task comment"
      />
    );

    await waitFor(() => {
      expect(screen.queryByText(/\/20$/)).not.toBeInTheDocument();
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

  it('shows the character counter only from 80% of the limit', async () => {
    const props = { controlled: true, maxLength: 100, onChange: vi.fn() };
    // "<p>…</p>" adds 7 characters to the text length.
    const { rerender } = render(<RichCommentEditor {...props} value={`<p>${'a'.repeat(72)}</p>`} />);
    await screen.findByRole('textbox');
    expect(screen.queryByText(/\/100$/)).not.toBeInTheDocument();

    rerender(<RichCommentEditor {...props} value={`<p>${'a'.repeat(73)}</p>`} />);
    expect(await screen.findByText('80/100')).not.toHaveClass('is-over');
  });

  it('inserts an emoji from the picker at the cursor', async () => {
    const onChange = vi.fn();
    render(<RichCommentEditor controlled value="<p>Done</p>" onChange={onChange} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Insert emoji' }));
    const picker = await screen.findByRole('dialog', { name: 'Emoji picker' });
    await userEvent.click(await within(picker).findByRole('button', { name: /^(\u{1F44D}|thumbs up)$/u }));

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ html: expect.stringContaining('\u{1F44D}') })
      )
    );
    expect(screen.getByRole('textbox')).toHaveFocus();
  });

  describe('focus from anywhere in the card', () => {
    const renderEditor = (props: Partial<RichCommentEditorProps> = {}) =>
      render(<RichCommentEditor ariaLabel="Task comment" onChange={vi.fn()} {...props} />);
    const wrapperOf = (container: HTMLElement) =>
      container.querySelector('.rich-comment-editor-wrapper') as HTMLElement;

    it.each([
      ['the card itself', '.rich-comment-editor-wrapper'],
      ['the writing area around the text', '.rich-comment-content'],
      ['an empty part of the bar', '.rich-comment-toolbar-spacer'],
    ])('focuses the editor on a press on %s', async (_label, selector) => {
      const { container } = renderEditor();
      const textbox = await screen.findByRole('textbox', { name: 'Task comment' });
      expect(textbox).not.toHaveFocus();

      const notCancelled = fireEvent.mouseDown(container.querySelector(selector) as Element);

      expect(notCancelled).toBe(false);
      await waitFor(() => expect(textbox).toHaveFocus());
    });

    it('focuses the textarea in Markdown mode', async () => {
      const { container } = renderEditor();
      await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));
      const textarea = await screen.findByRole('textbox', { name: 'Task comment' });

      fireEvent.mouseDown(wrapperOf(container));

      expect(textarea).toHaveFocus();
    });

    it('leaves presses on controls, secondary buttons and a disabled editor alone', async () => {
      const { container, rerender } = renderEditor();
      const textbox = await screen.findByRole('textbox', { name: 'Task comment' });

      // the mode switch keeps its own behaviour
      expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Markdown' }))).toBe(true);
      expect(fireEvent.mouseDown(wrapperOf(container), { button: 2 })).toBe(true);

      rerender(<RichCommentEditor ariaLabel="Task comment" onChange={vi.fn()} disabled />);
      expect(fireEvent.mouseDown(wrapperOf(container))).toBe(true);
      expect(textbox).not.toHaveFocus();
    });
  });

  describe('attachments and resting state', () => {
    it('puts the paperclip first in the bar and renders the file chips inside the card', async () => {
      const onAttach = vi.fn();
      const { container } = render(
        <RichCommentEditor
          onAttach={onAttach}
          attachLabel="Attach files"
          attachments={<ul data-testid="chips" />}
        />
      );
      const toolbar = await screen.findByRole('toolbar', { name: 'Formatting' });

      const [first] = within(toolbar).getAllByRole('button');
      expect(first).toHaveAccessibleName('Attach files');
      await userEvent.click(first);
      expect(onAttach).toHaveBeenCalledTimes(1);
      expect(container.querySelector('.rich-comment-editor-wrapper')).toContainElement(
        screen.getByTestId('chips')
      );
    });

    it('collapses to the writing area and the paperclip, without the bar', async () => {
      const { container, rerender } = render(
        <RichCommentEditor collapsed onAttach={vi.fn()} attachLabel="Attach files" />
      );
      await screen.findByRole('textbox');

      expect(container.querySelector('.rich-comment-editor-wrapper')).toHaveClass('is-collapsed');
      expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Attach files' })).toBeEnabled();

      rerender(<RichCommentEditor onAttach={vi.fn()} attachLabel="Attach files" />);
      expect(await screen.findByRole('toolbar')).toBeInTheDocument();
    });

    it('disables the paperclip at the file limit', async () => {
      render(<RichCommentEditor onAttach={vi.fn()} attachLabel="Attach files" attachDisabled />);
      expect(await screen.findByRole('button', { name: 'Attach files' })).toBeDisabled();
    });
  });

  describe('More menu and narrow cards', () => {
    const stubWidth = (width: number) => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(private callback: () => void) {}
          observe() {
            this.callback();
          }
          unobserve() {}
          disconnect() {}
        }
      );
      return vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width);
    };

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('closes on Escape, returns focus and keeps the event from the drawer', async () => {
      const onOuterKeyDown = vi.fn();
      render(
        <div onKeyDown={onOuterKeyDown}>
          <RichCommentEditor />
        </div>
      );
      const more = await screen.findByRole('button', { name: 'More formatting' });
      expect(more).toHaveAttribute('aria-expanded', 'false');

      await userEvent.click(more);
      expect(more).toHaveAttribute('aria-expanded', 'true');
      fireEvent.keyDown(await screen.findByRole('button', { name: 'Code block' }), {
        key: 'Escape',
      });

      expect(more).toHaveAttribute('aria-expanded', 'false');
      expect(more).toHaveFocus();
      expect(onOuterKeyDown).not.toHaveBeenCalled();
    });

    it.each([
      [420, ['Bold', 'Strikethrough', 'Link', 'Bullet list'], ['Numbered list', 'Checklist']],
      [340, ['Bold', 'Bullet list'], ['Strikethrough', 'Link', 'Numbered list', 'Checklist']],
      [280, [], ['Bold', 'Italic', 'Bullet list', 'Link']],
    ])('moves actions under More at %ipx', async (width, inBar, inMenu) => {
      stubWidth(width);
      render(<RichCommentEditor />);
      const toolbar = await screen.findByRole('toolbar', { name: 'Formatting' });

      for (const name of inBar) {
        expect(within(toolbar).getByRole('button', { name })).toBeInTheDocument();
      }
      for (const name of inMenu) {
        expect(within(toolbar).queryByRole('button', { name })).not.toBeInTheDocument();
      }

      await openMore();
      for (const name of inMenu) {
        expect(await screen.findByRole('button', { name })).toBeInTheDocument();
      }
    });

    it('moves actions out of the bar earlier for the wider touch buttons', async () => {
      stubWidth(342);
      vi.spyOn(window, 'matchMedia').mockImplementation(
        query => ({ matches: query === '(pointer: coarse)' }) as MediaQueryList
      );
      render(<RichCommentEditor />);
      const toolbar = await screen.findByRole('toolbar', { name: 'Formatting' });

      expect(within(toolbar).queryByRole('button', { name: 'Bold' })).not.toBeInTheDocument();
      expect(within(toolbar).queryByRole('button', { name: 'Italic' })).not.toBeInTheDocument();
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

  describe('Escape with the More menu open', () => {
    const renderInDrawer = async () => {
      const onClose = vi.fn();
      render(
        <Drawer open onClose={onClose}>
          <RichCommentEditor />
        </Drawer>
      );
      const textbox = await screen.findByRole('textbox', { name: 'Comment input' });
      await userEvent.click(textbox);
      return { onClose, textbox };
    };
    /** The drawer reads `keyCode`, which `userEvent` does not set. */
    const pressEscape = () =>
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', keyCode: 27 });
    const moreButton = () => screen.getByRole('button', { name: 'More formatting' });

    it('closes only the menu when it was opened by mouse, then lets the drawer close', async () => {
      const { onClose, textbox } = await renderInDrawer();
      await openMore();
      await screen.findByRole('group', { name: 'More formatting' });
      // A mouse press leaves the focus in the writing area, outside the menu.
      expect(textbox).toHaveFocus();

      pressEscape();
      expect(onClose).not.toHaveBeenCalled();
      expect(moreButton()).toHaveAttribute('aria-expanded', 'false');
      expect(moreButton()).toHaveFocus();

      pressEscape();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes only the menu when it was opened from the keyboard', async () => {
      const { onClose } = await renderInDrawer();
      moreButton().focus();
      await userEvent.keyboard('{Enter}');
      const menu = await screen.findByRole('group', { name: 'More formatting' });
      within(menu).getByRole('button', { name: 'Code block' }).focus();

      pressEscape();
      expect(onClose).not.toHaveBeenCalled();
      expect(moreButton()).toHaveAttribute('aria-expanded', 'false');
      expect(moreButton()).toHaveFocus();
    });

    it('closes the menu when nothing is focused', async () => {
      await renderInDrawer();
      await openMore();
      await screen.findByRole('group', { name: 'More formatting' });
      (document.activeElement as HTMLElement).blur();

      pressEscape();
      expect(moreButton()).toHaveAttribute('aria-expanded', 'false');
      expect(moreButton()).toHaveFocus();
    });

    it('does not swallow Escape after a keyboard switch to Markdown', async () => {
      const { onClose } = await renderInDrawer();
      await openMore();
      await screen.findByRole('group', { name: 'More formatting' });
      screen.getByRole('button', { name: 'Markdown' }).focus();
      await userEvent.keyboard('{Enter}');

      pressEscape();
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('insertQuote', () => {
    const quote =
      '<blockquote><p><a href="/worklenz/c/c-1">Bob</a></p><p>first<br>second</p></blockquote>';

    const renderWithHandle = async (value: string) => {
      const ref = createRef<RichCommentEditorHandle>();
      const onChange = vi.fn();
      render(<RichCommentEditor ref={ref} value={value} onChange={onChange} />);
      const editor = await screen.findByRole('textbox');
      return { ref, onChange, editor };
    };

    it.each([
      ['an empty draft', '', /^<blockquote/],
      ['a draft', '<p>draft</p>', /^<p>draft<\/p><blockquote/],
      ['a draft ending in an empty line', '<p>draft</p><p></p>', /^<p>draft<\/p><blockquote/],
    ])('appends the quote and an empty line to %s', async (_case, value, start) => {
      const { ref, onChange } = await renderWithHandle(value);
      act(() => ref.current!.insertQuote(quote));

      const { html } = onChange.mock.lastCall![0];
      expect(html).toMatch(start);
      expect(html).toContain('href="/worklenz/c/c-1"');
      expect(html).toContain('first<br>second</p></blockquote><p></p>');
      expect(html.endsWith('</blockquote><p></p>')).toBe(true);
    });

    it('appends "> " lines in Markdown mode and keeps the relative link', async () => {
      const { ref, onChange } = await renderWithHandle('<p>draft</p>');
      await userEvent.click(screen.getByRole('button', { name: 'Markdown' }));
      act(() => ref.current!.insertQuote(quote));

      const textarea = screen.getByRole<HTMLTextAreaElement>('textbox');
      expect(textarea.value).toBe('draft\n\n> [Bob](/worklenz/c/c-1)\n> first\n> second\n\n');
      expect(textarea).toHaveFocus();
      expect(onChange.mock.lastCall![0].html).toContain('href="/worklenz/c/c-1"');
    });

    it('keeps quoted angle brackets in Markdown mode', async () => {
      const { ref, onChange } = await renderWithHandle('');
      await userEvent.click(screen.getByRole('button', { name: 'Markdown' }));
      act(() =>
        ref.current!.insertQuote(
          quote.replace('first<br>second', 'Array&lt;string&gt; in &lt;div&gt;')
        )
      );

      const posted = document.createElement('div');
      posted.innerHTML = onChange.mock.lastCall![0].html;
      expect(posted.textContent).toContain('Array<string> in <div>');
    });

    it.each(['Visual', 'Markdown'])(
      'keeps a quoted member name as text and links intact in %s mode',
      async mode => {
        const ref = createRef<RichCommentEditorHandle>();
        const onChange = vi.fn();
        const members = [{ id: 'u-1', name: 'Ann' }];
        render(<RichCommentEditor ref={ref} mentionOptions={members} onChange={onChange} />);
        await screen.findByRole('textbox');
        await userEvent.click(screen.getByRole('button', { name: mode }));
        const urls = [
          'https://unpkg.com/@types/node',
          'https://example.com/wiki/(@Ann)',
          'https://example.com/Foo_(bar)_baz?filter[a]=*b*&amp;c=~d~e',
          'https://example.com/file/d/1AbC_',
          'https://example.com/home/~',
        ];
        // Markdown would strike the first one through and make a table of the rest.
        const literal = ['~~@Ann~~', '|a|', '|-|', '|@Ann|'];
        act(() =>
          ref.current!.insertQuote(
            buildQuoteHtml(
              { commentId: 'c-1', author: 'Bob' },
              `@Ann (@Ann) ann@example.com\n${urls.join(' and ')} @Component\n${literal.join('\n')}`
            )
          )
        );
        if (mode === 'Visual') {
          // A later edit in Markdown mode converts the same text.
          await userEvent.click(screen.getByRole('button', { name: 'Markdown' }));
          await userEvent.type(screen.getByRole('textbox'), ' done');
        }

        const { html, mentions } = onChange.mock.lastCall![0];
        const posted = document.createElement('div');
        posted.innerHTML = html;
        expect(mentions).toEqual([]);
        // Brackets are percent-encoded in an href, which leaves the address the same.
        const links = Array.from(posted.querySelectorAll('a'), a => [
          a.textContent,
          decodeURI(a.getAttribute('href')!),
        ]);
        expect(links).toEqual(expect.arrayContaining(urls.map(url => [url, url])));
        expect(posted.textContent).toContain('ann@example.com');
        expect(posted.textContent).toContain('@Component');
        expect(posted.querySelector('del, s, table')).toBeNull();
        literal.forEach(line => expect(posted.textContent).toContain(line));
      }
    );
  });
});

describe('RichCommentEditor collapsible blocks', () => {
  const lastHtml = (onChange: ReturnType<typeof vi.fn>): DocumentFragment => {
    const template = document.createElement('template');
    template.innerHTML = onChange.mock.calls.at(-1)?.[0].html ?? '';
    return template.content;
  };

  it('saves a block pasted as text', async () => {
    const onChange = vi.fn();
    render(<RichCommentEditor onChange={onChange} ariaLabel="Task comment" />);

    fireEvent.paste(await screen.findByRole('textbox', { name: 'Task comment' }), {
      clipboardData: {
        getData: (type: string) =>
          type === 'text/plain'
            ? '<details>\n<summary>Pasted</summary>\n\n**bold**\n\n- item\n\n```\na\n\nb\n```\n\n</details>'
            : '',
      },
    });

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(lastHtml(onChange).querySelector('details > summary')?.textContent).toBe('Pasted');
    expect(lastHtml(onChange).querySelector('details li')?.textContent).toBe('item');
    // The newlines between the tags must not turn into paragraphs of their own.
    const paragraphs = Array.from(lastHtml(onChange).querySelectorAll('details p'));
    expect(paragraphs.filter(p => !p.textContent?.trim())).toHaveLength(0);
    expect(lastHtml(onChange).querySelector('details pre')?.textContent).toContain('a\n\nb');
  });

  it('keeps a block typed in Markdown mode after switching back to Visual', async () => {
    const onChange = vi.fn();
    render(<RichCommentEditor onChange={onChange} ariaLabel="Task comment" />);

    await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Task comment' }), {
      target: { value: '<details open>\n<summary>Typed</summary>\n\n**bold**\n\n</details>' },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Visual' }));

    expect(lastHtml(onChange).querySelector('details')?.hasAttribute('open')).toBe(true);
    expect(lastHtml(onChange).querySelector('details > summary')?.textContent).toBe('Typed');
    expect(lastHtml(onChange).querySelector('details strong')?.textContent).toBe('bold');
  });
});
