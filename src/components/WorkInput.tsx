"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useApp } from "./AppProvider";

/**
 * Distinct "Work" descriptions this user has entered, most recent first.
 * `latest` is the description of the most recent entry (used as the default).
 */
export function useRecentWorks(userId?: string) {
  const { supabase, profile } = useApp();
  const uid = userId ?? profile.id;
  const [works, setWorks] = useState<string[]>([]);
  const [latest, setLatest] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const { data } = await supabase
      .from("time_entries")
      .select("work, started_at")
      .eq("user_id", uid)
      .order("started_at", { ascending: false })
      .limit(500);
    const rows = (data as { work: string }[] | null) ?? [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const r of rows) {
      const w = r.work?.trim();
      if (!w) continue;
      const key = w.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(w);
    }
    setWorks(list);
    setLatest(list[0] ?? null);
  }, [supabase, uid]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload();
  }, [reload]);

  return { works, latest, reload };
}

/** Text input with a dropdown of earlier descriptions: type to filter, tap to pick. */
export function WorkInput({
  id,
  value,
  onChange,
  onCommit,
  suggestions,
  placeholder = "What did you do?",
  disabled,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  /** Called when the user is done (blur, Enter or picking a suggestion). */
  onCommit?: (v: string) => void;
  suggestions: string[];
  placeholder?: string;
  disabled?: boolean;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [filterText, setFilterText] = useState<string | null>(null); // null = show all
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = (filterText ?? "").trim().toLowerCase();
    const list = q ? suggestions.filter((s) => s.toLowerCase().includes(q)) : suggestions;
    return list.slice(0, 50);
  }, [suggestions, filterText]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  function pick(s: string) {
    onChange(s);
    onCommit?.(s);
    setOpen(false);
    setActive(-1);
    setFilterText(null);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      if (open && active >= 0 && filtered[active]) {
        e.preventDefault();
        pick(filtered[active]);
      } else {
        setOpen(false);
        onCommit?.(value);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const showList = open && filtered.length > 0;

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          className="input pr-11"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.value);
            setFilterText(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          onBlur={(e) => {
            // Picking from the list moves focus inside the wrapper; don't commit twice.
            if (wrapRef.current?.contains(e.relatedTarget as Node)) return;
            onCommit?.(value);
          }}
        />
        {suggestions.length > 0 && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Show earlier descriptions"
            className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted hover:text-foreground"
            disabled={disabled}
            onClick={() => {
              setFilterText(null); // show everything, not just matches for the current text
              setOpen((o) => !o);
              setActive(-1);
              inputRef.current?.focus();
            }}
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
              <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
      </div>

      {showList && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-border bg-surface py-1 shadow-lg"
        >
          {filtered.map((s, i) => (
            <li key={s} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={`w-full truncate px-3 py-2.5 text-left text-sm ${
                  i === active ? "bg-accent-soft text-accent" : "hover:bg-background"
                } ${s === value ? "font-medium" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(s)}
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
