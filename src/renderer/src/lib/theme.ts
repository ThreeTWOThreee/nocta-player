import { CUSTOM_THEME_VARS, customThemeVars, resolveTheme, themeKind, type CustomTheme, type ThemeId } from '../../../shared/themes'
import type { UiStyle } from '../../../shared/types'
import { useSettings } from '../store/settings'
import { animateThemeChange } from './transitions'

let systemDark = true

export function setSystemDark(dark: boolean): void {
  systemDark = dark
}

/** Встроенные темы живут в tokens.css по data-theme, а цвета своей темы ставятся переменными прямо на корень. */
export function applyTheme(theme: ThemeId, custom: CustomTheme): void {
  const resolved = resolveTheme(theme, systemDark)
  const root = document.documentElement
  root.dataset.theme = resolved
  root.dataset.kind = themeKind(resolved, custom)
  const vars = resolved === 'custom' ? customThemeVars(custom) : {}
  for (const name of CUSTOM_THEME_VARS) {
    if (name in vars) root.style.setProperty(name, vars[name])
    else root.style.removeProperty(name)
  }
}

export function currentKind(): 'dark' | 'light' {
  const { theme, customTheme } = useSettings.getState().settings
  return themeKind(resolveTheme(theme, systemDark), customTheme)
}

export function changeTheme(theme: ThemeId): void {
  animateThemeChange(() => useSettings.getState().update({ theme }))
}

export function changeUiStyle(uiStyle: UiStyle): void {
  animateThemeChange(() => useSettings.getState().update({ uiStyle }))
}

/** Считаем направление внутри обновления, чтобы не потерять двойное нажатие. */
export function toggleDayNight(): void {
  animateThemeChange(() => useSettings.getState().update({ theme: currentKind() === 'dark' ? 'light' : 'dark' }))
}
