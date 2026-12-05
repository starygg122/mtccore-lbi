import { createContext, useContext } from 'react';
import type Lenis from 'lenis';

export interface TabScrollContextValue {
  scrollerRef: React.RefObject<HTMLElement | null>;
  lenisRef: React.RefObject<Lenis | null>;
  isActive: boolean;
  scrollTo: (target: number | string | HTMLElement, immediate?: boolean) => void;
}

export const TabScrollContext = createContext<TabScrollContextValue | null>(null);

export const useTabScroll = (): TabScrollContextValue | null => {
  return useContext(TabScrollContext);
};
