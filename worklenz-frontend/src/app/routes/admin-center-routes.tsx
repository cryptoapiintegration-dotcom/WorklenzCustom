import { RouteObject } from 'react-router-dom';
import { Suspense } from 'react';
import { adminCenterItems } from '@/lib/admin-center-constants';
import { Navigate } from 'react-router-dom';
import { useAuthService } from '@/hooks/useAuth';
import { useAuditLogPermissions } from '@/hooks/useAuditLogPermissions';
import { SuspenseFallback } from '@/components/suspense-fallback/suspense-fallback';
import AdminCenterLayout from '@/layouts/AdminCenterLayout';
import { SelfHostedRouteGuard } from '@/components/self-hosted/SelfHostedRouteGuard';

const AdminCenterGuard = ({ children }: { children: React.ReactNode }) => {
  const isOwnerOrAdmin = useAuthService().isOwnerOrAdmin();

  if (!isOwnerOrAdmin) {
    return <Navigate to="/worklenz/unauthorized" replace />;
  }

  return <>{children}</>;
};

/**
 * Per-page guard for pages that must stay Owner/Admin-only even if the Admin Center as a
 * whole is ever opened to more roles (e.g. Security > Audit Log, Audit log spec).
 */
const OwnerOrAdminRouteGuard = ({ children }: { children: React.ReactNode }) => {
  const { canViewAuditLog } = useAuditLogPermissions();

  if (!canViewAuditLog) {
    return <Navigate to="/worklenz/unauthorized" replace />;
  }

  return <>{children}</>;
};

const adminCenterRoutes: RouteObject[] = [
  {
    path: 'admin-center',
    element: (
      <AdminCenterGuard>
        <AdminCenterLayout />
      </AdminCenterGuard>
    ),
    children: adminCenterItems.map(item => {
      const suspendedPage = <Suspense fallback={<SuspenseFallback />}>{item.element}</Suspense>;
      // SaaS-only pages (Billing) are not reachable by URL on self-hosted installs either.
      const page = item.selfHostedExcluded ? (
        <SelfHostedRouteGuard redirectTo="/worklenz/admin-center/overview">
          {suspendedPage}
        </SelfHostedRouteGuard>
      ) : (
        suspendedPage
      );
      return {
        path: item.endpoint,
        element: item.ownerOrAdminOnly ? <OwnerOrAdminRouteGuard>{page}</OwnerOrAdminRouteGuard> : page,
      };
    }),
  },
];

export default adminCenterRoutes;
