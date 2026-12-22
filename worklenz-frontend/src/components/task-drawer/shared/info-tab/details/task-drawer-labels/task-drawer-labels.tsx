import {
  Badge,
  Card,
  Checkbox,
  Dropdown,
  Flex,
  Form,
  Input,
  InputRef,
  List,
  Tag,
  Tooltip,
  Typography,
} from '@/shared/antd-imports';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppSelector } from '@/hooks/useAppSelector';
import { colors } from '@/styles/colors';
import { ITaskLabel } from '@/types/label.type';
import { useAuthService } from '@/hooks/useAuth';
import { SocketEvents } from '@/shared/socket-events';
import { useSocket } from '@/socket/socketContext';
import { ITaskViewModel } from '@/types/tasks/task.types';
import { TFunction } from 'i18next';
import useTabSearchParam from '@/hooks/useTabSearchParam';
import { isListTabKey } from '@/features/projects/singleProject/saved-views/saved-view-config';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { setTaskLabels } from '@/features/task-drawer/task-drawer.slice';
import { updateTaskLabel, addMissingLabelsToFilter } from '@/features/tasks/tasks.slice';
import { updateEnhancedKanbanTaskLabels } from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { ILabelsChangeResponse } from '@/types/tasks/taskList.types';
import { PlusOutlined, CloseOutlined } from '@/shared/antd-imports';

/** Labels shown inline before collapsing the rest into a `+N` chip. */
const MAX_VISIBLE_LABELS = 3;

interface TaskDrawerLabelsProps {
  task: ITaskViewModel;
  t: TFunction;
  isGuest?: boolean;
}

