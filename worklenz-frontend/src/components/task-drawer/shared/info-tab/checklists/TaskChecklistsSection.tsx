import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Avatar,
  Button,
  Checkbox,
  DeleteOutlined,
  EditOutlined,
  Flex,
  HolderOutlined,
  Input,
  PlusOutlined,
  Popconfirm,
  Progress,
  RightOutlined,
  Select,
  Skeleton,
  Tooltip,
  Typography,
  UserOutlined,
  message,
  theme,
} from '@/shared/antd-imports';
import type { CheckboxChangeEvent, InputRef } from '@/shared/antd-imports';
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { CSS } from '@dnd-kit/utilities';
import { TFunction } from 'i18next';
import {
  useCreateChecklistItemMutation,
  useCreateChecklistMutation,
  useDeleteChecklistItemMutation,
  useDeleteChecklistMutation,
  useGetTaskChecklistsQuery,
  useReorderChecklistItemsMutation,
  useUpdateChecklistItemMutation,
  useUpdateChecklistMutation,
} from '@/api/tasks/task-checklists.api.service';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { updateTaskCounts } from '@/features/task-management/task-management.slice';
import { updateKanbanTaskCounts } from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { updateTaskDrawerChecklistCounts } from '@/features/task-drawer/task-drawer.slice';
import { IChecklistItem, ITaskChecklist } from '@/types/tasks/task-checklist.types';
import logger from '@/utils/errorLogger';
import './task-checklists.css';

export interface ChecklistMemberOption {
  userId: string;
  name: string;
  avatarUrl?: string;
}

interface TaskChecklistsSectionProps {
  taskId: string;
  isReadOnly?: boolean;
  t: TFunction;
}

