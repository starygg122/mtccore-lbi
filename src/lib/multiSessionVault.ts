/**
 * Vault sesi multi-akun berbasis sessionStorage untuk fitur "Ganti Akun Tanpa Logout".
 * - Hanya menyimpan token sesi Supabase (access_token & refresh_token), BUKAN password.
 * - Otomatis terhapus saat tab/browser ditutup.
 * - Setiap pergantian akun wajib memverifikasi ulang sesi lewat `supabase.auth.setSession`
 *   dan `fetchVerifiedUserProfile`.
 */

const VAULT_KEY = 'cmms_lbi_session_vault_v1';

export interface StoredSessionTokens {
  access_token: string;
  refresh_token: string;
  saved_at: number;
}

type VaultMap = Record<string, StoredSessionTokens>;

function readVault(): VaultMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(VAULT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as VaultMap) : {};
  } catch {
    return {};
  }
}

function writeVault(map: VaultMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(VAULT_KEY, JSON.stringify(map));
  } catch {
    // ignore quota error
  }
}

export function saveAccountSessionTokens(
  username: string,
  accessToken: string,
  refreshToken: string
): void {
  const key = username.trim().toLowerCase();
  if (!key || !accessToken || !refreshToken) return;
  const vault = readVault();
  vault[key] = {
    access_token: accessToken,
    refresh_token: refreshToken,
    saved_at: Date.now(),
  };
  writeVault(vault);
}

export function getAccountSessionTokens(username: string): StoredSessionTokens | null {
  const key = username.trim().toLowerCase();
  if (!key) return null;
  const vault = readVault();
  return vault[key] || null;
}

export function hasAccountSessionTokens(username: string): boolean {
  return Boolean(getAccountSessionTokens(username));
}

export function removeAccountSessionTokens(username: string): void {
  const key = username.trim().toLowerCase();
  if (!key) return;
  const vault = readVault();
  if (key in vault) {
    delete vault[key];
    writeVault(vault);
  }
}

export function clearAllAccountSessionTokens(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(VAULT_KEY);
  } catch {
    // ignore
  }
}
