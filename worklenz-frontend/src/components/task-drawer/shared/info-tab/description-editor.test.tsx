import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import DescriptionEditor, { normalizeLegacyQuillHtml } from './description-editor';
import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';

const emptyRects = Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();
if (!document.elementFromPoint) {
  document.elementFromPoint = () => null;
}
if (typeof Selection !== 'undefined' && !Selection.prototype.collapseToEnd) {
  Selection.prototype.collapseToEnd = () => {};
}
const originalGetSelection = window.getSelection.bind(window);
window.getSelection = () => {
  const sel = originalGetSelection();
  if (sel && !(sel as Selection & { collapseToEnd?: () => void }).collapseToEnd) {
    (sel as Selection & { collapseToEnd?: () => void }).collapseToEnd = () => {};
  }
  return sel;
};

const socketMock = vi.hoisted(() => ({
  emit: vi.fn(),
  connected: false,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; count?: number }) => {
      if (options?.defaultValue && options.count !== undefined) {
        return options.defaultValue.replace('{{count}}', String(options.count));
      }
      return options?.defaultValue || key;
    },
  }),
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      themeReducer: { mode: 'light' },
    }),
}));

vi.mock('@/socket/socketContext', () => ({
  useSocket: () => ({
    socket: socketMock,
    connected: socketMock.connected,
  }),
}));

vi.mock('@/utils/errorLogger', () => ({
  default: {
    error: vi.fn(),
  },
}));

vi.mock('@/api/projects/comments/project-comments.api.service', () => ({
  projectCommentsApiService: {
    getMentionMembers: vi.fn(),
  },
}));