export const TaskChecklistsSection: React.FC<TaskChecklistsSectionProps> = ({
  taskId,
  isReadOnly = false,
  t,
}) => {
  const dispatch = useAppDispatch();

  const membersList = useAppSelector(state => state.projectMemberReducer?.membersList);
  const drawerMembers = useAppSelector(
    state => state.taskDrawerReducer?.taskFormViewModel?.team_members
  );

  const memberOptions = useMemo<ChecklistMemberOption[]>(() => {
    const source = membersList?.length ? membersList : drawerMembers || [];
    const seen = new Set<string>();
    const options: ChecklistMemberOption[] = [];

    for (const member of source) {
      const userId = 'user_id' in member ? member.user_id : undefined;
      if (!userId || seen.has(userId)) continue;
      seen.add(userId);
      options.push({
        userId,
        name: member.name || userId,
        avatarUrl: 'avatar_url' in member ? member.avatar_url : undefined,
      });
    }
    return options;
  }, [membersList, drawerMembers]);

  const {
    currentData,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useGetTaskChecklistsQuery(taskId, {
    skip: !taskId,
  });

  const checklists = useMemo(() => currentData ?? [], [currentData]);

  const [createChecklist, { isLoading: isCreatingChecklist }] = useCreateChecklistMutation();
  const [updateChecklist] = useUpdateChecklistMutation();
  const [deleteChecklist] = useDeleteChecklistMutation();
  const [createChecklistItem] = useCreateChecklistItemMutation();
  const [updateChecklistItem] = useUpdateChecklistItemMutation();
  const [deleteChecklistItem] = useDeleteChecklistItemMutation();
  const [reorderChecklistItems] = useReorderChecklistItemsMutation();

  const [isAddingChecklist, setIsAddingChecklist] = useState(false);
  const [newChecklistName, setNewChecklistName] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const newChecklistInputRef = useRef<InputRef>(null);

  useEffect(() => {
    setCollapsedIds({});
    setIsAddingChecklist(false);
    setNewChecklistName('');
  }, [taskId]);

  // Sync aggregated checklist counts to task list, kanban & drawer Redux stores
  useEffect(() => {
    if (!taskId || currentData === undefined) return;
    const totalItems = checklists.reduce(
      (sum, checklist) => sum + (checklist.items_count ?? 0),
      0
    );
    const resolvedItems = checklists.reduce(
      (sum, checklist) => sum + (checklist.resolved_count ?? 0),
      0
    );
    dispatch(
      updateTaskCounts({
        taskId,
        counts: {
          checklist_items_count: totalItems,
          checklist_resolved_count: resolvedItems,
        },
      })
    );
    dispatch(
      updateKanbanTaskCounts({
        taskId,
        counts: {
          checklist_items_count: totalItems,
          checklist_resolved_count: resolvedItems,
        },
      })
    );
    dispatch(
      updateTaskDrawerChecklistCounts({
        taskId,
        counts: {
          checklists_count: checklists.length,
          checklist_items_count: totalItems,
          checklist_resolved_count: resolvedItems,
        },
      })
    );
  }, [taskId, currentData, checklists, dispatch]);

  useEffect(() => {
    if (isAddingChecklist) {
      newChecklistInputRef.current?.focus();
    }
  }, [isAddingChecklist]);

  const handleCreateChecklist = useCallback(async () => {
    if (!taskId || isReadOnly) return;
    const trimmed = newChecklistName.trim();
    if (!trimmed) {
      setIsAddingChecklist(false);
      setNewChecklistName('');
      return;
    }

    try {
      await createChecklist({ task_id: taskId, name: trimmed }).unwrap();
      setNewChecklistName('');
      setIsAddingChecklist(false);
    } catch (error) {
      logger.error('Failed to create checklist:', error);
      message.error(
        t('taskInfoTab.checklists.errors.createChecklist', {
          defaultValue: 'Failed to create checklist',
        })
      );
    }
  }, [taskId, isReadOnly, newChecklistName, createChecklist, t]);

  const handleToggleCollapse = useCallback((checklistId: string) => {
    setCollapsedIds(prev => ({
      ...prev,
      [checklistId]: !prev[checklistId],
    }));
  }, []);

  if (!taskId) {
    return null;
  }

  if (isLoading || (isFetching && currentData === undefined)) {
    return <Skeleton active paragraph={{ rows: 3 }} />;
  }

  if (isError) {
    return (
      <Alert
        type="error"
        showIcon
        message={t('taskInfoTab.checklists.errors.loadFailed', {
          defaultValue: 'Could not load checklists',
        })}
        action={
          <Button size="small" onClick={() => refetch()}>
            {t('taskInfoTab.checklists.actions.retry', { defaultValue: 'Retry' })}
          </Button>
        }
      />
    );
  }

  return (
    <Flex vertical gap={12}>
      {checklists.length === 0 && !isAddingChecklist ? (
        <Flex align="center" justify="space-between" gap={8} wrap="wrap">
          <Typography.Text type="secondary">
            {t('taskInfoTab.checklists.empty', {
              defaultValue: 'No checklists yet. Break this task into smaller steps.',
            })}
          </Typography.Text>
          {!isReadOnly && (
            <Button
              type="dashed"
              size="small"
              icon={<PlusOutlined />}
              onClick={() => setIsAddingChecklist(true)}
            >
              {t('taskInfoTab.checklists.actions.addChecklist', {
                defaultValue: 'Add checklist',
              })}
            </Button>
          )}
        </Flex>
      ) : (
        <>
          {checklists.map(checklist => (
            <ChecklistBlock
              key={checklist.id}
              checklist={checklist}
              taskId={taskId}
              isCollapsed={Boolean(collapsedIds[checklist.id])}
              isReadOnly={isReadOnly}
              memberOptions={memberOptions}
              onToggleCollapse={() => handleToggleCollapse(checklist.id)}
              onRename={async name => {
                try {
                  await updateChecklist({ id: checklist.id, task_id: taskId, name }).unwrap();
                } catch (error) {
                  logger.error('Failed to rename checklist:', error);
                  message.error(
                    t('taskInfoTab.checklists.errors.updateChecklist', {
                      defaultValue: 'Failed to update checklist',
                    })
                  );
                }
              }}
              onDelete={async () => {
                try {
                  await deleteChecklist({ id: checklist.id, task_id: taskId }).unwrap();
                } catch (error) {
                  logger.error('Failed to delete checklist:', error);
                  message.error(
                    t('taskInfoTab.checklists.errors.deleteChecklist', {
                      defaultValue: 'Failed to delete checklist',
                    })
                  );
                }
              }}
              onCreateItem={async payload => {
                try {
                  await createChecklistItem({
                    checklist_id: checklist.id,
                    task_id: taskId,
                    ...payload,
                  }).unwrap();
                } catch (error) {
                  logger.error('Failed to create checklist item:', error);
                  message.error(
                    t('taskInfoTab.checklists.errors.createItem', {
                      defaultValue: 'Failed to add checklist item',
                    })
                  );
                }
              }}
              onUpdateItem={async (itemId, updates) => {
                try {
                  await updateChecklistItem({
                    item_id: itemId,
                    task_id: taskId,
                    ...updates,
                  }).unwrap();
                } catch (error) {
                  logger.error('Failed to update checklist item:', error);
                  message.error(
                    t('taskInfoTab.checklists.errors.updateItem', {
                      defaultValue: 'Failed to update checklist item',
                    })
                  );
                }
              }}
              onDeleteItem={async itemId => {
                try {
                  await deleteChecklistItem({ item_id: itemId, task_id: taskId }).unwrap();
                } catch (error) {
                  logger.error('Failed to delete checklist item:', error);
                  message.error(
                    t('taskInfoTab.checklists.errors.deleteItem', {
                      defaultValue: 'Failed to delete checklist item',
                    })
                  );
                }
              }}
              onReorderItems={async (itemIds, parentItemId) => {
                try {
                  await reorderChecklistItems({
                    checklist_id: checklist.id,
                    task_id: taskId,
                    item_ids: itemIds,
                    parent_item_id: parentItemId ?? null,
                  }).unwrap();
                } catch (error) {
                  logger.error('Failed to reorder checklist items:', error);
                  message.error(
                    t('taskInfoTab.checklists.errors.reorderItems', {
                      defaultValue: 'Failed to reorder checklist items',
                    })
                  );
                }
              }}
              t={t}
            />
          ))}

          {!isReadOnly && (
            <div>
              {isAddingChecklist ? (
                <Flex gap={8} align="center" wrap="wrap">
                  <Input
                    ref={newChecklistInputRef}
                    size="small"
                    value={newChecklistName}
                    onChange={e => setNewChecklistName(e.target.value)}
                    onPressEnter={handleCreateChecklist}
                    onKeyDown={e => {
                      if (e.key === 'Escape') {
                        setIsAddingChecklist(false);
                        setNewChecklistName('');
                      }
                    }}
                    placeholder={t('taskInfoTab.checklists.placeholders.checklistName', {
                      defaultValue: 'Checklist name...',
                    })}
                    maxLength={200}
                    disabled={isCreatingChecklist}
                    style={{ flex: 1, minWidth: 160 }}
                  />
                  <Button
                    type="primary"
                    size="small"
                    loading={isCreatingChecklist}
                    onClick={handleCreateChecklist}
                  >
                    {t('taskInfoTab.checklists.actions.create', { defaultValue: 'Add' })}
                  </Button>
                  <Button
                    size="small"
                    onClick={() => {
                      setIsAddingChecklist(false);
                      setNewChecklistName('');
                    }}
                  >
                    {t('taskInfoTab.checklists.actions.cancel', { defaultValue: 'Cancel' })}
                  </Button>
                </Flex>
              ) : (
                <Button
                  type="dashed"
                  size="small"
                  icon={<PlusOutlined />}
                  onClick={() => setIsAddingChecklist(true)}
                >
                  {t('taskInfoTab.checklists.actions.addChecklist', {
                    defaultValue: 'Add checklist',
                  })}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </Flex>
  );
};

interface ChecklistBlockProps {
  checklist: ITaskChecklist;
  taskId: string;
  isCollapsed: boolean;
  isReadOnly: boolean;
  memberOptions: ChecklistMemberOption[];
  onToggleCollapse: () => void;
  onRename: (name: string) => Promise<void>;
  onDelete: () => Promise<void>;
  onCreateItem: (payload: {
    title: string;
    parent_item_id?: string | null;
    assignee_id?: string | null;
  }) => Promise<void>;
  onUpdateItem: (
    itemId: string,
    updates: { title?: string; resolved?: boolean; assignee_id?: string | null }
  ) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onReorderItems: (itemIds: string[], parentItemId?: string | null) => Promise<void>;
  t: TFunction;
}

const ChecklistBlock: React.FC<ChecklistBlockProps> = ({
  checklist,
  isCollapsed,
  isReadOnly,
  memberOptions,
  onToggleCollapse,
  onRename,
  onDelete,
  onCreateItem,
  onUpdateItem,
  onDeleteItem,
  onReorderItems,
  t,
}) => {
  const { token } = theme.useToken();
  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState(checklist.name);
  const [newItemTitle, setNewItemTitle] = useState('');
  const [addingSubItemParentId, setAddingSubItemParentId] = useState<string | null>(null);
  const [newSubItemTitle, setNewSubItemTitle] = useState('');
  const nameInputRef = useRef<InputRef>(null);
  const nameCancelledRef = useRef(false);
  const nameSavingRef = useRef(false);

  useEffect(() => {
    setDraftName(checklist.name);
  }, [checklist.name]);

  useEffect(() => {
    if (isEditingName) {
      nameCancelledRef.current = false;
      nameSavingRef.current = false;
      nameInputRef.current?.focus();
    }
  }, [isEditingName]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const items = checklist.items ?? [];
  const totalCount = checklist.items_count ?? 0;
  const resolvedCount = checklist.resolved_count ?? 0;
  const percent = totalCount > 0 ? Math.round((resolvedCount / totalCount) * 100) : 0;

  const handleSaveName = async () => {
    if (nameCancelledRef.current) {
      nameCancelledRef.current = false;
      return;
    }
    if (nameSavingRef.current) return;
    nameSavingRef.current = true;
    try {
      const trimmed = draftName.trim();
      setIsEditingName(false);
      if (!trimmed || trimmed === checklist.name) {
        setDraftName(checklist.name);
        return;
      }
      await onRename(trimmed);
    } finally {
      nameSavingRef.current = false;
    }
  };

  const handleAddTopItem = async () => {
    const trimmed = newItemTitle.trim();
    if (!trimmed || isReadOnly) return;
    setNewItemTitle('');
    await onCreateItem({ title: trimmed });
  };

  const handleAddSubItem = async (parentId: string) => {
    const trimmed = newSubItemTitle.trim();
    if (!trimmed || isReadOnly) return;
    setNewSubItemTitle('');
    await onCreateItem({ title: trimmed, parent_item_id: parentId });
  };

  const handleTopLevelDragEnd = (event: DragEndEvent) => {
    if (isReadOnly) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = items.findIndex(i => i.id === active.id);
    const newIndex = items.findIndex(i => i.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = arrayMove(items, oldIndex, newIndex).map(i => i.id);
    void onReorderItems(reordered, null);
  };

  return (
    <div
      style={{
        color: token.colorText,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        backgroundColor: token.colorBgContainer,
        padding: 12,
        minWidth: 0,
      }}
    >
      {/* Checklist Header */}
      <Flex align="center" justify="space-between" gap={8} wrap="wrap">
        <Flex align="center" gap={6} style={{ flex: '1 1 160px', minWidth: 0 }}>
          <Button
            type="text"
            size="small"
            className="wl-checklist-focusable"
            aria-expanded={!isCollapsed}
            aria-label={
              isCollapsed
                ? t('taskInfoTab.checklists.actions.expand', { defaultValue: 'Expand checklist' })
                : t('taskInfoTab.checklists.actions.collapse', {
                    defaultValue: 'Collapse checklist',
                  })
            }
            icon={
              <RightOutlined
                className="wl-checklist-chevron"
                style={{
                  fontSize: 11,
                  transform: isCollapsed ? 'rotate(0deg)' : 'rotate(90deg)',
                  transition: 'transform 150ms ease',
                }}
              />
            }
            onClick={onToggleCollapse}
          />

          {isEditingName && !isReadOnly ? (
            <Input
              ref={nameInputRef}
              size="small"
              value={draftName}
              onChange={e => setDraftName(e.target.value)}
              onPressEnter={handleSaveName}
              onBlur={handleSaveName}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  nameCancelledRef.current = true;
                  setDraftName(checklist.name);
                  setIsEditingName(false);
                }
              }}
              maxLength={200}
              style={{ flex: 1, minWidth: 120 }}
            />
          ) : (
            <Typography.Text
              strong
              style={{
                flex: 1,
                minWidth: 0,
                overflowWrap: 'break-word',
                cursor: isReadOnly ? 'default' : 'pointer',
              }}
              onClick={() => !isReadOnly && setIsEditingName(true)}
            >
              {checklist.name}
            </Typography.Text>
          )}
        </Flex>

        <Flex align="center" gap={8}>
          <Typography.Text
            type="secondary"
            style={{ fontSize: 12, whiteSpace: 'nowrap' }}
            data-testid={`checklist-counter-${checklist.id}`}
          >
            {resolvedCount}/{totalCount}
          </Typography.Text>

          {!isReadOnly && (
            <>
              <Tooltip
                title={t('taskInfoTab.checklists.actions.renameChecklist', {
                  defaultValue: 'Rename checklist',
                })}
              >
                <Button
                  type="text"
                  size="small"
                  className="wl-checklist-focusable"
                  aria-label={t('taskInfoTab.checklists.actions.renameChecklist', {
                    defaultValue: 'Rename checklist',
                  })}
                  icon={<EditOutlined />}
                  onClick={() => setIsEditingName(true)}
                />
              </Tooltip>

              <Popconfirm
                title={t('taskInfoTab.checklists.confirmDeleteChecklist', {
                  defaultValue: 'Delete this checklist and all its items?',
                })}
                okText={t('taskInfoTab.checklists.actions.delete', { defaultValue: 'Delete' })}
                cancelText={t('taskInfoTab.checklists.actions.cancel', {
                  defaultValue: 'Cancel',
                })}
                onConfirm={onDelete}
              >
                <Button
                  type="text"
                  size="small"
                  danger
                  className="wl-checklist-focusable"
                  aria-label={t('taskInfoTab.checklists.actions.deleteChecklist', {
                    defaultValue: 'Delete checklist',
                  })}
                  icon={<DeleteOutlined />}
                />
              </Popconfirm>
            </>
          )}
        </Flex>
      </Flex>

      {/* Progress bar */}
      <Progress
        percent={percent}
        size="small"
        showInfo={false}
        status={percent === 100 && totalCount > 0 ? 'success' : 'normal'}
        style={{ marginTop: 6, marginBottom: isCollapsed ? 0 : 8 }}
      />

      {!isCollapsed && (
        <Flex vertical gap={4}>
          {items.length > 0 && (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis]}
              onDragEnd={handleTopLevelDragEnd}
            >
              <SortableContext
                items={items.map(item => item.id)}
                strategy={verticalListSortingStrategy}
              >
                {items.map(item => (
                  <ChecklistItemWithSubItems
                    key={item.id}
                    item={item}
                    isReadOnly={isReadOnly}
                    memberOptions={memberOptions}
                    isAddingSubItem={addingSubItemParentId === item.id}
                    newSubItemTitle={newSubItemTitle}
                    onStartAddSubItem={() => {
                      setAddingSubItemParentId(item.id);
                      setNewSubItemTitle('');
                    }}
                    onCancelAddSubItem={() => {
                      setAddingSubItemParentId(null);
                      setNewSubItemTitle('');
                    }}
                    onNewSubItemTitleChange={setNewSubItemTitle}
                    onSubmitNewSubItem={() => handleAddSubItem(item.id)}
                    onUpdateItem={onUpdateItem}
                    onDeleteItem={onDeleteItem}
                    onReorderSubItems={subItemIds => onReorderItems(subItemIds, item.id)}
                    t={t}
                  />
                ))}
              </SortableContext>
            </DndContext>
          )}

          {!isReadOnly && (
            <Input
              size="small"
              value={newItemTitle}
              onChange={e => setNewItemTitle(e.target.value)}
              onPressEnter={handleAddTopItem}
              prefix={<PlusOutlined style={{ color: token.colorTextTertiary }} />}
              placeholder={t('taskInfoTab.checklists.placeholders.addItem', {
                defaultValue: 'Add an item and press Enter...',
              })}
              maxLength={500}
              style={{ marginTop: 4 }}
            />
          )}
        </Flex>
      )}
    </div>
  );
};

interface ChecklistItemWithSubItemsProps {
  item: IChecklistItem;
  isReadOnly: boolean;
  memberOptions: ChecklistMemberOption[];
  isAddingSubItem: boolean;
  newSubItemTitle: string;
  onStartAddSubItem: () => void;
  onCancelAddSubItem: () => void;
  onNewSubItemTitleChange: (value: string) => void;
  onSubmitNewSubItem: () => Promise<void>;
  onUpdateItem: (
    itemId: string,
    updates: { title?: string; resolved?: boolean; assignee_id?: string | null }
  ) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onReorderSubItems: (subItemIds: string[]) => Promise<void>;
  t: TFunction;
}

const ChecklistItemWithSubItems: React.FC<ChecklistItemWithSubItemsProps> = ({
  item,
  isReadOnly,
  memberOptions,
  isAddingSubItem,
  newSubItemTitle,
  onStartAddSubItem,
  onCancelAddSubItem,
  onNewSubItemTitleChange,
  onSubmitNewSubItem,
  onUpdateItem,
  onDeleteItem,
  onReorderSubItems,
  t,
}) => {
  const { token } = theme.useToken();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: isReadOnly,
  });
  const subItems = item.sub_items ?? [];
  const subSensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleSubItemDragEnd = (event: DragEndEvent) => {
    if (isReadOnly) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = subItems.findIndex(s => s.id === active.id);
    const newIndex = subItems.findIndex(s => s.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = arrayMove(subItems, oldIndex, newIndex).map(s => s.id);
    void onReorderSubItems(reordered);
  };

  const containerStyle: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
    borderRadius: token.borderRadiusSM,
    backgroundColor: isDragging ? token.colorFillAlter : 'transparent',
  };

  return (
    <Flex ref={setNodeRef} style={containerStyle} vertical gap={2}>
      <ChecklistItemRow
        item={item}
        isReadOnly={isReadOnly}
        isSubItem={false}
        memberOptions={memberOptions}
        dragAttributes={attributes}
        dragListeners={listeners}
        onToggleResolved={resolved => onUpdateItem(item.id, { resolved })}
        onRename={title => onUpdateItem(item.id, { title })}
        onChangeAssignee={assigneeId => onUpdateItem(item.id, { assignee_id: assigneeId })}
        onAddSubItem={onStartAddSubItem}
        onDelete={() => onDeleteItem(item.id)}
        t={t}
      />

      {subItems.length > 0 && (
        <div style={{ paddingLeft: 24 }}>
          <DndContext
            sensors={subSensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragEnd={handleSubItemDragEnd}
          >
            <SortableContext
              items={subItems.map(s => s.id)}
              strategy={verticalListSortingStrategy}
            >
              <Flex vertical gap={2}>
                {subItems.map(subItem => (
                  <SortableSubItemRow
                    key={subItem.id}
                    item={subItem}
                    isReadOnly={isReadOnly}
                    memberOptions={memberOptions}
                    onToggleResolved={resolved => onUpdateItem(subItem.id, { resolved })}
                    onRename={title => onUpdateItem(subItem.id, { title })}
                    onChangeAssignee={assigneeId =>
                      onUpdateItem(subItem.id, { assignee_id: assigneeId })
                    }
                    onDelete={() => onDeleteItem(subItem.id)}
                    t={t}
                  />
                ))}
              </Flex>
            </SortableContext>
          </DndContext>
        </div>
      )}

      {isAddingSubItem && !isReadOnly && (
        <Flex gap={6} align="center" style={{ paddingLeft: 24, paddingTop: 2 }} wrap="wrap">
          <Input
            size="small"
            autoFocus
            value={newSubItemTitle}
            onChange={e => onNewSubItemTitleChange(e.target.value)}
            onPressEnter={onSubmitNewSubItem}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                onCancelAddSubItem();
              }
            }}
            prefix={<PlusOutlined style={{ color: token.colorTextTertiary }} />}
            placeholder={t('taskInfoTab.checklists.placeholders.addSubItem', {
              defaultValue: 'Add sub-item and press Enter...',
            })}
            maxLength={500}
            style={{ flex: 1, minWidth: 140 }}
          />
          <Button size="small" onClick={onCancelAddSubItem}>
            {t('taskInfoTab.checklists.actions.cancel', { defaultValue: 'Cancel' })}
          </Button>
        </Flex>
      )}
    </Flex>
  );
};

