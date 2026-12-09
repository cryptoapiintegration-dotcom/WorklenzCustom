import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Flex,
  Form,
  Input,
  List,
  Modal,
  Tag,
  Tooltip,
  Typography,
} from '@/shared/antd-imports';
import { InfoCircleOutlined } from '@/shared/antd-imports';
import { theme } from 'antd';
import { useTranslation } from 'react-i18next';

import { useAppDispatch } from '@/hooks/useAppDispatch';
import { taskTemplatesApiService } from '@/api/task-templates/task-templates.api.service';
import logger from '@/utils/errorLogger';
import { decodeHtmlEntities } from '@/utils/html-entities';
import {
  ITaskTemplateGetResponse,
  ITaskTemplateSubTask,
  ITaskTemplateTask,
} from '@/types/settings/task-templates.types';
import { useAppSelector } from '@/hooks/useAppSelector';
import { setSelectedTasks } from '@/features/project/project.slice';

interface TaskTemplateDrawerProps {
  showDrawer: boolean;
  selectedTemplateId: string | null;
  onClose: () => void;
  /** Called only after a template is successfully saved. Use this to clear task selection. */
  onSaved?: () => void;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

export const MAX_TEMPLATE_DEPTH = 3;

interface ITemplateSourceTask {
  id?: string;
  name: string;
  total_minutes?: number;
  sub_tasks?: ITemplateSourceTask[];
}

/** Count all tasks in a tree up to the included levels. */
const countAllTasks = (tasks: ITaskTemplateTask[]): number => {
  return tasks.reduce((sum, task) => {
    const subtaskCount = (task.sub_tasks || []).reduce(
      (s, sub) => s + 1 + (sub.sub_tasks?.length ?? 0),
      0
    );
    return sum + 1 + subtaskCount;
  }, 0);
};

/** Count tasks nested strictly deeper than maxDepth (1-based: level 1 = top-level). */
export const countTasksBeyondDepth = (
  tasks: ITemplateSourceTask[],
  maxDepth = MAX_TEMPLATE_DEPTH,
  currentDepth = 1
): number => {
  let count = 0;
  for (const task of tasks) {
    if (currentDepth > maxDepth) {
      count += 1;
    }
    if (task.sub_tasks && task.sub_tasks.length > 0) {
      count += countTasksBeyondDepth(task.sub_tasks, maxDepth, currentDepth + 1);
    }
  }
  return count;
};

/**
 * Flatten the task tree to top-level only (strip all sub_tasks recursively).
 * Used when the user unchecks "Include subtasks hierarchy".
 * Every task — including deeply nested ones — becomes a top-level entry.
 */
const flattenToTopLevel = (tasks: ITemplateSourceTask[]): ITaskTemplateTask[] => {
  const flat: ITaskTemplateTask[] = [];
  const visit = (nodes: ITemplateSourceTask[]) => {
    for (const node of nodes) {
      flat.push({ id: node.id, name: node.name, total_minutes: node.total_minutes });
      if (node.sub_tasks && node.sub_tasks.length > 0) {
        visit(node.sub_tasks);
      }
    }
  };
  visit(tasks);
  return flat;
};

/**
 * Convert IProjectTask[] (already hierarchy-aware, built by handleOpenTemplateDrawer)
 * into a full-depth tree so deeper tasks can be detected before truncating to 3 levels.
 */
const projectTasksToSourceTasks = (projectTasks: any[]): ITemplateSourceTask[] => {
  return projectTasks.map(task => ({
    id: task.id,
    name: task.name || '',
    total_minutes: task.total_minutes ?? 0,
    ...(task.sub_tasks && task.sub_tasks.length > 0
      ? { sub_tasks: projectTasksToSourceTasks(task.sub_tasks) }
      : {}),
  }));
};

/** Truncate a source task tree to the 3-level structure supported by task templates. */
const truncateToTemplateTasks = (sourceTasks: ITemplateSourceTask[]): ITaskTemplateTask[] => {
  return sourceTasks.map(task => ({
    id: task.id,
    name: task.name || '',
    total_minutes: task.total_minutes ?? 0,
    ...(task.sub_tasks && task.sub_tasks.length > 0
      ? {
          sub_tasks: task.sub_tasks.map(sub => ({
            id: sub.id,
            name: sub.name || '',
            total_minutes: sub.total_minutes ?? 0,
            ...(sub.sub_tasks && sub.sub_tasks.length > 0
              ? {
                  sub_tasks: sub.sub_tasks.map(grand => ({
                    id: grand.id,
                    name: grand.name || '',
                    total_minutes: grand.total_minutes ?? 0,
                  })),
                }
              : {}),
          })),
        }
      : {}),
  }));
};

// ─── Sub-component: renders one subtask row + its grandchildren ──────────────

const SubTaskRow: React.FC<{ subtask: ITaskTemplateSubTask }> = ({ subtask }) => {
  const { token } = theme.useToken();

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '2px 0',
          fontSize: 13,
        }}
      >
        <span style={{ color: token.colorTextQuaternary }}>↳</span>
        <Typography.Text type="secondary" style={{ fontSize: 13 }}>
          {decodeHtmlEntities(subtask.name)}
        </Typography.Text>
        {subtask.sub_tasks && subtask.sub_tasks.length > 0 && (
          <Tag color="geekblue" style={{ cursor: 'default', fontSize: 11, padding: '0 4px' }}>
            {subtask.sub_tasks.length}
          </Tag>
        )}
      </div>

      {subtask.sub_tasks && subtask.sub_tasks.length > 0 && (
        <div style={{ paddingLeft: 20 }}>
          {subtask.sub_tasks.map((grandchild, gcIdx) => (
            <div
              key={gcIdx}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '2px 0',
                fontSize: 12,
              }}
            >
              <span style={{ color: token.colorTextQuaternary }}>↳</span>
              <Typography.Text type="secondary" style={{ fontSize: 12, opacity: 0.75 }}>
                {decodeHtmlEntities(grandchild.name)}
              </Typography.Text>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ─── Main component ──────────────────────────────────────────────────────────

const TaskTemplateDrawer = ({
  showDrawer = false,
  selectedTemplateId,
  onClose,
  onSaved,
}: TaskTemplateDrawerProps) => {
  const dispatch = useAppDispatch();
  const { t } = useTranslation('task-template-drawer');
  const { token } = theme.useToken();
  const [form] = Form.useForm();

  const [templateData, setTemplateData] = useState<ITaskTemplateGetResponse>({});
  const [sourceTasks, setSourceTasks] = useState<ITemplateSourceTask[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [creatingTemplate, setCreatingTemplate] = useState(false);
  const [updatingTemplate, setUpdatingTemplate] = useState(false);
  const [includeSubtasks, setIncludeSubtasks] = useState(true);
  const [confirmDropDeeperTasks, setConfirmDropDeeperTasks] = useState(false);

  const { selectedTasks } = useAppSelector(state => state.bulkActionReducer);
  const themeMode = useAppSelector(state => state.themeReducer?.mode);

  const hasAnySubtasks = useMemo(
    () => sourceTasks.some(task => task.sub_tasks && task.sub_tasks.length > 0),
    [sourceTasks]
  );

  const deeperTasksCount = useMemo(
    () => (includeSubtasks ? countTasksBeyondDepth(sourceTasks, MAX_TEMPLATE_DEPTH) : 0),
    [sourceTasks, includeSubtasks]
  );

  const isDarkTheme = themeMode === 'dark';
  const depthAlertStyle = useMemo(
    () =>
      ({
        marginBottom: 16,
        '--depth-confirm-focus-ring': isDarkTheme
          ? token.colorPrimaryTextHover
          : token.colorPrimaryTextActive,
        '--depth-confirm-focus-offset': token.colorWarningBg,
      }) as CSSProperties,
    [isDarkTheme, token.colorPrimaryTextActive, token.colorPrimaryTextHover, token.colorWarningBg]
  );

  const requiresDepthConfirmation = deeperTasksCount > 0;
  const isSaveBlockedByDepth = requiresDepthConfirmation && !confirmDropDeeperTasks;

  const isSaving = creatingTemplate || updatingTemplate;

  const resetState = () => {
    form.resetFields();
    setTemplateData({});
    setSourceTasks([]);
    setIncludeSubtasks(true);
    setConfirmDropDeeperTasks(false);
  };

  const handleClose = () => {
    if (isSaving) return;
    resetState();
    onClose();
  };

  const fetchTemplateData = async () => {
    if (!selectedTemplateId) return;
    try {
      setIsLoading(true);
      const res = await taskTemplatesApiService.getTemplate(selectedTemplateId);
      if (res.done) {
        setTemplateData(res.body);
        setSourceTasks(res.body.tasks || []);
        setConfirmDropDeeperTasks(false);
        form.setFieldsValue({ name: res.body.name });
      }
    } catch (error) {
      logger.error('Failed to fetch template data:', error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!showDrawer) return;

    if (selectedTemplateId) {
      fetchTemplateData();
      return;
    }

    const fullTree = projectTasksToSourceTasks(selectedTasks);
    setSourceTasks(fullTree);
    setTemplateData({ tasks: truncateToTemplateTasks(fullTree) });
    setConfirmDropDeeperTasks(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once when opened
  }, [showDrawer, selectedTemplateId]);

  useEffect(() => {
    if (deeperTasksCount === 0 && confirmDropDeeperTasks) {
      setConfirmDropDeeperTasks(false);
    }
  }, [deeperTasksCount, confirmDropDeeperTasks]);

  const handleRemoveTask = (index: number) => {
    if (!includeSubtasks) {
      const flattened = flattenToTopLevel(sourceTasks);
      flattened.splice(index, 1);
      setSourceTasks(flattened);
      setTemplateData({ ...templateData, tasks: flattened });
      return;
    }
    const updatedSource = [...sourceTasks];
    updatedSource.splice(index, 1);
    setSourceTasks(updatedSource);
    setTemplateData({ ...templateData, tasks: truncateToTemplateTasks(updatedSource) });
  };

  const buildPayloadTasks = (): ITaskTemplateTask[] => {
    if (!includeSubtasks) return flattenToTopLevel(sourceTasks);
    return truncateToTemplateTasks(sourceTasks);
  };

  const createTemplate = async () => {
    const values = form.getFieldsValue();
    if (!values.name) return;
    const payloadTasks = buildPayloadTasks();
    if (!payloadTasks.length) return;
    try {
      setCreatingTemplate(true);
      const res = await taskTemplatesApiService.createTemplate({
        name: values.name.trim(),
        tasks: payloadTasks,
      });
      if (res.done) {
        resetState();
        dispatch(setSelectedTasks([]));
        onSaved?.();
        onClose();
      }
    } catch (error) {
      logger.error('Failed to create template:', error);
    } finally {
      setCreatingTemplate(false);
    }
  };

  const updateTemplate = async () => {
    if (!selectedTemplateId) return;
    const values = form.getFieldsValue();
    if (!values.name) return;
    const payloadTasks = buildPayloadTasks();
    if (!payloadTasks.length) return;
    try {
      setUpdatingTemplate(true);
      const res = await taskTemplatesApiService.updateTemplate(selectedTemplateId, {
        name: values.name.trim(),
        tasks: payloadTasks,
      });
      if (res.done) {
        resetState();
        dispatch(setSelectedTasks([]));
        onSaved?.();
        onClose();
      }
    } catch (error) {
      logger.error('Failed to update template:', error);
    } finally {
      setUpdatingTemplate(false);
    }
  };

  const handleSaveTemplate = () => {
    if (isSaveBlockedByDepth) return;
    form.validateFields().then(() => {
      if (!selectedTemplateId) {
        createTemplate();
      } else {
        updateTemplate();
      }
    });
  };

  const displayTasks = useMemo((): ITaskTemplateTask[] => {
    if (!includeSubtasks) return flattenToTopLevel(sourceTasks);
    return truncateToTemplateTasks(sourceTasks);
  }, [sourceTasks, includeSubtasks]);

  const totalTaskCount = useMemo(
    () => (includeSubtasks ? countAllTasks(displayTasks) : displayTasks.length),
    [displayTasks, includeSubtasks]
  );

  const title = selectedTemplateId ? t('editTaskTemplate') : t('createTaskTemplate');

  const depthWarningDescription = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
      <Typography.Text
        className="task-template-drawer-depth-description"
        style={{
          fontSize: 13,
          wordBreak: 'normal',
          overflowWrap: 'break-word',
        }}
      >
        {t('deeperTasksWarningDescription', {
          label: t('includeSubtasks', {
            defaultValue: 'Include subtask hierarchy',
          }),
          defaultValue:
            'Task templates support up to 3 levels of nesting. Uncheck "{{label}}" to save all tasks as top-level items, or confirm below to continue without deeper tasks.',
        })}
      </Typography.Text>
      <div className="task-template-drawer-depth-confirm-wrap rounded focus-visible:ring-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--depth-confirm-focus-ring)] has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-[var(--depth-confirm-focus-offset)]">
        <Checkbox
          className="task-template-drawer-depth-confirm !items-start [word-break:normal] [overflow-wrap:break-word] [&_.ant-checkbox]:self-start [&_.ant-checkbox]:mt-[3px] [&_.ant-checkbox]:top-0 [&_.ant-checkbox-input:focus-visible+.ant-checkbox-inner]:![outline:none] [&_.ant-checkbox-input:focus-visible+.ant-checkbox-inner]:!shadow-none"
          checked={confirmDropDeeperTasks}
          onChange={e => setConfirmDropDeeperTasks(e.target.checked)}
        >
          {t('confirmDropDeeperTasks', {
            count: deeperTasksCount,
            defaultValue:
              'I understand that {{count}} task(s) deeper than level 3 will be excluded',
          })}
        </Checkbox>
      </div>
    </div>
  );

  return (
    <Modal
      className="task-template-drawer-modal"
      title={<span id="task-template-modal-title">{title}</span>}
      open={showDrawer}
      onCancel={handleClose}
      width={720}
      centered
      destroyOnHidden
      maskClosable={!isSaving}
      keyboard={!isSaving}
      aria-labelledby="task-template-modal-title"
      footer={
        <Flex justify="flex-end" gap={8}>
          <Button
            className="focus-visible:ring-2 focus-visible:ring-offset-2"
            onClick={handleClose}
            disabled={isSaving}
            aria-label={t('cancelButton')}
          >
            {t('cancelButton')}
          </Button>
          <Button
            className="focus-visible:ring-2 focus-visible:ring-offset-2"
            type="primary"
            onClick={handleSaveTemplate}
            loading={isSaving}
            disabled={isLoading || isSaveBlockedByDepth}
            aria-label={t('saveButton')}
          >
            {t('saveButton')}
          </Button>
        </Flex>
      }
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{ name: templateData?.name }}
        style={{ maxHeight: '70vh', overflowY: 'auto', paddingRight: 4 }}
      >
        <Form.Item
          name="name"
          label={t('templateNameText')}
          rules={[{ required: true, message: t('templateNameRequired') }]}
        >
          <Input
            type="text"
            maxLength={100}
            aria-label={t('templateNameText')}
            autoFocus
          />
        </Form.Item>

        {hasAnySubtasks && (
          <Form.Item style={{ marginBottom: 12 }}>
            <Checkbox
              checked={includeSubtasks}
              onChange={e => setIncludeSubtasks(e.target.checked)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {t('includeSubtasks', { defaultValue: 'Include subtask hierarchy' })}
                <Tooltip
                  title={t('subtaskHierarchyInfo', {
                    defaultValue:
                      'When checked, subtasks are saved under their parent task. When unchecked, subtasks are saved as separate main tasks.',
                  })}
                  placement="right"
                >
                  <InfoCircleOutlined style={{ fontSize: 13, opacity: 0.45, cursor: 'help' }} />
                </Tooltip>
              </span>
            </Checkbox>
          </Form.Item>
        )}

        {requiresDepthConfirmation && (
          <div className="task-template-drawer-depth-alert" style={depthAlertStyle}>
            <Alert
              type="warning"
              showIcon
              message={t('deeperTasksWarningTitle', {
                count: deeperTasksCount,
                defaultValue:
                  '{{count}} task(s) deeper than level 3 will not be included in the template',
              })}
              description={depthWarningDescription}
            />
          </div>
        )}

        <Typography.Text style={{ fontWeight: 700 }}>
          {t('selectedTasks')} ({totalTaskCount})
        </Typography.Text>

        <div style={{ marginTop: 16 }}>
          <List
            loading={isLoading}
            bordered
            dataSource={displayTasks}
            style={{
              borderRadius: token.borderRadiusLG ?? 8,
              borderColor: token.colorBorderSecondary,
            }}
            renderItem={(item, index) => (
              <List.Item>
                <div style={{ width: '100%', minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 8,
                    }}
                  >
                    <span style={{ fontWeight: 500, wordBreak: 'break-word' }}>
                      {decodeHtmlEntities(item.name)}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {item.sub_tasks && item.sub_tasks.length > 0 && (
                        <Tooltip
                          title={t('subtaskCount', {
                            count: item.sub_tasks.length,
                            defaultValue: `${item.sub_tasks.length} subtask(s)`,
                          })}
                        >
                          <Tag color="blue" style={{ cursor: 'default' }}>
                            {item.sub_tasks.length}{' '}
                            {t('subtasksLabel', { defaultValue: 'subtask(s)' })}
                          </Tag>
                        </Tooltip>
                      )}
                      <Button
                        type="link"
                        onClick={() => handleRemoveTask(index)}
                        aria-label={t('removeTask')}
                      >
                        {t('removeTask')}
                      </Button>
                    </div>
                  </div>

                  {item.sub_tasks && item.sub_tasks.length > 0 && (
                    <div style={{ marginTop: 6, paddingLeft: 16 }}>
                      {item.sub_tasks.map((subtask, subIndex) => (
                        <SubTaskRow key={subIndex} subtask={subtask} />
                      ))}
                    </div>
                  )}
                </div>
              </List.Item>
            )}
          />
        </div>
      </Form>
    </Modal>
  );
};

export default TaskTemplateDrawer;
