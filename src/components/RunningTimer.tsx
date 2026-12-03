"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "./AppProvider";
import { useEntriesRealtime } from "./useEntriesRealtime";
import { formatElapsed } from "@/lib/time";

/** Fired by the timer page right after start/stop so the indicator updates instantly. */
export const TIMER_CHANGED_EVENT = "tim:timer-changed";

const APP_TITLE = "Time is Money";
const ALERT_COLOR = "#e5392a";

const REMINDER_KEY = "tim:reminder-minutes";
const DEFAULT_REMINDER_MINUTES = 15;

interface RunningValue {
  startedAt: string | null;
  /** Minutes between sound reminders while running; 0 = off. */
  reminderMinutes: number;
  setReminderMinutes: (m: number) => void;
}

const RunningContext = createContext<RunningValue>({
  startedAt: null,
  reminderMinutes: DEFAULT_REMINDER_MINUTES,
  setReminderMinutes: () => {},
});

export function useRunningTimer() {
  return useContext(RunningContext);
}

type BadgeNavigator = Navigator & {
  setAppBadge?: (n?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

/**
 * Installed app (Windows/macOS/Android): blink a badge on the taskbar/dock icon.
 * Browsers expose no "flash taskbar button" API to web pages; the Badging API is the
 * closest thing and works for installed PWAs in Chrome and Edge.
 */
function setTaskbarBadge(on: boolean) {
  const nav = navigator as BadgeNavigator;
  try {
    if (on) nav.setAppBadge?.()?.catch(() => {});
    else nav.clearAppBadge?.()?.catch(() => {});
  } catch {
    // not supported
  }
}

/**
 * Calls `fn` every `ms`, driven by a Web Worker. Chrome/Edge throttle timers in minimized
 * or hidden windows (down to once a minute), but not timers inside workers, so this keeps
 * the taskbar badge blinking while the app is minimized. Falls back to setInterval.
 */
function everySecond(fn: () => void, ms = 1000): () => void {
  try {
    const src = `setInterval(() => postMessage(0), ${ms});`;
    const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
    const worker = new Worker(url);
    worker.onmessage = () => fn();
    return () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
  } catch {
    const t = setInterval(fn, ms);
    return () => clearInterval(t);
  }
}

/** Red dot favicon, drawn once on a canvas. */
function makeAlertFavicon(): string | null {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = ALERT_COLOR;
    ctx.beginPath();
    ctx.arc(32, 32, 28, 0, Math.PI * 2);
    ctx.fill();
    return c.toDataURL("image/png");
  } catch {
    return null;
  }
}

/**
 * Tracks whether this user has a running timer (on any device) and, while it runs,
 * blinks the browser tab (title + favicon) and the mobile status bar (theme-color)
 * so it's hard to forget it's on.
 */
export function RunningTimerProvider({ children }: { children: React.ReactNode }) {
  const { supabase, profile } = useApp();
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [reminderMinutes, setReminderState] = useState(DEFAULT_REMINDER_MINUTES);
  const audioRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(REMINDER_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved !== null && Number.isFinite(Number(saved))) setReminderState(Number(saved));
    } catch {
      // ignore
    }
  }, []);

  // Browsers only allow sound after a user gesture, so create/resume the audio context on the first one.
  const getAudio = useCallback(() => {
    if (!audioRef.current) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      audioRef.current = new AC();
    }
    if (audioRef.current.state === "suspended") audioRef.current.resume().catch(() => {});
    return audioRef.current;
  }, []);

  useEffect(() => {
    const unlock = () => getAudio();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [getAudio]);

  const beep = useCallback(() => {
    const ctx = getAudio();
    if (!ctx) return;
    // Three short rising beeps.
    [0, 0.25, 0.5].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + offset;
      osc.type = "sine";
      osc.frequency.value = 660 + i * 220;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.2);
    });
  }, [getAudio]);

  const setReminderMinutes = useCallback(
    (m: number) => {
      setReminderState(m);
      try {
        localStorage.setItem(REMINDER_KEY, String(m));
      } catch {
        // ignore
      }
      if (m > 0) beep(); // preview, and it unlocks audio
    },
    [beep],
  );

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("time_entries")
      .select("started_at")
      .eq("user_id", profile.id)
      .is("ended_at", null)
      .maybeSingle();
    setStartedAt((data as { started_at: string } | null)?.started_at ?? null);
  }, [supabase, profile.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    window.addEventListener(TIMER_CHANGED_EVENT, load);
    return () => window.removeEventListener(TIMER_CHANGED_EVENT, load);
  }, [load]);

  useEntriesRealtime(profile.id, load);

  useEffect(() => {
    if (!startedAt) return;

    const icons = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'));
    const originalIcons = icons.map((l) => l.href);
    const themeMetas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
    const originalThemes = themeMetas.map((m) => m.content);
    const alertIcon = makeAlertFavicon();
    const start = new Date(startedAt).getTime();

    let on = true;
    const tick = () => {
      const elapsed = formatElapsed((Date.now() - start) / 1000);
      document.title = `${on ? "🔴" : "⚪"} ${elapsed} · ${APP_TITLE}`;
      if (alertIcon) icons.forEach((l, i) => (l.href = on ? alertIcon : originalIcons[i]));
      themeMetas.forEach((m, i) => (m.content = on ? ALERT_COLOR : originalThemes[i]));
      setTaskbarBadge(on);
      on = !on;
    };
    tick();
    const stopTicking = everySecond(tick);

    return () => {
      stopTicking();
      document.title = APP_TITLE;
      icons.forEach((l, i) => (l.href = originalIcons[i]));
      themeMetas.forEach((m, i) => (m.content = originalThemes[i]));
      setTaskbarBadge(false);
    };
  }, [startedAt]);

  // Sound reminder every `reminderMinutes` of running time (not right away after a reload).
  useEffect(() => {
    if (!startedAt || reminderMinutes <= 0) return;
    const start = new Date(startedAt).getTime();
    const bucket = () => Math.floor((Date.now() - start) / (reminderMinutes * 60_000));
    let last = bucket();
    return everySecond(() => {
      const b = bucket();
      if (b > last) beep();
      last = b;
    });
  }, [startedAt, reminderMinutes, beep]);

  const value = useMemo(
    () => ({ startedAt, reminderMinutes, setReminderMinutes }),
    [startedAt, reminderMinutes, setReminderMinutes],
  );
  return <RunningContext.Provider value={value}>{children}</RunningContext.Provider>;
}