interface SortableSubItemRowProps {
  item: IChecklistItem;
  isReadOnly: boolean;
  memberOptions: ChecklistMemberOption[];
  onToggleResolved: (resolved: boolean) => Promise<void>;
  onRename: (title: string) => Promise<void>;
  onChangeAssignee: (assigneeId: string | null) => Promise<void>;
  onDelete: () => Promise<void>;
  t: TFunction;
}

const SortableSubItemRow: React.FC<SortableSubItemRowProps> = props => {
  const { token } = theme.useToken();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.item.id,
    disabled: props.isReadOnly,
  });

  const rowStyle: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
    borderRadius: token.borderRadiusSM,
    backgroundColor: isDragging ? token.colorFillAlter : 'transparent',
  };

  return (
    <ChecklistItemRow
      {...props}
      isSubItem={true}
      rowRef={setNodeRef}
      rowStyle={rowStyle}
      dragAttributes={attributes}
      dragListeners={listeners}
    />
  );
};

interface ChecklistItemRowProps {
  item: IChecklistItem;
  isReadOnly: boolean;
  isSubItem: boolean;
  memberOptions: ChecklistMemberOption[];
  rowRef?: (node: HTMLElement | null) => void;
  rowStyle?: React.CSSProperties;
  dragAttributes?: ReturnType<typeof useSortable>['attributes'];
  dragListeners?: ReturnType<typeof useSortable>['listeners'];
  onToggleResolved: (resolved: boolean) => Promise<void>;
  onRename: (title: string) => Promise<void>;
  onChangeAssignee: (assigneeId: string | null) => Promise<void>;
  onAddSubItem?: () => void;
  onDelete: () => Promise<void>;
  t: TFunction;
}

