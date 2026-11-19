"use client";

import { useEffect, useState } from "react";

export type PisTheme = "blue" | "white" | "gray";

const STORAGE_KEY = "pis-theme";

const THEMES: { id: PisTheme; label: string; swatch: string }[] = [
  { id: "blue", label: "蓝色底色", swatch: "#050a14" },
  { id: "white", label: "白色底色", swatch: "#f5f7fb" },
  { id: "gray", label: "灰色底色", swatch: "#3a3f48" },
];

function applyTheme(theme: PisTheme) {
  document.documentElement.dataset.theme = theme;
}

function readStoredTheme(): PisTheme {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "blue" || value === "white" || value === "gray") return value;
  } catch {
    /* ignore */
  }
  return "blue";
}

export function ThemeSwitcher() {
  const [theme, setTheme] = useState<PisTheme>("blue");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const next = readStoredTheme();
    setTheme(next);
    applyTheme(next);
    setReady(true);
  }, []);

  function select(next: PisTheme) {
    setTheme(next);
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }

  return (
    <details className="group relative">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl border border-line bg-panel/70 px-3 py-1.5 text-sm text-muted transition hover:border-accent/30 hover:text-fg">
        <span
          className="size-3.5 rounded-full border border-line"
          style={{ background: ready ? THEMES.find((item) => item.id === theme)?.swatch : "#050a14" }}
        />
        <span>风格</span>
        <span className="text-[11px] text-faint transition group-open:rotate-180">▼</span>
      </summary>
      <div className="absolute right-0 top-[calc(100%+10px)] z-50 w-48 rounded-xl border border-line bg-panel/95 p-2 shadow-[0_18px_48px_-18px_rgba(0,0,0,0.75)] backdrop-blur">
        <div className="px-2 py-1 text-[11px] text-faint">界面底色</div>
        <div className="space-y-1">
          {THEMES.map((item) => {
            const active = theme === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => select(item.id)}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm transition ${
                  active
                    ? "bg-accent/15 text-accent"
                    : "text-muted hover:bg-elevated/70 hover:text-fg"
                }`}
              >
                <span
                  className="size-4 rounded-full border border-line"
                  style={{ background: item.swatch }}
                />
                <span className="flex-1">{item.label}</span>
                {active ? <span className="text-[11px]">✓</span> : null}
              </button>
            );
          })}
        </div>
      </div>
    </details>
  );
}
