/** Task Drawer tabs that are removed when the instance runs the simplified UI. */
const SIMPLIFIED_UI_HIDDEN_DRAWER_TABS: readonly string[] = ['timeLog'];

/** Whether a Task Drawer tab (or `drawer_tab` deep link) may be shown for the given UI mode. */
export const isTaskDrawerTabAvailable = (tabKey: string, simplifiedUi: boolean): boolean =>
  !(simplifiedUi && SIMPLIFIED_UI_HIDDEN_DRAWER_TABS.includes(tabKey));
