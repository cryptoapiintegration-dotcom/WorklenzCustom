// Browser harness for the task drawer Details block (real components, real CSS, real store).
// Served by Vite at /e2e/details-harness.html and driven by e2e/details-layout.mjs. Not part of the
// production bundle (only index.html is a build entry).
import { harnessTheme } from './harness-boot';
import '@ant-design/v5-patch-for-react-19';
import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import '../src/index.css';
import '../src/styles/design-tokens.css';
import '../src/styles/task-properties.css';
import '../src/styles/task-details-summary.css';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import dayjs from 'dayjs';
import 'dayjs/locale/de';
import 'dayjs/locale/es';
import 'dayjs/locale/fr';
import 'dayjs/locale/it';
import 'dayjs/locale/pl';
import 'dayjs/locale/pt';
import 'dayjs/locale/sq';
import 'dayjs/locale/zh-cn';
import i18n from '../src/i18n';
import { store } from '../src/app/store';
import { fetchPriorities } from '../src/features/taskAttributes/taskPrioritySlice';
import { SocketProvider } from '../src/socket/socketContext';
import { getThemeConfig } from '../src/config/theme.config';
import { setSession } from '../src/utils/session-helper';
import TaskDetailsSection from '../src/components/task-drawer/shared/info-tab/task-details-section';
import type { ITaskFormViewModel } from '../src/types/tasks/task.types';

const params = new URLSearchParams(window.location.search);
const scenario = params.get('scenario') ?? 'all';
const width = Number(params.get('width') ?? 0);

// `?lang=de` starts in another language; `window.__setLang('fr')` switches it live (the app does the same
// in ThemeWrapper: dayjs locale app-wide + i18next language).
const DAYJS_LOCALES: Record<string, string> = { alb: 'sq', zh_cn: 'zh-cn' };
const applyLanguage = async (lng: string) => {
  dayjs.locale(DAYJS_LOCALES[lng] ?? lng);
  await i18n.changeLanguage(lng);
};
await applyLanguage(params.get('lang') ?? 'en');

setSession({ team_id: 'team-1', owner: true, business_features_enabled: true } as never);

const members = ['Ada Lovelace', 'Alan Turing', 'Grace Hopper'].map((name, index) => ({
  id: `m${index}`,
  name,
  color_code: ['#1677ff', '#52c41a', '#fa8c16'][index],
}));

const baseTask = {
  id: 'task-1',
  task_key: 'TAS-123',
  name: 'Harness task',
  priority_id: 'p-medium',
  assignee_names: [],
  labels: [],
  total_hours: 0,
  total_minutes: 0,
  billable: false,
  sub_tasks_count: 0,
  parent_task_id: null,
};

const scenarios: Record<string, Record<string, unknown>> = {
  all: {
    priority_id: 'p-high',
    assignee_names: members,
    labels: [
      { id: 'l1', name: 'Frontend', color_code: '#1677ff' },
      { id: 'l2', name: 'Design', color_code: '#722ed1' },
      { id: 'l3', name: 'Bug', color_code: '#f5222d' },
      { id: 'l4', name: 'Urgent', color_code: '#fa8c16' },
    ],
    phase_id: 'ph1',
    end_date: '2026-12-24',
    due_time: '17:30',
    total_hours: 2,
    total_minutes: 30,
    billable: true,
    recurring: true,
    schedule_id: 'sched-1',
  },
  oneLabel: {
    priority_id: 'p-high',
    labels: [{ id: 'l1', name: 'Frontend', color_code: '#1677ff' }],
  },
  few: { priority_id: 'p-high', assignee_names: members.slice(0, 1), total_hours: 1, total_minutes: 5 },
};

const viewModel = {
  task: {
    ...baseTask,
    ...(scenarios[scenario] ?? scenarios.all),
    // `?end_date=2025-12-22` picks the due date (a past year gives the long `MMM D, YYYY` chip).
    ...(params.get('end_date') ? { end_date: params.get('end_date') } : {}),
    ...(params.get('end') ? { end_date: params.get('end') } : {}),
    ...(params.get('prio') ? { priority_id: params.get('prio') } : {}),
    ...(params.get('lab1') ? { labels: [{ id: 'l1', name: params.get('lab1'), color_code: '#1677ff' }, { id: 'l2', name: 'Design', color_code: '#722ed1' }, { id: 'l3', name: 'Bug', color_code: '#f5222d' }, { id: 'l4', name: 'Urgent', color_code: '#fa8c16' }] } : {}),
    ...(params.get('labels') ? { labels: [{ id: 'lx', name: params.get('labels'), color_code: '#1677ff' }] } : {}),
  },
  priorities: [
    { id: 'p-low', name: 'Low', value: 0, color_code: '#52c41a', color_code_dark: '#52c41a' },
    { id: 'p-medium', name: 'Medium', value: 1, color_code: '#faad14', color_code_dark: '#faad14' },
    { id: 'p-high', name: 'High', value: 2, color_code: '#f5222d', color_code_dark: '#f5222d' },
  ],
  phases: [{ id: 'ph1', name: 'Phase 1', color_code: '#1677ff' }],
} as unknown as ITaskFormViewModel;

const priorities = viewModel.priorities ?? [];
store.dispatch({ type: fetchPriorities.fulfilled.type, payload: priorities });

const App = () => {
  const [model, setModel] = useState(viewModel);
  // Lets the browser test change the task like a socket update would (e.g. remove the last label).
  const [, setLanguageTick] = useState(0);
  useEffect(() => {
    (window as unknown as { __setLang: (lng: string) => Promise<void> }).__setLang = async lng => {
      await applyLanguage(lng);
      setLanguageTick(tick => tick + 1);
    };
  }, []);
  useEffect(() => {
    (window as unknown as { __patchTask: (patch: Record<string, unknown>) => void }).__patchTask =
      patch => setModel(previous => ({ ...previous, task: { ...previous.task, ...patch } }) as never);
  }, []);
  return (
    <ConfigProvider theme={getThemeConfig(harnessTheme)}>
      <Provider store={store}>
        <MemoryRouter>
          <SocketProvider>
            <div
              id="harness-drawer"
              style={{ width: width || '100%', boxSizing: 'border-box', padding: '0 0 24px' }}
            >
              <TaskDetailsSection taskFormViewModel={model} canCreateTask />
            </div>
          </SocketProvider>
        </MemoryRouter>
      </Provider>
    </ConfigProvider>
  );
};

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(<App />);
