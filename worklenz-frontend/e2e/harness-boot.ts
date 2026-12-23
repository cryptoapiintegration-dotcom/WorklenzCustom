// Must be the FIRST import of a harness: it sets the theme before the Redux store is created
// (the theme slice reads `window.__THEME_STATE__` once, at module load).
const boot = new URLSearchParams(window.location.search);
export const harnessTheme: 'light' | 'dark' = boot.get('theme') === 'dark' ? 'dark' : 'light';
(window as unknown as { __THEME_STATE__: string }).__THEME_STATE__ = harnessTheme;
try {
  localStorage.setItem('theme', harnessTheme);
  localStorage.removeItem('worklenz.navPreferences');
  localStorage.setItem('worklenz.analyticsSidebar.collapsed', boot.get('collapsed') === '1' ? '1' : '0');
  localStorage.setItem('worklenz.classicReportingSidebar.collapsed', boot.get('collapsed') === '1' ? '1' : '0');
} catch {
  // storage may be unavailable; the theme still comes from __THEME_STATE__
}
for (const element of [document.documentElement, document.body]) {
  element.classList.add(harnessTheme);
  element.setAttribute('data-theme', harnessTheme);
}
document.documentElement.style.colorScheme = harnessTheme;
