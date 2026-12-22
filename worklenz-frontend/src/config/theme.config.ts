import { theme } from '@/shared/antd-imports';
import type { ThemeConfig } from 'antd';

// Density constants — keep in sync with styles/design-tokens.css (TAS-9 §3).
export const DENSITY = {
  controlHeight: 28,
  fontSize: 13,
  iconSize: 14,
  radiusControl: 8,
  navItemGap: 1,
  navItemPadStart: 8,
  navIconGap: 6,
  groupTitleFontSize: 11,
  propRowGap: 4,
} as const;

const DENSITY_FILLS = {
  light: {
    hover: 'rgba(0, 0, 0, 0.04)',
    active: 'rgba(0, 0, 0, 0.07)',
    selected: 'rgba(24, 144, 255, 0.08)',
    selectedText: '#0958d9',
  },
  dark: {
    hover: 'rgba(255, 255, 255, 0.06)',
    active: 'rgba(255, 255, 255, 0.1)',
    selected: 'rgba(23, 125, 220, 0.16)',
    selectedText: '#69b1ff',
  },
} as const;

/** Dense Menu tokens for the sidebar-style menus only (Admin Center, Project settings).
 *  The global `Menu` block below also drives the top navbar and must stay untouched. */
export const getSidebarMenuTheme = (mode: 'light' | 'dark'): ThemeConfig => ({
  components: {
    Menu: {
      itemHeight: DENSITY.controlHeight,
      itemMarginBlock: DENSITY.navItemGap,
      itemMarginInline: 0,
      itemPaddingInline: DENSITY.navItemPadStart,
      itemBorderRadius: DENSITY.radiusControl,
      fontSize: DENSITY.fontSize,
      iconSize: DENSITY.iconSize,
      collapsedIconSize: DENSITY.iconSize,
      iconMarginInlineEnd: DENSITY.navIconGap,
      itemHoverBg: DENSITY_FILLS[mode].hover,
      itemSelectedBg: DENSITY_FILLS[mode].selected,
      itemSelectedColor: DENSITY_FILLS[mode].selectedText,
      itemActiveBg: DENSITY_FILLS[mode].active,
      groupTitleFontSize: DENSITY.groupTitleFontSize,
    },
  },
});

/** Dense, borderless-friendly Select/Form tokens for the task details form. */
export const getPropertyControlTheme = (_mode: 'light' | 'dark'): ThemeConfig => ({
  components: {
    Select: {
      controlHeight: DENSITY.controlHeight,
      fontSize: DENSITY.fontSize,
      borderRadius: DENSITY.radiusControl,
      paddingSM: 6,
    },
    Form: {
      itemMarginBottom: DENSITY.propRowGap,
      verticalLabelPadding: 0,
    },
  },
});

export const getThemeConfig = (currentTheme: 'light' | 'dark'): ThemeConfig => ({
  algorithm: currentTheme === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
  token: {
    // #1890ff (light) / #177ddc (dark) is Ant Design's own light/dark primary
    // blue pairing - #1890ff reads correctly on light backgrounds but loses
    // contrast on dark ones, so dark mode uses the deeper shade instead.
    colorPrimary: currentTheme === 'dark' ? '#177ddc' : '#1890ff',
    borderRadius: 6,
    fontFamily:
      "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    colorBgLayout: currentTheme === 'dark' ? '#141414' : '#f5f5f5',
    colorBgContainer: currentTheme === 'dark' ? '#1f1f1f' : '#ffffff',
    colorText: currentTheme === 'dark' ? 'rgba(255, 255, 255, 0.85)' : 'rgba(0, 0, 0, 0.88)',
    colorTextSecondary:
      currentTheme === 'dark' ? 'rgba(255, 255, 255, 0.65)' : 'rgba(0, 0, 0, 0.65)',
    colorBorder: currentTheme === 'dark' ? '#424242' : '#d9d9d9',
    colorBorderSecondary: currentTheme === 'dark' ? '#303030' : '#f0f0f0',
    colorFillSecondary:
      currentTheme === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)',
    colorFillTertiary:
      currentTheme === 'dark' ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.04)',
  },
  components: {
    Layout: {
      siderBg: currentTheme === 'dark' ? '#141414' : '#ffffff',
      headerBg: currentTheme === 'dark' ? '#1f1f1f' : '#ffffff',
      bodyBg: currentTheme === 'dark' ? '#141414' : '#f5f5f5',
    },
    Menu: {
      colorBgContainer: 'transparent',
      itemBg: 'transparent',
      itemSelectedBg: currentTheme === 'dark' ? 'rgba(23, 125, 220, 0.15)' : '#e6f4ff',
      itemHoverBg: currentTheme === 'dark' ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.04)',
      itemSelectedColor: currentTheme === 'dark' ? '#177ddc' : '#1890ff',
      itemColor: currentTheme === 'dark' ? 'rgba(255, 255, 255, 0.85)' : 'rgba(0, 0, 0, 0.88)',
      itemMarginBlock: 4,
      itemMarginInline: 8,
      itemPaddingInline: 16,
      itemBorderRadius: 6,
    },
    Card: {
      borderRadiusLG: 8,
      paddingLG: 24,
    },
    Segmented: {
      itemSelectedBg: currentTheme === 'dark' ? '#1f1f1f' : '#ffffff',
      itemSelectedColor: currentTheme === 'dark' ? '#ffffff' : 'rgba(0, 0, 0, 0.88)',
      itemHoverBg: currentTheme === 'dark' ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.06)',
      itemColor: currentTheme === 'dark' ? 'rgba(255, 255, 255, 0.85)' : 'rgba(0, 0, 0, 0.65)',
      trackBg: currentTheme === 'dark' ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.04)',
      trackPadding: 2,
      borderRadius: 6,
      borderRadiusSM: 4,
    },
    Button: {
      borderRadius: 6,
      controlHeight: 36,
    },
    Input: {
      borderRadius: 6,
      controlHeight: 36,
    },
    Select: {
      borderRadius: 6,
      controlHeight: 36,
    },
    Table: {
      borderRadius: 8,
      headerBg: currentTheme === 'dark' ? '#1f1f1f' : '#fafafa',
    },
    Statistic: {
      contentFontSize: 28,
    },
    // AntD's Tooltip defaults to a fixed dark bubble (colorBgSpotlight is
    // colorTextBase @ 85% alpha) in BOTH light and dark themes — scope an
    // override to Tooltip alone so it follows the app's surface colors
    // instead. (colorTextLightSolid is also a shared global token — Button,
    // PillToggle, Badge, etc. rely on it staying white for solid-color
    // contrast, so it can't be changed globally, only per-component here.)
    Tooltip: {
      colorBgSpotlight: currentTheme === 'dark' ? '#1f1f1f' : '#ffffff',
      colorTextLightSolid: currentTheme === 'dark' ? 'rgba(255, 255, 255, 0.85)' : 'rgba(0, 0, 0, 0.88)',
    },
    Typography: {
      titleMarginBottom: 0,
      titleMarginTop: 0,
    },
  },
});
