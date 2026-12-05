-- ============================================================================
-- MTCCore LBI — EMS Energi: Master FM Boiler LBI 1, Koreksi Satuan kVArh,
-- serta Seed Default Pengaturan Tarif Cost (Rp) & Rumus Custom Energi.
-- Idempoten & aman dijalankan berulang di Supabase SQL Editor.
-- ============================================================================

BEGIN;

-- 1. Tambah master titik baru FM Gas Boiler LBI 1 (satuan m³)
INSERT INTO public.monitoring_items (
  code,
  name,
  group_name,
  sub_group,
  category,
  unit,
  min_val,
  max_val,
  margin,
  sort_order,
  is_active,
  tipe_input,
  opsi,
  desimal,
  kumulatif,
  jenis_shift
)
SELECT
  'FM_GAS_BOILER_LBI1',
  'FM Gas Boiler LBI 1',
  'Energy - Gas',
  'full',
  'energi',
  'm³',
  NULL,
  NULL,
  0,
  113,
  true,
  'angka',
  '',
  2,
  true,
  'penuh'
WHERE NOT EXISTS (
  SELECT 1 FROM public.monitoring_items WHERE code = 'FM_GAS_BOILER_LBI1'
)
ON CONFLICT DO NOTHING;

-- 2. Pisahkan satuan resmi energi reaktif (kVArh) dari energi aktif (kWh)
UPDATE public.monitoring_items
SET unit = 'kVArh',
    updated_at = now()
WHERE code IN ('PLN_KVARH', 'LBI1_KVARH', 'LBI2_KVARH')
  AND unit <> 'kVArh';

-- 3. Seed default pengaturan tarif Cost Rupiah (namespace 'suhu' = Suhu & Energi)
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES (
  'ENERGY_COST_TARIFFS',
  'suhu',
  '{"waterPerM3":null,"gasPerM3":null,"electricityPerKwh":null,"electricityPerKvarh":null}'::jsonb,
  'Tarif estimasi biaya energi dalam Rupiah per satuan (Air Rp/m³, Gas Rp/m³, Listrik Rp/kWh & Rp/kVArh)'
)
ON CONFLICT (key) DO NOTHING;

-- 4. Seed placeholder konfigurasi rumus custom utilitas Energi (kosong = pakai rumus standar LBI)
INSERT INTO public.app_settings (key, namespace, value, keterangan)
VALUES (
  'ENERGY_FORMULA_CONFIG',
  'suhu',
  'null'::jsonb,
  'Konfigurasi custom rumus penjumlahan/pengurangan/perkalian/pembagian meteran Energi (Air, Gas, Listrik kWh & kVArh)'
)
ON CONFLICT (key) DO NOTHING;

-- 5. Pastikan Admin & Super Admin dapat menyimpan pengaturan Tarif & Rumus Energi di app_settings
DROP POLICY IF EXISTS "app_settings_write_energy_admin" ON public.app_settings;
CREATE POLICY "app_settings_write_energy_admin"
  ON public.app_settings FOR ALL TO authenticated
  USING (public.is_admin_or_super() AND key IN ('ENERGY_COST_TARIFFS', 'ENERGY_FORMULA_CONFIG'))
  WITH CHECK (public.is_admin_or_super() AND key IN ('ENERGY_COST_TARIFFS', 'ENERGY_FORMULA_CONFIG'));

COMMIT;
