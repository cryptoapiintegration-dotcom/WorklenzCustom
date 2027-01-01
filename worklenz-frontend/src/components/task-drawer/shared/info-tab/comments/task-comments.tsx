import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import {
  Skeleton,
  Tooltip,
  Popconfirm,
  Button,
  Space,
  Popover,
  message,
  Typography,
  theme,
} from '@/shared/antd-imports';
import {
  EditOutlined,
  DeleteOutlined,
  LinkOutlined,
  DownOutlined,
} from '@ant-design/icons';
import { Comment } from '@ant-design/compatible';
import dayjs from 'dayjs';

import { ITaskComment, ITaskCommentViewModel, ReactionType } from '@/types/tasks/task-comments.types';
import taskCommentsApiService from '@/api/tasks/task-comments.api.service';
import { useAuthService } from '@/hooks/useAuth';
import { fromNow } from '@/utils/dateUtils';
import logger from '@/utils/errorLogger';
import './task-comments.css';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { getAllProjectMembers } from '@/features/projects/singleProject/members/projectMembersSlice';
import { setTargetCommentId } from '@/features/task-drawer/task-drawer.slice';

import { updateTaskCounts } from '@/features/task-management/task-management.slice';
import { themeWiseColor } from '@/utils/themeWiseColor';
import { colors } from '@/styles/colors';
import AttachmentsGrid from '../attachments/attachments-grid';
import { TFunction } from 'i18next';
import { formatDate } from '@/utils/dateUtils';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { sanitizeCommentContent } from '@/utils/sanitizeInput';
import { linkifyUrls } from './commentContentUtils';
import { keepCardBarReachable } from './keep-card-bar-reachable';
import { buildCommentThreads, ICommentThread } from './comment-threads';
import {
  AssigneeChip,
  AssigneePicker,
  CommentActionKind,
  ICommentActionState,
  ICommentAssigneeOption,
  OrphanPlaceholder,
  ResolveCheck,
  ThreadActionFeedback,
  ThreadActionRow,
  ThreadCardFooter,
} from './comment-thread-parts';
import { ReplyComposer } from './comment-reply-composer';
import {
  ICommentDraft,
  clearCommentDraft,
  commentDraftKey,
  readReplyTarget,
  writeReplyTarget,
} from './comment-drafts';
import { REACTION_CONFIGS } from '@/shared/reaction-config';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import { teamMembersApiService } from '@/api/team-members/teamMembers.api.service';
import { ITeamMember } from '@/types/teamMembers/teamMember.types';
import { RichCommentEditor, RichCommentChange, MentionMemberOption, getRichCommentCssVars } from '@/components/common/rich-comment-editor';
import '../info-tab-footer.css';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { AppSumoUpsellEvents } from '@/types/mixpanel-events.types';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';

// Helper function to format date for time separators
const formatDateForSeparator = (date: string, t?: TFunction) => {
  const today = dayjs();
  const commentDate = dayjs(date);

  if (commentDate.isSame(today, 'day')) {
    return t ? t('today', { defaultValue: 'Today' }) : 'Today';
  } else if (commentDate.isSame(today.subtract(1, 'day'), 'day')) {
    return t ? t('yesterday', { defaultValue: 'Yesterday' }) : 'Yesterday';
  } else {
    return formatDate(commentDate, 'LL');
  }
};

/**
 * Checks whether two ISO date strings fall on different calendar days.
 *
 * @param date1 - First ISO date string
 * @param date2 - Second ISO date string
 * @returns True if the dates are on different days, false otherwise
 */
const isDifferentDay = (date1: string, date2: string) => {
  return !dayjs(date1).isSame(dayjs(date2), 'day');
};

/**
 * Checks whether HTML content already includes processed mention spans.
 *
 * @param content - HTML comment string to check
 * @returns True if mention spans are detected, false otherwise
 */
const hasProcessedMentions = (content: string): boolean => {
  return content.includes('<span class="mentions">');
};

/**
 * Highlights known member mention names as formatted mention spans within comment HTML.
 *
 * @param content - Raw or sanitized comment text
 * @param knownNames - List of member names known to be mentioned
 * @returns Comment HTML with mention names wrapped in mention spans
 */
export const processMentions = (content: string, knownNames?: string[]) => {
  if (!content) return '';
  if (hasProcessedMentions(content)) return content;

  if (knownNames && knownNames.length > 0) {
    const uniqueNames = Array.from(new Set(knownNames.filter(Boolean))).sort((a, b) => b.length - a.length);
    if (uniqueNames.length === 0) return content;

    const regex = new RegExp(
      `(^|[\\s(>])@(${uniqueNames.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=\\s|[.,;:!?)]|$)`,
      'g'
    );

    if (typeof document !== 'undefined') {
      const tpl = document.createElement('template');
      tpl.innerHTML = content;
      const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
      const textNodes: Text[] = [];
      let current = walker.nextNode();
      while (current) {
        const parentEl = current.parentElement;
        const isIgnored = parentEl?.closest('code, pre, a, span.mention, span.mentions, [data-type="mention"]');
        if (!isIgnored && current.textContent?.includes('@')) {
          textNodes.push(current as Text);
        }
        current = walker.nextNode();
      }

      for (const textNode of textNodes) {
        const text = textNode.textContent || '';
        regex.lastIndex = 0;
        if (!regex.test(text)) continue;

        regex.lastIndex = 0;
        const fragment = document.createDocumentFragment();
        let lastIndex = 0;
        let match: RegExpExecArray | null;

        while ((match = regex.exec(text)) !== null) {
          const prefix = match[1];
          const matchedName = match[2];
          const matchStart = match.index + prefix.length;
          if (matchStart > lastIndex) {
            fragment.appendChild(document.createTextNode(text.slice(lastIndex, matchStart)));
          }

          const span = document.createElement('span');
          span.className = 'mentions';
          span.textContent = `@${matchedName}`;
          fragment.appendChild(span);

          lastIndex = match.index + match[0].length;
        }

        if (lastIndex < text.length) {
          fragment.appendChild(document.createTextNode(text.slice(lastIndex)));
        }

        textNode.parentNode?.replaceChild(fragment, textNode);
      }

      return tpl.innerHTML;
    }

    let result = content;
    for (const name of uniqueNames) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const fallbackRegex = new RegExp(`@${escaped}(?=\\s|[.,;:!?)]|$)`, 'g');
      result = result.replace(fallbackRegex, `<span class="mentions">@${name}</span>`);
    }
    return result;
  }

  return content;
};

/**
 * Sanitizes and formats comment content for display, resolving mentions and links.
 *
 * @param content - Stored comment content string
 * @param knownNames - Optional list of mentioned member names
 * @returns Sanitized, linkified, and mention-highlighted HTML string
 */
