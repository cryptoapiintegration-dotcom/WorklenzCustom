/**
 * Unsent comment drafts of the task drawer, one per user + task + composer.
 *
 * Memory is the source of truth, so a draft outlives the composer that edits it (tab switch, drawer
 * close) and a send that finishes after the composer is gone still updates it. Everything except
 * attachments is mirrored to localStorage with a debounce to survive a reload.
 */
import { useCallback, useSyncExternalStore } from 'react';
import debounce from 'lodash-es/debounce';
import logger from '@/utils/errorLogger';
import { ITaskAttachment } from '@/types/tasks/task-attachment-view-model';
import type { ICommentAssigneeOption } from './comment-thread-parts';

/** What the assignee chip shows, so it does not depend on the member list being loaded. */
export type ICommentDraftAssignee = Pick<ICommentAssigneeOption, 'id' | 'name' | 'avatar_url'>;

export interface ICommentDraft {
  html: string;
  text: string;
  mentions: { team_member_id: string; name: string }[];
  assignee: ICommentDraftAssignee | null;
  /** Kept in memory only. */
  attachments: ITaskAttachment[];
}

export const EMPTY_COMMENT_DRAFT: ICommentDraft = {
  html: '',
  text: '',
  mentions: [],
  assignee: null,
  attachments: [],
};

export const DRAFT_WRITE_DELAY_MS = 300;
const DRAFT_WRITE_MAX_WAIT_MS = 2000;
const STORAGE_PREFIX = 'worklenz.comment-draft';
/** Keys without a user or a task are never written to storage. */
const MEMORY_ONLY_PREFIX = 'memory';

export const commentDraftKey = (
  userId: string | undefined,
  taskId: string | null | undefined,
  composer: 'main' | `reply:${string}`
): string => {
  const prefix = userId && taskId ? STORAGE_PREFIX : MEMORY_ONLY_PREFIX;
  return `${prefix}:${userId ?? ''}:${taskId ?? ''}:${composer}`;
};

const drafts = new Map<string, ICommentDraft>();
const unsavedKeys = new Set<string>();
const sendingKeys = new Set<string>();
const listeners = new Set<() => void>();

const notify = () => listeners.forEach(listener => listener());

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

// Storage can be unavailable or full; the draft then lives in memory only.
const readStorage = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    logger.error('Failed to read a comment draft', error);
    return null;
  }
};

const writeStorage = (key: string, value: string | null) => {
  if (!key.startsWith(STORAGE_PREFIX)) return;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (error) {
    logger.error('Failed to save a comment draft', error);
  }
};

const parseDraft = (raw: string | null): ICommentDraft => {
  if (!raw) return EMPTY_COMMENT_DRAFT;
  try {
    const { html, text, mentions, assignee } = JSON.parse(raw);
    if (typeof html !== 'string' || typeof text !== 'string' || !Array.isArray(mentions)) {
      return EMPTY_COMMENT_DRAFT;
    }
    return { html, text, mentions, assignee: assignee ?? null, attachments: [] };
  } catch (error) {
    logger.error('Ignoring a corrupted comment draft', error);
    return EMPTY_COMMENT_DRAFT;
  }
};

const serializeDraft = ({ html, text, mentions, assignee }: ICommentDraft): string | null =>
  html || assignee ? JSON.stringify({ html, text, mentions, assignee }) : null;

const saveUnsaved = debounce(
  () => {
    unsavedKeys.forEach(key => writeStorage(key, serializeDraft(getCommentDraft(key))));
    unsavedKeys.clear();
  },
  DRAFT_WRITE_DELAY_MS,
  { maxWait: DRAFT_WRITE_MAX_WAIT_MS }
);

// A reload or a closed tab must not lose the keystrokes still waiting for the debounce.
window.addEventListener('pagehide', () => saveUnsaved.flush());

export const getCommentDraft = (key: string): ICommentDraft => {
  let draft = drafts.get(key);
  if (!draft) {
    draft = parseDraft(readStorage(key));
    drafts.set(key, draft);
  }
  return draft;
};

export const updateCommentDraft = (key: string, changes: Partial<ICommentDraft>) => {
  drafts.set(key, { ...getCommentDraft(key), ...changes });
  unsavedKeys.add(key);
  saveUnsaved();
  notify();
};

/** After a successful send or an explicit discard. */
export const clearCommentDraft = (key: string) => {
  drafts.set(key, EMPTY_COMMENT_DRAFT);
  unsavedKeys.delete(key);
  writeStorage(key, null);
  notify();
};

export const isCommentSending = (key: string) => sendingKeys.has(key);

export const setCommentSending = (key: string, sending: boolean) => {
  if (sending) sendingKeys.add(key);
  else sendingKeys.delete(key);
  notify();
};

export const useCommentDraft = (key: string): ICommentDraft =>
  useSyncExternalStore(
    subscribe,
    useCallback(() => getCommentDraft(key), [key])
  );

export const useCommentSending = (key: string): boolean =>
  useSyncExternalStore(
    subscribe,
    useCallback(() => isCommentSending(key), [key])
  );

const replyTargetKey = (userId: string, taskId: string) =>
  `${STORAGE_PREFIX}:${userId}:${taskId}:reply-target`;

/** The thread whose reply composer was open on this task. */
export const readReplyTarget = (userId?: string, taskId?: string): string | null =>
  userId && taskId ? readStorage(replyTargetKey(userId, taskId)) : null;

export const writeReplyTarget = (
  userId: string | undefined,
  taskId: string | undefined,
  rootId: string | null
) => {
  if (userId && taskId) writeStorage(replyTargetKey(userId, taskId), rootId);
};

/** Drops everything held in memory, as a page reload does. For tests. */
export const resetCommentDraftMemory = () => {
  saveUnsaved.flush();
  drafts.clear();
  sendingKeys.clear();
};
