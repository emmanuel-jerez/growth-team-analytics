import type { Theme } from "./ThemeToggle.types";

export const THEME_STORAGE_KEY = "theme-preference";

export interface ThemePreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function getBrowserThemeStorage(): ThemePreferenceStorage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function readThemePreference(
  storage: ThemePreferenceStorage | undefined,
): Theme {
  try {
    const stored: string | null = storage?.getItem(THEME_STORAGE_KEY) ?? null;
    if (stored === "light" || stored === "dark" || stored === "system") {
      return stored;
    }
  } catch {
    return "system";
  }
  return "system";
}

export function writeThemePreference(
  storage: ThemePreferenceStorage | undefined,
  theme: Theme,
): boolean {
  if (storage === undefined) return false;
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
    return true;
  } catch {
    return false;
  }
}
