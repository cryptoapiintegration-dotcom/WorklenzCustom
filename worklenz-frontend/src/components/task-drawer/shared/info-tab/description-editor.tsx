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
import { Table, TableRow } from '@tiptap/extension-table';
import { AlignedTableCell, AlignedTableHeader } from '@/components/common/rich-comment-editor/RichCommentEditor';
import { Placeholder } from '@tiptap/extensions';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { Button, Input, Popover, Tooltip, message, theme } from '@/shared/antd-imports';
import logger from '@/utils/errorLogger';
import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';
import { TaskList, TaskItem } from '@/components/common/rich-comment-editor/extensions/task-list';
import {
  createDetailsExtensions,
  isCaretInTitle,
  pasteHtmlIntoTitle,
  pastedContentOptions,
} from '@/components/common/rich-comment-editor/extensions/details';
import { htmlToMarkdown, looksLikeMarkdown, markdownToHtml, normalizeTaskListsInDom } from '@/utils/markdown';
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

const hasNonBrHtml = (text: string): boolean =>
  /<\/?(?:p|hr|h[1-6]|strong|b|em|i|u|s|del|strike|ul|ol|li|a|blockquote|code|pre|table|thead|tbody|tr|th|td|span|div|details|summary)\b[^>]*>/i.test(
    text
  );

const hasRichHtmlFormatting = (text: string): boolean =>
  /<\/?(?:h[1-6]|strong|b|em|i|u|s|del|strike|ul|ol|li|a|blockquote|code|pre|table|thead|tbody|tr|th|td|hr|img|input|details|summary)\b[^>]*>/i.test(
    text
  );

const filterMentionMembers = (members: MentionMember[], query: string): MentionMember[] => {
  const normalizedQuery = normalizeMentionText(query.trim());
  return members
    .filter(member => normalizeMentionText(member.name.trim()).includes(normalizedQuery))
    .slice(0, MAX_MENTION_SUGGESTIONS);
};

const isEmptyDescription = (html: string): boolean => {
  if (!html) return true;
  const trimmed = html.trim();
  if (!trimmed || trimmed === '<p><br></p>' || trimmed === '<p></p>') return true;
  if (typeof document === 'undefined') return false;
  const tpl = document.createElement('template');
  tpl.innerHTML = trimmed;
  const hasContentElements = Boolean(tpl.content.querySelector('hr, table, input, pre, blockquote, details'));
  return !hasContentElements && (tpl.content.textContent ?? '').trim().length === 0;
};

type LegacyListType = 'ul' | 'ol' | 'task';

const buildLegacyTaskItem = (li: HTMLLIElement, isChecked: boolean): void => {
  li.setAttribute('data-type', 'taskItem');
  li.setAttribute('data-checked', isChecked ? 'true' : 'false');
  li.classList.add('rich-task-item');
  if (isChecked) {
    li.classList.add('is-checked');
  }

  const doc = li.ownerDocument;
  const label = doc.createElement('label');
  label.setAttribute('contenteditable', 'false');
  const input = doc.createElement('input');
  input.setAttribute('type', 'checkbox');
  input.setAttribute('disabled', '');
  if (isChecked) {
    input.setAttribute('checked', 'checked');
  }
  label.appendChild(input);

  const contentDiv = doc.createElement('div');
  contentDiv.className = 'rich-task-item-content';

  const childNodes = Array.from(li.childNodes);
  if (childNodes.length === 1 && childNodes[0].nodeType === Node.ELEMENT_NODE && (childNodes[0] as Element).tagName === 'P') {
    contentDiv.appendChild(childNodes[0]);
  } else {
    const p = doc.createElement('p');
    for (const node of childNodes) {
      p.appendChild(node);
    }
    contentDiv.appendChild(p);
  }

  li.textContent = '';
  li.appendChild(label);
  li.appendChild(contentDiv);
};

const createListElement = (doc: Document, listType: LegacyListType): HTMLElement => {
  if (listType === 'task') {
    const ul = doc.createElement('ul');
    ul.setAttribute('data-type', 'taskList');
    ul.classList.add('rich-task-list');
    return ul;
  }
  return doc.createElement(listType);
};

const appendNestedListToLi = (li: HTMLLIElement, nestedList: HTMLElement): void => {
  if (li.getAttribute('data-type') === 'taskItem') {
    const contentDiv = li.querySelector(':scope > .rich-task-item-content');
    if (contentDiv) {
      contentDiv.appendChild(nestedList);
      return;
    }
  }
  li.appendChild(nestedList);
};

