import { useCallback, useEffect, useState } from 'react';
import { useTabStore } from '../stores/useTabStore';

/**
 * Persists a module's active SecondarySidebar sub-tab (`secView`) inside
 * `useTabStore.tabSections` (backed by per-user `localStorage`) so pressing F5
 * restores both the open tab and the exact active sub-page inside it.
 */
export function usePersistedTabSection<T extends string>(
  tabId: string,
  defaultSection: T,
  allowedValues?: readonly T[]
): [T, (next: T | ((prev: T) => T)) => void] {
  const stored = useTabStore((s) => s.tabSections[tabId]);
  const setTabSection = useTabStore((s) => s.setTabSection);

  const resolveInitial = (): T => {
    if (stored && (!allowedValues || allowedValues.includes(stored as T))) {
      return stored as T;
    }
    return defaultSection;
  };

  const [section, setSectionState] = useState<T>(resolveInitial);

  useEffect(() => {
    setTabSection(tabId, section);
  }, [tabId, section, setTabSection]);

  const setSection = useCallback(
    (next: T | ((prev: T) => T)) => {
      setSectionState((prev) => {
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        setTabSection(tabId, resolved);
        return resolved;
      });
    },
    [tabId, setTabSection]
  );

  return [section, setSection];
}
