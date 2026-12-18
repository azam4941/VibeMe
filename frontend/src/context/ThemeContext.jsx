import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { THEMES } from './themes';

const ThemeContext = createContext();

const STORAGE_KEY = 'vibeme-theme';

const DEFAULT_THEME = 'rose';
const isValidTheme = (id) => THEMES.some((t) => t.id === id);

function readSavedTheme() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return isValidTheme(saved) ? saved : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function ThemeProvider({ children }) {
  const [themeId, setThemeId] = useState(readSavedTheme);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', themeId);
    const chrome = THEMES.find((t) => t.id === themeId)?.chrome;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && chrome) meta.setAttribute('content', chrome);
  }, [themeId]);

  const setTheme = useCallback((id) => {
    if (!isValidTheme(id)) return;
    setThemeId(id);
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode: the choice just won't persist */ }
  }, []);

  const value = useMemo(() => ({ themeId, setTheme, themes: THEMES }), [themeId, setTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}

export default ThemeContext;
