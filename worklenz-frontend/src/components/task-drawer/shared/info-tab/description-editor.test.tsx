import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import DescriptionEditor, { normalizeLegacyQuillHtml } from './description-editor';
import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';

const emptyRects = Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects = () => emptyRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();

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
});
