import { Button, Flex, Typography, message, Tooltip } from '@/shared/antd-imports';
import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import { CloseOutlined, PaperClipOutlined } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { getAllProjectMembers } from '@/features/projects/singleProject/members/projectMembersSlice';
import { colors } from '@/styles/colors';
import { themeWiseColor } from '@/utils/themeWiseColor';
import { ITaskCommentsCreateRequest } from '@/types/tasks/task-comments.types';
import { ITaskAttachment } from '@/types/tasks/task-attachment-view-model';
import logger from '@/utils/errorLogger';
import taskCommentsApiService from '@/api/tasks/task-comments.api.service';
import { teamMembersApiService } from '@/api/team-members/teamMembers.api.service';
import { ITeamMember } from '@/types/teamMembers/teamMember.types';
import { fromNow, formatDate } from '@/utils/dateUtils';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { useAuthService } from '@/hooks/useAuth';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import {
  RichCommentEditor,
  RichCommentChange,
  MentionMemberOption,
  RichCommentEditorHandle,
} from '@/components/common/rich-comment-editor';
import { QUOTE_EVENT, QuoteEventDetail } from './quote/quote-utils';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { AppSumoUpsellEvents } from '@/types/mixpanel-events.types';
import {
  AssigneeChip,
  AssigneePicker,
  ICommentAssigneeOption,
} from './comments/comment-thread-parts';
import {
  clearCommentDraft,
  commentDraftKey,
  getCommentDraft,
  isCommentSending,
  setCommentSending,
  updateCommentDraft,
  useCommentDraft,
  useCommentSending,
} from './comments/comment-drafts';
import { releaseComposerFocus } from '@/features/task-drawer/task-drawer.slice';
import './info-tab-footer.css';

/**
 * Converts a browser File object to a base64 Data URL string.
 *
 * @param file - The file to read
 * @returns Promise resolving to base64 data string
 */
const getBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = error => reject(error);
  });
};

/**
 * Formats a raw byte count into a human-readable file size string (Bytes, KB, MB, GB).
 *
 * @param bytes - Size in bytes
 * @returns Formatted size string
 */
const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

const COMMENT_ATTACHMENT_SIZE_LIMIT_BYTES = 25 * 1024 * 1024;
const MAX_COMMENT_LENGTH = 5000;

/**
 * Footer component for the task drawer's info tab, hosting the rich comment composer,
 * mentions, file attachment handling, and quick submit actions.
 *
 * @returns The rendered footer element
 */
