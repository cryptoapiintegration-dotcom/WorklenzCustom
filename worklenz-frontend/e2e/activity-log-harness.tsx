// Browser harness for the Task Drawer Activity Log (real component, real CSS, real store; only the API call is
// stubbed). Served by Vite at /e2e/activity-log-harness.html and driven by e2e/activity-log.mjs. Not part of the
// production bundle (only index.html is a build entry).
//   ?theme=dark   ?width=520   ?plan=free (hides entries older than 90 days)   ?data=empty
import { harnessTheme } from './harness-boot';
import '@ant-design/v5-patch-for-react-19';
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../src/index.css';
import '../src/styles/design-tokens.css';
import '../src/styles/activity-log.css';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import '../src/i18n';
import { store } from '../src/app/store';
import { SocketProvider } from '../src/socket/socketContext';
import { getThemeConfig } from '../src/config/theme.config';
import { setSession } from '../src/utils/session-helper';
import { setSelectedTaskId } from '../src/features/task-drawer/task-drawer.slice';
import { taskActivityLogsApiService } from '../src/api/tasks/task-activity-logs.api.service';
import TaskDrawerActivityLog from '../src/components/task-drawer/shared/activity-log/task-drawer-activity-log';

const params = new URLSearchParams(window.location.search);
const width = Number(params.get('width') ?? 520);
const isFreePlan = params.get('plan') === 'free';

setSession({ team_id: 'team-1', owner: true, business_features_enabled: !isFreePlan } as never);

const ago = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000).toISOString();
const ada = { name: 'Ada Lovelace', color_code: '#1677ff' };
const alan = { name: 'Alan Turing', color_code: '#52c41a' };
const grace = { name: 'Grace Hopper', color_code: '#fa8c16' };
const colors = (name: string, light: string, dark: string) => ({ name, color_code: light, color_code_dark: dark });

const logs = [
  { done_by: ada, log_type: 'update', attribute_type: 'status', created_at: ago(5),
    previous_status: colors('To Do', '#d8d7d8', '#4b4b4b'), next_status: colors('In Progress', '#70a6f3', '#4382f7') },
  { done_by: alan, log_type: 'update', attribute_type: 'priority', created_at: ago(35),
    previous_priority: colors('Medium', '#ffc53d', '#d89614'), next_priority: colors('High', '#f37070', '#ff7875') },
  { done_by: grace, log_type: 'assign', attribute_type: 'assignee', created_at: ago(95), assigned_user: alan },
  { done_by: grace, log_type: 'unassign', attribute_type: 'assignee', created_at: ago(130), assigned_user: ada },
  { done_by: ada, log_type: 'create', attribute_type: 'label', created_at: ago(60 * 5), label_data: colors('Frontend', '#1677ff', '#69b1ff') },
  { done_by: ada, log_type: 'delete', attribute_type: 'label', created_at: ago(60 * 6), label_data: colors('Bug', '#f5222d', '#ff7875') },
  { done_by: alan, log_type: 'update', attribute_type: 'phase', created_at: ago(60 * 24),
    previous_phase: colors('Planning', '#b37feb', '#9254de'), next_phase: colors('Build', '#5cdbd3', '#36cfc9') },
  { done_by: alan, log_type: 'update', attribute_type: 'progress', created_at: ago(60 * 26), previous: '40', current: '60' },
  { done_by: alan, log_type: 'update', attribute_type: 'weight', created_at: ago(60 * 27), previous: '100', current: '50' },
  { done_by: grace, log_type: 'update', attribute_type: 'end_date', created_at: ago(60 * 50), previous: 'Dec 20', current: 'Dec 28' },
  { done_by: grace, log_type: 'update', attribute_type: 'name', created_at: ago(60 * 52), previous: 'Draft', current: 'Compact activity log' },
  { done_by: ada, log_type: 'update', attribute_type: 'project', created_at: ago(60 * 80),
    previous: 'Customer onboarding revamp for the enterprise segment', current: 'Platform' },
  { done_by: ada, log_type: 'update', attribute_type: 'time log', source: 'moved_from', created_at: ago(60 * 90),
    previous: 'Website redesign', current: '2h 30m' },
  { done_by: ada, log_type: 'update', attribute_type: 'time log', source: 'moved_to', created_at: ago(60 * 91),
    previous: '2h 30m', current: undefined },
  { done_by: grace, log_type: 'update', attribute_type: 'status', source: 'GitHub PR #118', created_at: ago(60 * 100),
    previous_status: colors('In Progress', '#70a6f3', '#4382f7'), next_status: colors('Done', '#75c940', '#52c41a') },
  // Older than 90 days: only visible with Business access.
  { done_by: alan, log_type: 'update', attribute_type: 'description', created_at: ago(60 * 24 * 120), previous: '', current: 'Added details' },
];

const response = params.get('data') === 'empty'
  ? { name: 'Grace Hopper', created_at: ago(60 * 24 * 200), logs: [] }
  : { name: 'Grace Hopper', created_at: ago(60 * 24 * 200), logs };

taskActivityLogsApiService.getActivityLogsByTaskId = (async () => ({ done: true, body: response })) as never;
store.dispatch(setSelectedTaskId('task-1'));

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={getThemeConfig(harnessTheme)}>
    <Provider store={store}>
      <MemoryRouter>
        <SocketProvider>
          <div
            id="harness-drawer"
            style={{ width, boxSizing: 'border-box', padding: '16px 24px 24px', background: harnessTheme === 'dark' ? '#1f1f1f' : '#ffffff' }}
          >
            <TaskDrawerActivityLog />
          </div>
        </SocketProvider>
      </MemoryRouter>
    </Provider>
  </ConfigProvider>
);
