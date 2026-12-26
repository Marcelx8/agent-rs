/** True in the Mac app, where shortcuts use Cmd instead of Ctrl. */
export const isMac = /Mac|iPhone|iPad/.test(
  (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent,
);

/** The modifier key's name as shown in hints: "⌘" on a Mac, "Ctrl" elsewhere. */
export const MOD = isMac ? "⌘" : "Ctrl";

/** A shortcut as text, like "⌘M" on a Mac or "Ctrl+M" elsewhere. */
export const shortcut = (key: string) => (isMac ? `⌘${key}` : `Ctrl+${key}`);

/**
 * Whether a key event holds the shortcut modifier. On a Mac that's Cmd only,
 * so Ctrl keeps its usual text-editing meaning (Ctrl+B, Ctrl+N and so on).
 */
export const hasMod = (e: { ctrlKey: boolean; metaKey: boolean }) => (isMac ? e.metaKey : e.ctrlKey || e.metaKey);

/** True in the Windows app, where window capture, OCR and voice commands work. */
export const isWindows = /Win/.test(
  (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent,
);
