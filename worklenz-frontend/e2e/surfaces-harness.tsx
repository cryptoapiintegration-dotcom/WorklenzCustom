// Browser harness for the other surfaces PR #50 touched (sidebars, collapsed rail, sub-task rows, drawer
// status control). Real components, real CSS, real store. Driven by e2e/icon-centering.mjs:
//   ?surface=home|planner|settings|admin|reporting|analytics|projectsettings|subtasks|status  &theme=light|dark  &collapsed=1
import { harnessTheme } from './harness-boot';
import '@ant-design/v5-patch-for-react-19';
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../src/index.css';
import '../src/styles/design-tokens.css';
import '../src/styles/sidebar-nav.css';
import '../src/styles/task-properties.css';
import '../src/styles/task-details-summary.css';
import '../src/i18n';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import { store } from '../src/app/store';
import { setCollapsed } from '../src/features/navigation/navPreferences.slice';
import { setTaskHierarchyDepth } from '../src/features/task-drawer/task-drawer.slice';
import { SocketProvider } from '../src/socket/socketContext';
import { getThemeConfig } from '../src/config/theme.config';
import { setSession } from '../src/utils/session-helper';
import HomeLeftSidebar from '../src/pages/home/home-left-sidebar/HomeLeftSidebar';
import PlannerLeftSidebar from '../src/features/schedule/PlannerLeftSidebar';
import SettingSidebar from '../src/pages/settings/sidebar/settings-sidebar';
import AdminCenterSidebar from '../src/pages/admin-center/sidebar/sidebar';
import ReportingSider from '../src/pages/reporting/sidebar/reporting-sider';
import AnalyticsSidebar from '../src/components/reporting/analytics/AnalyticsSidebar';
import { ProjectSettingsNav } from '../src/components/projects/project-settings-modal/components/ProjectSettingsNav';
import { SettingOutlined, LockOutlined, TeamOutlined } from '@ant-design/icons';
import SubTaskTable from '../src/components/task-drawer/shared/info-tab/subtask-table';
import TaskDrawerStatusDropdown from '../src/components/task-drawer/task-drawer-status-dropdown/task-drawer-status-dropdown';
import i18n from '../src/i18n';
import type { ITaskStatus } from '../src/types/tasks/taskStatus.types';

const params = new URLSearchParams(window.location.search);
const surface = params.get('surface') ?? 'home';
const collapsed = params.get('collapsed') === '1';

setSession({ team_id: 'team-1', owner: true, is_admin: true, business_features_enabled: true } as never);
store.dispatch(setCollapsed(collapsed));
store.dispatch(setTaskHierarchyDepth({ taskId: null, depth: 0 } as never));

const members = [
  { name: 'Ada Lovelace', color_code: '#1677ff' },
  { name: 'Alan Turing', color_code: '#52c41a' },
  { name: 'Grace Hopper', color_code: '#fa8c16' },
];
const subTasks = [
  { id: 's1', name: 'Design the schema', status_name: 'To Do', status_color: '#d9d9d9', status_color_dark: '#8c8c8c', is_todo: true, priority_name: 'High', priority_color: '#f5222d', priority_color_dark: '#f5222d', names: members.slice(0, 2), sub_tasks_count: 2 },
  { id: 's2', name: 'Implement the API', status_name: 'In Progress', status_color: '#1677ff', status_color_dark: '#4096ff', is_doing: true, priority_name: 'Critical', priority_color: '#a8071a', priority_color_dark: '#ff7875', names: members.slice(0, 1) },
  { id: 's3', name: 'Ship it', status_name: 'Done', status_color: '#52c41a', status_color_dark: '#73d13d', is_done: true, priority_name: 'Low', names: members },
] as never[];
const statuses = [
  { id: 'st1', name: 'To Do', color_code: '#d9d9d9', color_code_dark: '#8c8c8c', is_todo: true },
  { id: 'st2', name: 'In Progress', color_code: '#1677ff', color_code_dark: '#4096ff', is_doing: true },
  { id: 'st3', name: 'Done', color_code: '#52c41a', color_code_dark: '#73d13d', is_done: true },
] as ITaskStatus[];

const render = () => {
  switch (surface) {
    case 'planner':
      return <PlannerLeftSidebar activeView="schedule" onViewChange={() => undefined} />;
    case 'settings':
      return <SettingSidebar />;
    case 'admin':
      return <AdminCenterSidebar />;
    case 'reporting':
      return <ReportingSider />;
    case 'analytics':
      return <AnalyticsSidebar />;
    case 'projectsettings':
      return (
        <ProjectSettingsNav
          activeKey="general"
          onSelect={() => undefined}
          sections={[
            { key: 'general', label: 'General', icon: <SettingOutlined />, children: null },
            { key: 'privacy', label: 'Privacy', icon: <LockOutlined />, children: null },
            { key: 'phases', label: 'Phases', icon: <TeamOutlined />, children: null },
            { key: 'dangerZone', label: 'Danger zone', icon: <LockOutlined />, children: null },
          ]}
        />
      );
    case 'subtasks':
      return (
        <div id="surface" style={{ width: '100%', boxSizing: 'border-box', padding: '0 16px' }}>
          <SubTaskTable subTasks={subTasks} loadingSubTasks={false} refreshSubTasks={() => undefined} canCreateTask t={i18n.t.bind(i18n) as never} />
        </div>
      );
    case 'status':
      return (
        <div id="surface" style={{ padding: 16 }}>
          <TaskDrawerStatusDropdown statuses={statuses} task={{ id: 't1', status_id: 'st2' } as never} teamId="team-1" />
        </div>
      );
    default:
      return <HomeLeftSidebar activeView="overview" onViewChange={() => undefined} />;
  }
};

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={getThemeConfig(harnessTheme)}>
    <Provider store={store}>
      <MemoryRouter initialEntries={['/worklenz/settings/profile']}>
        <SocketProvider>
          <div id="surface-host" style={{ background: harnessTheme === 'dark' ? '#141414' : '#fff', minHeight: '100vh' }}>
            {render()}
          </div>
        </SocketProvider>
      </MemoryRouter>
    </Provider>
  </ConfigProvider>
);