/**
 * Конвертирует устаревшую разметку списков Quill 2 (`<ol><li data-list="bullet|ordered|checked|unchecked">`,
 * а также `ql-indent-N`) в стандартные `<ul>`, `<ol>` и TipTap `ul[data-type="taskList"]`.
 */
export const normalizeLegacyQuillHtml = (html: string): string => {
  if (!html || (!html.includes('data-list') && !html.includes('ql-indent-'))) return html;
  if (typeof document === 'undefined') return html;

  const tpl = document.createElement('template');
  tpl.innerHTML = html;

  const allLists = Array.from(tpl.content.querySelectorAll('ol, ul'));
  for (const listEl of allLists) {
    if (!listEl.parentNode || listEl.parentElement?.closest('ol, ul')) continue;
    if (listEl.getAttribute('data-type') === 'taskList') continue;

    const children = Array.from(listEl.children);
    const hasLegacyAttrs = children.some(
      child =>
        child.tagName === 'LI' &&
        (child.hasAttribute('data-list') ||
          Array.from(child.classList).some(cls => /^ql-indent-\d+$/.test(cls)))
    );
    if (!hasLegacyAttrs) continue;

    const doc = tpl.ownerDocument;
    const defaultType: LegacyListType = listEl.tagName === 'UL' ? 'ul' : 'ol';
    const fragment = doc.createDocumentFragment();
    const stack: Array<{
      level: number;
      listType: LegacyListType;
      list: HTMLElement;
      lastLi: HTMLLIElement | null;
    }> = [];

    for (const child of children) {
      if (child.tagName !== 'LI') {
        fragment.appendChild(child);
        stack.length = 0;
        continue;
      }

      const li = child as HTMLLIElement;
      const dataList = li.getAttribute('data-list');
      li.removeAttribute('data-list');

      let indent = 0;
      for (const cls of Array.from(li.classList)) {
        const match = cls.match(/^ql-indent-(\d+)$/);
        if (match) {
          indent = Math.max(indent, Number.parseInt(match[1], 10));
          li.classList.remove(cls);
        }
      }

      let itemType: LegacyListType = defaultType;
      if (dataList === 'bullet') {
        itemType = 'ul';
      } else if (dataList === 'ordered') {
        itemType = 'ol';
      } else if (dataList === 'checked' || dataList === 'unchecked') {
        itemType = 'task';
        buildLegacyTaskItem(li, dataList === 'checked');
      }

      while (stack.length > 0 && stack[stack.length - 1].level > indent) {
        stack.pop();
      }

      if (stack.length === 0) {
        const rootList = createListElement(doc, itemType);
        rootList.appendChild(li);
        fragment.appendChild(rootList);
        stack.push({ level: 0, listType: itemType, list: rootList, lastLi: li });
        continue;
      }

      const top = stack[stack.length - 1];
      if (top.level === indent) {
        if (top.listType === itemType) {
          top.list.appendChild(li);
          top.lastLi = li;
        } else {
          stack.pop();
          const newList = createListElement(doc, itemType);
          newList.appendChild(li);
          if (stack.length > 0 && stack[stack.length - 1].lastLi) {
            appendNestedListToLi(stack[stack.length - 1].lastLi!, newList);
          } else {
            fragment.appendChild(newList);
          }
          stack.push({ level: indent, listType: itemType, list: newList, lastLi: li });
        }
      } else if (top.lastLi) {
        const nestedList = createListElement(doc, itemType);
        nestedList.appendChild(li);
        appendNestedListToLi(top.lastLi, nestedList);
        stack.push({ level: indent, listType: itemType, list: nestedList, lastLi: li });
      } else {
        top.list.appendChild(li);
        top.lastLi = li;
      }
    }

    listEl.replaceWith(fragment);
  }

  return tpl.innerHTML;
};

const toEditorHtml = (value: string): string => {
  if (!value) return '';
  if (hasNonBrHtml(value)) {
    const normalized = normalizeLegacyQuillHtml(value);
    if (typeof document === 'undefined') return normalized;
    const tpl = document.createElement('template');
    tpl.innerHTML = normalized;
    normalizeTaskListsInDom(tpl.content);
    return tpl.innerHTML;
  }
  return markdownToHtml(value, { target: 'description' });
};