const TaskDrawerLabels = ({ task, t, isGuest = false }: TaskDrawerLabelsProps) => {
  const { socket } = useSocket();
  const dispatch = useAppDispatch();
  const labelInputRef = useRef<InputRef>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const { labels } = useAppSelector(state => state.taskLabelsReducer);
  const [labelList, setLabelList] = useState<ITaskLabel[]>([]);

  const currentSession = useAuthService().getCurrentSession();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const { tab } = useTabSearchParam();
  const handleLabelChange = (label: ITaskLabel) => {
    try {
      const labelData = {
        task_id: task.id,
        label_id: label.id,
        parent_task: task.parent_task_id,
        team_id: currentSession?.team_id,
      };
      socket?.emit(SocketEvents.TASK_LABELS_CHANGE.toString(), JSON.stringify(labelData));
      setSearchQuery('');
      socket?.once(SocketEvents.TASK_LABELS_CHANGE.toString(), (data: ILabelsChangeResponse) => {
        dispatch(setTaskLabels(data));
        if (isListTabKey(tab)) {
          dispatch(updateTaskLabel(data));
        }
        if (tab === 'board') {
          dispatch(updateEnhancedKanbanTaskLabels(data));
        }
        // Merge any labels not yet in the filter list — no API call, no selected-state reset.
        if (data.all_labels?.length) {
          dispatch(addMissingLabelsToFilter(data.all_labels));
        }
      });
    } catch (error) {
      console.error('Error changing label:', error);
    }
  };

  const handleCreateLabel = () => {
    if (!searchQuery.trim()) return;
    const labelData = {
      task_id: task.id,
      label: searchQuery.trim(),
      parent_task: task.parent_task_id,
      team_id: currentSession?.team_id,
    };
    socket?.emit(SocketEvents.CREATE_LABEL.toString(), JSON.stringify(labelData));
    setSearchQuery('');
    socket?.once(SocketEvents.CREATE_LABEL.toString(), (data: ILabelsChangeResponse) => {
        dispatch(setTaskLabels(data));
        if (isListTabKey(tab)) {
          dispatch(updateTaskLabel(data));
        }
        if (tab === 'board') {
          dispatch(updateEnhancedKanbanTaskLabels(data));
        }
        // Merge the new label into the filter list — no API call, no selected-state reset.
        if (data.all_labels?.length) {
          dispatch(addMissingLabelsToFilter(data.all_labels));
        }
      });
  };

  useEffect(() => {
    setLabelList(labels as ITaskLabel[]);
  }, [labels, task?.labels]);

  // used useMemo hook for re render the list when searching
  const filteredLabelData = useMemo(() => {
    const filtered = labelList.filter(label =>
      label.name?.toLowerCase().includes(searchQuery.toLowerCase())
    );

    // Sort labels: selected ones first, then unselected ones
    return filtered.sort((a, b) => {
      const aSelected = task?.labels?.some(existingLabel => existingLabel.id === a.id) || false;
      const bSelected = task?.labels?.some(existingLabel => existingLabel.id === b.id) || false;

      if (aSelected && !bSelected) return -1;
      if (!aSelected && bSelected) return 1;
      return 0;
    });
  }, [labelList, searchQuery, task?.labels]);

  const labelDropdownContent = (
    <Card
      className="custom-card"
      styles={{ body: { padding: 8, overflow: 'hidden', overflowY: 'auto', maxHeight: '255px' } }}
    >
      <Flex vertical gap={8}>
        <Input
          ref={labelInputRef}
          value={searchQuery}
          onChange={e => setSearchQuery(e.currentTarget.value)}
          placeholder={t('taskInfoTab.labels.labelInputPlaceholder')}
          onKeyDown={e => {
            const isLabel = filteredLabelData.findIndex(
              label => label.name?.toLowerCase() === searchQuery.toLowerCase()
            );
            if (isLabel === -1) {
              if (e.key === 'Enter') {
                handleCreateLabel();
              }
            }
          }}
        />

        <List style={{ padding: 0, maxHeight: 300, overflow: 'scroll' }}>
          {filteredLabelData.length ? (
            filteredLabelData.map(label => (
              <List.Item
                className={themeMode === 'dark' ? 'custom-list-item dark' : 'custom-list-item'}
                key={label.id}
                style={{
                  display: 'flex',
                  justifyContent: 'flex-start',
                  gap: 8,
                  padding: '4px 8px',
                  border: 'none',
                  cursor: 'pointer',
                }}
                onClick={() => handleLabelChange(label)}
              >
                <Checkbox
                  id={label.id}
                  checked={
                    task?.labels
                      ? task?.labels.some(existingLabel => existingLabel.id === label.id)
                      : false
                  }
                  onChange={e => e.preventDefault()}
                >
                  <Flex gap={8}>
                    <Badge color={label.color_code} />
                    {decodeHtmlEntities(label.name)}
                  </Flex>
                </Checkbox>
              </List.Item>
            ))
          ) : (
            <Typography.Text
              style={{ color: colors.lightGray }}
              onClick={() => handleCreateLabel()}
            >
              {t('taskInfoTab.labels.labelsSelectorInputTip')}
            </Typography.Text>
          )}
        </List>
      </Flex>
    </Card>
  );

  // function to focus label input
  const handleLabelDropdownOpen = (open: boolean) => {
    if (open) {
      setTimeout(() => {
        labelInputRef.current?.focus();
      }, 0);
    }
  };


  const visibleLabels = task?.labels?.slice(0, MAX_VISIBLE_LABELS) ?? [];
  const hiddenLabels = task?.labels?.slice(MAX_VISIBLE_LABELS) ?? [];

  return (
    <Form.Item name="labels" label={t('taskInfoTab.details.labels', { defaultValue: 'Labels' })}>
      <div className="wl-label-list">
        {visibleLabels.map(label => (
          <Tag
            key={label.id}
            bordered={false}
            className="wl-label-chip"
            style={{ '--wl-label-color': label.color_code } as React.CSSProperties}
            closable={!isGuest}
            closeIcon={!isGuest && <CloseOutlined style={{ fontSize: 10 }} />}
            onClose={e => {
              e.preventDefault();
              if (!isGuest) {
                handleLabelChange(label);
              }
            }}
          >
            <span className="wl-label-chip__text">{decodeHtmlEntities(label.name)}</span>
          </Tag>
        ))}
        {hiddenLabels.length > 0 && (
          <Tooltip
            title={hiddenLabels.map(label => decodeHtmlEntities(label.name)).join(', ')}
            placement="top"
          >
            <span className="wl-label-chip wl-label-chip--more" tabIndex={0}>
              +{hiddenLabels.length}
            </span>
          </Tooltip>
        )}
        {!isGuest && (
          <Dropdown
            trigger={['click']}
            popupRender={() => labelDropdownContent}
            onOpenChange={handleLabelDropdownOpen}
          >
            <button
              type="button"
              className="wl-prop wl-prop-icon-button"
              aria-label={t('taskInfoTab.labels.addLabel', { defaultValue: 'Add label' })}
              title={t('taskInfoTab.labels.addLabel', { defaultValue: 'Add label' })}
            >
              <PlusOutlined aria-hidden="true" />
            </button>
          </Dropdown>
        )}
      </div>
    </Form.Item>
  );
};

export default TaskDrawerLabels;
