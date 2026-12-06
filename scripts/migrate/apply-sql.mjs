import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const ENV_PATH = path.join(ROOT, '.env.local');

function loadEnv() {
  if (!fs.existsSync(ENV_PATH)) return {};
  const env = {};
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) {
      env[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  return env;
}

async function main() {
  const sqlArg = process.argv[2];
  if (!sqlArg) {
    console.error('Penggunaan: npm run db:apply -- <path-file.sql>');
    process.exit(1);
  }

  const sqlPath = path.isAbsolute(sqlArg) ? sqlArg : path.join(ROOT, sqlArg);
  if (!fs.existsSync(sqlPath)) {
    console.error(`File SQL tidak ditemukan: ${sqlPath}`);
    process.exit(1);
  }

  const env = loadEnv();
  const supaUrl = env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const accessToken = env.SUPABASE_ACCESS_TOKEN || process.env.SUPABASE_ACCESS_TOKEN || '';

  const match = supaUrl.match(/^https?:\/\/([a-z0-9]+)\.supabase\.co/i);
  if (!match) {
    console.error('VITE_SUPABASE_URL di .env.local tidak valid atau tidak ditemukan.');
    process.exit(1);
  }
  const projectRef = match[1];

  if (!accessToken) {
    console.error(
      '\n[SUPABASE_ACCESS_TOKEN belum diset di .env.local]\n' +
        'Tambahkan 1 baris berikut ke .env.local agar migrasi DDL/SQL bisa dijalankan otomatis:\n' +
        '  SUPABASE_ACCESS_TOKEN=sbp_xxxxxxxxxxxxxxxxxxxxxxxx\n' +
        '(Buat token di Supabase Dashboard -> Account -> Access Tokens)\n' +
        `Sementara itu, file SQL dapat ditempel langsung di SQL Editor: ${sqlArg}\n`
    );
    process.exit(1);
  }

  const query = `${fs.readFileSync(sqlPath, 'utf8')}\nNOTIFY pgrst, 'reload schema';\n`;
  console.log(`Menerapkan ${path.relative(ROOT, sqlPath)} ke project Supabase "${projectRef}"...`);

  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
  });

  const text = await res.text();
  if (!res.ok) {
    console.error(`Gagal menerapkan SQL (HTTP ${res.status}): ${text}`);
    process.exit(1);
  }

  console.log(`Sukses menerapkan ${path.relative(ROOT, sqlPath)} ke Supabase live.`);
}

main().catch((err) => {
  console.error('Error db:apply:', err);
  process.exit(1);
});
