import React from 'react';
import { useTranslation } from 'react-i18next';
import PillToggle from '../PillToggle';

export type AssignedByMeTab = 'active' | 'completed';

interface AssignedByMeTabsProps {
  value: AssignedByMeTab;
  onChange: (value: AssignedByMeTab) => void;
  /** ID панели, содержимое которой переключают вкладки. */
  panelId: string;
}

/** The "Active | Recently completed" switch shared by the Home widget and My Tasks. */
export const AssignedByMeTabs: React.FC<AssignedByMeTabsProps> = ({ value, onChange, panelId }) => {
  const { t } = useTranslation('home');
  return (
    <PillToggle<AssignedByMeTab>
      value={value}
      onChange={onChange}
      selectionRole="tab"
      tabPanelId={panelId}
      ariaLabel={t('completedByMe.tabsLabel', { defaultValue: 'Tasks assigned by me' })}
      options={[
        { value: 'active', label: t('completedByMe.tabActive', { defaultValue: 'Active' }) },
        {
          value: 'completed',
          label: t('completedByMe.tabCompleted', { defaultValue: 'Recently completed' }),
        },
      ]}
    />
  );
};
