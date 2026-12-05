import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn('VITE_SUPABASE_URL atau VITE_SUPABASE_ANON_KEY belum diatur di .env.local');
}

export const supabase = createClient(supabaseUrl || '', supabaseAnonKey || '');

/**
 * Mengekstrak pesan error dari Error standar maupun objek PostgrestError / AuthError Supabase.
 */
export function getErrorMessage(err: unknown, fallback = 'Terjadi kesalahan pada server.'): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg;
  }
  return fallback;
}