const InfoTabFooter = () => {
  const { t, i18n } = useTranslation('task-drawer/task-drawer');
  const MAXIMUM_FILE_COUNT = 5;

  // The draft whose composer the user expanded; a draft keeps it expanded by itself.
  const [openedKey, setOpenedKey] = useState<string | null>(null);

  const { taskFormViewModel, selectedTaskId, commentThread } = useAppSelector(
    state => state.taskDrawerReducer
  );
  // With a thread open this is the reply composer of that thread, with its own draft.
  const threadRootId = commentThread?.rootId ?? null;
  const focusComposer = Boolean(commentThread?.focusComposer);
  const { projectId, project } = useAppSelector(state => state.projectReducer);
  const isGuest = project?.is_guest === true;
  const isAssigneeScopeReadonly = !!taskFormViewModel?.task?.assignee_scope_readonly;
  // Guests and read-only (assignee-scope) users get none of the comment assignment controls.
  const canAssignComments = !isGuest && !isAssigneeScopeReadonly;
  const dispatch = useAppDispatch();
  const currentSession = useAuthService().getCurrentSession();
  const hasBusinessAccess = hasBusinessFeatureAccess(currentSession);
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '')
    .toLowerCase()
    .includes('appsumo');

  const [members, setMembers] = useState<ITeamMember[]>([]);
  const [membersLoading, setMembersLoading] = useState<boolean>(false);

  const draftKey = commentDraftKey(
    currentSession?.id,
    selectedTaskId,
    threadRootId ? `reply:${threadRootId}` : 'main'
  );
  const {
    html: commentValue,
    text: commentText,
    mentions: selectedMembers,
    assignee: draftAssignee,
    attachments: selectedFiles,
  } = useCommentDraft(draftKey);
  const sending = useCommentSending(draftKey);
  const [readingFiles, setReadingFiles] = useState<boolean>(false);
  const uploading = readingFiles || sending;
  const characterLength = commentText.trim().length;
  const hasDraft = Boolean(commentValue || draftAssignee || selectedFiles.length);
  const isCommentBoxExpand =
    hasDraft || focusComposer || (!!selectedTaskId && openedKey === draftKey);
  const expandComposer = () => setOpenedKey(draftKey);
  const collapseComposer = (key: string) => {
    setOpenedKey(current => (current === key ? null : current));
    // Not a write of the thread seen here: a send can finish after the user has left it.
    if (threadRootId) dispatch(releaseComposerFocus(threadRootId));
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<RichCommentEditorHandle>(null);
  // Index of the removed chip: focus moves to its successor, or to the paperclip.
  const removedChipRef = useRef<number | null>(null);

  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const projectMembersList = useAppSelector(
    state => state.projectMemberReducer?.currentMembersList
  );

  const createdFromNow = useMemo(() => {
    const createdAt = taskFormViewModel?.task?.created_at;
    if (!createdAt) return '';
    try {
      return fromNow(createdAt, i18n.language);
    } catch (error) {
      console.error('Error formatting created_at:', error, createdAt);
      return '';
    }
  }, [taskFormViewModel?.task?.created_at, i18n.language]);

  const updatedFromNow = useMemo(() => {
    const updatedAt = taskFormViewModel?.task?.updated_at;
    if (!updatedAt) return '';
    try {
      return fromNow(updatedAt, i18n.language);
    } catch (error) {
      console.error('Error formatting updated_at:', error, updatedAt);
      return '';
    }
  }, [taskFormViewModel?.task?.updated_at, i18n.language]);

  const createdTooltip = useMemo(() => {
    const createdAt = taskFormViewModel?.task?.created_at;
    if (!createdAt) return undefined;
    try {
      return formatDate(createdAt, 'LLL', i18n.language);
    } catch {
      return undefined;
    }
  }, [taskFormViewModel?.task?.created_at, i18n.language]);

  const updatedTooltip = useMemo(() => {
    const updatedAt = taskFormViewModel?.task?.updated_at;
    if (!updatedAt) return undefined;
    try {
      return formatDate(updatedAt, 'LLL', i18n.language);
    } catch {
      return undefined;
    }
  }, [taskFormViewModel?.task?.updated_at, i18n.language]);

  const handleCancel = () => {
    clearCommentDraft(draftKey);
    collapseComposer(draftKey);
  };

  const isCommentValid = useCallback(() => {
    return characterLength > 0 || selectedFiles.length > 0;
  }, [characterLength, selectedFiles.length]);

  const getMembers = useCallback(async () => {
    if (!projectId) return;
    try {
      setMembersLoading(true);
      const res = await teamMembersApiService.get(1, 1000, null, null, null, true);

      if (res.done) {
        setMembers(res.body.data?.filter(t => !t.pending_invitation) as ITeamMember[]);
      }
    } catch (error) {
      console.error('Failed to fetch members:', error);
    } finally {
      setMembersLoading(false);
    }
  }, [projectId]);

  const mentionMemberOptions: MentionMemberOption[] = useMemo(() => {
    const seen = new Set<string>();
    const merged: MentionMemberOption[] = [];

    for (const member of members ?? []) {
      const id = (member as { team_member_id?: string }).team_member_id || member.id;
      if (!id || !member.name || seen.has(id)) continue;
      seen.add(id);
      merged.push({
        id,
        name: member.name,
        avatar_url: (member as { avatar_url?: string }).avatar_url,
      });
    }

    const projectMembers = Array.isArray(projectMembersList) ? projectMembersList : [];
    for (const member of projectMembers) {
      const id =
        (member as { team_member_id?: string }).team_member_id || (member as { id?: string }).id;
      const name = member.name;
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      merged.push({
        id,
        name,
        avatar_url: (member as { avatar_url?: string }).avatar_url,
      });
    }

    for (const selected of selectedMembers) {
      if (!selected.team_member_id || !selected.name || seen.has(selected.team_member_id)) continue;
      seen.add(selected.team_member_id);
      merged.push({
        id: selected.team_member_id,
        name: selected.name,
      });
    }

    return merged;
  }, [members, projectMembersList, selectedMembers]);

  // Assignee candidates: project members; the API takes a users.id (not a team_member id).
  const assigneeOptions: ICommentAssigneeOption[] = useMemo(() => {
    const seen = new Set<string>();
    const list: ICommentAssigneeOption[] = [];
    for (const member of Array.isArray(projectMembersList) ? projectMembersList : []) {
      const userId = (member as { user_id?: string }).user_id;
      if (!userId || !member.name || seen.has(userId)) continue;
      seen.add(userId);
      list.push({
        id: userId,
        name: member.name,
        email: (member as { email?: string }).email,
        avatar_url: (member as { avatar_url?: string }).avatar_url,
      });
    }
    return list;
  }, [projectMembersList]);
  // The chip and the request both use this value. With no member list (offline, failed request) the
  // drafted assignee stands; a loaded list without them means they have left the project.
  const selectedAssignee =
    assigneeOptions.length === 0
      ? draftAssignee
      : (assigneeOptions.find(o => o.id === draftAssignee?.id) ?? null);

  const selectAssignee = (id: string | null) => {
    const option = assigneeOptions.find(o => o.id === id);
    updateCommentDraft(draftKey, {
      assignee: option ? { id: option.id, name: option.name, avatar_url: option.avatar_url } : null,
    });
  };

  /** Stores comment HTML and mentions, using plain-text length to enable submission. */
  const handleCommentChange = useCallback(
    ({ html, text, mentions }: RichCommentChange) => {
      updateCommentDraft(draftKey, {
        html,
        text,
        mentions: mentions.map(m => ({ team_member_id: m.id, name: m.name })),
      });
    },
    [draftKey]
  );

  const sendErrorText = () =>
    threadRootId
      ? t('taskInfoTab.comments.replyFailed', {
          defaultValue: 'Failed to send reply. Try again.',
        })
      : t('taskInfoTab.comments.saveCommentError', {
          defaultValue: 'Failed to save comment. Please try again.',
        });

  const handleSubmit = useCallback(async () => {
    // Synchronous guard: rapid Enter presses must not submit twice.
    if (isCommentSending(draftKey)) return;
    if (!selectedTaskId || !projectId) return;

    if (!isCommentValid()) {
      message.error(
        t('taskInfoTab.comments.addCommentError', {
          defaultValue: 'Please add a comment or attachment',
        })
      );
      return;
    }

    if (commentValue.length > MAX_COMMENT_LENGTH) {
      message.error(
        t('taskInfoTab.comments.commentTooLong', {
          max: MAX_COMMENT_LENGTH,
          defaultValue: `Comment is too long. Please shorten it below ${MAX_COMMENT_LENGTH} characters.`,
        })
      );
      return;
    }

    try {
      const hasOversizedAttachment = selectedFiles.some(
        file => Number(file.size || 0) > COMMENT_ATTACHMENT_SIZE_LIMIT_BYTES
      );

      if (!hasBusinessAccess && hasOversizedAttachment) {
        message.warning(
          t('taskInfoTab.comments.fileTooLargeToSend', {
            defaultValue:
              'Files over 25MB in comments require the Business plan. Remove this file or upgrade to continue.',
          })
        );
        if (isAppSumoUser) {
          trackAppSumoEvent(AppSumoUpsellEvents.COMMENT_ATTACHMENT_REPLACED, {
            feature: 'comment_attachments',
          });
          trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_PROMPT_SHOWN, {
            feature: 'comment_attachments',
          });
        }
        dispatch(toggleUpgradeModal());
        return;
      }

      setCommentSending(draftKey, true);
      const body: ITaskCommentsCreateRequest = {
        task_id: selectedTaskId,
        content: commentValue || '',
        mentions: Array.from(new Set(selectedMembers.map(member => JSON.stringify(member)))).map(
          str => JSON.parse(str)
        ),
        attachments: selectedFiles,
        // Replies cannot carry an assignee.
        ...(threadRootId
          ? { parent_comment_id: threadRootId }
          : selectedAssignee && canAssignComments
            ? { assignee_id: selectedAssignee.id }
            : {}),
      };

      // The composer reports failures itself, so the global toast would be a second one.
      const res = await taskCommentsApiService.create(body, { silent: true });
      if (res.done) {
        clearCommentDraft(draftKey);
        collapseComposer(draftKey);

        document.dispatchEvent(
          new CustomEvent('task-comment-create', {
            detail: { taskId: selectedTaskId, parentCommentId: threadRootId },
          })
        );
      } else {
        message.error(res.message || sendErrorText());
      }
    } catch (error) {
      logger.error('Failed to create comment:', error);
      const serverMessage = axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message
        : undefined;
      message.error(serverMessage || sendErrorText());
    } finally {
      setCommentSending(draftKey, false);
    }
  }, [
    draftKey,
    selectedAssignee,
    commentValue,
    selectedMembers,
    canAssignComments,
    selectedFiles,
    selectedTaskId,
    projectId,
    isCommentValid,
    dispatch,
    t,
    hasBusinessAccess,
  ]);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (!event.target.files || !event.target.files.length || !selectedTaskId || !projectId) return;

    const files = Array.from(event.target.files);

    if (selectedFiles.length + files.length > MAXIMUM_FILE_COUNT) {
      message.error(
        t('taskInfoTab.comments.maxFilesError', {
          count: MAXIMUM_FILE_COUNT,
          defaultValue: 'You can only upload a maximum of {{count}} files',
        })
      );
      return;
    }

    try {
      setReadingFiles(true);

      const newFiles: ITaskAttachment[] = [];

      for (const file of files) {
        const base64Data = await getBase64(file);
        const attachment: ITaskAttachment = {
          file: base64Data,
          file_name: file.name,
          project_id: projectId,
          task_id: selectedTaskId,
          size: file.size,
        };
        newFiles.push(attachment);
      }

      // The key captured above keeps the files with their task if the drawer moved on meanwhile.
      updateCommentDraft(draftKey, {
        attachments: [...getCommentDraft(draftKey).attachments, ...newFiles],
      });
    } catch (error) {
      console.error('Failed to process files:', error);
      message.error(
        t('taskInfoTab.comments.processFilesError', {
          defaultValue: 'Failed to process files',
        })
      );
    } finally {
      setReadingFiles(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const removeFile = (index: number) => {
    removedChipRef.current = index;
    updateCommentDraft(draftKey, {
      attachments: selectedFiles.filter((_, i) => i !== index),
    });
  };

  useEffect(() => {
    const removed = removedChipRef.current;
    if (removed === null) return;
    removedChipRef.current = null;
    const buttons = composerRef.current?.querySelectorAll<HTMLElement>('.composer-file-remove');
    const next = buttons?.length
      ? buttons[Math.min(removed, buttons.length - 1)]
      : composerRef.current?.querySelector<HTMLElement>('[data-rce-attach]');
    next?.focus();
  }, [selectedFiles]);

  const openFilePicker = () => {
    expandComposer();
    fileInputRef.current?.click();
  };

  const isAtFileLimit = selectedFiles.length >= MAXIMUM_FILE_COUNT;
  const attachLabel = t('taskInfoTab.comments.attachFiles', { defaultValue: 'Attach files' });

  const fileChips =
    selectedFiles.length > 0 ? (
      <ul className="composer-files" aria-label={attachLabel}>
        {selectedFiles.map((file, index) => (
          <li key={`${file.file_name}-${index}`} className="composer-file-chip" data-rce-chip>
            <PaperClipOutlined />
            <span className="composer-file-name" title={file.file_name}>
              {file.file_name}
            </span>
            <span className="composer-file-size">{formatFileSize(file.size)}</span>
            <button
              type="button"
              className="composer-file-remove"
              aria-label={t('taskInfoTab.comments.removeFile', {
                name: file.file_name,
                defaultValue: 'Remove {{name}}',
              })}
              disabled={sending}
              onClick={() => removeFile(index)}
            >
              <CloseOutlined />
            </button>
          </li>
        ))}
      </ul>
    ) : null;

  useEffect(() => {
    const handleQuote = (event: Event) => {
      const { taskId, html } = (event as CustomEvent<QuoteEventDetail>).detail;
      if (taskId !== selectedTaskId || isCommentSending(draftKey)) return;
      setOpenedKey(draftKey);
      editorRef.current?.insertQuote(html);
    };
    document.addEventListener(QUOTE_EVENT, handleQuote);
    return () => document.removeEventListener(QUOTE_EVENT, handleQuote);
  }, [selectedTaskId, draftKey]);

  useEffect(() => {
    void getMembers();
  }, [getMembers]);

  useEffect(() => {
    if (projectId) {
      void dispatch(getAllProjectMembers(projectId));
    }
  }, [projectId, dispatch]);

  return (
    <Flex
      vertical
      data-testid={threadRootId ? 'thread-composer' : 'task-composer'}
      style={{
        width: '100%',
        position: 'relative',
        minHeight: 80,
      }}
    >
      <div
        style={{
          marginBlockEnd: 0,
          height: 1,
          position: 'absolute',
          top: 0,
          width: '100%',
          backgroundColor: themeWiseColor('#ebebeb', '#3a3a3a', themeMode),
        }}
      />

      <input
        type="file"
        ref={fileInputRef}
        style={{ display: 'none' }}
        onChange={handleFileChange}
        disabled={uploading || isAtFileLimit}
        data-testid="composer-file-input"
        multiple
      />

      {/* One editor instance for both states, so the cursor stays where the user clicked. */}
      <div ref={composerRef} className="task-comment-composer" onClick={expandComposer}>
        {/* A new editor per task: its undo history must not carry text into another task. */}
        <RichCommentEditor
          key={draftKey}
          ref={editorRef}
          placeholder={
            threadRootId
              ? t('taskInfoTab.comments.replyPlaceholder', { defaultValue: 'Write a reply…' })
              : t('taskInfoTab.comments.addCommentPlaceholder', {
                  defaultValue: 'Add a comment...',
                })
          }
          autoFocus={focusComposer}
          mentionOptions={mentionMemberOptions}
          value={commentValue}
          controlled
          onChange={handleCommentChange}
          onSubmit={handleSubmit}
          onFocus={expandComposer}
          themeMode={themeMode}
          collapsed={!isCommentBoxExpand}
          disabled={sending}
          maxLength={MAX_COMMENT_LENGTH}
          minHeight={isCommentBoxExpand ? 88 : 0}
          maxHeight={220}
          onAttach={openFilePicker}
          attachDisabled={uploading || isAtFileLimit}
          attachLabel={attachLabel}
          attachTooltip={
            isAtFileLimit
              ? t('taskInfoTab.comments.maxFilesError', {
                  count: MAXIMUM_FILE_COUNT,
                  defaultValue: 'You can only upload a maximum of {{count}} files',
                })
              : undefined
          }
          attachments={fileChips}
        />
      </div>

      {isCommentBoxExpand && (
        <div className="composer-actions">
          <div className="composer-hint-slot">
            <span className="composer-hint">
              {t('taskInfoTab.comments.pressCmdEnterToSubmit', {
                defaultValue: 'Press Ctrl+Enter (or Cmd+Enter) to submit',
              })}
            </span>
          </div>
          {canAssignComments && !threadRootId && (
            <AssigneePicker
              options={assigneeOptions}
              selectedId={selectedAssignee?.id ?? null}
              currentUserId={currentSession?.id}
              t={t}
              placement="topRight"
              disabled={uploading}
              onSelect={selectAssignee}
            >
              {selectedAssignee ? (
                <AssigneeChip
                  assignee={selectedAssignee}
                  t={t}
                  isMe={selectedAssignee.id === currentSession?.id}
                  onOpen={() => undefined}
                  onClear={() => {
                    // Without this, clearing the only thing in a restored draft collapses the box.
                    expandComposer();
                    selectAssignee(null);
                  }}
                />
              ) : undefined}
            </AssigneePicker>
          )}
          <Button type="text" onClick={handleCancel} disabled={sending}>
            {t('taskInfoTab.comments.cancel', {
              defaultValue: 'Cancel',
            })}
          </Button>
          <Button
            type="primary"
            disabled={uploading || !isCommentValid()}
            onClick={handleSubmit}
            loading={sending}
          >
            {threadRootId
              ? t('taskInfoTab.comments.sendReply', { defaultValue: 'Reply' })
              : t('taskInfoTab.comments.commentButton', { defaultValue: 'Comment' })}
          </Button>
        </div>
      )}

      <Flex align="center" justify="space-between" style={{ width: '100%', marginTop: 8 }}>
        {!threadRootId && taskFormViewModel?.task?.created_at && (
          <Tooltip title={createdTooltip}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {taskFormViewModel.task.reporter
                ? t('taskInfoTab.comments.createdBy', {
                    defaultValue: 'Created {{time}} by {{user}}',
                    time: createdFromNow,
                    user: taskFormViewModel.task.reporter,
                  })
                : t('taskInfoTab.comments.createdTime', {
                    defaultValue: 'Created {{time}}',
                    time: createdFromNow,
                  })}
            </Typography.Text>
          </Tooltip>
        )}
        {!threadRootId && taskFormViewModel?.task?.updated_at && (
          <Tooltip title={updatedTooltip}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('taskInfoTab.comments.updatedTime', {
                defaultValue: 'Updated {{time}}',
                time: updatedFromNow,
              })}
            </Typography.Text>
          </Tooltip>
        )}
      </Flex>
    </Flex>
  );
};

export default InfoTabFooter;
