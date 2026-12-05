import { createClient } from '@supabase/supabase-js';

interface VercelRequestLike {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

interface VercelResponseLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => VercelResponseLike;
  json: (body: unknown) => void;
}

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const val = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0] || '';
  return typeof val === 'string' ? val : '';
}

function normalizeIp(rawIp: string): string {
  const clean = rawIp.trim();
  if (!clean) return '';
  if (clean.startsWith('::ffff:')) return clean.slice(7);
  if (clean === '::1') return '127.0.0.1';
  return clean;
}

function extractClientIp(req: VercelRequestLike): { ip: string; source: string } {
  const candidates: Array<{ key: string; value: string }> = [
    { key: 'x-vercel-forwarded-for', value: readHeader(req.headers, 'x-vercel-forwarded-for') },
    { key: 'cf-connecting-ip', value: readHeader(req.headers, 'cf-connecting-ip') },
    { key: 'x-real-ip', value: readHeader(req.headers, 'x-real-ip') },
    { key: 'x-forwarded-for', value: readHeader(req.headers, 'x-forwarded-for') },
  ];

  for (const c of candidates) {
    if (c.value) {
      const firstIp = normalizeIp(c.value.split(',')[0] || '');
      if (firstIp) {
        return { ip: firstIp, source: c.key };
      }
    }
  }

  const remote = normalizeIp(req.socket?.remoteAddress || '');
  return {
    ip: remote || 'unknown',
    source: remote ? 'socket' : 'none',
  };
}

export default async function handler(req: VercelRequestLike, res: VercelResponseLike) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const { ip, source } = extractClientIp(req);
  const serverTimeIso = new Date().toISOString();

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  let enforceIpWhitelist: boolean | null = null;
  let isIpAllowed: boolean | null = null;
  let configChecked = false;

  if (supabaseUrl && serviceRoleKey) {
    try {
      const adminClient = createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data } = await adminClient
        .from('factory_security_config')
        .select('enforce_ip_whitelist, allowed_public_ips')
        .eq('id', 1)
        .maybeSingle();

      if (data) {
        configChecked = true;
        enforceIpWhitelist = data.enforce_ip_whitelist !== false;
        const list = Array.isArray(data.allowed_public_ips)
          ? data.allowed_public_ips.map((x: unknown) => normalizeIp(String(x || ''))).filter(Boolean)
          : [];

        if (!enforceIpWhitelist) {
          isIpAllowed = true;
        } else if (list.length === 0) {
          isIpAllowed = false;
        } else {
          isIpAllowed = list.includes(ip);
        }
      }
    } catch {
      // Tetap kembalikan IP client agar evaluator frontend/gate dapat menangani dengan aman
    }
  }

  return res.status(200).json({
    ok: true,
    ip,
    source,
    configChecked,
    enforceIpWhitelist,
    isIpAllowed,
    serverTimeIso,
  });
}
