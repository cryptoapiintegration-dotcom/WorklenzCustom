import '@ant-design/v5-patch-for-react-19';
import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import './styles/design-tokens.css';
import './styles/sidebar-nav.css';
import './styles/task-properties.css';
import './styles/task-details-summary.css';
import './styles/performance-optimizations.css';
import './i18n';
import { Provider } from 'react-redux';
import { BrowserRouter } from 'react-router-dom';
import { store } from './app/store';
import { applyCssVariables } from './styles/colors';
import { ConfigProvider } from '@/shared/antd-imports';
import { getInitialTheme } from './utils/get-initial-theme';
import { getThemeConfig } from './config/theme.config';
import { SocketProvider } from '@/socket/socketContext';
import TaskDrawer from '@/components/task-drawer/task-drawer';
import { setProjectId, setProject } from '@/features/project/project.slice';
import {
  setSelectedTaskId,
  setShowTaskDrawer,
  setTaskLabels,
  setTaskAssignee,
} from '@/features/task-drawer/task-drawer.slice';

const theme = getInitialTheme();
applyCssVariables();
document.documentElement.classList.add(theme);
document.documentElement.style.colorScheme = theme;
(window as any).__qa = { store, setProjectId, setProject, setSelectedTaskId, setShowTaskDrawer, setTaskLabels, setTaskAssignee };

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={getThemeConfig(theme as 'light' | 'dark')}>
    <Provider store={store}>
      <BrowserRouter>
        <SocketProvider>
          <TaskDrawer />
        </SocketProvider>
      </BrowserRouter>
    </Provider>
  </ConfigProvider>
);
