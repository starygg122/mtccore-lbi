import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  const roleHeader = req.headers['x-user-role'];
  if (roleHeader !== 'super_admin') {
    return res.status(403).json({ error: 'Akses ditolak. Hanya untuk Super Admin.' });
  }

  if (req.method === 'GET') {
    const { data, error } = await supabase
      .from('app_users')
      .select('*')
      .order('created_at', { ascending: true });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ users: data });
  }

  if (req.method === 'POST') {
    const { username, password, full_name, role } = req.body;
    const { data, error } = await supabase
      .from('app_users')
      .insert([{ username, password, full_name, role }])
      .select()
      .single();
    if (error) return res.status(400).json({ error: error.message });
    return res.status(201).json({ user: data });
  }

  if (req.method === 'PUT') {
    const { id, password, is_active, role, full_name } = req.body;
    const updates = {};
    if (password !== undefined) updates.password = password;
    if (is_active !== undefined) updates.is_active = is_active;
    if (role !== undefined) updates.role = role;
    if (full_name !== undefined) updates.full_name = full_name;

    const { data, error } = await supabase
      .from('app_users')
      .update(updates)
      .eq('id', id)
      .select()
      .single();
    if (error) return res.status(400).json({ error: error.message });
    return res.status(200).json({ user: data });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}