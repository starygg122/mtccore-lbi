import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username dan password wajib diisi.' });
  }

  const { data: user, error } = await supabase
    .from('app_users')
    .select('id, username, full_name, role, is_active')
    .eq('username', username.trim())
    .eq('password', password.trim())
    .single();

  if (error || !user) {
    return res.status(401).json({ error: 'Username atau password salah!' });
  }

  if (!user.is_active) {
    return res.status(403).json({ error: 'Akun Anda dinonaktifkan. Hubungi Super Admin.' });
  }

  return res.status(200).json({ user });
}