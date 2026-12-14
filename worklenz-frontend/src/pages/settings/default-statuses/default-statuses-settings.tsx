import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ColorPicker,
  DeleteOutlined,
  EditOutlined,
  Empty,
  Flex,
  HolderOutlined,
  Input,
  Modal,
  PlusOutlined,
  Popconfirm,
  ReloadOutlined,
  Select,
  Spin,
  Tag,
  Tooltip,
  Typography,
  message,
  theme,
} from '@/shared/antd-imports';
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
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
import { CSS } from '@dnd-kit/utilities';
import { useTranslation } from 'react-i18next';
import PinRouteToNavbarButton from '@/components/PinRouteToNavbarButton';
import { useDocumentTitle } from '@/hooks/useDoumentTItle';
import { useAppSelector } from '@/hooks/useAppSelector';
import { statusApiService } from '@/api/taskAttributes/status/status.api.service';
import {
  ITeamDefaultStatus,
  teamDefaultStatusApiService,
} from '@/api/taskAttributes/status/team-default-status.api.service';
import { ITaskStatusCategory } from '@/types/status.types';
import './default-statuses-settings.css';

const MAX_STATUS_NAME_LENGTH = 50;

const PRESET_COLORS = [
  '#a9a9a9',
  '#3b82f6',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#8b5cf6',
  '#ec4899',
];

interface IStatusCategoryItem extends ITaskStatusCategory {
  id: string;
  name: string;
  color_code?: string;
  color_code_dark?: string;
}

