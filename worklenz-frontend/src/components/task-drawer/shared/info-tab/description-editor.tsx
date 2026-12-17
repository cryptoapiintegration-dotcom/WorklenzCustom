import React, { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BoldOutlined,
  ClearOutlined,
  CodeOutlined,
  EditOutlined,
  EyeOutlined,
  ItalicOutlined,
  LinkOutlined,
  MinusOutlined,
  OrderedListOutlined,
  CheckSquareOutlined,
  StrikethroughOutlined,
  TableOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { InputRule } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import type { Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Mention from '@tiptap/extension-mention';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { Button, Input, Popover, Tooltip, message, theme } from '@/shared/antd-imports';
import logger from '@/utils/errorLogger';
import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';
import { TaskList, TaskItem } from '@/components/common/rich-comment-editor/extensions/task-list';
import { htmlToMarkdown, looksLikeMarkdown, markdownToHtml } from '@/utils/markdown';
import { sanitizeRichTextDescription } from '@/utils/sanitizeInput';
import { normalizeMentionText } from './mention-matching';
import './description-editor.css';

interface DescriptionChangeAck {
  success: boolean;
  error?: string;
}

const SAVE_ACK_TIMEOUT_MS = 10000;
const COLLAPSE_MAX_HEIGHT = 120;
const MAX_MENTION_SUGGESTIONS = 8;
const SAFE_URL_REGEX = /^(?:(?:https?|mailto):|\/(?![/\\]))/i;

interface MentionMember {
  id: string;
  name: string;
}

interface MentionSuggestionState {
  items: MentionMember[];
  command: (attrs: { id: string; label: string }) => void;
  rect: DOMRect | null;
  selected: number;
  query: string;
}

interface DescriptionEditorProps {
  description: string | null;
  taskId: string;
  parentTaskId: string | null;
  projectId?: string | null;
  isGuest?: boolean;
}

const isHtml = (text: string): boolean =>
  /<\/?(?:p|br|hr|h[1-6]|strong|b|em|i|u|s|del|strike|ul|ol|li|a|blockquote|code|pre|table|thead|tbody|tr|th|td|span|div)\b[^>]*>/i.test(
    text
  );

const isEmptyDescription = (html: string): boolean => {
  if (!html) return true;
  const trimmed = html.trim();
  if (!trimmed || trimmed === '<p><br></p>' || trimmed === '<p></p>') return true;
  if (typeof document === 'undefined') return false;
  const tpl = document.createElement('template');
  tpl.innerHTML = trimmed;
  const hasContentElements = Boolean(tpl.content.querySelector('hr, table, input, pre, blockquote'));
  return !hasContentElements && (tpl.content.textContent ?? '').trim().length === 0;
};

/**
 * Конвертирует устаревшую разметку списков Quill 2 (`<ol><li data-list="bullet|ordered">`)
 * в стандартные `<ul>` и `<ol>`, чтобы TipTap и Turndown корректно распознавали тип списка.
 */
export const normalizeLegacyQuillHtml = (html: string): string => {
  if (!html || !html.includes('data-list')) return html;
  if (typeof document === 'undefined') return html;

  const tpl = document.createElement('template');
  tpl.innerHTML = html;

  const orderedLists = Array.from(tpl.content.querySelectorAll('ol'));
  for (const ol of orderedLists) {
    const children = Array.from(ol.children);
    const hasBulletItem = children.some(
      child => child.tagName === 'LI' && child.getAttribute('data-list') === 'bullet'
    );
    if (!hasBulletItem) {
      for (const child of children) {
        if (child.tagName === 'LI') child.removeAttribute('data-list');
      }
      continue;
    }

    const fragment = document.createDocumentFragment();
    let currentTag: 'ul' | 'ol' | null = null;
    let currentList: HTMLElement | null = null;

    for (const child of children) {
      if (child.tagName !== 'LI') {
        fragment.appendChild(child);
        currentTag = null;
        currentList = null;
        continue;
      }

      const listType = child.getAttribute('data-list') === 'bullet' ? 'ul' : 'ol';
      child.removeAttribute('data-list');
      if (currentTag !== listType || !currentList) {
        currentTag = listType;
        currentList = document.createElement(listType);
        fragment.appendChild(currentList);
      }
      currentList.appendChild(child);
    }

    ol.replaceWith(fragment);
  }

  return tpl.innerHTML;
};

const toEditorHtml = (value: string): string => {
  if (!value) return '';
  if (isHtml(value)) return normalizeLegacyQuillHtml(value);
  return markdownToHtml(value, { target: 'description' });
};

const MarkdownLink = Link.extend({
  addInputRules() {
    const parentRules = this.parent?.() ?? [];
    return [
      ...parentRules,
      new InputRule({
        find: /\[([^[\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+|\/[^\s)]*)\)$/,
        handler: ({ state, range, match }) => {
          const [, label, href] = match;
          if (!label || !href || !SAFE_URL_REGEX.test(href)) return;
          const mark = this.type.create({ href });
          state.tr.replaceWith(range.from, range.to, state.schema.text(label, [mark]));
        },
      }),
    ];
  },
});

const QuoteGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M14.017 21v-7.391c0-5.704 3.731-9.57 8.983-10.609l.995 2.151c-2.432.917-3.995 3.638-3.995 5.849h4v10h-9.983zm-14.017 0v-7.391c0-5.704 3.748-9.57 9-10.609l.996 2.151c-2.433.917-3.996 3.638-3.996 5.849h3.983v10h-9.983z" />
  </svg>
);

const DescriptionEditor = ({
  description,
  taskId,
  parentTaskId,
  projectId,
  isGuest = false,
}: DescriptionEditorProps) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const { t: tCommon } = useTranslation('common');
  const { token } = theme.useToken();
  const { socket, connected } = useSocket();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const isDarkMode = themeMode === 'dark';

  const [isHovered, setIsHovered] = useState(false);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [content, setContent] = useState(description || '');
  const [wordCount, setWordCount] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<'visual' | 'markdown'>('visual');
  const [markdownText, setMarkdownText] = useState('');
  const [isMarkdownPreview, setIsMarkdownPreview] = useState(false);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const previewContentRef = useRef<HTMLDivElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isLongContent, setIsLongContent] = useState(false);

  const [mentionMembers, setMentionMembers] = useState<MentionMember[]>([]);
  const [isLoadingMentionMembers, setIsLoadingMentionMembers] = useState(false);
  const [mentionMembersLoadFailed, setMentionMembersLoadFailed] = useState(false);
  const [mentionSuggestion, setMentionSuggestion] = useState<MentionSuggestionState | null>(null);

  const mentionMembersCacheRef = useRef<{ projectId: string; members: MentionMember[] } | null>(null);
  const mentionMembersRef = useRef<MentionMember[]>([]);
  const mentionSuggestionRef = useRef<MentionSuggestionState | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const isEditorOpenRef = useRef(isEditorOpen);
  const contentRef = useRef(content);
  const baselineRef = useRef(description || '');
  const socketRef = useRef(socket);

  mentionMembersRef.current = mentionMembers;
  isEditorOpenRef.current = isEditorOpen;
  contentRef.current = content;
  socketRef.current = socket;

  const updateMentionSuggestion = useCallback((next: MentionSuggestionState | null) => {
    mentionSuggestionRef.current = next;
    setMentionSuggestion(next);
  }, []);

  useEffect(() => {
    if (!isEditorOpen || !projectId) {
      updateMentionSuggestion(null);
      return;
    }

    const cachedMembers = mentionMembersCacheRef.current;
    if (cachedMembers?.projectId === projectId) {
      setMentionMembers(cachedMembers.members);
      setMentionMembersLoadFailed(false);
      setIsLoadingMentionMembers(false);
      return;
    }

    let isCancelled = false;
    setMentionMembers([]);
    setMentionMembersLoadFailed(false);
    setIsLoadingMentionMembers(true);

    projectCommentsApiService
      .getMentionMembers(projectId, 1, 200, null, null, '')
      .then(response => {
        if (isCancelled) return;
        if (!response.done) {
          throw new Error(response.message || 'Member request was unsuccessful');
        }
        const members: MentionMember[] = [];
        (response.body || []).forEach(member => {
          if (member.id && member.name) {
            members.push({ id: member.id, name: member.name });
          }
        });
        mentionMembersCacheRef.current = { projectId, members };
        setMentionMembers(members);
      })
      .catch(error => {
        if (isCancelled) return;
        logger.error('Failed to load task description mention members', { projectId, error });
        setMentionMembersLoadFailed(true);
      })
      .finally(() => {
        if (!isCancelled) setIsLoadingMentionMembers(false);
      });

    return () => {
      isCancelled = true;
    };
  }, [isEditorOpen, projectId, updateMentionSuggestion]);

  const extractWordCount = useCallback((html: string) => {
    if (!html) return 0;
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const text = doc.body.textContent?.trim() || '';
    return text ? text.split(/\s+/).length : 0;
  }, []);

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: false,
        codeBlock: { HTMLAttributes: { class: 'rich-code-block' } },
        blockquote: { HTMLAttributes: { class: 'rich-blockquote' } },
        horizontalRule: {},
      }),
      Table.configure({
        resizable: false,
        HTMLAttributes: { class: 'rich-table' },
      }),
      TableRow,
      TableHeader,
      TableCell,
      MarkdownLink.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          rel: 'noopener noreferrer nofollow',
          target: '_blank',
          class: 'description-link',
        },
        validate: href => SAFE_URL_REGEX.test(href),
      }),
      TaskList,
      TaskItem,
      Placeholder.configure({
        placeholder: t('taskInfoTab.description.placeholder', {
          defaultValue: 'Add a more detailed description...',
        }),
      }),
      Mention.extend({
        parseHTML() {
          return [
            { tag: 'span[data-type="mention"]' },
            {
              tag: 'span.mentions',
              getAttrs: node => {
                const el = node as HTMLElement;
                const text = (el.textContent || '').replace(/^@/, '').trim();
                const matched = mentionMembersRef.current.find(
                  m => m.name.toLowerCase() === text.toLowerCase()
                );
                return {
                  id: matched?.id || el.getAttribute('data-id') || text,
                  label: matched?.name || el.getAttribute('data-label') || text,
                };
              },
            },
            {
              tag: 'span.mention',
              getAttrs: node => {
                const el = node as HTMLElement;
                const text = (el.textContent || '').replace(/^@/, '').trim();
                const matched = mentionMembersRef.current.find(
                  m => m.name.toLowerCase() === text.toLowerCase()
                );
                return {
                  id: matched?.id || el.getAttribute('data-id') || text,
                  label: matched?.name || el.getAttribute('data-label') || text,
                };
              },
            },
          ];
        },
      }).configure({
        HTMLAttributes: { class: 'mention' },
        suggestion: {
          char: '@',
          items: ({ query }: { query: string }) => {
            const normalizedQuery = normalizeMentionText(query.trim());
            return mentionMembersRef.current
              .filter(member => normalizeMentionText(member.name.trim()).includes(normalizedQuery))
              .slice(0, MAX_MENTION_SUGGESTIONS);
          },
          render: () => ({
            onStart: props => {
              updateMentionSuggestion({
                items: props.items as MentionMember[],
                command: props.command,
                rect: props.clientRect?.() ?? null,
                selected: 0,
                query: props.query,
              });
            },
            onUpdate: props => {
              const items = props.items as MentionMember[];
              updateMentionSuggestion({
                items,
                command: props.command,
                rect: props.clientRect?.() ?? null,
                selected: Math.min(
                  mentionSuggestionRef.current?.selected ?? 0,
                  Math.max(items.length - 1, 0)
                ),
                query: props.query,
              });
            },
            onKeyDown: ({ event }) => {
              const current = mentionSuggestionRef.current;
              if (!current) return false;
              if (event.key === 'Escape') {
                updateMentionSuggestion(null);
                return true;
              }
              if (event.isComposing || event.keyCode === 229) return false;
              if (current.items.length === 0) return false;
              const count = current.items.length;
              if (event.key === 'ArrowDown') {
                updateMentionSuggestion({ ...current, selected: (current.selected + 1) % count });
                return true;
              }
              if (event.key === 'ArrowUp') {
                updateMentionSuggestion({
                  ...current,
                  selected: (current.selected - 1 + count) % count,
                });
                return true;
              }
              if (event.key === 'Enter' || event.key === 'Tab') {
                const chosen = current.items[current.selected];
                if (chosen) {
                  current.command({ id: chosen.id, label: chosen.name });
                  return true;
                }
              }
              return false;
            },
            onExit: () => updateMentionSuggestion(null),
          }),
        },
      }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const editor = useEditor({
    extensions,
    content: toEditorHtml(content),
    editable: !isGuest,
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': t('taskInfoTab.description.title', { defaultValue: 'Description' }),
      },
      handlePaste: (_view, event) => {
        const currentEditor = editorRef.current;
        if (!currentEditor || !currentEditor.isEditable) return false;
        if (currentEditor.isActive('codeBlock') || currentEditor.isActive('code')) {
          return false;
        }
        const clipboard = event.clipboardData;
        if (!clipboard) return false;
        const html = clipboard.getData('text/html');
        const plain = clipboard.getData('text/plain');
        if (html && isHtml(html)) {
          return false;
        }
        if (!plain || !looksLikeMarkdown(plain)) return false;

        const convertedHtml = markdownToHtml(plain, {
          target: 'description',
          mentionOptions: mentionMembersRef.current,
        });
        if (!convertedHtml) return false;

        event.preventDefault();
        currentEditor.chain().focus().insertContent(convertedHtml).run();
        return true;
      },
    },
    onUpdate: ({ editor: current }) => {
      const html = current.isEmpty ? '' : current.getHTML();
      const sanitized = sanitizeRichTextDescription(html);
      setContent(sanitized);
      setWordCount(extractWordCount(sanitized));
    },
  });

  editorRef.current = editor;

  const flushPendingSave = useCallback(
    (flushTaskId: string, flushParentTaskId: string | null, html: string) => {
      const activeSocket = socketRef.current;
      if (!flushTaskId || !activeSocket) return;
      const sanitizedContent = sanitizeRichTextDescription(html || '');
      activeSocket.emit(
        SocketEvents.TASK_DESCRIPTION_CHANGE.toString(),
        JSON.stringify({
          task_id: flushTaskId,
          description: sanitizedContent || null,
          parent_task: flushParentTaskId,
        }),
        (response?: DescriptionChangeAck) => {
          if (!response?.success) {
            logger.error('Failed to save task description on task switch/unmount', {
              taskId: flushTaskId,
              error: response?.error,
            });
          }
        }
      );
    },
    []
  );

  useEffect(() => {
    return () => {
      if (isEditorOpenRef.current && contentRef.current !== baselineRef.current) {
        flushPendingSave(taskId, parentTaskId, contentRef.current);
      }
    };
  }, [taskId, parentTaskId, flushPendingSave]);

  const prevTaskIdRef = useRef(taskId);
  useEffect(() => {
    const taskChanged = prevTaskIdRef.current !== taskId;
    prevTaskIdRef.current = taskId;

    if (isEditorOpenRef.current && !taskChanged) return;

    const nextDesc = description || '';
    setContent(nextDesc);
    baselineRef.current = nextDesc;
    setIsExpanded(false);
    setIsLongContent(false);
    setSaveError(null);
    if (taskChanged) {
      setIsEditorOpen(false);
      setEditorMode('visual');
      setIsMarkdownPreview(false);
      setMarkdownText('');
    }
  }, [description, taskId]);

  useEffect(() => {
    if (!content || isEditorOpen) return;
    const raf = requestAnimationFrame(() => {
      if (previewContentRef.current) {
        setIsLongContent(previewContentRef.current.scrollHeight > COLLAPSE_MAX_HEIGHT);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [content, isEditorOpen]);

  const isOrderedList = useCallback((el: Element) => {
    if (el.tagName.toLowerCase() === 'ul') return false;
    const firstItem = el.querySelector('li');
    const listType = firstItem?.getAttribute('data-list');
    return listType ? listType === 'ordered' : true;
  }, []);

  const processHTML = useCallback(
    (html: string) => {
      if (!html) return html;
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      const children = Array.from(doc.body.children);

      let olCounter = 0;
      children.forEach((el, index) => {
        const tag = el.tagName.toLowerCase();
        if (tag !== 'ol' && tag !== 'ul') {
          olCounter = 0;
          return;
        }
        if (isOrderedList(el)) {
          olCounter++;
          (el as HTMLElement).setAttribute('start', String(olCounter));
        } else {
          const prev = children[index - 1];
          if (prev && prev.tagName.toLowerCase() === 'ol' && isOrderedList(prev)) {
            el.classList.add('ql-nested-list');
          }
        }
      });

      return doc.body.innerHTML;
    },
    [isOrderedList]
  );

  const processMentions = useCallback((html: string) => {
    if (!html || html.includes('class="mentions"') || html.includes('class="mention"')) return html;
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const targets: Text[] = [];
    let current = walker.nextNode();
    while (current) {
      if (
        !current.parentElement?.closest('code, pre, a, span.mention, span.mentions, [data-type="mention"]') &&
        current.nodeValue?.includes('@')
      ) {
        targets.push(current as Text);
      }
      current = walker.nextNode();
    }

    const mentionRegex = /(^|[^\w.+-])@([\w-]+)/g;
    for (const textNode of targets) {
      const text = textNode.nodeValue || '';
      mentionRegex.lastIndex = 0;
      if (!mentionRegex.test(text)) continue;

      mentionRegex.lastIndex = 0;
      const frag = doc.createDocumentFragment();
      let lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = mentionRegex.exec(text)) !== null) {
        const prefix = match[1];
        const name = match[2];
        const start = match.index + prefix.length;
        if (start > lastIndex) {
          frag.appendChild(doc.createTextNode(text.slice(lastIndex, start)));
        }
        const span = doc.createElement('span');
        span.className = 'mentions';
        span.textContent = `@${name}`;
        frag.appendChild(span);
        lastIndex = match.index + match[0].length;
      }
      if (lastIndex < text.length) {
        frag.appendChild(doc.createTextNode(text.slice(lastIndex)));
      }
      textNode.parentNode?.replaceChild(frag, textNode);
    }

    return doc.body.innerHTML;
  }, []);

  const autoLinkUrls = useCallback((html: string) => {
    if (!html || !/https?:\/\//i.test(html)) return html;
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const targets: Text[] = [];
    let current: Node | null;
    while ((current = walker.nextNode())) {
      if (current.parentElement?.closest('a, code, pre, span.mention, span.mentions, [data-type="mention"]')) {
        continue;
      }
      if (/https?:\/\//i.test(current.nodeValue || '')) targets.push(current as Text);
    }
    targets.forEach(textNode => {
      const text = textNode.nodeValue || '';
      const frag = doc.createDocumentFragment();
      const re = /https?:\/\/[^\s<>"]+/gi;
      let lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = re.exec(text))) {
        const url = match[0].replace(/[.,;:!?)]+$/, '');
        if (match.index > lastIndex) {
          frag.appendChild(doc.createTextNode(text.slice(lastIndex, match.index)));
        }
        const a = doc.createElement('a');
        a.setAttribute('href', url);
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer nofollow');
        a.textContent = url;
        frag.appendChild(a);
        lastIndex = match.index + url.length;
      }
      if (lastIndex < text.length) {
        frag.appendChild(doc.createTextNode(text.slice(lastIndex)));
      }
      textNode.parentNode?.replaceChild(frag, textNode);
    });
    return doc.body.innerHTML;
  }, []);

  const isDirty = content !== baselineRef.current;

  const runSingleSave = useCallback((): Promise<boolean> => {
    const sanitizedContent = sanitizeRichTextDescription(contentRef.current || '');
    if (sanitizedContent === baselineRef.current) return Promise.resolve(true);

    if (!taskId || !socket || !connected) {
      const msg = t('description.offline', {
        defaultValue: "You're offline — the description wasn't saved. Reconnect and try again.",
      });
      setSaveError(msg);
      message.error(msg);
      return Promise.resolve(false);
    }

    setSaveError(null);

    return new Promise<boolean>(resolve => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const msg = t('description.saveTimeout', {
          defaultValue: 'Saving the description timed out. Please try again.',
        });
        setSaveError(msg);
        message.error(msg);
        resolve(false);
      }, SAVE_ACK_TIMEOUT_MS);

      socket.emit(
        SocketEvents.TASK_DESCRIPTION_CHANGE.toString(),
        JSON.stringify({
          task_id: taskId,
          description: sanitizedContent || null,
          parent_task: parentTaskId,
        }),
        (response?: DescriptionChangeAck) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!response || response.success) {
            baselineRef.current = sanitizedContent;
            resolve(true);
          } else {
            const msg =
              response.error ||
              t('description.saveFailed', {
                defaultValue: 'Failed to save the description. Please try again.',
              });
            setSaveError(msg);
            message.error(msg);
            resolve(false);
          }
        }
      );
    });
  }, [taskId, parentTaskId, socket, connected, t]);

  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const pendingSaveCountRef = useRef(0);

  const persist = useCallback((): Promise<boolean> => {
    if (pendingSaveCountRef.current === 0) setIsSaving(true);
    pendingSaveCountRef.current += 1;

    const run = saveQueueRef.current.then(() => runSingleSave());
    saveQueueRef.current = run;

    run.finally(() => {
      pendingSaveCountRef.current -= 1;
      if (pendingSaveCountRef.current === 0) setIsSaving(false);
    });

    return run;
  }, [runSingleSave]);

  const closeIfCaughtUp = useCallback((ok: boolean) => {
    if (ok && contentRef.current === baselineRef.current) {
      setIsEditorOpen(false);
      setEditorMode('visual');
      setIsMarkdownPreview(false);
    }
  }, []);

  const handleSaveClick = useCallback(() => {
    void persist().then(closeIfCaughtUp);
  }, [persist, closeIfCaughtUp]);

  const handleDiscardClick = useCallback(() => {
    const baseline = baselineRef.current;
    setContent(baseline);
    editor?.commands.setContent(toEditorHtml(baseline), { emitUpdate: false });
    setSaveError(null);
    setIsEditorOpen(false);
    setEditorMode('visual');
    setIsMarkdownPreview(false);
    setMarkdownText('');
  }, [editor]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!isEditorOpen || !wrapperRef.current) return;
      const target = event.target as HTMLElement | null;
      const eventPath = event.composedPath();
      if (
        eventPath.includes(wrapperRef.current) ||
        (target && wrapperRef.current.contains(target)) ||
        target?.closest('.description-mention-suggestions') ||
        target?.closest('.ant-popover')
      ) {
        return;
      }
      if (contentRef.current === baselineRef.current) {
        setIsEditorOpen(false);
        setEditorMode('visual');
        setIsMarkdownPreview(false);
        return;
      }
      void persist().then(closeIfCaughtUp);
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isEditorOpen, persist, closeIfCaughtUp]);

  useEffect(() => {
    if (!isEditorOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (mentionSuggestionRef.current) return;
        event.stopPropagation();
        handleDiscardClick();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [isEditorOpen, handleDiscardClick]);

  const handleOpenEditor = () => {
    if (isGuest) return;
    const current = content || '';
    setIsEditorOpen(true);
    setEditorMode('visual');
    setIsMarkdownPreview(false);
    setSaveError(null);
    setWordCount(extractWordCount(current));
    if (editor) {
      editor.commands.setContent(toEditorHtml(current), { emitUpdate: false });
      editor.commands.focus('start');
    }
  };

  const handleModeSwitch = (nextMode: 'visual' | 'markdown') => {
    if (!editor || nextMode === editorMode) return;
    if (nextMode === 'markdown') {
      const currentHtml = editor.isEmpty ? '' : editor.getHTML();
      setMarkdownText(htmlToMarkdown(normalizeLegacyQuillHtml(currentHtml)));
      setIsMarkdownPreview(false);
      setEditorMode('markdown');
      return;
    }

    const nextHtml = markdownToHtml(markdownText, {
      target: 'description',
      mentionOptions: mentionMembersRef.current,
    });
    editor.commands.setContent(nextHtml, { emitUpdate: false });
    setContent(nextHtml);
    setWordCount(extractWordCount(nextHtml));
    setIsMarkdownPreview(false);
    setEditorMode('visual');
  };

  const handleMarkdownChange = (nextMd: string) => {
    setMarkdownText(nextMd);
    const nextHtml = markdownToHtml(nextMd, {
      target: 'description',
      mentionOptions: mentionMembersRef.current,
    });
    setContent(nextHtml);
    setWordCount(extractWordCount(nextHtml));
  };

  const markdownPreviewHtml = useMemo(() => {
    if (editorMode !== 'markdown' || !isMarkdownPreview) return '';
    return markdownToHtml(markdownText, {
      target: 'description',
      mentionOptions: mentionMembersRef.current,
    });
  }, [editorMode, isMarkdownPreview, markdownText]);

  const handleToggleExpand = (event: React.MouseEvent) => {
    event.stopPropagation();
    setIsExpanded(prev => !prev);
  };

  const cssVars = {
    '--de-bg': token.colorBgContainer,
    '--de-toolbar-bg': token.colorFillQuaternary,
    '--de-text': token.colorText,
    '--de-text-secondary': token.colorTextSecondary,
    '--de-text-tertiary': token.colorTextTertiary,
    '--de-border': token.colorBorder,
    '--de-border-secondary': token.colorBorderSecondary,
    '--de-focus-border': token.colorPrimary,
    '--de-focus-ring': token.controlOutline,
    '--de-primary': token.colorPrimary,
    '--de-placeholder': token.colorTextPlaceholder,
    '--de-hover-bg': token.colorFillTertiary,
    '--de-active-bg': token.colorPrimaryBg,
    '--de-code-bg': token.colorFillTertiary,
    '--de-code-text': token.colorText,
    '--de-pre-bg': token.colorFillAlter,
    '--de-pre-text': token.colorText,
    '--de-menu-bg': token.colorBgElevated,
    '--de-menu-border': token.colorBorderSecondary,
    '--de-menu-hover-bg': token.colorFillTertiary,
    '--de-menu-shadow': token.boxShadowSecondary,
    '--de-mention-bg': token.colorInfoBg,
    '--de-mention-color': isDarkMode ? token.colorInfoTextHover : token.colorInfoTextActive,
    '--de-link-color': isDarkMode ? token.colorInfoTextHover : token.colorInfoTextActive,
    '--de-table-header-bg': token.colorFillQuaternary,
    '--de-error': token.colorError,
  } as CSSProperties;

  const shouldShowMentionMenu =
    mentionSuggestion &&
    (isLoadingMentionMembers ||
      mentionMembersLoadFailed ||
      mentionSuggestion.items.length > 0 ||
      !/\s/.test(mentionSuggestion.query));

  const mentionMenuPosition = useMemo(() => {
    if (!mentionSuggestion?.rect) return { top: 48, left: 16 };
    const rect = mentionSuggestion.rect;
    const winHeight = typeof window !== 'undefined' ? window.innerHeight : 900;
    const winWidth = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const left = Math.max(8, Math.min(rect.left, Math.max(8, winWidth - 288)));
    const top =
      rect.bottom + 220 > winHeight ? Math.max(8, rect.top - 210) : rect.bottom + 4;
    return { top, left };
  }, [mentionSuggestion]);

  const sanitizedPreviewHtml = useMemo(() => {
    if (!content) return '';
    return sanitizeRichTextDescription(
      processHTML(autoLinkUrls(processMentions(toEditorHtml(content))))
    );
  }, [content, processHTML, autoLinkUrls, processMentions]);

  const shellClass = `description-editor-shell ${isDarkMode ? 'is-dark' : 'is-light'}`;

  return (
    <div ref={wrapperRef} className={shellClass} style={cssVars}>
      {isEditorOpen ? (
        <div className="description-editor-active">
          <div className="description-editor-box">
            {editor && (
              <DescriptionToolbar
                editor={editor}
                disabled={isSaving}
                editorMode={editorMode}
                isMarkdownPreview={isMarkdownPreview}
                onModeChange={handleModeSwitch}
                onTogglePreview={() => setIsMarkdownPreview(prev => !prev)}
              />
            )}
            {editorMode === 'visual' ? (
              <div className="description-editor-surface">
                <EditorContent editor={editor} />
              </div>
            ) : isMarkdownPreview ? (
              <div className="description-editor-surface">
                {markdownPreviewHtml ? (
                  <div
                    className="description-content"
                    dangerouslySetInnerHTML={{ __html: markdownPreviewHtml }}
                  />
                ) : (
                  <span className="description-editor-preview-empty">
                    {tCommon('emptyPreview', { defaultValue: 'Nothing to preview' })}
                  </span>
                )}
              </div>
            ) : (
              <div className="description-editor-surface description-editor-markdown-body">
                <textarea
                  className="description-editor-markdown-textarea"
                  value={markdownText}
                  disabled={isSaving}
                  aria-label={t('taskInfoTab.description.title', { defaultValue: 'Description' })}
                  placeholder={tCommon('markdownPlaceholder', {
                    defaultValue: 'Write using GFM Markdown...',
                  })}
                  onChange={event => handleMarkdownChange(event.target.value)}
                />
              </div>
            )}
          </div>

          {shouldShowMentionMenu && mentionSuggestion && (
            <div
              className={`description-mention-suggestions ${isDarkMode ? 'is-dark' : 'is-light'}`}
              role="listbox"
              aria-label={t('description.mentionSuggestions', {
                defaultValue: 'Team member suggestions',
              })}
              data-testid="description-mention-suggestions"
              style={{ top: mentionMenuPosition.top, left: mentionMenuPosition.left }}
            >
              {isLoadingMentionMembers ? (
                <div className="description-mention-suggestion-message" role="status">
                  {t('description.loadingMembers', {
                    defaultValue: 'Loading team members...',
                  })}
                </div>
              ) : mentionMembersLoadFailed ? (
                <div className="description-mention-suggestion-message" role="status">
                  {t('description.membersLoadFailed', {
                    defaultValue: 'Team members could not be loaded.',
                  })}
                </div>
              ) : mentionSuggestion.items.length > 0 ? (
                mentionSuggestion.items.map((member, index) => (
                  <button
                    key={member.id}
                    type="button"
                    role="option"
                    aria-selected={index === mentionSuggestion.selected}
                    className={
                      index === mentionSuggestion.selected
                        ? 'description-mention-suggestion is-selected'
                        : 'description-mention-suggestion'
                    }
                    onMouseDown={event => {
                      event.preventDefault();
                      mentionSuggestion.command({ id: member.id, label: member.name });
                    }}
                    onClick={() => mentionSuggestion.command({ id: member.id, label: member.name })}
                  >
                    {member.name}
                  </button>
                ))
              ) : (
                <div className="description-mention-suggestion-message">
                  {t('description.noMembersFound', {
                    defaultValue: 'No team members found.',
                  })}
                </div>
              )}
            </div>
          )}

          <div className="description-editor-footer">
            <span>
              {t('description.wordCount', { defaultValue: '{{count}} words', count: wordCount })}
            </span>
            {saveError && (
              <span className="description-editor-save-error">{saveError}</span>
            )}
            <div className="description-editor-actions">
              <Button size="small" onClick={handleDiscardClick} disabled={isSaving}>
                {t('description.discard', { defaultValue: 'Discard' })}
              </Button>
              <Button
                size="small"
                type="primary"
                onClick={handleSaveClick}
                loading={isSaving}
                disabled={!isDirty}
              >
                {t('description.save', { defaultValue: 'Save' })}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div
          className={`description-editor-preview ${isHovered ? 'is-hovered' : ''}`}
          onClick={event => {
            const target = event.target as HTMLElement;
            if (target.tagName === 'A' || target.closest('a')) {
              event.preventDefault();
              event.stopPropagation();
              const link = target.tagName === 'A' ? target : target.closest('a');
              if (link) {
                const href = (link as HTMLAnchorElement).href;
                if (href) window.open(href, '_blank', 'noopener,noreferrer');
              }
              return;
            }
            handleOpenEditor();
          }}
          onMouseEnter={() => !isGuest && setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
          style={isGuest ? { cursor: 'default' } : undefined}
        >
          {isEmptyDescription(content) && (
            <div className="description-placeholder">
              {t('taskInfoTab.description.clickToAdd', {
                defaultValue: 'Click to add description',
              })}
            </div>
          )}

          {!isEmptyDescription(content) && (
            <>
              <div
                ref={previewContentRef}
                className="description-content"
                dangerouslySetInnerHTML={{ __html: sanitizedPreviewHtml }}
                style={
                  isLongContent && !isExpanded
                    ? {
                        overflow: 'hidden',
                        maxHeight: `${COLLAPSE_MAX_HEIGHT}px`,
                        WebkitMaskImage: 'linear-gradient(to bottom, black 50%, transparent 100%)',
                        maskImage: 'linear-gradient(to bottom, black 50%, transparent 100%)',
                        pointerEvents: 'none',
                      }
                    : undefined
                }
              />
              {isLongContent && (
                <button
                  type="button"
                  className="description-read-more-btn"
                  onClick={handleToggleExpand}
                >
                  {isExpanded
                    ? t('taskInfoTab.description.showLess', { defaultValue: 'Show less' })
                    : t('taskInfoTab.description.readMore', { defaultValue: 'Read more' })}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

const DescriptionToolbar = ({
  editor,
  disabled,
  editorMode,
  isMarkdownPreview,
  onModeChange,
  onTogglePreview,
}: {
  editor: Editor;
  disabled: boolean;
  editorMode: 'visual' | 'markdown';
  isMarkdownPreview: boolean;
  onModeChange: (mode: 'visual' | 'markdown') => void;
  onTogglePreview: () => void;
}) => {
  const { t } = useTranslation('common');

  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      h2: current.isActive('heading', { level: 2 }),
      h3: current.isActive('heading', { level: 3 }),
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      strike: current.isActive('strike'),
      codeBlock: current.isActive('codeBlock'),
      blockquote: current.isActive('blockquote'),
      taskList: current.isActive('taskList'),
      orderedList: current.isActive('orderedList'),
      bulletList: current.isActive('bulletList'),
      table: current.isActive('table'),
      link: current.isActive('link'),
    }),
  });

  const btn = (label: string, isActive: boolean, action: () => void, icon: ReactNode) => (
    <Tooltip title={label} placement="top">
      <Button
        type="text"
        size="small"
        disabled={disabled}
        aria-label={label}
        className={isActive ? 'is-active' : ''}
        onMouseDown={e => e.preventDefault()}
        onClick={action}
        icon={icon}
      />
    </Tooltip>
  );

  return (
    <div
      className="description-editor-toolbar"
      role="toolbar"
      aria-label={t('formatting', { defaultValue: 'Formatting' })}
    >
      {editorMode === 'visual' ? (
        <>
          {btn(
            t('heading2', { defaultValue: 'Heading 2' }),
            active.h2,
            () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
            <span className="description-editor-heading-label">H2</span>
          )}
          {btn(
            t('heading3', { defaultValue: 'Heading 3' }),
            active.h3,
            () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
            <span className="description-editor-heading-label">H3</span>
          )}

          <div className="description-editor-toolbar-divider" />

          {btn(
            t('bold', { defaultValue: 'Bold' }),
            active.bold,
            () => editor.chain().focus().toggleBold().run(),
            <BoldOutlined />
          )}
          {btn(
            t('italic', { defaultValue: 'Italic' }),
            active.italic,
            () => editor.chain().focus().toggleItalic().run(),
            <ItalicOutlined />
          )}
          {btn(
            t('strikethrough', { defaultValue: 'Strikethrough' }),
            active.strike,
            () => editor.chain().focus().toggleStrike().run(),
            <StrikethroughOutlined />
          )}

          <div className="description-editor-toolbar-divider" />

          {btn(
            t('codeBlock', { defaultValue: 'Code block' }),
            active.codeBlock,
            () => editor.chain().focus().toggleCodeBlock().run(),
            <CodeOutlined />
          )}
          {btn(
            t('quoteBlock', { defaultValue: 'Quote block' }),
            active.blockquote,
            () => editor.chain().focus().toggleBlockquote().run(),
            <QuoteGlyph />
          )}
          <DescriptionLinkControl editor={editor} isActive={active.link} disabled={disabled} />
          {btn(
            t('horizontalRule', { defaultValue: 'Divider' }),
            false,
            () => editor.chain().focus().setHorizontalRule().run(),
            <MinusOutlined />
          )}

          <div className="description-editor-toolbar-divider" />

          {btn(
            t('checklist', { defaultValue: 'Checklist' }),
            active.taskList,
            () => editor.chain().focus().toggleTaskList().run(),
            <CheckSquareOutlined />
          )}
          {btn(
            t('numberedList', { defaultValue: 'Numbered list' }),
            active.orderedList,
            () => editor.chain().focus().toggleOrderedList().run(),
            <OrderedListOutlined />
          )}
          {btn(
            t('unorderedList', { defaultValue: 'Bullet list' }),
            active.bulletList,
            () => editor.chain().focus().toggleBulletList().run(),
            <UnorderedListOutlined />
          )}
          {btn(
            t('table', { defaultValue: 'Table' }),
            active.table,
            () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
            <TableOutlined />
          )}

          <div className="description-editor-toolbar-divider" />

          {btn(
            t('clearFormatting', { defaultValue: 'Clear formatting' }),
            false,
            () => editor.chain().focus().unsetAllMarks().clearNodes().run(),
            <ClearOutlined />
          )}
        </>
      ) : (
        <Button
          type="text"
          size="small"
          disabled={disabled}
          className={`description-editor-preview-btn ${isMarkdownPreview ? 'is-active' : ''}`}
          aria-pressed={isMarkdownPreview}
          onClick={onTogglePreview}
          icon={isMarkdownPreview ? <EditOutlined /> : <EyeOutlined />}
        >
          {isMarkdownPreview
            ? t('edit', { defaultValue: 'Edit' })
            : t('preview', { defaultValue: 'Preview' })}
        </Button>
      )}

      <div
        className="description-editor-mode-switch"
        role="group"
        aria-label={t('editorMode', { defaultValue: 'Editor mode' })}
      >
        <button
          type="button"
          disabled={disabled}
          aria-pressed={editorMode === 'visual'}
          className={`description-editor-mode-tab ${editorMode === 'visual' ? 'is-active' : ''}`}
          onClick={() => onModeChange('visual')}
        >
          {t('visualMode', { defaultValue: 'Visual' })}
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={editorMode === 'markdown'}
          className={`description-editor-mode-tab ${editorMode === 'markdown' ? 'is-active' : ''}`}
          onClick={() => onModeChange('markdown')}
        >
          {t('markdownMode', { defaultValue: 'Markdown' })}
        </button>
      </div>
    </div>
  );
};

const DescriptionLinkControl = ({
  editor,
  isActive,
  disabled,
}: {
  editor: Editor;
  isActive: boolean;
  disabled: boolean;
}) => {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      const existing = editor.getAttributes('link').href || '';
      setUrl(existing);
    }
  };

  const applyLink = () => {
    const trimmed = url.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
    } else if (SAFE_URL_REGEX.test(trimmed)) {
      editor.chain().focus().extendMarkRange('link').setLink({ href: trimmed }).run();
    }
    setOpen(false);
  };

  const content = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: 240 }}>
      <Input
        size="small"
        value={url}
        onChange={e => setUrl(e.target.value)}
        onPressEnter={applyLink}
        placeholder={t('linkPlaceholder', { defaultValue: 'https://example.com' })}
        aria-label={t('linkAddress', { defaultValue: 'Link URL' })}
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
        {isActive && (
          <Button
            size="small"
            onClick={() => {
              editor.chain().focus().extendMarkRange('link').unsetLink().run();
              setOpen(false);
            }}
          >
            {t('remove', { defaultValue: 'Remove' })}
          </Button>
        )}
        <Button size="small" type="primary" onClick={applyLink}>
          {t('apply', { defaultValue: 'Apply' })}
        </Button>
      </div>
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={handleOpenChange}
      trigger="click"
      placement="top"
      content={content}
    >
      <Tooltip title={t('link', { defaultValue: 'Link' })} placement="top">
        <Button
          type="text"
          size="small"
          disabled={disabled}
          aria-label={t('link', { defaultValue: 'Link' })}
          className={isActive ? 'is-active' : ''}
          onMouseDown={e => e.preventDefault()}
          icon={<LinkOutlined />}
        />
      </Tooltip>
    </Popover>
  );
};

export default DescriptionEditor;
