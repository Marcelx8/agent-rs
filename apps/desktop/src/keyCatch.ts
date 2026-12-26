/**
 * Reads a key combination for the "Key to hold" box. No React and no DOM, so
 * scripts/keyCatch.test.mjs can check it.
 */
export interface KeyPress {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** "Ctrl+Alt+V" from a key press, in the form the hotkey wants. */
export function accelerator(e: KeyPress): string | null {
  const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean) as string[];
  const c = e.code;
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(c)) key = c.slice(3);
  else if (/^Digit\d$/.test(c)) key = c.slice(5);
  else if (/^F\d{1,2}$/.test(c)) key = c;
  else if (["Space", "Backquote", "Pause", "ScrollLock", "Insert", "Home", "End", "PageUp", "PageDown"].includes(c)) key = c;
  if (!key) return null;
  // A bare letter would fire while you type, so letters need a modifier.
  if (!mods.length && !/^F\d/.test(key) && !["Pause", "ScrollLock", "Insert"].includes(key)) return null;
  return [...mods, key].join("+");
}

/**
 * Tells a combination that another app holds. Windows gives that app the
 * press, and the page only sees the key come up again.
 */
export function keyCatcher() {
  const down = new Set<string>();
  let last: KeyPress | null = null;
  return {
    down(e: KeyPress): string | null {
      down.add(e.code);
      last = e;
      return accelerator(e);
    },
    /** The combination whose press never came, if this is one. */
    up(e: KeyPress): string | null {
      if (down.delete(e.code) || !last) return null;
      // The modifiers may have been let go first, so go by the last press.
      return accelerator({ code: e.code, ctrlKey: last.ctrlKey, altKey: last.altKey, shiftKey: last.shiftKey, metaKey: last.metaKey });
    },
  };
}