interface SortableStatusRowProps {
  status: ITeamDefaultStatus;
  categories: IStatusCategoryItem[];
  isLastInCategory: boolean;
  isDoneCategory: boolean;
  isDark: boolean;
  isSaving: boolean;
  onRename: (id: string, name: string) => Promise<boolean>;
  onColorChange: (id: string, color: string) => Promise<boolean>;
  onCategoryChange: (id: string, categoryId: string) => Promise<void>;
  onToggleClosed: (id: string, isClosed: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const SortableStatusRow: React.FC<SortableStatusRowProps> = ({
  status,
  categories,
  isLastInCategory,
  isDoneCategory,
  isDark,
  isSaving,
  onRename,
  onColorChange,
  onCategoryChange,
  onToggleClosed,
  onDelete,
}) => {
  const { t } = useTranslation('settings/default-statuses');
  const [isEditing, setIsEditing] = useState(false);
  const [draftName, setDraftName] = useState(status.name ?? '');
  const initialColor = isDark
    ? status.color_code_dark || status.color_code || '#a9a9a9'
    : status.color_code || '#a9a9a9';
  const [draftColor, setDraftColor] = useState(initialColor);
  const colorRef = useRef(draftColor);
  colorRef.current = draftColor;

  useEffect(() => {
    setDraftName(status.name ?? '');
  }, [status.name]);

  useEffect(() => {
    setDraftColor(
      isDark
        ? status.color_code_dark || status.color_code || '#a9a9a9'
        : status.color_code || '#a9a9a9'
    );
  }, [status.color_code, status.color_code_dark, isDark]);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: status.id,
    disabled: isSaving || isEditing,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const handleSaveName = async () => {
    const trimmed = draftName.trim();
    if (!trimmed) {
      message.warning(
        t('nameRequired', { defaultValue: 'Status name is required.' })
      );
      return;
    }
    if (trimmed.length > MAX_STATUS_NAME_LENGTH) {
      message.warning(
        t('nameMaxLength', {
          defaultValue: 'Status name must be 50 characters or less.',
        })
      );
      return;
    }
    if (trimmed === status.name) {
      setIsEditing(false);
      return;
    }
    const ok = await onRename(status.id, trimmed);
    if (ok) {
      setIsEditing(false);
    }
  };

  const minCategoryTooltip = t('minOneStatusInCategory', {
    defaultValue: 'At least one status must remain in each category.',
  });

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`default-status-row${isDragging ? ' default-status-row--dragging' : ''}`}
      data-testid={`default-status-row-${status.id}`}
    >
      <div className="default-status-main">
        <button
          type="button"
          className="default-status-drag-btn"
          aria-label={t('reorderStatus', {
            defaultValue: 'Reorder {{name}}',
            name: status.name,
          })}
          disabled={isSaving}
          {...attributes}
          {...listeners}
        >
          <HolderOutlined />
        </button>

        <ColorPicker
          value={draftColor}
          presets={[
            {
              label: t('recommendedColors', { defaultValue: 'Colors' }),
              colors: PRESET_COLORS,
            },
          ]}
          disabled={isSaving}
          onChange={color => {
            const hex = color.toHexString().slice(0, 7);
            setDraftColor(hex);
            colorRef.current = hex;
          }}
          onOpenChange={open => {
            if (!open && colorRef.current !== initialColor) {
              void onColorChange(status.id, colorRef.current).then(ok => {
                if (!ok) {
                  setDraftColor(initialColor);
                  colorRef.current = initialColor;
                }
              });
            }
          }}
        >
          <button
            type="button"
            className="default-status-color-swatch"
            style={{ backgroundColor: draftColor }}
            aria-label={t('changeColor', {
              defaultValue: 'Change color for {{name}}',
              name: status.name,
            })}
          />
        </ColorPicker>

        {isEditing ? (
          <Flex align="center" gap={6} wrap="wrap" style={{ flex: 1, minWidth: 0 }}>
            <Input
              size="small"
              value={draftName}
              maxLength={MAX_STATUS_NAME_LENGTH}
              onChange={e => setDraftName(e.target.value)}
              onPressEnter={() => void handleSaveName()}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  setDraftName(status.name ?? '');
                  setIsEditing(false);
                }
              }}
              aria-label={t('statusNameInput', { defaultValue: 'Status name' })}
              style={{ maxWidth: 240 }}
              autoFocus
            />
            <Button
              size="small"
              type="primary"
              loading={isSaving}
              onClick={() => void handleSaveName()}
            >
              {t('save', { defaultValue: 'Save' })}
            </Button>
            <Button
              size="small"
              onClick={() => {
                setDraftName(status.name ?? '');
                setIsEditing(false);
              }}
            >
              {t('cancel', { defaultValue: 'Cancel' })}
            </Button>
          </Flex>
        ) : (
          <Typography.Text strong className="default-status-name">
            {status.name}
          </Typography.Text>
        )}
      </div>

      <div className="default-status-actions">
        {isDoneCategory && (
          <Tooltip
            title={t('closedStatusTooltip', {
              defaultValue: 'Terminal closed status (hidden by default in active views)',
            })}
          >
            <Checkbox
              checked={Boolean(status.is_closed)}
              disabled={isSaving}
              onChange={e => void onToggleClosed(status.id, e.target.checked)}
              aria-label={t('markAsClosedAria', {
                defaultValue: 'Mark {{name}} as closed',
                name: status.name,
              })}
            >
              {t('closedBadge', { defaultValue: 'Closed' })}
            </Checkbox>
          </Tooltip>
        )}

        <Tooltip title={isLastInCategory ? minCategoryTooltip : undefined}>
          <Select
            size="small"
            value={status.category_id}
            disabled={isSaving || isLastInCategory}
            style={{ minWidth: 120 }}
            aria-label={t('categorySelect', {
              defaultValue: 'Category for {{name}}',
              name: status.name,
            })}
            onChange={newCategoryId => void onCategoryChange(status.id, newCategoryId)}
            options={categories.map(cat => ({
              value: cat.id,
              label: cat.name,
            }))}
          />
        </Tooltip>

        {!isEditing && (
          <Tooltip title={t('rename', { defaultValue: 'Rename' })}>
            <Button
              size="small"
              icon={<EditOutlined />}
              disabled={isSaving}
              aria-label={t('renameStatus', {
                defaultValue: 'Rename {{name}}',
                name: status.name,
              })}
              onClick={() => setIsEditing(true)}
            />
          </Tooltip>
        )}

        <Tooltip title={isLastInCategory ? minCategoryTooltip : t('delete', { defaultValue: 'Delete' })}>
          <span>
            <Popconfirm
              title={t('deleteConfirmTitle', { defaultValue: 'Delete this default status?' })}
              description={t('deleteConfirmDescription', {
                defaultValue: 'New projects created in this workspace will no longer include this status.',
              })}
              okText={t('delete', { defaultValue: 'Delete' })}
              cancelText={t('cancel', { defaultValue: 'Cancel' })}
              okButtonProps={{ danger: true }}
              disabled={isSaving || isLastInCategory}
              onConfirm={() => void onDelete(status.id)}
            >
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                disabled={isSaving || isLastInCategory}
                aria-label={t('deleteStatus', {
                  defaultValue: 'Delete {{name}}',
                  name: status.name,
                })}
              />
            </Popconfirm>
          </span>
        </Tooltip>
      </div>
    </div>
  );
};

