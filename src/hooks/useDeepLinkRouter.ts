import { useEffect } from 'react';
import {
  useTabStore,
  type DeepLinkOpenTarget,
  type PendingDeepLinkTarget,
} from '../stores/useTabStore';

const PENDING_DEEPLINK_SESSION_KEY = 'mtccore_pending_deeplink_v1';
const VALID_OPEN_TARGETS = new Set<DeepLinkOpenTarget>([
  'activity',
  'outstanding',
  'wo',
  'monitoring',
]);

interface StoredDeepLinkPayload {
  open: DeepLinkOpenTarget;
  id: string;
  kind?: 'activity' | 'wo' | 'pm';
}

export function parseDeepLinkFromSearch(search: string): StoredDeepLinkPayload | null {
  if (!search) return null;
  const params = new URLSearchParams(search);
  const rawOpen = (params.get('open') || '').trim().toLowerCase() as DeepLinkOpenTarget;
  const rawId = (params.get('id') || '').trim().slice(0, 128);
  const rawKind = (params.get('kind') || '').trim().toLowerCase();

  if (!VALID_OPEN_TARGETS.has(rawOpen) || !rawId) {
    return null;
  }

  const kind: 'activity' | 'wo' | 'pm' | undefined =
    rawKind === 'wo' || rawKind === 'activity' || rawKind === 'pm' ? rawKind : undefined;

  return { open: rawOpen, id: rawId, kind };
}

function stripDeepLinkParamsFromUrl(): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  if (!params.has('open') && !params.has('id') && !params.has('kind')) return;
  params.delete('open');
  params.delete('id');
  params.delete('kind');
  const nextQuery = params.toString();
  const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash || ''}`;
  window.history.replaceState({}, '', nextUrl);
}

/**
 * Dipanggil sebelum login (di `WorkspaceShell`) agar tautan `/?open=...&id=...`
 * disimpan di `sessionStorage` dan otomatis dibuka tepat setelah user selesai login.
 */
export function capturePendingDeepLinkIfPresent(): void {
  if (typeof window === 'undefined') return;
  const parsed = parseDeepLinkFromSearch(window.location.search);
  if (!parsed) return;
  try {
    window.sessionStorage.setItem(PENDING_DEEPLINK_SESSION_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore sessionStorage error
  }
}

function consumeStoredOrUrlDeepLink(): StoredDeepLinkPayload | null {
  if (typeof window === 'undefined') return null;
  const fromUrl = parseDeepLinkFromSearch(window.location.search);
  if (fromUrl) {
    try {
      window.sessionStorage.removeItem(PENDING_DEEPLINK_SESSION_KEY);
    } catch {
      // Ignore
    }
    stripDeepLinkParamsFromUrl();
    return fromUrl;
  }

  try {
    const raw = window.sessionStorage.getItem(PENDING_DEEPLINK_SESSION_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(PENDING_DEEPLINK_SESSION_KEY);
    const parsed = JSON.parse(raw) as Partial<StoredDeepLinkPayload>;
    if (
      parsed &&
      typeof parsed.open === 'string' &&
      VALID_OPEN_TARGETS.has(parsed.open as DeepLinkOpenTarget) &&
      typeof parsed.id === 'string' &&
      parsed.id.trim()
    ) {
      stripDeepLinkParamsFromUrl();
      return {
        open: parsed.open as DeepLinkOpenTarget,
        id: parsed.id.trim().slice(0, 128),
        kind:
          parsed.kind === 'wo' || parsed.kind === 'activity' || parsed.kind === 'pm'
            ? parsed.kind
            : undefined,
      };
    }
  } catch {
    // Ignore parse error
  }

  return null;
}

/**
 * Deep-Link Router untuk Chrome-Style Tabs:
 * - Menangani `/?open=activity&id=...`, `/?open=outstanding&id=...`, `/?open=wo&id=...`, `/?open=monitoring&id=...`.
 * - Membuka / mengaktifkan tab tujuan tanpa menutup tab lain yang sudah tersimpan.
 * - Membersihkan query URL via `window.history.replaceState` agar tidak berulang saat refresh.
 */
export function useDeepLinkRouter(): void {
  const currentUser = useTabStore((s) => s.currentUser);
  const openTab = useTabStore((s) => s.openTab);
  const setPendingActivitySection = useTabStore((s) => s.setPendingActivitySection);
  const setPendingWoSection = useTabStore((s) => s.setPendingWoSection);
  const setPendingSuhuSection = useTabStore((s) => s.setPendingSuhuSection);
  const setPendingDeepLink = useTabStore((s) => s.setPendingDeepLink);

  useEffect(() => {
    if (!currentUser) return;

    const processTarget = () => {
      const target = consumeStoredOrUrlDeepLink();
      if (!target) return;

      const nonce = Date.now();
      const deepPayload: PendingDeepLinkTarget = {
        open: target.open,
        id: target.id,
        kind: target.kind,
        nonce,
      };

      if (target.open === 'activity') {
        setPendingActivitySection({ view: 'history', nonce });
        setPendingDeepLink(deepPayload);
        openTab({
          id: 'tab-act-logbook',
          moduleKey: 'act_logbook',
          title: 'Activity (Logbook Shift)',
          defaultSubTabTitle: 'Dashboard Activity',
        });
        return;
      }

      if (target.open === 'outstanding') {
        const isWoOutstanding =
          target.kind === 'wo' || /^wo[\s\-_#]/i.test(target.id);
        if (isWoOutstanding) {
          setPendingWoSection({ view: 'outstanding', nonce });
          setPendingDeepLink({ ...deepPayload, kind: 'wo' });
          openTab({
            id: 'tab-wo-main',
            moduleKey: 'wo_list',
            title: 'Work Order (WO)',
            defaultSubTabTitle: 'Outstanding WO',
          });
        } else {
          setPendingActivitySection({ view: 'outstanding', nonce });
          setPendingDeepLink({ ...deepPayload, kind: 'activity' });
          openTab({
            id: 'tab-act-logbook',
            moduleKey: 'act_logbook',
            title: 'Activity (Logbook Shift)',
            defaultSubTabTitle: 'Outstanding Activity',
          });
        }
        return;
      }

      if (target.open === 'wo') {
        setPendingWoSection({ view: 'history', nonce });
        setPendingDeepLink(deepPayload);
        openTab({
          id: 'tab-wo-main',
          moduleKey: 'wo_list',
          title: 'Work Order (WO)',
          defaultSubTabTitle: 'Daftar Work Order',
        });
        return;
      }

      if (target.open === 'monitoring') {
        setPendingSuhuSection({ view: 'history', nonce });
        setPendingDeepLink(deepPayload);
        openTab({
          id: 'tab-suhu-input',
          moduleKey: 'suhu_input',
          title: 'Monitoring Suhu & Energi',
          defaultSubTabTitle: 'Riwayat Suhu & Foto',
        });
      }
    };

    processTarget();
    window.addEventListener('popstate', processTarget);
    return () => window.removeEventListener('popstate', processTarget);
  }, [
    currentUser,
    openTab,
    setPendingActivitySection,
    setPendingWoSection,
    setPendingSuhuSection,
    setPendingDeepLink,
  ]);
}