const normalizeInitialContent = (raw: string | null): string =>
  raw ? sanitizeRichTextDescription(toEditorHtml(raw)) : '';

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
  const tCommonRef = useRef(tCommon);
  tCommonRef.current = tCommon;
  const { token } = theme.useToken();
  const { socket, connected } = useSocket();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const isDarkMode = themeMode === 'dark';

  const [isHovered, setIsHovered] = useState(false);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [content, setContent] = useState(() => normalizeInitialContent(description));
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
  const baselineRef = useRef(content);
  const activeTaskIdRef = useRef(taskId);
  const inFlightSaveSnapshotRef = useRef<{ taskId: string; html: string } | null>(null);
  const activeTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const isLinkPopoverOpenRef = useRef(false);
  const markdownBaselineRef = useRef('');
  const preMarkdownContentRef = useRef(content);
  const socketRef = useRef(socket);
  const editorModeRef = useRef(editorMode);

  mentionMembersRef.current = mentionMembers;
  isEditorOpenRef.current = isEditorOpen;
  contentRef.current = content;
  activeTaskIdRef.current = taskId;
  socketRef.current = socket;
  editorModeRef.current = editorMode;

  const updateMentionSuggestion = useCallback((next: MentionSuggestionState | null) => {
    mentionSuggestionRef.current = next;
    setMentionSuggestion(next);
  }, []);

  useEffect(() => {
    const current = mentionSuggestionRef.current;
    if (!current) return;
    const nextItems = filterMentionMembers(mentionMembers, current.query);
    updateMentionSuggestion({
      ...current,
      items: nextItems,
      selected: Math.min(current.selected, Math.max(nextItems.length - 1, 0)),
    });
  }, [mentionMembers, updateMentionSuggestion]);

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
      AlignedTableHeader,
      AlignedTableCell,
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
      ...createDetailsExtensions(() => ({
        expand: tCommonRef.current('expandDetails', { defaultValue: 'Expand details' }),
        collapse: tCommonRef.current('collapseDetails', { defaultValue: 'Collapse details' }),
      })),
      Placeholder.configure({
        placeholder: t('taskInfoTab.description.placeholder', {
          defaultValue: 'Add a more detailed description...',
        }),
      }),
      Mention.extend({
        parseHTML() {
          const getMentionAttrs = (node: HTMLElement) => {
            const text = (node.textContent || '').replace(/^@/, '').trim();
            const explicitId = node.getAttribute('data-id')?.trim();
            const explicitLabel = node.getAttribute('data-label')?.trim();
            const matched = explicitId
              ? mentionMembersRef.current.find(m => m.id === explicitId)
              : mentionMembersRef.current.find(m => m.name.toLowerCase() === text.toLowerCase());
            return {
              id: explicitId || matched?.id || text,
              label: explicitLabel || matched?.name || text,
            };
          };

          return [
            { tag: 'span[data-type="mention"]' },
            {
              tag: 'span.mentions',
              getAttrs: node => getMentionAttrs(node as HTMLElement),
            },
            {
              tag: 'span.mention',
              getAttrs: node => getMentionAttrs(node as HTMLElement),
            },
          ];
        },
      }).configure({
        HTMLAttributes: { class: 'mention' },
        suggestion: {
          char: '@',
          items: ({ query }: { query: string }) =>
            filterMentionMembers(mentionMembersRef.current, query),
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
      handlePaste: (view, event) => {
        const currentEditor = editorRef.current;
        if (!currentEditor || !currentEditor.isEditable) return false;
        if (currentEditor.isActive('codeBlock') || currentEditor.isActive('code')) {
          return false;
        }
        const clipboard = event.clipboardData;
        if (!clipboard) return false;
        const html = clipboard.getData('text/html');
        const plain = clipboard.getData('text/plain');
        if (html && hasRichHtmlFormatting(html)) {
          return false;
        }
        if (!plain || !looksLikeMarkdown(plain)) return false;

        const convertedHtml = markdownToHtml(plain, {
          target: 'description',
          mentionOptions: mentionMembersRef.current,
        });
        if (!convertedHtml) return false;

        event.preventDefault();
        if (pasteHtmlIntoTitle(view, convertedHtml)) return true;
        currentEditor
          .chain()
          .focus()
          .insertContent(convertedHtml, pastedContentOptions(convertedHtml))
          .run();
        return true;
      },
    },
    onUpdate: ({ editor: current }) => {
      // In Markdown mode the textarea owns the content: toggling `editable` while saving also
      // fires an update, which would replace the draft with the hidden editor's content.
      if (editorModeRef.current === 'markdown') return;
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
      if (
        sanitizedContent === baselineRef.current ||
        (inFlightSaveSnapshotRef.current?.taskId === flushTaskId &&
          inFlightSaveSnapshotRef.current?.html === sanitizedContent)
      ) {
        return;
      }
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
    const timers = activeTimersRef.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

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

    const nextDesc = normalizeInitialContent(description);
    setContent(nextDesc);
    baselineRef.current = nextDesc;
    inFlightSaveSnapshotRef.current = null;
    setIsExpanded(false);
    setIsLongContent(false);
    setSaveError(null);
    if (taskChanged) {
      setIsEditorOpen(false);
      setEditorMode('visual');
      setIsMarkdownPreview(false);
      setMarkdownText('');
      markdownBaselineRef.current = '';
      editorRef.current?.commands.setContent(toEditorHtml(nextDesc), { emitUpdate: false });
    }
  }, [description, taskId]);

  useEffect(() => {
    editor?.setEditable(!isGuest && !isSaving);
  }, [editor, isGuest, isSaving]);

  useEffect(() => {
    if (isGuest && isEditorOpenRef.current) {
      const baseline = baselineRef.current;
      setContent(baseline);
      editor?.commands.setContent(toEditorHtml(baseline), { emitUpdate: false });
      setSaveError(null);
      setIsEditorOpen(false);
      setEditorMode('visual');
      setIsMarkdownPreview(false);
      setMarkdownText('');
      markdownBaselineRef.current = '';
    }
  }, [isGuest, editor]);

  useEffect(() => {
    if (isEditorOpen && editor && editorMode === 'visual' && !isGuest) {
      editor.commands.focus('start');
    }
  }, [isEditorOpen, editor, editorMode, isGuest]);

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
      children.forEach(el => {
        const tag = el.tagName.toLowerCase();
        if (tag !== 'ol' && tag !== 'ul') {
          olCounter = 0;
          return;
        }
        if (isOrderedList(el)) {
          olCounter++;
          (el as HTMLElement).setAttribute('start', String(olCounter));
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

  const runSingleSave = useCallback((capturedTaskId: string): Promise<boolean> => {
    if (activeTaskIdRef.current !== capturedTaskId) return Promise.resolve(false);

    const sanitizedContent = sanitizeRichTextDescription(contentRef.current || '');
    if (sanitizedContent === baselineRef.current) return Promise.resolve(true);

    if (!capturedTaskId || !socket || !connected) {
      const msg = t('description.offline', {
        defaultValue: "You're offline — the description wasn't saved. Reconnect and try again.",
      });
      setSaveError(msg);
      message.error(msg);
      return Promise.resolve(false);
    }

    setSaveError(null);
    inFlightSaveSnapshotRef.current = { taskId: capturedTaskId, html: sanitizedContent };

    return new Promise<boolean>(resolve => {
      let settled = false;
      const timer = setTimeout(() => {
        activeTimersRef.current.delete(timer);
        if (settled) return;
        settled = true;
        if (
          inFlightSaveSnapshotRef.current?.taskId === capturedTaskId &&
          inFlightSaveSnapshotRef.current?.html === sanitizedContent
        ) {
          inFlightSaveSnapshotRef.current = null;
        }
        if (activeTaskIdRef.current !== capturedTaskId) {
          resolve(false);
          return;
        }
        const msg = t('description.saveTimeout', {
          defaultValue: 'Saving the description timed out. Please try again.',
        });
        setSaveError(msg);
        message.error(msg);
        resolve(false);
      }, SAVE_ACK_TIMEOUT_MS);
      activeTimersRef.current.add(timer);

      socket.emit(
        SocketEvents.TASK_DESCRIPTION_CHANGE.toString(),
        JSON.stringify({
          task_id: capturedTaskId,
          description: sanitizedContent || null,
          parent_task: parentTaskId,
        }),
        (response?: DescriptionChangeAck) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          activeTimersRef.current.delete(timer);
          if (
            inFlightSaveSnapshotRef.current?.taskId === capturedTaskId &&
            inFlightSaveSnapshotRef.current?.html === sanitizedContent
          ) {
            inFlightSaveSnapshotRef.current = null;
          }
          if (activeTaskIdRef.current !== capturedTaskId) {
            resolve(false);
            return;
          }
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
  }, [parentTaskId, socket, connected, t]);

  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const pendingSaveCountRef = useRef(0);

  const persist = useCallback((): Promise<boolean> => {
    const capturedTaskId = taskId;
    if (pendingSaveCountRef.current === 0) setIsSaving(true);
    pendingSaveCountRef.current += 1;

    const run = saveQueueRef.current.then(() => runSingleSave(capturedTaskId));
    saveQueueRef.current = run;

    run.finally(() => {
      pendingSaveCountRef.current -= 1;
      if (pendingSaveCountRef.current === 0 && activeTaskIdRef.current === capturedTaskId) {
        setIsSaving(false);
      }
    });

    return run;
  }, [runSingleSave, taskId]);

  const closeIfCaughtUp = useCallback((ok: boolean) => {
    if (ok && contentRef.current === baselineRef.current) {
      // Closing leaves Markdown mode, after which the hidden visual editor may update the content
      // again (it becomes editable), so it must hold what was saved.
      if (editorModeRef.current === 'markdown') {
        editorRef.current?.commands.setContent(toEditorHtml(contentRef.current), {
          emitUpdate: false,
        });
      }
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
        if (mentionSuggestionRef.current || isLinkPopoverOpenRef.current) return;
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
    }
  };

  const handleModeSwitch = (nextMode: 'visual' | 'markdown') => {
    if (!editor || nextMode === editorMode) return;
    if (nextMode === 'markdown') {
      preMarkdownContentRef.current = contentRef.current;
      const currentHtml = editor.isEmpty ? '' : editor.getHTML();
      const initialMd = htmlToMarkdown(normalizeLegacyQuillHtml(currentHtml), {
        mentionOptions: mentionMembersRef.current,
      });
      markdownBaselineRef.current = initialMd;
      setMarkdownText(initialMd);
      setIsMarkdownPreview(false);
      setEditorMode('markdown');
      return;
    }

    if (markdownText === markdownBaselineRef.current) {
      setContent(preMarkdownContentRef.current);
      setWordCount(extractWordCount(preMarkdownContentRef.current));
      setIsMarkdownPreview(false);
      setEditorMode('visual');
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
      mentionOptions: mentionMembers,
    });
  }, [editorMode, isMarkdownPreview, markdownText, mentionMembers]);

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
    '--de-focus-outline': isDarkMode ? token.colorPrimaryHover : token.colorPrimaryActive,
    '--de-save-bg': token.colorPrimaryActive,
    '--de-save-ink': token.colorTextLightSolid,
    '--de-text-disabled': token.colorTextDisabled,
    '--de-disabled-bg': token.colorBgContainerDisabled,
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
                onLinkPopoverOpenChange={open => {
                  isLinkPopoverOpenRef.current = open;
                }}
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
                className="description-editor-save-btn"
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
            // The native <summary> click toggles its block and must not open the editor.
            const summary = target.closest('summary');
            if (summary) {
              // A truncated description would keep the opened body out of sight.
              if (isLongContent && !summary.closest('details')?.open) setIsExpanded(true);
              return;
            }
            // A drag that selects text (to quote it) is not a click into the editor.
            const selection = window.getSelection();
            if (selection?.toString() && event.currentTarget.contains(selection.anchorNode)) return;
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
                data-quote-source="description"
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
  onLinkPopoverOpenChange,
}: {
  editor: Editor;
  disabled: boolean;
  editorMode: 'visual' | 'markdown';
  isMarkdownPreview: boolean;
  onModeChange: (mode: 'visual' | 'markdown') => void;
  onTogglePreview: () => void;
  onLinkPopoverOpenChange: (open: boolean) => void;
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
          <DescriptionLinkControl
            editor={editor}
            isActive={active.link}
            disabled={disabled}
            onPopoverOpenChange={onLinkPopoverOpenChange}
          />
          {btn(
            t('horizontalRule', { defaultValue: 'Divider' }),
            false,
            () => !isCaretInTitle(editor) && editor.chain().focus().setHorizontalRule().run(),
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
            () =>
              !isCaretInTitle(editor) &&
              editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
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
  onPopoverOpenChange,
}: {
  editor: Editor;
  isActive: boolean;
  disabled: boolean;
  onPopoverOpenChange: (open: boolean) => void;
}) => {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onPopoverOpenChange(next);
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
    handleOpenChange(false);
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
              handleOpenChange(false);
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
