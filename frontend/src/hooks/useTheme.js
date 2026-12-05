import { useCallback, useEffect, useState } from 'react'

/**
 * Light / dark mode. Light is the default; the choice is remembered in this
 * browser (localStorage) and applied as <html data-theme="..."> - index.html
 * applies the saved value before the app loads, so there's no flash.
 */
export const THEME_KEY = 'orbit.theme'

const current = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')

export const useTheme = () => {
  const [theme, setThemeState] = useState(current)

  // Keep every toggle in sync (e.g. another tab changed it).
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== THEME_KEY) return
      const t = e.newValue === 'dark' ? 'dark' : 'light'
      document.documentElement.dataset.theme = t
      setThemeState(t)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const setTheme = useCallback((t) => {
    document.documentElement.dataset.theme = t
    try { localStorage.setItem(THEME_KEY, t) } catch { /* private mode */ }
    setThemeState(t)
  }, [])

  return { theme, setTheme, toggle: () => setTheme(theme === 'dark' ? 'light' : 'dark') }
}
