import { supabase } from './supabase';
import type { CurrentUser } from '../stores/useTabStore';

export interface ProfileLookupResult {
  profile: (CurrentUser & { is_active?: boolean }) | null;
  errorMessage?: string;
}

/**
 * Mengambil profil user terverifikasi (tanpa kolom password) setelah Supabase Auth berhasil.
 * Mengembalikan pesan error spesifik bila RPC / query RLS gagal.
 */
export async function fetchVerifiedUserProfile(
  authUserId: string,
  email?: string
): Promise<ProfileLookupResult> {
  // 1. Prioritaskan RPC get_my_profile() yang aman terhadap RLS
  const { data: rpcProfile, error: rpcErr } = await supabase
    .rpc('get_my_profile')
    .maybeSingle();

  if (!rpcErr && rpcProfile) {
    const p = rpcProfile as CurrentUser & { is_active?: boolean };
    return {
      profile: {
        id: String(p.id),
        username: p.username,
        full_name: p.full_name,
        role: p.role,
        department: p.department,
        is_active: p.is_active,
      },
    };
  }

  if (rpcErr) {
    console.warn('[Auth] RPC get_my_profile fallback:', rpcErr.message);
  }

  // 2. Fallback: query langsung tabel users berdasarkan auth_user_id (hanya kolom non-sensitif)
  const { data: byAuthId, error: authIdErr } = await supabase
    .from('users')
    .select('id, username, full_name, role, department, is_active')
    .eq('auth_user_id', authUserId)
    .maybeSingle();

  if (byAuthId) {
    return {
      profile: {
        id: String(byAuthId.id),
        username: byAuthId.username,
        full_name: byAuthId.full_name,
        role: byAuthId.role,
        department: byAuthId.department,
        is_active: byAuthId.is_active,
      },
    };
  }

  // 3. Fallback kedua: cocokkan username dari prefix email internal
  const fallbackUsername = email?.split('@')[0]?.trim().toLowerCase();
  if (fallbackUsername) {
    const { data: byUsername, error: usernameErr } = await supabase
      .from('users')
      .select('id, username, full_name, role, department, is_active')
      .ilike('username', fallbackUsername)
      .maybeSingle();

    if (byUsername) {
      return {
        profile: {
          id: String(byUsername.id),
          username: byUsername.username,
          full_name: byUsername.full_name,
          role: byUsername.role,
          department: byUsername.department,
          is_active: byUsername.is_active,
        },
      };
    }

    if (usernameErr) {
      console.error('[Auth] Gagal membaca profil by username:', usernameErr);
      return { profile: null, errorMessage: usernameErr.message };
    }
  }

  const errDetail = authIdErr?.message || rpcErr?.message;
  if (errDetail) {
    console.error('[Auth] Gagal membaca profil user:', errDetail);
  }
  return { profile: null, errorMessage: errDetail };
}
