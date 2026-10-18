/**
 * publicApi — a compile-time guard on the entry point.
 *
 * This file is not a runtime test (it does not match `*.test.ts`); it exists so
 * `tsc --noEmit` fails if a documented public export disappears or is shadowed
 * by an `export *` collision. If you add a headline export, add it here too.
 */

import {
  // initializer
  initializeUi, createGameConfig, THEME_IDS,
  // theme
  THEMES, DEFAULT_THEME_ID, activeColors, setActiveTheme, onThemeChanged, themeById,
  // styles
  drawPanel, drawDivider, drawInset, uiText, drawIcon, registerIcon, ensureNoiseTexture, intToCss,
  setUiScale, uiScale, uiPx,
  // layout
  rect, inside, inset, columns, sliderTrack, sliderHit, hitTest,
  // input
  MenuInputController,
  // menus
  MenuListPanel, MenuSidebar, clampCursor, moveCursor, buildView, themeMenuRows, applyThemeRow,
  // components
  Panel, Button, Slider, Toggle, Toast,
  // windows
  Window, WindowManager,
  // models
  OptionRow, adjustOption, activateOption, controlsColumns,
  // utils
  whenFontsReady,
} from '../index';
import type { Rect, NavEdge, UiColors, UiTheme, MenuRow, MenuPage, PanelPalette } from '../index';

export const publicValues = [
  initializeUi, createGameConfig, THEME_IDS, THEMES, DEFAULT_THEME_ID, activeColors,
  setActiveTheme, onThemeChanged, themeById, drawPanel, drawDivider, drawInset, uiText,
  drawIcon, registerIcon, ensureNoiseTexture, intToCss, setUiScale, uiScale, uiPx,
  rect, inside, inset, columns,
  sliderTrack, sliderHit, hitTest, MenuInputController, MenuListPanel, MenuSidebar,
  clampCursor, moveCursor, buildView, themeMenuRows, applyThemeRow, Panel, Button, Slider,
  Toggle, Toast, Window, WindowManager, adjustOption, activateOption, controlsColumns,
  whenFontsReady,
] as const;

export type PublicTypes = [Rect, NavEdge, UiColors, UiTheme, MenuRow, MenuPage, PanelPalette, OptionRow];