const ChecklistItemRow: React.FC<ChecklistItemRowProps> = ({
  item,
  isReadOnly,
  isSubItem,
  memberOptions,
  rowRef,
  rowStyle,
  dragAttributes,
  dragListeners,
  onToggleResolved,
  onRename,
  onChangeAssignee,
  onAddSubItem,
  onDelete,
  t,
}) => {
  const { token } = theme.useToken();
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(item.title);
  const inputRef = useRef<InputRef>(null);
  const titleCancelledRef = useRef(false);
  const titleSavingRef = useRef(false);

  useEffect(() => {
    setDraftTitle(item.title);
  }, [item.title]);

  useEffect(() => {
    if (isEditingTitle) {
      titleCancelledRef.current = false;
      titleSavingRef.current = false;
      inputRef.current?.focus();
    }
  }, [isEditingTitle]);

  const handleSaveTitle = async () => {
    if (titleCancelledRef.current) {
      titleCancelledRef.current = false;
      return;
    }
    if (titleSavingRef.current) return;
    titleSavingRef.current = true;
    try {
      const trimmed = draftTitle.trim();
      setIsEditingTitle(false);
      if (!trimmed || trimmed === item.title) {
        setDraftTitle(item.title);
        return;
      }
      await onRename(trimmed);
    } finally {
      titleSavingRef.current = false;
    }
  };

  const selectedMember = useMemo(
    () => memberOptions.find(m => m.userId === item.assignee_id),
    [memberOptions, item.assignee_id]
  );

  const selectOptions = useMemo(() => {
    const base = memberOptions.map(member => ({
      value: member.userId,
      label: member.name,
    }));
    if (item.assignee_id && !selectedMember) {
      base.unshift({
        value: item.assignee_id,
        label: item.assignee_name || item.assignee_id,
      });
    }
    return base;
  }, [memberOptions, item.assignee_id, item.assignee_name, selectedMember]);

  const mergedStyle: React.CSSProperties = {
    borderRadius: token.borderRadiusSM,
    padding: '4px 6px',
    minWidth: 0,
    ...rowStyle,
  };

  return (
    <Flex
      ref={rowRef}
      style={mergedStyle}
      align="center"
      justify="space-between"
      gap={6}
      className="wl-checklist-row"
      wrap="wrap"
    >
      <Flex align="center" gap={6} style={{ flex: '1 1 160px', minWidth: 0 }}>
        {!isReadOnly && (
          <button
            type="button"
            className="wl-checklist-focusable"
            aria-label={t('taskInfoTab.checklists.actions.dragItem', {
              defaultValue: 'Reorder item',
            })}
            style={{
              border: 'none',
              background: 'transparent',
              padding: 2,
              cursor: 'grab',
              color: token.colorTextTertiary,
              display: 'inline-flex',
              alignItems: 'center',
            }}
            {...dragAttributes}
            {...dragListeners}
          >
            <HolderOutlined style={{ fontSize: 12 }} />
          </button>
        )}

        <Checkbox
          checked={item.resolved}
          disabled={isReadOnly}
          aria-label={item.title}
          onChange={(e: CheckboxChangeEvent) => void onToggleResolved(e.target.checked)}
        />

        {isEditingTitle && !isReadOnly ? (
          <Input
            ref={inputRef}
            size="small"
            value={draftTitle}
            onChange={e => setDraftTitle(e.target.value)}
            onPressEnter={handleSaveTitle}
            onBlur={handleSaveTitle}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                titleCancelledRef.current = true;
                setDraftTitle(item.title);
                setIsEditingTitle(false);
              }
            }}
            maxLength={500}
            style={{ flex: 1, minWidth: 120 }}
          />
        ) : (
          <Typography.Text
            delete={item.resolved}
            type={item.resolved ? 'secondary' : undefined}
            style={{
              flex: 1,
              minWidth: 0,
              overflowWrap: 'break-word',
              cursor: isReadOnly ? 'default' : 'pointer',
              fontSize: isSubItem ? 13 : 14,
            }}
            onClick={() => !isReadOnly && setIsEditingTitle(true)}
          >
            {item.title}
          </Typography.Text>
        )}
      </Flex>

      <Flex align="center" gap={4}>
        {isReadOnly ? (
          item.assignee_id && (
            <Tooltip title={selectedMember?.name || item.assignee_name || undefined}>
              <Avatar
                size={20}
                src={selectedMember?.avatarUrl || item.assignee_avatar_url || undefined}
                icon={<UserOutlined />}
              />
            </Tooltip>
          )
        ) : (
          <Select
            size="small"
            allowClear
            showSearch
            optionFilterProp="label"
            variant="borderless"
            popupMatchSelectWidth={false}
            style={{ minWidth: 76, maxWidth: 140 }}
            placeholder={t('taskInfoTab.checklists.placeholders.assignee', {
              defaultValue: 'Assign',
            })}
            value={item.assignee_id ?? undefined}
            onChange={value => void onChangeAssignee(value ?? null)}
            options={selectOptions}
            suffixIcon={<UserOutlined />}
            aria-label={t('taskInfoTab.checklists.actions.assignMember', {
              defaultValue: 'Assign checklist item',
            })}
          />
        )}

        {!isReadOnly && (
          <Flex align="center" gap={2} className="wl-checklist-row-actions">
            {!isSubItem && onAddSubItem && (
              <Tooltip
                title={t('taskInfoTab.checklists.actions.addSubItem', {
                  defaultValue: 'Add sub-item',
                })}
              >
                <Button
                  type="text"
                  size="small"
                  className="wl-checklist-focusable"
                  aria-label={t('taskInfoTab.checklists.actions.addSubItem', {
                    defaultValue: 'Add sub-item',
                  })}
                  icon={<PlusOutlined />}
                  onClick={onAddSubItem}
                />
              </Tooltip>
            )}

            <Tooltip
              title={t('taskInfoTab.checklists.actions.editItem', {
                defaultValue: 'Edit item',
              })}
            >
              <Button
                type="text"
                size="small"
                className="wl-checklist-focusable"
                aria-label={t('taskInfoTab.checklists.actions.editItem', {
                  defaultValue: 'Edit item',
                })}
                icon={<EditOutlined />}
                onClick={() => setIsEditingTitle(true)}
              />
            </Tooltip>

            <Tooltip
              title={t('taskInfoTab.checklists.actions.deleteItem', {
                defaultValue: 'Delete item',
              })}
            >
              <Button
                type="text"
                size="small"
                danger
                className="wl-checklist-focusable"
                aria-label={t('taskInfoTab.checklists.actions.deleteItem', {
                  defaultValue: 'Delete item',
                })}
                icon={<DeleteOutlined />}
                onClick={() => void onDelete()}
              />
            </Tooltip>
          </Flex>
        )}
      </Flex>
    </Flex>
  );
};