const processContent = (content: string, knownNames?: string[]) => {
  if (!content) return '';

  let processed = sanitizeCommentContent(content);

  if (!hasProcessedMentions(processed)) {
    processed = processMentions(processed, knownNames);
  }

  processed = linkifyUrls(processed);

  return processed;
};

const ACTION_ERROR_TIMEOUT_MS = 8000;

const omitKey = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
  const next = { ...record };
  delete next[key];
  return next;
};

/**
 * Renders the task comments thread in the task drawer, displaying existing comments,
 * attachments, reactions, live updates, and inline editing via the rich comment editor.
 *
 * @param props - Task ID, translation function, and guest flag
 * @returns The rendered task comments component
 */
const TaskComments = ({ taskId, t, isGuest = false }: { taskId?: string; t: TFunction; isGuest?: boolean }) => {
  const [loading, setLoading] = useState(true);
  const [comments, setComments] = useState<ITaskCommentViewModel[]>([]);
  const commentsViewRef = useRef<HTMLDivElement>(null);
  const auth = useAuthService();
  const { token } = theme.useToken();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const renderedCssVars = useMemo(() => getRichCommentCssVars(token, themeMode), [token, themeMode]);
  const currentSession = auth.getCurrentSession();
  const currentUserId = currentSession?.id;
  const teamMemberId = currentSession?.team_member_id;
  const hasBusinessAccess = hasBusinessFeatureAccess(currentSession);
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '').toLowerCase().includes('appsumo');
  const { targetCommentId } = useAppSelector(state => state.taskDrawerReducer);
  const dispatch = useAppDispatch();
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);
  const { socket } = useSocket();


  // Inline-edit state
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  // Comment whose delete confirmation is open: its hover bar stays visible meanwhile.
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editLoading, setEditLoading] = useState(false);
  const isSavingEditRef = useRef(false);
  const [editSelectedMembers, setEditSelectedMembers] = useState<{ team_member_id: string; name: string }[]>([]);
  const [editingInitialMentions, setEditingInitialMentions] = useState<MentionMemberOption[]>([]);

  // Thread UI state (local only)
  const [expandedReplies, setExpandedReplies] = useState<Set<string>>(() => new Set());
  const [openReplyId, setOpenReplyId] = useState<string | null>(null);
  // The thread the user opened a composer on in this view; a restored one is not focused.
  const focusReplyIdRef = useRef<string | null>(null);
  const [actionStates, setActionStates] = useState<Record<string, ICommentActionState>>({});
  const retryActionsRef = useRef<Record<string, () => void>>({});
  // Thread whose control should get focus back once its action settles.
  const pendingFocusRef = useRef<{ threadId: string; kind: CommentActionKind } | null>(null);
  const knownReplyIdsRef = useRef<Set<string> | null>(null);

  // Members for mention dropdown (shared with edit input)
  const [members, setMembers] = useState<ITeamMember[]>([]);
  const { projectId } = useAppSelector(state => state.projectReducer);
  const projectMembersList = useAppSelector(state => state.projectMemberReducer?.currentMembersList);
  const activeTaskIdRef = useRef(taskId);
  activeTaskIdRef.current = taskId;

  const mentionMemberOptions: MentionMemberOption[] = useMemo(() => {
    const seen = new Set<string>();
    const merged: MentionMemberOption[] = [];

    for (const m of members) {
      const id = (m as { team_member_id?: string }).team_member_id || m.id;
      if (!id || !m.name || seen.has(id)) continue;
      seen.add(id);
      merged.push({ id, name: m.name, avatar_url: (m as { avatar_url?: string }).avatar_url });
    }

    const projectMembers = Array.isArray(projectMembersList) ? projectMembersList : [];
    for (const m of projectMembers) {
      const id = (m as { team_member_id?: string }).team_member_id || (m as { id?: string }).id;
      if (!id || !m.name || seen.has(id)) continue;
      seen.add(id);
      merged.push({ id, name: m.name, avatar_url: (m as { avatar_url?: string }).avatar_url });
    }

    return merged;
  }, [members, projectMembersList]);

  const editMentionMemberOptions: MentionMemberOption[] = useMemo(() => {
    const seen = new Set<string>();
    const merged: MentionMemberOption[] = [];
    for (const m of mentionMemberOptions) {
      if (!m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      merged.push(m);
    }
    for (const m of editingInitialMentions) {
      if (!m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      merged.push(m);
    }
    return merged;
  }, [mentionMemberOptions, editingInitialMentions]);

  useEffect(() => {
    setEditingCommentId(null);
    setConfirmingDeleteId(null);
    setEditContent('');
    setEditSelectedMembers([]);
    setEditingInitialMentions([]);
    setEditLoading(false);
    isSavingEditRef.current = false;
    const replyTarget = readReplyTarget(currentUserId, taskId);
    focusReplyIdRef.current = null;
    setOpenReplyId(replyTarget);
    setActionStates({});
    setExpandedReplies(new Set(replyTarget ? [replyTarget] : []));
    pendingFocusRef.current = null;
    knownReplyIdsRef.current = null;
  }, [taskId, currentUserId]);

  useEffect(() => {
    if (!projectId) return;
    void dispatch(getAllProjectMembers(projectId));
    teamMembersApiService
      .get(1, 1000, null, null, null, true)
      .then(res => {
        if (res.done) {
          setMembers((res.body.data ?? []).filter(m => !m.pending_invitation) as ITeamMember[]);
        }
      })
      .catch(e => logger.error('Failed to fetch members for edit mentions', e));
  }, [projectId, dispatch]);

  const getComments = useCallback(
    async (showLoading = true) => {
      if (!taskId) return;

      try {
        if (showLoading) {
          setLoading(true);
        }

        const res = await taskCommentsApiService.getByTaskId(taskId);
        if (res.done) {
          // Some comments can come back as multiple rows sharing the same id
          // (e.g. if a backend join fans out per-attachment). Merge by id so
          // React never sees two elements with the same key.
          const byId = new Map<string, ITaskCommentViewModel>();
          for (const row of res.body) {
            const existing = byId.get(row.id!);
            if (!existing) {
              byId.set(row.id!, { ...row, attachments: row.attachments ? [...row.attachments] : [] });
            } else if (row.attachments?.length) {
              const existingIds = new Set(existing.attachments?.map(a => a.id));
              for (const att of row.attachments) {
                if (!existingIds.has(att.id)) existing.attachments!.push(att);
              }
            }
          }

          const sortedComments = Array.from(byId.values()).sort((a, b) => {
            return dayjs(a.created_at).isBefore(dayjs(b.created_at)) ? -1 : 1;
          });

          // Process content for display but preserve task_id from response
          sortedComments.forEach(comment => {
            if (comment.content) {
              comment.raw_content = comment.content;
              // Primary: use the mentions array from backend
              let knownNames: string[] | undefined = (comment as any).mentions
                ?.map((m: any) => m.user_name || m.name)
                .filter(Boolean) as string[] | undefined;

              // Fallback: if mentions array is missing/empty, extract @names
              // directly from raw content to handle the post-edit case where
              // the backend may not return the mentions array populated
              if (!knownNames || knownNames.length === 0) {
                const extracted = Array.from(
                  comment.content.matchAll(/@(\w+)/g),
                  m => m[1]
                );
                if (extracted.length > 0) {
                  knownNames = extracted;
                }
              }

              comment.content = processContent(comment.content, knownNames);
            }
            if (!comment.task_id) {
              comment.task_id = taskId;
            }
          });

          setComments(sortedComments);

          dispatch(
            updateTaskCounts({
              taskId,
              counts: {
                // Don't count soft-deleted comments
                comments_count: sortedComments.filter(c => !c.is_deleted).length,
              },
            })
          );
        }

        setLoading(false);
      } catch (e) {
        logger.error('Error fetching comments', e);
        setLoading(false);
      }
    },
    [taskId, dispatch]
  );

  useEffect(() => {
    if (taskId) {
      getComments();
    }

    return () => {
      setComments([]);
    };
  }, [taskId, getComments]);

  const scrollIntoView = useCallback(() => {
    commentsViewRef.current?.scrollIntoView();
  }, []);

  useEffect(() => {
    const handleCommentCreate = () => {
      getComments(false);
      scrollIntoView();
    };

    const handleCommentUpdate = () => {
      getComments(false);
    };

    document.addEventListener('task-comment-create', handleCommentCreate);
    document.addEventListener('task-comment-update', handleCommentUpdate);

    return () => {
      document.removeEventListener('task-comment-create', handleCommentCreate);
      document.removeEventListener('task-comment-update', handleCommentUpdate);
    };
  }, [taskId, getComments, scrollIntoView]);

  // Real-time sync for other members viewing the same task (Inbox / Project Updates pattern)
  useEffect(() => {
    if (!socket || !taskId) return;

    const handleCommentsUpdated = (data: string | { task_id?: string }) => {
      const updatedTaskId = typeof data === 'string' ? data : data?.task_id;
      if (!updatedTaskId || updatedTaskId !== taskId) return;
      getComments(false);
    };

    socket.on(SocketEvents.TASK_COMMENTS_UPDATED.toString(), handleCommentsUpdated);

    return () => {
      socket.off(SocketEvents.TASK_COMMENTS_UPDATED.toString(), handleCommentsUpdated);
    };
  }, [socket, taskId, getComments]);

  const canEdit = (userId?: string) => {
    if (!userId) return false;
    return userId === currentUserId;
  };

  // Scroll to and highlight the target comment from a notification click.
  // Uses a polling approach so it works regardless of when comments finish rendering.
  useEffect(() => {
    if (!targetCommentId) return;
    if (loading) return;


    let attempts = 0;
    const maxAttempts = 20;
    let rafId: number;
    let timerId: ReturnType<typeof setTimeout>;

    const tryScroll = () => {
      attempts++;
      const el = document.getElementById(`comment-${targetCommentId}`);

      if (el) {
        const scrollContainer = el.closest('.ant-drawer-body') as HTMLElement | null;
        if (scrollContainer) {
          // Not el.offsetTop: for a reply it is measured from its thread, not from the drawer body.
          const top =
            el.getBoundingClientRect().top -
            scrollContainer.getBoundingClientRect().top +
            scrollContainer.scrollTop;
          const offset = top - scrollContainer.clientHeight / 2 + el.clientHeight / 2;
          scrollContainer.scrollTo({ top: offset, behavior: 'smooth' });
        } else {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        setHighlightedCommentId(targetCommentId);

        timerId = setTimeout(() => {
          setHighlightedCommentId(null);
          dispatch(setTargetCommentId(null));
        }, 2500);
        return;
      }

      if (attempts < maxAttempts) {
        timerId = setTimeout(() => {
          rafId = requestAnimationFrame(tryScroll);
        }, 100);
      } else {
        // Comment truly isn't there (deleted, or comments list came back empty) — clear silently
        dispatch(setTargetCommentId(null));
      }
    };

    timerId = setTimeout(() => {
      rafId = requestAnimationFrame(tryScroll);
    }, 300);

    return () => {
      clearTimeout(timerId);
      cancelAnimationFrame(rafId);
    };
  }, [targetCommentId, loading, dispatch]);


  // Replies that arrive in real time (from other users) expand a collapsed thread.
  useEffect(() => {
    if (loading || comments.length === 0) return;
    const replies = comments.filter(c => c.parent_comment_id && c.id);
    const known = knownReplyIdsRef.current;
    knownReplyIdsRef.current = new Set(replies.map(r => r.id as string));
    if (!known) return;
    const toExpand = replies
      .filter(r => !known.has(r.id as string))
      .map(r => r.parent_comment_id as string);
    if (toExpand.length > 0) {
      setExpandedReplies(prev => {
        const next = new Set(prev);
        toExpand.forEach(id => next.add(id));
        return next;
      });
    }
  }, [comments, loading]);

  // Deep links (#comment-<id>, notifications) must reveal collapsed replies.
  useEffect(() => {
    if (!targetCommentId || loading) return;
    const rootId = comments.find(c => c.id === targetCommentId)?.parent_comment_id;
    if (!rootId) return;
    setExpandedReplies(prev => (prev.has(rootId) ? prev : new Set(prev).add(rootId)));
  }, [targetCommentId, loading, comments]);

  // ─── Copy Comment Link ────────────────────────────────────────────────────

  const copyCommentLink = async (commentId?: string) => {
    if (!commentId) return;

    try {
      const commentLink = `${window.location.origin}/worklenz/c/${commentId}`;

      await navigator.clipboard.writeText(commentLink);
      message.success(
        t('taskInfoTab.comments.linkCopied', {
          defaultValue: 'Comment link copied',
        })
      );
    } catch (error) {
      logger.error('Error copying comment link', error);
      message.error(
        t('taskInfoTab.comments.linkCopyFailed', {
          defaultValue: 'Failed to copy link',
        })
      );
    }
  };

  // ─── Reactions ────────────────────────────────────────────────────────────

  const handleReactionClick = async (item: ITaskCommentViewModel, reactionType: ReactionType) => {
    if (!item.id || !taskId) return;

    try {
      const res = await taskCommentsApiService.updateReaction(item.id, {
        reaction_type: reactionType,
        task_id: taskId,
      });
      if (res.done) {
        getComments(false);
        document.dispatchEvent(new Event('task-comment-update'));
      }
    } catch (e) {
      logger.error('Error updating reaction', e);
    }
  };

  const hasUserReacted = (item: ITaskCommentViewModel, reactionType: ReactionType): boolean => {
    if (!teamMemberId || !item?.reactions) return false;
    return item.reactions[reactionType]?.reacted_member_ids?.includes(teamMemberId) || false;
  };

  const getExistingReactions = (item: ITaskCommentViewModel) => {
    if (!item.reactions) return [];
    return Object.entries(item.reactions)
      .filter(([_, details]) => details.count > 0)
      .map(([type, details]) => {
        const config = REACTION_CONFIGS.find(c => c.type === type);
        return {
          type: type as ReactionType,
          emoji: config?.emoji || '👍',
          count: details.count,
          members: details.reacted_members || [],
          isUserReacted: hasUserReacted(item, type as ReactionType),
        };
      });
  };

  // ─── Delete ───────────────────────────────────────────────────────────────

  const deleteComment = async (id?: string) => {
    if (!taskId || !id) return;

    try {
      const res = await taskCommentsApiService.delete(id, taskId);
      if (res.done) {
        await getComments(false);
      }
    } catch (e) {
      logger.error('Error deleting comment', e);
    }
  };

  // ─── Edit ─────────────────────────────────────────────────────────────────

  /** Opens the inline editor with the comment's HTML and preserves existing mentions. */
  const startEdit = (item: ITaskCommentViewModel) => {
    setEditingCommentId(item.id || null);
    setEditContent(item.raw_content ?? item.content ?? '');
    const rawMentions = (
      item as {
        mentions?: Array<{
          team_member_id?: string;
          user_id?: string;
          user_name?: string;
          name?: string;
        }>;
      }
    ).mentions;
    const existingMentions = (rawMentions ?? [])
      .map(m => ({
        team_member_id: m.team_member_id || m.user_id || '',
        name: m.user_name || m.name || '',
      }))
      .filter(m => m.team_member_id && m.name);
    setEditSelectedMembers(existingMentions);
    setEditingInitialMentions(
      existingMentions.map(m => ({ id: m.team_member_id, name: m.name }))
    );
  };

  const cancelEdit = () => {
    setEditingCommentId(null);
    setEditContent('');
    setEditSelectedMembers([]);
    setEditingInitialMentions([]);
  };

  /**
   * Saves changed comment HTML with mentions deduplicated by team member ID.
   * Missing IDs or blank content are ignored; unchanged content closes the editor.
   * Success refreshes comments and dispatches task-comment-update. Request errors
   * are caught and shown as messages, leaving the editor open for retry.
   */
  const saveEdit = async (item: ITaskCommentViewModel) => {
    if (isSavingEditRef.current) return;
    const resolvedTaskId = item.task_id || taskId;

    if (!item.id || !resolvedTaskId || !editContent.trim()) return;

    const originalContent = item.raw_content ?? item.content ?? '';
    if (editContent.trim() === originalContent.trim()) {
      cancelEdit();
      return;
    }

    isSavingEditRef.current = true;
    try {
      setEditLoading(true);

      // Deduplicate mentions by team_member_id
      const uniqueMentions = Array.from(
        new Map(editSelectedMembers.map(m => [m.team_member_id, m])).values()
      );

      const res = await taskCommentsApiService.update(item.id, {
        task_id: resolvedTaskId,
        content: editContent,
        mentions: uniqueMentions,
      } as ITaskComment);

      if (activeTaskIdRef.current !== resolvedTaskId) {
        return;
      }

      if (res.done) {
        setEditingCommentId(null);
        setEditContent('');
        setEditSelectedMembers([]);
        setEditingInitialMentions([]);
        getComments(false);
        document.dispatchEvent(
          new CustomEvent('task-comment-update', {
            detail: { taskId: resolvedTaskId },
          })
        );
      } else {
        message.error(
          res.message ||
            t('taskInfoTab.comments.saveCommentError', {
              defaultValue: 'Failed to save comment. Please try again.',
            })
        );
      }
    } catch (e) {
      if (activeTaskIdRef.current !== resolvedTaskId) {
        return;
      }
      logger.error('Error updating comment', e);
      message.error(
        t('taskInfoTab.comments.saveCommentError', {
          defaultValue: 'Failed to save comment. Please try again.',
        })
      );
    } finally {
      if (activeTaskIdRef.current === resolvedTaskId) {
        isSavingEditRef.current = false;
        setEditLoading(false);
      }
    }
  };

  // ─── Delete Attachment ────────────────────────────────────────────────────

  const deleteAttachment = async (attachmentId: string) => {
    if (!attachmentId || !taskId) return;

    try {
      const res = await taskCommentsApiService.deleteAttachment(attachmentId, taskId);
      if (res.done) {
        await getComments(false);
        document.dispatchEvent(
          new CustomEvent('task-comment-update', {
            detail: { taskId },
          })
        );
      }
    } catch (e) {
      logger.error('Error deleting attachment', e);
    }
  };

  // Theme-aware styles
  const authorStyle = {
    color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
    fontSize: '12px',
  };

  const dateStyle = {
    color: 'var(--wl-text-meta)',
    fontSize: '11px',
  };

  const renderTimeSeparator = (date: string) => (
    <div className="comment-time-separator">
      <span
        style={{
          backgroundColor: themeWiseColor('#fff', '#1e1e1e', themeMode),
        }}
      >
        {formatDateForSeparator(date, t)}
      </span>
    </div>
  );

  const isCurrentUser = (userId?: string) => {
    return userId === currentUserId;
  };

  const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const visibleComments = hasBusinessAccess
    ? comments
    : comments.filter(comment => {
      if (!comment.created_at) return true;
      return new Date(comment.created_at).getTime() >= ninetyDaysAgo;
    });
  const lockedCommentsCount = hasBusinessAccess ? 0 : comments.length - visibleComments.length;

  // WhatsApp-style: only the last non-deleted comment sent by the current user is editable
  const lastOwnCommentId = useMemo(() => {
    for (let i = visibleComments.length - 1; i >= 0; i--) {
      const c = visibleComments[i];
      if (c.user_id === currentUserId && !c.is_deleted) {
        return c.id;
      }
    }
    return null;
  }, [visibleComments, currentUserId]);
  const [isHistoryPopoverOpen, setIsHistoryPopoverOpen] = useState(false);


  // ─── Threads: reply / assign / resolve / reopen ──────────────────────────

  const assigneeOptions: ICommentAssigneeOption[] = useMemo(() => {
    const seen = new Set<string>();
    const list: ICommentAssigneeOption[] = [];
    const source = Array.isArray(projectMembersList) ? projectMembersList : [];
    for (const m of source) {
      const userId = (m as { user_id?: string }).user_id;
      if (!userId || !m.name || seen.has(userId)) continue;
      seen.add(userId);
      list.push({
        id: userId,
        name: m.name,
        email: (m as { email?: string }).email,
        avatar_url: (m as { avatar_url?: string }).avatar_url,
      });
    }
    return list;
  }, [projectMembersList]);

  const setActionState = useCallback((id: string, state: ICommentActionState | null) => {
    setActionStates(prev => {
      const next = { ...prev };
      if (state) next[id] = state;
      else delete next[id];
      return next;
    });
  }, []);

  /** Shows the inline action error; it clears itself after 8 s (or on the next action). */
  const showActionError = useCallback(
    (id: string, kind: CommentActionKind) => {
      setActionState(id, { error: kind });
      setTimeout(() => {
        setActionStates(prev => (prev[id]?.error === kind ? omitKey(prev, id) : prev));
      }, ACTION_ERROR_TIMEOUT_MS);
    },
    [setActionState]
  );

  const refreshAfterMutation = useCallback(async () => {
    await getComments(false);
    document.dispatchEvent(new CustomEvent('task-comment-update', { detail: { taskId } }));
  }, [getComments, taskId]);

  /** Runs a PATCH action with busy/error state; failures keep the thread unchanged and offer Retry. */
  const runThreadAction = useCallback(
    async (
      commentId: string,
      kind: CommentActionKind,
      request: () => Promise<{ done: boolean; message?: string }>
    ) => {
      const execute = async () => {
        const threadEl = commentsViewRef.current?.querySelector(`[data-thread-id="${commentId}"]`);
        const active = document.activeElement;
        if (threadEl && (active === document.body || threadEl.contains(active))) {
          pendingFocusRef.current = { threadId: commentId, kind };
        }
        setActionState(commentId, { busy: kind });
        try {
          const res = await request();
          if (activeTaskIdRef.current !== taskId) return;
          if (res.done) {
            delete retryActionsRef.current[commentId];
            // Stay busy until the new state is loaded, so the old glyph does not flash back.
            await refreshAfterMutation();
            if (activeTaskIdRef.current !== taskId) return;
            setActionState(commentId, null);
          } else {
            showActionError(commentId, kind);
          }
        } catch (e) {
          logger.error(`Error during comment ${kind}`, e);
          if (activeTaskIdRef.current !== taskId) return;
          showActionError(commentId, kind);
        }
      };
      retryActionsRef.current[commentId] = execute;
      await execute();
    },
    [taskId, setActionState, refreshAfterMutation]
  );

  // A resolve, reopen or (un)assign can move a thread between the card and bubble layouts,
  // which remounts its controls. Put focus back on the matching one unless the user moved on.
  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending || actionStates[pending.threadId]?.busy) return;
    pendingFocusRef.current = null;
    const threadEl = commentsViewRef.current?.querySelector(
      `[data-thread-id="${pending.threadId}"]`
    );
    const active = document.activeElement;
    if (!threadEl || (active !== document.body && !threadEl.contains(active))) return;
    const selector =
      pending.kind === 'assign'
        ? '[data-thread-focus="assignee"]'
        : '[data-thread-focus="check"], [data-thread-focus="resolve"]';
    threadEl.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [comments, actionStates]);

  const resolveThread = (rootId: string) =>
    runThreadAction(rootId, 'resolve', () => taskCommentsApiService.resolve(rootId));
  const reopenThread = (rootId: string) =>
    runThreadAction(rootId, 'reopen', () => taskCommentsApiService.reopen(rootId));
  const assignComment = (commentId: string, assigneeId: string | null) =>
    runThreadAction(commentId, 'assign', () => taskCommentsApiService.assign(commentId, assigneeId));

  const openReplyComposer = (rootId: string) => {
    focusReplyIdRef.current = rootId;
    setOpenReplyId(rootId);
    writeReplyTarget(currentUserId, taskId, rootId);
    setExpandedReplies(prev => new Set(prev).add(rootId));
  };

  const replyDraftKey = (rootId: string) =>
    commentDraftKey(currentUserId, taskId, `reply:${rootId}`);

  /** Forgets the open composer, unless the user has since opened another thread's. */
  const closeReplyComposer = useCallback(
    (rootId: string) => {
      if (readReplyTarget(currentUserId, taskId) === rootId) {
        writeReplyTarget(currentUserId, taskId, null);
      }
      if (activeTaskIdRef.current === taskId) {
        setOpenReplyId(current => (current === rootId ? null : current));
      }
    },
    [currentUserId, taskId]
  );

  const submitReply = useCallback(
    async (rootId: string, draft: ICommentDraft): Promise<boolean> => {
      if (!taskId) return false;
      const uniqueMentions = Array.from(
        new Map(draft.mentions.map(m => [m.team_member_id, m])).values()
      );
      const res = await taskCommentsApiService.create({
        task_id: taskId,
        parent_comment_id: rootId,
        content: draft.html || '',
        mentions: uniqueMentions,
        attachments: draft.attachments,
      });
      if (!res.done) return false;
      clearCommentDraft(commentDraftKey(currentUserId, taskId, `reply:${rootId}`));
      closeReplyComposer(rootId);
      if (activeTaskIdRef.current !== taskId) return true;
      setExpandedReplies(prev => new Set(prev).add(rootId));
      await refreshAfterMutation();
      return true;
    },
    [taskId, currentUserId, closeReplyComposer, refreshAfterMutation]
  );

  const canMutateThreads = !isGuest;

  const getHighlightStyle = (id?: string): React.CSSProperties =>
    highlightedCommentId === id
      ? {
        borderRadius: 6,
        transition: 'background-color 0.4s ease',
        backgroundColor:
          themeMode === 'dark' ? 'rgba(24, 144, 255, 0.18)' : 'rgba(24, 144, 255, 0.12)',
        outline:
          themeMode === 'dark'
            ? '1.5px solid rgba(24, 144, 255, 0.45)'
            : '1.5px solid rgba(24, 144, 255, 0.35)',
      }
      : { transition: 'background-color 0.4s ease', outline: '1.5px solid transparent' };

  const renderEditedMark = (item: ITaskCommentViewModel) =>
    item.is_edited && (
      <span style={{ marginLeft: 6, fontSize: '10px', fontStyle: 'italic' }}>
        {t('taskInfoTab.comments.edited', { defaultValue: '(edited)' })}
      </span>
    );

  /** Floating reactions / copy link / edit / delete bar; hidden while editing and once deleted. */
  const renderHoverBar = (item: ITaskCommentViewModel) => {
    if (editingCommentId === item.id || item.is_deleted === true) return null;
    const isUserComment = isCurrentUser(item.user_id);
    const isConfirmingDelete = confirmingDeleteId !== null && confirmingDeleteId === item.id;

    return (
      <div
        className={`comment-hover-bar theme-${themeMode}${isConfirmingDelete ? ' is-pinned' : ''}`}
        // A mouse click must not leave focus in the bar, or :focus-within would hold it open.
        onMouseDown={event => event.preventDefault()}
      >
        {/* Quick emoji reactions */}
        <div className="quick-reactions">
          {REACTION_CONFIGS.slice(0, 6).map(config => (
            <Tooltip
              key={config.type}
              title={t(`reactions.${config.type}`, {
                defaultValue: config.label,
              })}
            >
              <span
                className={`quick-emoji${hasUserReacted(item, config.type) ? ' reacted-emoji' : ''}`}
                onClick={() => handleReactionClick(item, config.type)}
              >
                {config.emoji}
              </span>
            </Tooltip>
          ))}
        </div>

        {/* Copy Link Button */}
        <div className={`hover-divider theme-${themeMode}`} />
        <Tooltip
          title={t('taskInfoTab.comments.copyLink', {
            defaultValue: 'Copy Link',
          })}
        >
          <Button
            type="text"
            size="small"
            icon={<LinkOutlined />}
            className="hover-action-btn comment-copy-link-btn"
            aria-label={t('taskInfoTab.comments.copyLink', {
              defaultValue: 'Copy Link',
            })}
            onClick={() => copyCommentLink(item.id)}
          />
        </Tooltip>

        {/* Edit + Delete (own comments only) */}
        {isUserComment && (
          <>
            <div className={`hover-divider theme-${themeMode}`} />
            {/* WhatsApp-style: edit only available on the last own comment */}
            {item.id === lastOwnCommentId && (
              <Tooltip
                title={t('taskInfoTab.comments.edit', {
                  defaultValue: 'Edit',
                })}
              >
                <Button
                  type="text"
                  size="small"
                  icon={<EditOutlined />}
                  className="hover-action-btn"
                  onClick={() => startEdit(item)}
                />
              </Tooltip>
            )}
            <Popconfirm
              title={t('taskInfoTab.comments.confirmDeleteComment', {
                defaultValue: 'Delete this comment?',
              })}
              onConfirm={() => deleteComment(item.id)}
              onOpenChange={open => setConfirmingDeleteId(open ? (item.id ?? null) : null)}
              okText={t('common.yes', { defaultValue: 'Yes' })}
              cancelText={t('common.no', { defaultValue: 'No' })}
              placement="topRight"
            >
              <Tooltip
                title={t('taskInfoTab.comments.delete', {
                  defaultValue: 'Delete',
                })}
                // The tooltip would cover the confirmation buttons.
                open={isConfirmingDelete ? false : undefined}
              >
                <Button
                  type="text"
                  size="small"
                  icon={<DeleteOutlined />}
                  className="hover-action-btn"
                  danger
                />
              </Tooltip>
            </Popconfirm>
          </>
        )}
      </div>
    );
  };

  const renderBody = (item: ITaskCommentViewModel) => {
    const existingReactions = getExistingReactions(item);
    const isEditing = editingCommentId === item.id;
    const isDeleted = item.is_deleted === true;

    return (
      <div className={`comment-content-${themeMode}`}>
        {isDeleted ? (
          <p
            style={{
              fontStyle: 'italic',
              color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
              margin: 0,
            }}
          >
            {t('taskInfoTab.comments.messageDeleted', {
              defaultValue: 'This message was deleted',
            })}
          </p>
        ) : isEditing ? (
          <div className="comment-edit-container">
            <div className="comment-edit-input">
              <RichCommentEditor
                value={editContent}
                controlled
                onChange={({ html, mentions }: RichCommentChange) => {
                  setEditContent(html);
                  setEditSelectedMembers(
                    mentions.map(m => ({
                      team_member_id: m.id,
                      name: m.name,
                    }))
                  );
                }}
                onSubmit={() => saveEdit(item)}
                mentionOptions={editMentionMemberOptions}
                disabled={editLoading}
                themeMode={themeMode}
                autoFocus
                placeholder={t('taskInfoTab.comments.addCommentPlaceholder', {
                  defaultValue: 'Add a comment...',
                })}
                minHeight={90}
                maxHeight={200}
              />
            </div>

            <div className="comment-edit-actions">
              <Typography.Text
                type="secondary"
                style={{ fontSize: 11, marginRight: 'auto' }}
              >
                {t('taskInfoTab.comments.pressCmdEnterToSubmit', {
                  defaultValue: 'Press Ctrl+Enter (or Cmd+Enter) to submit',
                })}
              </Typography.Text>

              <Button
                size="small"
                disabled={editLoading}
                onClick={cancelEdit}
              >
                {t('taskInfoTab.comments.cancel', {
                  defaultValue: 'Cancel',
                })}
              </Button>

              <Button
                size="small"
                type="primary"
                loading={editLoading}
                onClick={() => saveEdit(item)}
              >
                {t('taskInfoTab.comments.save', {
                  defaultValue: 'Save',
                })}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="rich-comment-rendered" style={renderedCssVars} dangerouslySetInnerHTML={{ __html: sanitizeCommentContent(item.content || '') }} />
            {item.attachments && item.attachments.length > 0 && (
              <div className="ant-upload-list ant-upload-list-picture-card">
                <AttachmentsGrid
                  attachments={item.attachments}
                  t={t}
                  loadingTask={false}
                  uploading={false}
                  handleFilesSelected={() => { }}
                  isCommentAttachment={true}
                  isGuest={isGuest}
                />
              </div>
            )}
          </>
        )}

        {/* ── Existing reaction badges ─────────────────── */}
        {existingReactions.length > 0 && !isEditing && !isDeleted && (
          <div className="reaction-badges-row">
            {existingReactions.map(reaction => (
              <Tooltip
                key={reaction.type}
                // Click-through: it opens towards the hover bar, and the pointer must stay on the comment.
                styles={{ root: { pointerEvents: 'none' } }}
                title={
                  reaction.members.length > 0 ? (
                    <div>
                      {reaction.members.map((member, i) => (
                        <div key={i}>{member}</div>
                      ))}
                    </div>
                  ) : null
                }
              >
                <span
                  className={`reaction ${reaction.isUserReacted ? 'reacted' : ''} theme-${themeMode}`}
                  onClick={() => handleReactionClick(item, reaction.type)}
                >
                  {reaction.emoji} {reaction.count}
                </span>
              </Tooltip>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderComment = (item: ITaskCommentViewModel, opts: { isReply?: boolean } = {}) => {
    const { isReply = false } = opts;
    const isUserComment = isCurrentUser(item.user_id);
    const isEditing = editingCommentId === item.id;

    return (
      <div key={item.id} id={`comment-${item.id}`} style={getHighlightStyle(item.id)}>
        <Comment
          key={item.id}
          author={<span style={authorStyle}>{item.member_name}</span>}
          datetime={
            <span style={dateStyle}>
              {fromNow(item.created_at || '')}
              {renderEditedMark(item)}
            </span>
          }
          avatar={<SingleAvatar name={item.member_name} avatarUrl={item.avatar_url} />}
          content={
            <div className="comment-wrapper">
              {renderHoverBar(item)}
              {renderBody(item)}
            </div>
          }
          className={`${isUserComment ? 'current-user-comment' : ''} ${isEditing ? 'is-editing-comment' : ''} ${isReply ? 'comment-reply' : ''} theme-${themeMode}`}
        />
      </div>
    );
  };

  /** Flat, left-aligned comment used inside a thread card. */
  const renderCardComment = (
    item: ITaskCommentViewModel,
    opts: {
      isReply?: boolean;
      check?: React.ReactNode;
      assignee?: React.ReactNode;
      status?: React.ReactNode;
    } = {}
  ) => {
    const { isReply = false, check, assignee, status } = opts;

    return (
      <div
        key={item.id}
        id={`comment-${item.id}`}
        className={`comment-card-item${isReply ? ' comment-reply' : ''}`}
        style={getHighlightStyle(item.id)}
        onMouseLeave={event => keepCardBarReachable(event.currentTarget, event)}
      >
        <div className="comment-wrapper">
          <div className="comment-card-header">
            {check}
            <SingleAvatar
              name={item.member_name}
              avatarUrl={item.avatar_url}
              size={24}
              fontSize={12}
              marginRight={0}
            />
            <span className="comment-card-author">{item.member_name}</span>
            <span className="comment-card-time">
              {fromNow(item.created_at || '')}
              {renderEditedMark(item)}
            </span>
            {assignee && <span className="comment-card-assignee">{assignee}</span>}
          </div>
          {status}
          {renderHoverBar(item)}
          <div className="comment-card-body">{renderBody(item)}</div>
        </div>
      </div>
    );
  };

  const isReplyComposerOpen = (thread: ICommentThread) =>
    openReplyId === thread.threadId && canMutateThreads && !thread.isResolved && !thread.isOrphan;

  const renderReplyComposer = (thread: ICommentThread) => {
    const rootId = thread.threadId;
    if (!taskId || !isReplyComposerOpen(thread)) return null;

    return (
      <ReplyComposer
        t={t}
        taskId={taskId}
        projectId={projectId ?? undefined}
        parentName={thread.root?.member_name}
        key={replyDraftKey(rootId)}
        draftKey={replyDraftKey(rootId)}
        autoFocus={focusReplyIdRef.current === rootId}
        mentionOptions={mentionMemberOptions}
        themeMode={themeMode}
        canAttachLargeFiles={hasBusinessAccess}
        onSubmit={draft => submitReply(rootId, draft)}
        onClose={() => {
          clearCommentDraft(replyDraftKey(rootId));
          closeReplyComposer(rootId);
        }}
      />
    );
  };

  /** Reply list; bubble threads also keep the reply composer inside it. */
  const renderReplies = (thread: ICommentThread, isCard: boolean) => {
    const rootId = thread.threadId;
    const replies = thread.replies;
    const hasMoreThanLimit = replies.length > 3;
    const isExpanded = expandedReplies.has(rootId);
    const hiddenCount = hasMoreThanLimit && !isExpanded ? replies.length - 2 : 0;
    const shown = hiddenCount > 0 ? replies.slice(-2) : replies;
    const hasComposer = !isCard && isReplyComposerOpen(thread);

    if (replies.length === 0 && !hasComposer) return null;

    return (
      <div
        className={`comment-replies${isCard ? ' is-card' : ''}`}
        data-testid="comment-replies"
      >
        {hiddenCount > 0 && (
          <Button
            type="link"
            size="small"
            className="comment-show-earlier"
            icon={<DownOutlined style={{ fontSize: 10 }} />}
            onClick={() => setExpandedReplies(prev => new Set(prev).add(rootId))}
          >
            {t('taskInfoTab.comments.showEarlierReplies', {
              count: hiddenCount,
              defaultValue: 'Show {{count}} earlier replies',
            })}
          </Button>
        )}
        {replies.length > 0 && (
          <ul
            className="comment-replies-list"
            aria-label={t('taskInfoTab.comments.replyCount', {
              count: replies.length,
              defaultValue: '{{count}} replies',
            })}
          >
            {shown.map(reply => (
              <li key={reply.id}>
                {isCard
                  ? renderCardComment(reply, { isReply: true })
                  : renderComment(reply, { isReply: true })}
              </li>
            ))}
          </ul>
        )}
        {hasComposer && renderReplyComposer(thread)}
      </div>
    );
  };

  /** Assigned and resolved threads: a card with the resolve checkmark in its top-left corner. */
  const renderThreadCard = (thread: ICommentThread, root: ITaskCommentViewModel) => {
    const rootId = thread.threadId;
    const isResolved = thread.isResolved;
    const state = actionStates[rootId];
    const hasCheck = canMutateThreads || isResolved;
    const retry = () => retryActionsRef.current[rootId]?.();

    let assignee: React.ReactNode = null;
    if (root.assignee && canMutateThreads && !isResolved) {
      assignee = (
        <AssigneePicker
          options={assigneeOptions}
          selectedId={root.assignee.id}
          currentUserId={currentUserId}
          t={t}
          onSelect={id => assignComment(rootId, id)}
          disabled={Boolean(state?.busy)}
        >
          <AssigneeChip
            assignee={root.assignee}
            t={t}
            isMe={root.assignee.id === currentUserId}
            onOpen={() => undefined}
            onClear={() => assignComment(rootId, null)}
            tooltipBelow
          />
        </AssigneePicker>
      );
    } else if (root.assignee) {
      assignee = <AssigneeChip assignee={root.assignee} t={t} readOnly tooltipBelow />;
    }

    return (
      <div
        className={`comment-card${isResolved ? ' is-resolved' : ''}${hasCheck ? ' has-check' : ''}`}
        data-testid="comment-card"
      >
        {renderCardComment(root, {
          check: hasCheck && (
            <ResolveCheck
              t={t}
              isResolved={isResolved}
              busy={state?.busy}
              onToggle={
                canMutateThreads
                  ? () => (isResolved ? reopenThread(rootId) : resolveThread(rootId))
                  : undefined
              }
            />
          ),
          assignee,
          status: (
            <>
              <div className="comment-card-feedback">
                <ThreadActionFeedback t={t} actionState={state} onRetry={retry} />
              </div>
              {isResolved && (
                <div className="comment-resolved-line">
                  {t('taskInfoTab.comments.resolvedByAt', {
                    name: root.resolved_by?.name ?? '',
                    time: fromNow(root.resolved_at || ''),
                    defaultValue: 'Resolved by {{name}} · {{time}}',
                  })}
                </div>
              )}
            </>
          ),
        })}

        {renderReplies(thread, true)}

        {canMutateThreads && (
          <ThreadCardFooter
            t={t}
            isResolved={isResolved}
            actionState={state}
            onReply={() => openReplyComposer(rootId)}
            onReopen={() => reopenThread(rootId)}
          />
        )}
        {renderReplyComposer(thread)}
      </div>
    );
  };

  const renderThread = (thread: ICommentThread, separatorDate?: string) => {
    const { root } = thread;
    const rootId = thread.threadId;
    const authorName = root?.member_name ?? thread.replies[0]?.member_name ?? '';
    const isResolved = thread.isResolved && Boolean(root);
    const rootDeleted = root?.is_deleted === true;
    const isCard = Boolean(root) && (isResolved || Boolean(root?.assignee && !rootDeleted));

    return (
      <div
        key={thread.threadId}
        role="group"
        aria-label={t('taskInfoTab.comments.threadBy', {
          name: authorName,
          defaultValue: 'Thread by {{name}}',
        })}
        className={`comment-thread${isResolved ? ' is-resolved' : ''}`}
        data-testid="comment-thread"
        data-thread-id={rootId}
      >
        {separatorDate && renderTimeSeparator(separatorDate)}

        {root && isCard ? (
          renderThreadCard(thread, root)
        ) : (
          <>
            {root ? renderComment(root) : <OrphanPlaceholder t={t} />}

            {root && !rootDeleted && canMutateThreads && (
              <ThreadActionRow
                t={t}
                isOwn={isCurrentUser(root.user_id)}
                actionState={actionStates[rootId]}
                pickerOptions={assigneeOptions}
                currentUserId={currentUserId}
                onReply={() => openReplyComposer(rootId)}
                onResolve={() => resolveThread(rootId)}
                onAssign={id => assignComment(rootId, id)}
                onRetry={() => retryActionsRef.current[rootId]?.()}
              />
            )}

            {renderReplies(thread, false)}
          </>
        )}
      </div>
    );
  };

  // Published as design tokens on :root via a <style> element (not a style attribute or a component
  // selector), so the resolved Ant Design colours are treated as token definitions rather than
  // colour literals in component styles. The values only depend on the active theme.
  const threadCssText = useMemo(() => {
    const vars: Record<string, string> = {
      '--tc-border': 'color-mix(in srgb, var(--tc-text) 18%, transparent)',
      '--tc-border-secondary': token.colorBorderSecondary,
      '--tc-text': token.colorText,
      '--tc-text-secondary': token.colorTextSecondary,
      '--tc-text-tertiary': token.colorTextTertiary,
      '--tc-fill': token.colorFillTertiary,
      '--tc-fill-hover': token.colorFillSecondary,
      '--tc-primary': token.colorPrimary,
    };
    const body = Object.entries(vars)
      .map(([k, v]) => `${k}:${v};`)
      .join('');
    return `:root{${body}}`;
  }, [token]);
  const threads = useMemo(() => buildCommentThreads(visibleComments), [visibleComments]);

  return (
    <div
      className={`task-view-comments theme-${themeMode}`}
      ref={commentsViewRef}
    >
      <style>{threadCssText}</style>
      <Skeleton loading={loading}>
        {visibleComments.length > 0 ? (
          <>
            {lockedCommentsCount > 0 && (
              <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between' }}>
                <p style={{ margin: 0, fontSize: 12, color: '#8c8c8c' }}>
                  {t('taskInfoTab.comments.historyLockedBoundary', {
                    defaultValue: 'Comment history is limited to the last 90 days on this plan',
                  })}
                </p>
                <Popover
                  trigger="click"
                  open={isHistoryPopoverOpen}
                  onOpenChange={open => {
                    setIsHistoryPopoverOpen(open);
                    if (isAppSumoUser) {
                      trackAppSumoEvent(
                        open ? AppSumoUpsellEvents.UPGRADE_PROMPT_SHOWN : AppSumoUpsellEvents.UPGRADE_PROMPT_DISMISSED,
                        { feature: 'comment_history' }
                      );
                    }
                  }}
                  title={t('taskInfoTab.comments.historyLockedTitle', {
                    defaultValue: 'Comment History Locked',
                  })}
                  content={
                    <div style={{ maxWidth: 280, display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <span>
                        {t('taskInfoTab.comments.historyLockedBody', {
                          defaultValue:
                            'Comments beyond 90 days are available on the Business plan.',
                        })}
                      </span>
                      <Button
                        type="primary"
                        onClick={() => {
                          setIsHistoryPopoverOpen(false);
                          if (isAppSumoUser) {
                            trackAppSumoEvent(AppSumoUpsellEvents.LOCKED_HISTORY_VIEW_CLICKED, { feature: 'comment_history' });
                            trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_NOW_CLICKED, { feature: 'comment_history' });
                          }
                          dispatch(toggleUpgradeModal());
                        }}
                      >
                        {t('upgradeNow', { defaultValue: 'Upgrade Now' })}
                      </Button>
                    </div>
                  }
                >
                  <Button size="small">
                    {t('taskInfoTab.comments.viewFullComments', {
                      defaultValue: 'View comment history',
                    })}
                  </Button>
                </Popover>
              </div>
            )}
            {threads.map((thread, index) => {
              const first = thread.root ?? thread.replies[0];
              const prev = index > 0 ? threads[index - 1] : null;
              const prevFirst = prev ? (prev.root ?? prev.replies[0]) : null;
              const needsSeparator =
                index === 0 || isDifferentDay(first?.created_at || '', prevFirst?.created_at || '');
              return renderThread(thread, needsSeparator ? first?.created_at || '' : undefined);
            })}
          </>
        ) : (
          <div className="empty-comments">
            <p
              style={{
                textAlign: 'center',
                color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
                padding: '16px 0',
              }}
            >
              {t('taskInfoTab.comments.noComments')}
            </p>
          </div>
        )}
      </Skeleton>
    </div>
  );
};

export default TaskComments;
