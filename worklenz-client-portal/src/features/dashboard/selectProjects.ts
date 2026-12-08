import type { ClientProjectV2, ProjectsWidgetSettings } from '@/types/v2';

/** The projects the widget is set to show. Ids that are no longer shared with the user are ignored. */
export const selectProjects = (projects: ClientProjectV2[], settings?: ProjectsWidgetSettings): ClientProjectV2[] => {
  const ids = settings?.projectIds ?? 'all';
  return ids === 'all' ? projects : projects.filter(project => ids.includes(project.id));
};