export const DefaultStatusesSettings: React.FC = () => {
  const { t } = useTranslation('settings/default-statuses');
  const { token } = theme.useToken();
  const themeMode = useAppSelector(state => state.themeReducer?.mode);
  const isDark = themeMode === 'dark';

  useDocumentTitle(t('pageTitle', { defaultValue: 'Default Task Statuses' }));

  const [categories, setCategories] = useState<IStatusCategoryItem[]>([]);
  const [statuses, setStatuses] = useState<ITeamDefaultStatus[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [addingCategoryId, setAddingCategoryId] = useState<string | null>(null);
  const [newStatusName, setNewStatusName] = useState('');
  const [newStatusIsClosed, setNewStatusIsClosed] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const tRef = useRef(t);
  tRef.current = t;

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const [categoriesRes, statusesRes] = await Promise.all([
        statusApiService.getStatusCategories(),
        teamDefaultStatusApiService.getDefaultStatuses(),
      ]);

      if (categoriesRes.done) {
        setCategories(
          (categoriesRes.body ?? []).filter(
            (cat): cat is IStatusCategoryItem => Boolean(cat.id)
          )
        );
      } else {
        setErrorMsg(
          categoriesRes.message ||
            tRef.current('loadError', { defaultValue: 'Failed to load workspace default statuses.' })
        );
      }
      if (statusesRes.done) {
        setStatuses(statusesRes.body ?? []);
      } else {
        setErrorMsg(
          statusesRes.message ||
            tRef.current('loadError', { defaultValue: 'Failed to load workspace default statuses.' })
        );
      }
    } catch {
      setErrorMsg(
        tRef.current('loadError', { defaultValue: 'Failed to load workspace default statuses.' })
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const statusesByCategory = useMemo(() => {
    const map = new Map<string, ITeamDefaultStatus[]>();
    for (const cat of categories) {
      map.set(cat.id, []);
    }
    for (const status of statuses) {
      const list = map.get(status.category_id);
      if (list) {
        list.push(status);
      }
    }
    return map;
  }, [categories, statuses]);

  const refreshIfSeeded = async () => {
    if (statuses.some(item => item.is_default)) {
      const refreshed = await teamDefaultStatusApiService.getDefaultStatuses();
      if (refreshed.done && refreshed.body) {
        setStatuses(refreshed.body);
      }
    }
  };

  const handleCreate = async (categoryId: string) => {
    const trimmed = newStatusName.trim();
    if (!trimmed) {
      message.warning(t('nameRequired', { defaultValue: 'Status name is required.' }));
      return;
    }
    if (trimmed.length > MAX_STATUS_NAME_LENGTH) {
      message.warning(
        t('nameMaxLength', {
          defaultValue: 'Status name must be 50 characters or less.',
        })
      );
      return;
    }

    const targetCategory = categories.find(cat => cat.id === categoryId);
    setIsSaving(true);
    try {
      const res = await teamDefaultStatusApiService.createDefaultStatus({
        name: trimmed,
        category_id: categoryId,
        ...(targetCategory?.is_done && newStatusIsClosed ? { is_closed: true } : {}),
      });
      if (res.done && res.body) {
        setStatuses(prev => [...prev, res.body]);
        setNewStatusName('');
        setNewStatusIsClosed(false);
        setAddingCategoryId(null);
        await refreshIfSeeded();
        message.success(t('statusCreated', { defaultValue: 'Default status added.' }));
      } else {
        message.error(
          res.message || t('createError', { defaultValue: 'Failed to create default status.' })
        );
      }
    } catch {
      message.error(t('createError', { defaultValue: 'Failed to create default status.' }));
    } finally {
      setIsSaving(false);
    }
  };

  const handleRename = async (id: string, name: string): Promise<boolean> => {
    setIsSaving(true);
    try {
      const res = await teamDefaultStatusApiService.updateDefaultStatusName(id, name);
      if (res.done) {
        setStatuses(prev =>
          prev.map(item => (item.id === id ? { ...item, name } : item))
        );
        await refreshIfSeeded();
        message.success(t('statusUpdated', { defaultValue: 'Default status updated.' }));
        return true;
      } else {
        message.error(
          res.message || t('updateError', { defaultValue: 'Failed to update default status.' })
        );
        return false;
      }
    } catch {
      message.error(t('updateError', { defaultValue: 'Failed to update default status.' }));
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleColorChange = async (id: string, color: string): Promise<boolean> => {
    setIsSaving(true);
    try {
      const res = await teamDefaultStatusApiService.updateDefaultStatusColor(id, color);
      if (res.done && res.body) {
        setStatuses(prev =>
          prev.map(item =>
            item.id === id
              ? {
                  ...item,
                  color_code: res.body.color_code,
                  color_code_dark: res.body.color_code_dark,
                }
              : item
          )
        );
        await refreshIfSeeded();
        return true;
      } else {
        message.error(
          res.message || t('updateError', { defaultValue: 'Failed to update default status.' })
        );
        return false;
      }
    } catch {
      message.error(t('updateError', { defaultValue: 'Failed to update default status.' }));
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleCategoryChange = async (id: string, categoryId: string) => {
    setIsSaving(true);
    try {
      const res = await teamDefaultStatusApiService.updateDefaultStatusCategory(id, categoryId);
      if (res.done) {
        setStatuses(prev =>
          prev.map(item =>
            item.id === id
              ? {
                  ...item,
                  category_id: categoryId,
                  is_closed: res.body?.is_closed ?? false,
                  color_code: res.body?.color_code ?? item.color_code,
                  color_code_dark: res.body?.color_code_dark ?? item.color_code_dark,
                }
              : item
          )
        );
        await refreshIfSeeded();
        message.success(t('statusUpdated', { defaultValue: 'Default status updated.' }));
      } else {
        message.error(
          res.message || t('updateError', { defaultValue: 'Failed to update default status.' })
        );
      }
    } catch {
      message.error(t('updateError', { defaultValue: 'Failed to update default status.' }));
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleClosed = async (id: string, isClosed: boolean) => {
    const target = statuses.find(item => item.id === id);
    if (!target) return;
    setIsSaving(true);
    try {
      const res = await teamDefaultStatusApiService.updateDefaultStatusCategory(
        id,
        target.category_id,
        isClosed
      );
      if (res.done) {
        setStatuses(prev =>
          prev.map(item =>
            item.id === id ? { ...item, is_closed: res.body?.is_closed ?? isClosed } : item
          )
        );
        await refreshIfSeeded();
        message.success(t('statusUpdated', { defaultValue: 'Default status updated.' }));
      } else {
        message.error(
          res.message || t('updateError', { defaultValue: 'Failed to update default status.' })
        );
      }
    } catch {
      message.error(t('updateError', { defaultValue: 'Failed to update default status.' }));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setIsSaving(true);
    try {
      const res = await teamDefaultStatusApiService.deleteDefaultStatus(id);
      if (res.done) {
        setStatuses(prev => prev.filter(item => item.id !== id));
        await refreshIfSeeded();
        message.success(t('statusDeleted', { defaultValue: 'Default status deleted.' }));
      } else {
        message.error(
          res.message || t('deleteError', { defaultValue: 'Failed to delete default status.' })
        );
      }
    } catch {
      message.error(t('deleteError', { defaultValue: 'Failed to delete default status.' }));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDragEnd = async (event: DragEndEvent, categoryId: string) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const categoryStatuses = statusesByCategory.get(categoryId) ?? [];
    const oldIndex = categoryStatuses.findIndex(s => s.id === active.id);
    const newIndex = categoryStatuses.findIndex(s => s.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reorderedCategory = arrayMove(categoryStatuses, oldIndex, newIndex);
    const nextStatuses: ITeamDefaultStatus[] = [];
    for (const cat of categories) {
      if (cat.id === categoryId) {
        nextStatuses.push(...reorderedCategory);
      } else {
        nextStatuses.push(...(statusesByCategory.get(cat.id) ?? []));
      }
    }

    const previousStatuses = statuses;
    setStatuses(nextStatuses);

    setIsSaving(true);
    try {
      const res = await teamDefaultStatusApiService.updateDefaultStatusOrder(
        nextStatuses.map(s => s.id)
      );
      if (!res.done) {
        setStatuses(previousStatuses);
        message.error(
          res.message || t('reorderError', { defaultValue: 'Failed to reorder statuses.' })
        );
      } else {
        await refreshIfSeeded();
      }
    } catch {
      setStatuses(previousStatuses);
      message.error(t('reorderError', { defaultValue: 'Failed to reorder statuses.' }));
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = () => {
    Modal.confirm({
      title: t('resetConfirmTitle', { defaultValue: 'Reset to default statuses?' }),
      content: t('resetConfirmDescription', {
        defaultValue:
          'This restores the workspace default statuses to the system defaults. Existing projects are not affected.',
      }),
      okText: t('resetButton', { defaultValue: 'Reset to defaults' }),
      cancelText: t('cancel', { defaultValue: 'Cancel' }),
      okButtonProps: { danger: true },
      onOk: async () => {
        setIsSaving(true);
        try {
          const res = await teamDefaultStatusApiService.resetDefaultStatuses();
          if (res.done && res.body) {
            setStatuses(res.body);
            message.success(
              t('resetSuccess', { defaultValue: 'Workspace default statuses reset.' })
            );
          } else {
            message.error(
              res.message || t('resetError', { defaultValue: 'Failed to reset default statuses.' })
            );
          }
        } catch {
          message.error(t('resetError', { defaultValue: 'Failed to reset default statuses.' }));
        } finally {
          setIsSaving(false);
        }
      },
    });
  };

  const cssVars = {
    '--ds-border-color': token.colorBorderSecondary,
    '--ds-border-hover': token.colorPrimaryBorderHover,
    '--ds-row-bg': token.colorBgContainer,
    '--ds-focus-ring': token.colorPrimary,
  } as React.CSSProperties;

  return (
    <div className="default-statuses-page" style={cssVars}>
      <div className="default-statuses-header">
        <div style={{ minWidth: 0, flex: '1 1 280px' }}>
          <Typography.Title level={4} style={{ marginBlockEnd: 4 }}>
            {t('pageTitle', { defaultValue: 'Default Task Statuses' })}
          </Typography.Title>
          <Typography.Text type="secondary">
            {t('pageDescription', {
              defaultValue:
                'Configure the default task statuses copied into new projects created in this workspace.',
            })}
          </Typography.Text>
        </div>

        <div className="default-statuses-header-actions">
          <Button
            icon={<ReloadOutlined />}
            disabled={isLoading || isSaving}
            onClick={handleReset}
          >
            {t('resetButton', { defaultValue: 'Reset to defaults' })}
          </Button>
          <PinRouteToNavbarButton
            name="default-statuses"
            path="/worklenz/settings/default-statuses"
            adminOnly={true}
          />
        </div>
      </div>

      {isLoading ? (
        <Card>
          <Flex justify="center" align="center" style={{ paddingBlock: 48 }}>
            <Spin size="large" />
          </Flex>
        </Card>
      ) : errorMsg ? (
        <Alert
          type="error"
          showIcon
          message={t('errorTitle', { defaultValue: 'Unable to load default statuses' })}
          description={errorMsg}
          action={
            <Button size="small" onClick={() => void loadData()}>
              {t('retry', { defaultValue: 'Retry' })}
            </Button>
          }
        />
      ) : categories.length === 0 ? (
        <Card>
          <Empty
            description={t('emptyCategories', {
              defaultValue: 'No status categories available.',
            })}
          />
        </Card>
      ) : (
        <div className="default-statuses-categories">
          {categories.map(category => {
            const catStatuses = statusesByCategory.get(category.id) ?? [];
            const catColor = isDark
              ? category.color_code_dark || category.color_code
              : category.color_code;
            const isAddingHere = addingCategoryId === category.id;

            return (
              <Card
                key={category.id}
                size="small"
                style={{ borderRadius: 8 }}
                title={
                  <Flex align="center" gap={8} wrap="wrap">
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        backgroundColor: catColor,
                        display: 'inline-block',
                        flexShrink: 0,
                      }}
                    />
                    <Typography.Text strong>{category.name}</Typography.Text>
                    <Tag>{catStatuses.length}</Tag>
                  </Flex>
                }
                extra={
                  <Button
                    size="small"
                    type="text"
                    icon={<PlusOutlined />}
                    disabled={isSaving}
                    onClick={() => {
                      setAddingCategoryId(category.id);
                      setNewStatusName('');
                      setNewStatusIsClosed(false);
                    }}
                  >
                    {t('addStatus', { defaultValue: 'Add status' })}
                  </Button>
                }
              >
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={event => void handleDragEnd(event, category.id)}
                >
                  <SortableContext
                    items={catStatuses.map(s => s.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <Flex vertical gap={8}>
                      {catStatuses.map(status => (
                        <SortableStatusRow
                          key={status.id}
                          status={status}
                          categories={categories}
                          isLastInCategory={!category.is_cancelled && catStatuses.length <= 1}
                          isDoneCategory={Boolean(category.is_done)}
                          isDark={isDark}
                          isSaving={isSaving}
                          onRename={handleRename}
                          onColorChange={handleColorChange}
                          onCategoryChange={handleCategoryChange}
                          onToggleClosed={handleToggleClosed}
                          onDelete={handleDelete}
                        />
                      ))}

                      {isAddingHere && (
                        <Flex align="center" gap={8} wrap="wrap" style={{ paddingBlockStart: 4 }}>
                          <Input
                            size="small"
                            placeholder={t('newStatusPlaceholder', {
                              defaultValue: 'Enter status name',
                            })}
                            maxLength={MAX_STATUS_NAME_LENGTH}
                            value={newStatusName}
                            onChange={e => setNewStatusName(e.target.value)}
                            onPressEnter={() => void handleCreate(category.id)}
                            onKeyDown={e => {
                              if (e.key === 'Escape') {
                                setAddingCategoryId(null);
                                setNewStatusName('');
                                setNewStatusIsClosed(false);
                              }
                            }}
                            style={{ maxWidth: 260 }}
                            autoFocus
                          />
                          {Boolean(category.is_done) && (
                            <Checkbox
                              checked={newStatusIsClosed}
                              onChange={e => setNewStatusIsClosed(e.target.checked)}
                            >
                              {t('closedBadge', { defaultValue: 'Closed' })}
                            </Checkbox>
                          )}
                          <Button
                            size="small"
                            type="primary"
                            loading={isSaving}
                            onClick={() => void handleCreate(category.id)}
                          >
                            {t('add', { defaultValue: 'Add' })}
                          </Button>
                          <Button
                            size="small"
                            onClick={() => {
                              setAddingCategoryId(null);
                              setNewStatusName('');
                            }}
                          >
                            {t('cancel', { defaultValue: 'Cancel' })}
                          </Button>
                        </Flex>
                      )}
                    </Flex>
                  </SortableContext>
                </DndContext>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default DefaultStatusesSettings;
