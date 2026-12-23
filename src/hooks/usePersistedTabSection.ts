import { useCallback, useEffect } from 'react';
import { useTabStore } from '../stores/useTabStore';

/**
 * Persists a module's active SecondarySidebar sub-tab (`secView`) directly inside
 * `useTabStore.tabSections` (backed by per-user `localStorage`) so pressing F5
 * restores both the open tab and the exact active sub-page inside it,
 * and external callers (`CommandPalette`, `ShiftDraftBanner`) update it immediately.
 */
export function usePersistedTabSection<T extends string>(
  tabId: string,
  defaultSection: T,
  allowedValues?: readonly T[]
): [T, (next: T | ((prev: T) => T)) => void] {
  const stored = useTabStore((s) => s.tabSections[tabId]);
  const setTabSection = useTabStore((s) => s.setTabSection);

  const isStoredValid = Boolean(
    stored && (!allowedValues || allowedValues.includes(stored as T))
  );
  const section: T = isStoredValid ? (stored as T) : defaultSection;

  useEffect(() => {
    if (!isStoredValid) {
      setTabSection(tabId, defaultSection);
    }
  }, [isStoredValid, tabId, defaultSection, setTabSection]);

  const setSection = useCallback(
    (next: T | ((prev: T) => T)) => {
      const currentStored = useTabStore.getState().tabSections[tabId];
      const currentVal: T =
        currentStored && (!allowedValues || allowedValues.includes(currentStored as T))
          ? (currentStored as T)
          : defaultSection;
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(currentVal) : next;
      setTabSection(tabId, resolved);
    },
    [tabId, defaultSection, allowedValues, setTabSection]
  );

  return [section, setSection];
}
