import { ConfigProvider, Menu, MenuProps } from '@/shared/antd-imports';
import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { adminCenterItems } from '../../../lib/admin-center-constants';
import { getSidebarMenuTheme } from '@/config/theme.config';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { isBusinessPlan } from '@/utils/subscription-utils';
import { ISUBSCRIPTION_TYPE } from '@/shared/constants';

const AdminCenterSidebar: React.FC = () => {
  const { t } = useTranslation('admin-center/sidebar');
  const location = useLocation();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const authService = useAuthService();
  const currentSession = authService.getCurrentSession();

  type MenuItem = Required<MenuProps>['items'][number];
  const isSelfHosted = currentSession?.subscription_type === ISUBSCRIPTION_TYPE.SELF_HOSTED;
  const isOwnerOrAdmin = authService.isOwnerOrAdmin();

  const menuItems = adminCenterItems.filter(item => {
    if (item.key === 'settings') {
      return isBusinessPlan(currentSession);
    }
    if (item.selfHostedExcluded && isSelfHosted) {
      return false;
    }
    if (item.ownerOrAdminOnly && !isOwnerOrAdmin) {
      return false;
    }
    return true;
  });

  const items: MenuItem[] = menuItems.map(item => ({
    key: item.key,
    icon: item.icon,
    label: (
      <Link to={`/worklenz/admin-center/${item.endpoint}`}>
        {t(item.name, { defaultValue: item.defaultValue })}
      </Link>
    ),
  }));

  return (
    <ConfigProvider theme={getSidebarMenuTheme(themeMode)}>
      <Menu
        className="wl-sidebar-menu"
        items={items}
        selectedKeys={[location.pathname.split('/worklenz/admin-center/')[1] || '']}
        mode="vertical"
        style={{ border: 'none', width: '100%' }}
      />
    </ConfigProvider>
  );
};

export default AdminCenterSidebar;
