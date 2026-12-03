import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

type Theme = "dark" | "light";
type Prefs = {
  theme: Theme;
  setTheme: (t: Theme) => void;
  timezone: string;
  setTimezone: (tz: string) => void;
};

const Ctx = createContext<Prefs | null>(null);
const DEFAULT_TZ = "America/Chicago";

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("receipts.theme") === "light" ? "light" : "dark"));
  const [timezone, setTimezone] = useState<string>(() => localStorage.getItem("receipts.tz") || DEFAULT_TZ);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("receipts.theme", theme);
  }, [theme]);
  useEffect(() => {
    localStorage.setItem("receipts.tz", timezone);
  }, [timezone]);

  return <Ctx.Provider value={{ theme, setTheme, timezone, setTimezone }}>{children}</Ctx.Provider>;
}

export function usePrefs() {
  const c = useContext(Ctx);
  if (!c) throw new Error("usePrefs outside provider");
  return c;
}

export const TIMEZONES = [
  "America/Chicago",
  "America/New_York",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Toronto",
  "Europe/London",
  "UTC",
];