describe('DescriptionEditor', () => {
  beforeEach(() => {
    vi.mocked(projectCommentsApiService.getMentionMembers).mockReset();
    socketMock.emit.mockReset();
    socketMock.connected = false;
  });

  it('renders heading and normal text formatting in preview mode', () => {
    const formattedHtml = '<h2>Heading 2 Title</h2><h3>Heading 3 Subtitle</h3><p>Normal text description</p>';

    const { container } = render(
      <DescriptionEditor
        description={formattedHtml}
        taskId="task-123"
        parentTaskId={null}
      />
    );

    const heading2 = container.querySelector('h2');
    const heading3 = container.querySelector('h3');
    const paragraph = container.querySelector('p');

    expect(heading2).toBeInTheDocument();
    expect(heading2?.textContent).toBe('Heading 2 Title');
    expect(heading3).toBeInTheDocument();
    expect(heading3?.textContent).toBe('Heading 3 Subtitle');
    expect(paragraph).toBeInTheDocument();
    expect(paragraph?.textContent).toBe('Normal text description');
  });

  it('renders plain GFM Markdown description in closed preview mode', () => {
    const markdown = '## Markdown Heading\n\n- [x] Done item\n\n**Bold** and `inline`';
    const { container } = render(
      <DescriptionEditor
        description={markdown}
        taskId="task-123"
        parentTaskId={null}
      />
    );

    const h2 = container.querySelector('h2');
    expect(h2).toBeInTheDocument();
    expect(h2?.textContent).toBe('Markdown Heading');
    expect(container.querySelector('ul[data-type="taskList"]')).toBeInTheDocument();
    expect(container.querySelector('li[data-checked="true"]')).toBeInTheDocument();
    expect(screen.getByText('Bold').tagName).toBe('STRONG');
    expect(screen.getByText('inline').tagName).toBe('CODE');
  });

  it('renders placeholder when description is empty or <p><br></p>', () => {
    render(
      <DescriptionEditor
        description="<p><br></p>"
        taskId="task-123"
        parentTaskId={null}
      />
    );

    expect(screen.getByText('Click to add description')).toBeInTheDocument();
  });

  it('does not open editor when clicked in guest mode', () => {
    render(
      <DescriptionEditor
        description="<p>Guest read-only text</p>"
        taskId="task-123"
        parentTaskId={null}
        isGuest
      />
    );

    fireEvent.click(screen.getByText('Guest read-only text'));
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('switches to TipTap editor mode when clicked and shows toolbar + actions', async () => {
    render(
      <DescriptionEditor
        description="<h2>My Heading</h2>"
        taskId="task-123"
        parentTaskId={null}
      />
    );

    fireEvent.click(screen.getByText('My Heading'));

    expect(await screen.findByRole('textbox', { name: 'Description' })).toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: 'Formatting' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Visual' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Markdown' })).toBeInTheDocument();
  });

  it('normalizes legacy Quill 2 li[data-list] HTML to ul and ol', () => {
    const legacy =
      '<ol><li data-list="bullet">Bullet item</li><li data-list="ordered">Ordered item</li></ol>';
    const normalized = normalizeLegacyQuillHtml(legacy);
    expect(normalized).toContain('<ul><li>Bullet item</li></ul>');
    expect(normalized).toContain('<ol><li>Ordered item</li></ol>');
    expect(normalized).not.toContain('data-list');
  });

  it('inserts a GFM table when Table button is clicked and saves via Socket.IO', async () => {
    socketMock.connected = true;
    socketMock.emit.mockImplementation(
      (_event: string, _payload: string, ack?: (res: { success: boolean }) => void) =>
        ack?.({ success: true })
    );

    render(
      <DescriptionEditor
        description="<p>Intro</p>"
        taskId="task-123"
        parentTaskId="parent-1"
      />
    );

    fireEvent.click(screen.getByText('Intro'));
    await userEvent.click(await screen.findByRole('button', { name: 'Table' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(socketMock.emit).toHaveBeenCalledTimes(1);
    });
    const payload = JSON.parse(socketMock.emit.mock.calls[0][1] as string);
    expect(payload.task_id).toBe('task-123');
    expect(payload.parent_task).toBe('parent-1');
    expect(payload.description).toContain('<table');
    expect(payload.description).toContain('<th>');
  });

  it('switches between Visual, Markdown, and Preview modes', async () => {
    render(
      <DescriptionEditor
        description="<p>Hello <strong>world</strong></p>"
        taskId="task-123"
        parentTaskId={null}
      />
    );

    fireEvent.click(screen.getByText('Hello'));
    await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));

    const textarea = await screen.findByRole('textbox', { name: 'Description' });
    expect((textarea as HTMLTextAreaElement).value).toContain('Hello **world**');

    fireEvent.change(textarea, { target: { value: '## Heading\n\n- [x] Done' } });

    await userEvent.click(screen.getByRole('button', { name: /Preview/i }));
    expect(screen.getByText('Heading').tagName).toBe('H2');

    await userEvent.click(screen.getByRole('button', { name: 'Visual' }));
    expect(await screen.findByRole('button', { name: 'Bold' })).toBeInTheDocument();
  });

  it('converts pasted plain-text Markdown in Visual mode', async () => {
    socketMock.connected = true;
    socketMock.emit.mockImplementation(
      (_event: string, _payload: string, ack?: (res: { success: boolean }) => void) =>
        ack?.({ success: true })
    );

    render(
      <DescriptionEditor
        description={null}
        taskId="task-123"
        parentTaskId={null}
      />
    );

    fireEvent.click(screen.getByText('Click to add description'));
    const textbox = await screen.findByRole('textbox', { name: 'Description' });

    fireEvent.paste(textbox, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? '## Pasted\n\n- [ ] Item' : ''),
      },
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    });

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(socketMock.emit).toHaveBeenCalled());
    const payload = JSON.parse(socketMock.emit.mock.calls[0][1] as string);
    expect(payload.description).toContain('<h2>Pasted</h2>');
    expect(payload.description).toContain('data-type="taskList"');
  });

  it('blocks XSS vectors in preview and Markdown mode', async () => {
    const xssHtml =
      '<p>Safe</p><script>alert(1)</script><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">bad</a>';
    const { container } = render(
      <DescriptionEditor
        description={xssHtml}
        taskId="task-123"
        parentTaskId={null}
      />
    );

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    const link = container.querySelector('a');
    if (link) {
      expect(link.getAttribute('href') || '').not.toMatch(/^javascript:/i);
    }

    fireEvent.click(screen.getByText('Safe'));
    await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));
    const textarea = await screen.findByRole('textbox', { name: 'Description' });
    fireEvent.change(textarea, {
      target: { value: '[click](javascript:alert(1)) <script>alert(2)</script> **clean**' },
    });

    await userEvent.click(screen.getByRole('button', { name: /Preview/i }));
    expect(container.querySelector('script')).toBeNull();
    const previewLink = container.querySelector('a');
    if (previewLink) {
      expect(previewLink.getAttribute('href') || '').not.toMatch(/^javascript:/i);
    }
    expect(screen.getByText('clean').tagName).toBe('STRONG');
  });

  it('does not linkify URLs or @mentions inside code or pre blocks in preview', () => {
    const html =
      '<p>Inline <code>https://example.com/@user</code></p><pre><code>https://code.example.com/@dev</code></pre>';
    const { container } = render(
      <DescriptionEditor
        description={html}
        taskId="task-123"
        parentTaskId={null}
      />
    );

    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(container.querySelectorAll('.mentions')).toHaveLength(0);
  });

  it('loads mention members and discards edits on Discard button', async () => {
    vi.mocked(projectCommentsApiService.getMentionMembers).mockResolvedValue({
      done: true,
      body: [{ id: 'member-1', name: 'Alice Example', role: <span /> }],
    });

    render(
      <DescriptionEditor
        description="<p>Original</p>"
        taskId="task-123"
        parentTaskId={null}
        projectId="project-123"
      />
    );

    fireEvent.click(screen.getByText('Original'));
    await waitFor(() =>
      expect(projectCommentsApiService.getMentionMembers).toHaveBeenCalledWith(
        'project-123',
        1,
        200,
        null,
        null,
        ''
      )
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));
    const textarea = await screen.findByRole('textbox', { name: 'Description' });
    fireEvent.change(textarea, { target: { value: 'Changed draft' } });

    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    });

    expect(screen.getByText('Original')).toBeInTheDocument();
    expect(socketMock.emit).not.toHaveBeenCalled();
  });

  it('focuses the editor after opening', async () => {
    render(
      <DescriptionEditor
        description="<p>Focus test</p>"
        taskId="task-123"
        parentTaskId={null}
      />
    );

    fireEvent.click(screen.getByText('Focus test'));
    const textbox = await screen.findByRole('textbox', { name: 'Description' });
    await waitFor(() => {
      expect(textbox.contains(document.activeElement) || document.activeElement === textbox).toBe(true);
    });
  });

  it('normalizes Quill checked/unchecked items and ql-indent-* into nested lists', () => {
    const legacyTasks =
      '<ol><li data-list="checked">Done</li><li data-list="unchecked">Todo</li></ol>';
    const normalizedTasks = normalizeLegacyQuillHtml(legacyTasks);
    expect(normalizedTasks).toContain('data-type="taskList"');
    expect(normalizedTasks).toContain('data-type="taskItem"');
    expect(normalizedTasks).toContain('data-checked="true"');
    expect(normalizedTasks).toContain('data-checked="false"');
    expect(normalizedTasks).not.toContain('<ol>');

    const legacyNested =
      '<ol><li data-list="bullet">Parent</li><li data-list="bullet" class="ql-indent-1">Child 1</li><li data-list="ordered" class="ql-indent-2">Grandchild</li></ol>';
    const normalizedNested = normalizeLegacyQuillHtml(legacyNested);
    expect(normalizedNested).not.toContain('ql-indent-');
    const tpl = document.createElement('template');
    tpl.innerHTML = normalizedNested;
    const childUl = tpl.content.querySelector('ul > li > ul > li');
    expect(childUl?.textContent).toContain('Child 1');
    const grandchildOl = tpl.content.querySelector('ul > li > ul > li > ol > li');
    expect(grandchildOl?.textContent).toContain('Grandchild');
  });

  it('normalizes MCP/REST checkbox HTML in preview and editor', async () => {
    const mcpHtml = '<ul><li><input type="checkbox" checked> Done task</li><li><input type="checkbox"> Open task</li></ul>';
    const { container } = render(
      <DescriptionEditor
        description={mcpHtml}
        taskId="task-123"
        parentTaskId={null}
      />
    );

    expect(container.querySelector('ul[data-type="taskList"]')).toBeInTheDocument();
    expect(container.querySelector('li[data-type="taskItem"][data-checked="true"]')).toBeInTheDocument();
    expect(container.querySelector('li[data-type="taskItem"][data-checked="false"]')).toBeInTheDocument();
  });

  it('parses GFM tables containing <br> in multiline cells', () => {
    const tableMd = '| Col1 | Col2 |\n| --- | --- |\n| Line 1<br>Line 2 | Val |';
    const { container } = render(
      <DescriptionEditor
        description={tableMd}
        taskId="task-123"
        parentTaskId={null}
      />
    );

    const table = container.querySelector('table');
    expect(table).toBeInTheDocument();
    expect(table?.querySelectorAll('th')).toHaveLength(2);
    expect(table?.innerHTML).toContain('Line 1');
    expect(table?.innerHTML).toContain('Line 2');
  });

  it('does not dirty editor when switching Markdown -> Visual without edits', async () => {
    render(
      <DescriptionEditor
        description="<p>Unchanged <strong>text</strong></p>"
        taskId="task-123"
        parentTaskId={null}
      />
    );

    fireEvent.click(screen.getByText('Unchanged'));
    const saveBtn = await screen.findByRole('button', { name: 'Save' });
    expect(saveBtn).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Markdown' }));
    await screen.findByRole('textbox', { name: 'Description' });
    await userEvent.click(screen.getByRole('button', { name: 'Visual' }));

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('converts Markdown pasted with wrapper-only text/html but not inside codeBlock', async () => {
    render(
      <DescriptionEditor
        description={null}
        taskId="task-123"
        parentTaskId={null}
      />
    );

    fireEvent.click(screen.getByText('Click to add description'));
    const textbox = await screen.findByRole('textbox', { name: 'Description' });

    fireEvent.paste(textbox, {
      clipboardData: {
        getData: (type: string) => {
          if (type === 'text/html') return '<div>## Wrapped Heading</div><br><span>- [ ] Task</span>';
          if (type === 'text/plain') return '## Wrapped Heading\n\n- [ ] Task';
          return '';
        },
      },
    });

    await waitFor(() => {
      expect(textbox.querySelector('h2')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByRole('button', { name: 'Code block' }));
    fireEvent.paste(textbox, {
      clipboardData: {
        getData: (type: string) =>
          type === 'text/plain' ? '## Should Stay Raw' : '',
      },
    });

    await waitFor(() => {
      expect(textbox.querySelectorAll('h2')).toHaveLength(1);
    });
  });

  it('does not discard draft on Escape when Link Popover is open', async () => {
    render(
      <DescriptionEditor
        description="<p>Link test</p>"
        taskId="task-123"
        parentTaskId={null}
      />
    );

    fireEvent.click(screen.getByText('Link test'));
    await userEvent.click(await screen.findByRole('button', { name: 'Markdown' }));
    const textarea = await screen.findByRole('textbox', { name: 'Description' });
    fireEvent.change(textarea, { target: { value: 'Draft text' } });
    await userEvent.click(screen.getByRole('button', { name: 'Visual' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Link' }));
    await screen.findByLabelText('Link URL');

    fireEvent.keyDown(document, { key: 'Escape', bubbles: true });
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('closes editor and disables editing when isGuest changes to true', async () => {
    const { rerender } = render(
      <DescriptionEditor
        description="<p>Editable</p>"
        taskId="task-123"
        parentTaskId={null}
        isGuest={false}
      />
    );

    fireEvent.click(screen.getByText('Editable'));
    expect(await screen.findByRole('button', { name: 'Save' })).toBeInTheDocument();

    rerender(
      <DescriptionEditor
        description="<p>Editable</p>"
        taskId="task-123"
        parentTaskId={null}
        isGuest={true}
      />
    );

    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.getByText('Editable')).toBeInTheDocument();
  });

  it('isolates state and avoids duplicate/stale saves on taskId change', async () => {
    socketMock.connected = true;
    let ackCallback: ((res: { success: boolean }) => void) | undefined;
    socketMock.emit.mockImplementation(
      (_event: string, _payload: string, ack?: (res: { success: boolean }) => void) => {
        ackCallback = ack;
      }
    );

    const { rerender } = render(
      <DescriptionEditor
        description="<p>Task A</p>"
        taskId="task-a"
        parentTaskId={null}
      />
    );

    fireEvent.click(screen.getByText('Task A'));
    const textbox = await screen.findByRole('textbox', { name: 'Description' });
    fireEvent.paste(textbox, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? '## Task A edited' : ''),
      },
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(socketMock.emit).toHaveBeenCalledTimes(1);
    });

    rerender(
      <DescriptionEditor
        description="<p>Task B</p>"
        taskId="task-b"
        parentTaskId={null}
      />
    );

    await act(async () => {
      ackCallback?.({ success: true });
    });

    expect(screen.getByText('Task B')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('handles mentions with async member load, single-click insert, Escape, IME Enter, and duplicate names', async () => {
    let resolveMembers: (value: { done: boolean; body: Array<{ id: string; name: string; role: ReactElement }> }) => void;
    vi.mocked(projectCommentsApiService.getMentionMembers).mockImplementation(
      () =>
        new Promise(resolve => {
          resolveMembers = resolve;
        })
    );

    const { container } = render(
      <DescriptionEditor
        description='<p><span class="mention" data-id="u2" data-label="Alex">Alex</span></p>'
        taskId="task-123"
        parentTaskId={null}
        projectId="project-123"
      />
    );

    fireEvent.click(screen.getByText('@Alex'));
    const textbox = await screen.findByRole('textbox', { name: 'Description' });

    await act(async () => {
      resolveMembers!({
        done: true,
        body: [
          { id: 'u1', name: 'Alex', role: <span /> },
          { id: 'u2', name: 'Alex', role: <span /> },
          { id: 'u3', name: 'Alice Chen', role: <span /> },
        ],
      });
    });

    // Preserves explicit data-id="u2" over first namesake u1
    const mentionNode = container.querySelector('[data-id="u2"]');
    expect(mentionNode).toBeInTheDocument();

    // Type @Al to trigger mention menu
    fireEvent.focus(textbox);
    await userEvent.keyboard(' @Al');
    const menu = await screen.findByTestId('description-mention-suggestions');
    expect(menu).toBeInTheDocument();

    // IME Enter should not select
    fireEvent.keyDown(textbox, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(container.querySelectorAll('[data-id="u3"]')).toHaveLength(0);

    // Re-type @Al if menu closed by Enter in jsdom and select via single mousedown
    await userEvent.keyboard(' @Al');
    await screen.findByTestId('description-mention-suggestions');
    const option = screen.getByRole('option', { name: 'Alice Chen' });
    fireEvent.mouseDown(option);
    fireEvent.click(option);

    await waitFor(() => {
      expect(screen.queryByTestId('description-mention-suggestions')).not.toBeInTheDocument();
    });
    expect(container.querySelectorAll('[data-id="u3"]')).toHaveLength(1);

    // Escape closes mention menu without discarding draft
    await userEvent.keyboard(' @Al');
    await screen.findByTestId('description-mention-suggestions');
    fireEvent.keyDown(textbox, { key: 'Escape', bubbles: true });
    await waitFor(() => {
      expect(screen.queryByTestId('description-mention-suggestions')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it('preserves mention data-id when switching to Markdown and back', async () => {
    vi.mocked(projectCommentsApiService.getMentionMembers).mockResolvedValue({
      done: true,
      body: [
        { id: 'u1', name: 'Alex', role: <span /> },
        { id: 'u2', name: 'Alex', role: <span /> },
      ],
    });

    const { container } = render(
      <DescriptionEditor
        description='<p>Ping <span data-type="mention" class="mention" data-id="u2" data-label="Alex">@Alex</span></p>'
        taskId="task-123"
        parentTaskId={null}
        projectId="project-123"
      />
    );

    fireEvent.click(screen.getByText('@Alex'));
    await screen.findByRole('textbox', { name: 'Description' });

    await waitFor(() => {
      expect(projectCommentsApiService.getMentionMembers).toHaveBeenCalled();
    });

    await userEvent.click(screen.getByRole('button', { name: 'Markdown' }));
    const mdTextarea = (await screen.findByRole('textbox', {
      name: 'Description',
    })) as HTMLTextAreaElement;
    expect(mdTextarea.value).toContain('data-id="u2"');

    await userEvent.click(screen.getByRole('button', { name: 'Visual' }));
    await waitFor(() => {
      expect(container.querySelector('[data-id="u2"]')).toBeInTheDocument();
    });
  });

  it('avoids content desync when reverting edits in Markdown mode', async () => {
    render(
      <DescriptionEditor
        description="<h2>Unchanged</h2><p>text</p>"
        taskId="task-123"
        parentTaskId={null}
      />
    );

    fireEvent.click(screen.getByText('Unchanged'));
    expect(await screen.findByRole('button', { name: 'Save' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Markdown' }));
    const mdTextarea = (await screen.findByRole('textbox', {
      name: 'Description',
    })) as HTMLTextAreaElement;
    const initialMd = mdTextarea.value;

    fireEvent.change(mdTextarea, { target: { value: `${initialMd} extra` } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

    fireEvent.change(mdTextarea, { target: { value: initialMd } });
    await userEvent.click(screen.getByRole('button', { name: 'Visual' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });
  });

  describe('collapsible blocks', () => {
    const BLOCK = '<details><summary>Report</summary><p>Hidden body</p></details>';

    const acceptSaves = () => {
      socketMock.connected = true;
      socketMock.emit.mockImplementation(
        (_event: string, _payload: string, ack?: (res: { success: boolean }) => void) =>
          ack?.({ success: true })
      );
    };

    const savedDescription = async (): Promise<DocumentFragment> => {
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(socketMock.emit).toHaveBeenCalled());
      const template = document.createElement('template');
      template.innerHTML = JSON.parse(socketMock.emit.mock.calls[0][1] as string).description;
      return template.content;
    };

    const openEmptyEditor = async () => {
      render(<DescriptionEditor description={null} taskId="task-123" parentTaskId={null} />);
      fireEvent.click(screen.getByText('Click to add description'));
      return screen.findByRole('textbox', { name: 'Description' });
    };

    it('toggles on a summary click without opening the editor, and stays open', () => {
      const { container } = render(
        <DescriptionEditor description={BLOCK} taskId="task-123" parentTaskId={null} />
      );

      fireEvent.click(screen.getByText('Report'));

      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(container.querySelector('details')).toHaveAttribute('open');

      // A hover re-renders the preview.
      fireEvent.mouseEnter(container.querySelector('.description-editor-preview')!);
      expect(container.querySelector('details')).toHaveAttribute('open');
    });

    it('expands a truncated description when a block is opened', () => {
      const scrollHeight = vi
        .spyOn(Element.prototype, 'scrollHeight', 'get')
        .mockReturnValue(400);
      const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
        callback(0);
        return 0;
      });
      render(<DescriptionEditor description={BLOCK} taskId="task-123" parentTaskId={null} />);
      expect(screen.getByRole('button', { name: 'Read more' })).toBeInTheDocument();

      fireEvent.click(screen.getByText('Report'));

      expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      scrollHeight.mockRestore();
      raf.mockRestore();
    });

    it('keeps the block when edited and saved in the visual editor', async () => {
      acceptSaves();
      render(<DescriptionEditor description={BLOCK} taskId="task-123" parentTaskId={null} />);
      fireEvent.click(screen.getByText('Hidden body'));
      await userEvent.click(await screen.findByRole('button', { name: 'Table' }));

      const saved = await savedDescription();

      expect(saved.querySelector('details > summary')?.textContent).toContain('Report');
      expect(saved.querySelector('details')?.textContent).toContain('Hidden body');
    });

    it('saves a block typed in Markdown mode', async () => {
      acceptSaves();
      await openEmptyEditor();
      await userEvent.click(screen.getByRole('button', { name: 'Markdown' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), {
        target: { value: '<details>\n<summary>Typed</summary>\n\n**bold**\n\n</details>' },
      });

      const saved = await savedDescription();

      expect(saved.querySelector('details > summary')?.textContent).toBe('Typed');
      expect(saved.querySelector('details strong')?.textContent).toBe('bold');

      // The closed editor must not put the hidden visual editor's old content back.
      await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument());
      expect(screen.getByText('Typed')).toBeInTheDocument();
    });

    it('saves a block pasted as text', async () => {
      acceptSaves();
      const textbox = await openEmptyEditor();
      fireEvent.paste(textbox, {
        clipboardData: {
          getData: (type: string) =>
            type === 'text/plain'
              ? '<details>\n<summary>Pasted</summary>\n\n**bold**\n\n- item\n\n```\na\n\nb\n```\n\n</details>'
              : '',
        },
      });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());

      const saved = await savedDescription();

      expect(saved.querySelector('details > summary')?.textContent).toBe('Pasted');
      expect(saved.querySelector('details li')?.textContent).toBe('item');
      // The newlines between the tags must not turn into paragraphs of their own.
      const paragraphs = Array.from(saved.querySelectorAll('details p'));
      expect(paragraphs.filter(p => !p.textContent?.trim())).toHaveLength(0);
      expect(saved.querySelector('details pre')?.textContent).toContain('a\n\nb');
    });

    it.each(['Table', 'Divider'])(
      'does not split a block when %s is chosen with the caret in its title',
      async button => {
        render(<DescriptionEditor description={BLOCK} taskId="task-123" parentTaskId={null} />);
        fireEvent.click(screen.getByText('Hidden body'));
        const textbox = await screen.findByRole('textbox', { name: 'Description' });
        const { editor } = textbox as HTMLElement & { editor: Editor };
        editor.commands.setTextSelection(editor.state.doc.child(0).child(0).nodeSize);
        const before = editor.getHTML();

        await userEvent.click(screen.getByRole('button', { name: button }));

        expect(editor.getHTML()).toBe(before);
      }
    );

    it('keeps pasted Markdown lines in a block title', async () => {
      acceptSaves();
      render(<DescriptionEditor description={BLOCK} taskId="task-123" parentTaskId={null} />);
      fireEvent.click(screen.getByText('Hidden body'));
      const textbox = await screen.findByRole('textbox', { name: 'Description' });
      const { editor } = textbox as HTMLElement & { editor: Editor };
      editor.commands.setTextSelection(editor.state.doc.child(0).child(0).nodeSize);

      fireEvent.paste(textbox, {
        clipboardData: {
          getData: (type: string) => (type === 'text/plain' ? '\n\n- one\n- two\n' : ''),
        },
      });

      const saved = await savedDescription();
      expect(saved.querySelectorAll('details')).toHaveLength(1);
      expect(saved.querySelector('details > summary')?.textContent).toBe('Reportone two');
      expect(saved.querySelector('details')?.textContent).toContain('Hidden body');
    });
  });
});
