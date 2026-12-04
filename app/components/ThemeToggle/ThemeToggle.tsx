import { Moon, Sun, Monitor } from "lucide-react";
import clsx from "clsx";
import React from "react";
import type { Theme, ThemeToggleProps } from "./ThemeToggle.types";
import { useThemePreference } from "./hooks/useThemePreference";

const THEME_OPTIONS: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
  { value: "dark", label: "Dark", icon: Moon },
];

export function ThemeToggle({
  isVisible,
}: ThemeToggleProps): React.ReactElement | null {
  const { theme, selectTheme } = useThemePreference();

  if (!isVisible) return null;

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className="flex items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5"
    >
      {THEME_OPTIONS.map((option) => {
        const Icon = option.icon;
        const isActive = theme === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={isActive}
            aria-label={`${option.label} theme`}
            onPointerDown={() => selectTheme(option.value)}
            className={clsx(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all",
              {
                "bg-background text-foreground shadow-sm": isActive,
                "text-muted-foreground hover:text-foreground": !isActive,
              },
            )}
          >
            <Icon className="size-3.5" />
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
