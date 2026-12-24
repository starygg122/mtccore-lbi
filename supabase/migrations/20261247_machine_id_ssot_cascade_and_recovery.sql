-- ============================================================================
-- MTCCore LBI — Single Source of Truth Relasi Induk-Anak Mesin (`asset_id`)
-- + Backfill Menyeluruh + Recovery `container cs 01` -> `container cs 1 A`
-- + PostgreSQL Auto-Cascade Trigger `sync_machine_rename_cascade()`
-- + Upgrade RPC QR / PM / Gudangku agar 100% Anti-Putus saat Rename Mesin
--
-- IDEMPOTEN & NON-DESTRUKTIF: Aman dijalankan ulang di Supabase SQL Editor
-- maupun melalui `npm run db:apply`.
-- ============================================================================

BEGIN;

-- ============================================================================
-- BAGIAN 1: TAMBAH KOLOM `asset_id` (UUID FK -> master_assets.id ON DELETE SET NULL)
--           DAN INDEX DI SEMUA TABEL ANAKAN YANG BELUM MEMILIKINYA
-- ============================================================================

ALTER TABLE public.pm_schedule_revisions
  ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL;

ALTER TABLE public.pm_checklist_statuses
  ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL;

ALTER TABLE public.pm_checklist_logs
  ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL;

ALTER TABLE public.activity_outstandings
  ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL;

ALTER TABLE public.purchase_request_items
  ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL;

ALTER TABLE public.sparepart_transactions
  ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL;

ALTER TABLE public.pm_aliases
  ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES public.master_assets(id) ON DELETE SET NULL;

-- Pastikan FK `work_orders.asset_id` menggunakan ON DELETE SET NULL (bukan RESTRICT/CASCADE)
-- agar penghapusan / arsip mesin tidak memblokir maupun menghapus riwayat audit WO.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE table_schema = 'public'
      AND table_name = 'work_orders'
      AND constraint_name = 'work_orders_asset_id_fkey'
  ) THEN
    ALTER TABLE public.work_orders DROP CONSTRAINT work_orders_asset_id_fkey;
  END IF;

  ALTER TABLE public.work_orders
    ADD CONSTRAINT work_orders_asset_id_fkey
    FOREIGN KEY (asset_id) REFERENCES public.master_assets(id) ON DELETE SET NULL;
END $$;

-- Index performa untuk seluruh tabel anakan berdasarkan `asset_id` & `plan_id`
CREATE INDEX IF NOT EXISTS idx_pm_schedule_revisions_asset_id
  ON public.pm_schedule_revisions (asset_id);

CREATE INDEX IF NOT EXISTS idx_pm_schedule_revisions_plan_id
  ON public.pm_schedule_revisions (plan_id);

CREATE INDEX IF NOT EXISTS idx_pm_checklist_statuses_asset_id
  ON public.pm_checklist_statuses (asset_id);

CREATE INDEX IF NOT EXISTS idx_pm_checklist_logs_asset_id
  ON public.pm_checklist_logs (asset_id);

CREATE INDEX IF NOT EXISTS idx_activity_outstandings_asset_id
  ON public.activity_outstandings (asset_id);

CREATE INDEX IF NOT EXISTS idx_purchase_request_items_asset_id
  ON public.purchase_request_items (asset_id);

CREATE INDEX IF NOT EXISTS idx_sparepart_transactions_asset_id
  ON public.sparepart_transactions (asset_id);

CREATE INDEX IF NOT EXISTS idx_pm_aliases_asset_id
  ON public.pm_aliases (asset_id);

CREATE INDEX IF NOT EXISTS idx_material_requests_asset_id
  ON public.material_requests (asset_id);

CREATE INDEX IF NOT EXISTS idx_new_item_pr_items_asset_id
  ON public.new_item_purchase_request_items (asset_id);

CREATE INDEX IF NOT EXISTS idx_asset_qr_print_logs_asset_id
  ON public.asset_qr_print_logs (asset_id);

CREATE INDEX IF NOT EXISTS idx_pm_histories_plan_id
  ON public.pm_histories (plan_id);


-- ============================================================================
-- BAGIAN 2: BACKFILL AMAN `asset_id` & SINKRONISASI NAMA/LOKASI DI SEMUA TABEL ANAKAN
-- ============================================================================

-- 2.1 `pm_plans`: backfill asset_id yang masih NULL
-- Pass A: cocokkan exact (lokasi + mesin)
UPDATE public.pm_plans p
SET asset_id = a.id,
    updated_at = now()
FROM public.master_assets a
WHERE p.asset_id IS NULL
  AND lower(btrim(COALESCE(p.lokasi, ''))) = lower(btrim(COALESCE(a.lokasi, '')))
  AND lower(btrim(COALESCE(p.mesin, ''))) = lower(btrim(COALESCE(a.asset_name, '')));

-- Pass B: cocokkan pola legacy plan_code `PMP-0XXX` <-> `PM-XXX` (`legacy_machine_id` / `asset_code`)
UPDATE public.pm_plans p
SET asset_id = a.id,
    updated_at = now()
FROM public.master_assets a
WHERE p.asset_id IS NULL
  AND p.plan_code ~ '^PMP-\d+$'
  AND (
    upper(btrim(COALESCE(a.legacy_machine_id, ''))) = 'PM-' || lpad(regexp_replace(p.plan_code, '^PMP-0*', ''), 3, '0')
    OR upper(btrim(COALESCE(a.asset_code, ''))) = 'PM-' || lpad(regexp_replace(p.plan_code, '^PMP-0*', ''), 3, '0')
  );

-- Pass C: cocokkan nama unik (hanya jika tepat 1 aset yang bernama sama)
WITH unique_names AS (
  SELECT lower(btrim(asset_name)) AS norm_name, (array_agg(id))[1] AS asset_id
  FROM public.master_assets
  WHERE COALESCE(btrim(asset_name), '') <> ''
  GROUP BY lower(btrim(asset_name))
  HAVING count(*) = 1
)
UPDATE public.pm_plans p
SET asset_id = u.asset_id,
    updated_at = now()
FROM unique_names u
WHERE p.asset_id IS NULL
  AND lower(btrim(COALESCE(p.mesin, ''))) = u.norm_name;

-- Sinkronkan `mesin` & `lokasi` pada `pm_plans` mengikuti induk `master_assets`
UPDATE public.pm_plans p
SET mesin = a.asset_name,
    lokasi = COALESCE(NULLIF(btrim(a.lokasi), ''), p.lokasi),
    updated_at = now()
FROM public.master_assets a
WHERE p.asset_id = a.id
  AND (
    p.mesin IS DISTINCT FROM a.asset_name
    OR p.lokasi IS DISTINCT FROM COALESCE(NULLIF(btrim(a.lokasi), ''), p.lokasi)
  );


-- 2.2 `pm_histories`: backfill asset_id yang masih NULL (termasuk 700+ histori lama!)
-- Pass A (utama): tarik langsung dari `plan_id -> pm_plans.asset_id`
UPDATE public.pm_histories h
SET asset_id = p.asset_id,
    updated_at = now()
FROM public.pm_plans p
WHERE h.asset_id IS NULL
  AND h.plan_id = p.id
  AND p.asset_id IS NOT NULL;

-- Pass B: cocokkan exact (lokasi + mesin)
UPDATE public.pm_histories h
SET asset_id = a.id,
    updated_at = now()
FROM public.master_assets a
WHERE h.asset_id IS NULL
  AND lower(btrim(COALESCE(h.lokasi, ''))) = lower(btrim(COALESCE(a.lokasi, '')))
  AND lower(btrim(COALESCE(h.mesin, ''))) = lower(btrim(COALESCE(a.asset_name, '')));

-- Pass C: cocokkan kode mesin (`asset_code` / `legacy_machine_id`) atau nama unik
WITH unique_names AS (
  SELECT lower(btrim(asset_name)) AS norm_name, (array_agg(id))[1] AS asset_id
  FROM public.master_assets
  WHERE COALESCE(btrim(asset_name), '') <> ''
  GROUP BY lower(btrim(asset_name))
  HAVING count(*) = 1
)
UPDATE public.pm_histories h
SET asset_id = u.asset_id,
    updated_at = now()
FROM unique_names u
WHERE h.asset_id IS NULL
  AND lower(btrim(COALESCE(h.mesin, ''))) = u.norm_name;

UPDATE public.pm_histories h
SET asset_id = a.id,
    updated_at = now()
FROM public.master_assets a
WHERE h.asset_id IS NULL
  AND (
    upper(btrim(COALESCE(h.mesin, ''))) = upper(btrim(COALESCE(a.asset_code, '')))
    OR upper(btrim(COALESCE(h.mesin, ''))) = upper(btrim(COALESCE(a.legacy_machine_id, '')))
  );

-- Sinkronkan `mesin` & `lokasi` pada `pm_histories` mengikuti induk `master_assets`
UPDATE public.pm_histories h
SET mesin = a.asset_name,
    lokasi = COALESCE(NULLIF(btrim(a.lokasi), ''), h.lokasi),
    updated_at = now()
FROM public.master_assets a
WHERE h.asset_id = a.id
  AND (
    h.mesin IS DISTINCT FROM a.asset_name
    OR h.lokasi IS DISTINCT FROM COALESCE(NULLIF(btrim(a.lokasi), ''), h.lokasi)
  );


-- 2.3 `pm_schedule_revisions`: backfill `asset_id` & sinkronkan nama/lokasi
UPDATE public.pm_schedule_revisions r
SET asset_id = p.asset_id,
    updated_at = now()
FROM public.pm_plans p
WHERE r.asset_id IS NULL
  AND r.plan_id = p.id
  AND p.asset_id IS NOT NULL;

UPDATE public.pm_schedule_revisions r
SET asset_id = a.id,
    updated_at = now()
FROM public.master_assets a
WHERE r.asset_id IS NULL
  AND lower(btrim(COALESCE(r.lokasi, ''))) = lower(btrim(COALESCE(a.lokasi, '')))
  AND lower(btrim(COALESCE(r.mesin, ''))) = lower(btrim(COALESCE(a.asset_name, '')));

UPDATE public.pm_schedule_revisions r
SET mesin = a.asset_name,
    lokasi = COALESCE(NULLIF(btrim(a.lokasi), ''), r.lokasi),
    updated_at = now()
FROM public.master_assets a
WHERE r.asset_id = a.id
  AND (
    r.mesin IS DISTINCT FROM a.asset_name
    OR r.lokasi IS DISTINCT FROM COALESCE(NULLIF(btrim(a.lokasi), ''), r.lokasi)
  );


-- 2.4 `pm_checklist_templates`: backfill `asset_id` & sinkronkan `mesin_kunci`
UPDATE public.pm_checklist_templates t
SET asset_id = a.id,
    updated_at = now()
FROM public.master_assets a
WHERE t.asset_id IS NULL
  AND (
    lower(btrim(COALESCE(t.mesin_kunci, ''))) = lower(btrim(COALESCE(a.lokasi, ''))) || '|' || lower(btrim(COALESCE(a.asset_name, '')))
    OR lower(btrim(COALESCE(t.mesin_kunci, ''))) = lower(btrim(COALESCE(a.asset_code, '')))
    OR lower(btrim(COALESCE(t.mesin_kunci, ''))) = lower(btrim(COALESCE(a.legacy_machine_id, '')))
  );

UPDATE public.pm_checklist_templates t
SET mesin_kunci = CASE
      WHEN btrim(COALESCE(a.lokasi, '')) <> ''
        THEN lower(btrim(a.lokasi)) || '|' || lower(btrim(a.asset_name))
      ELSE lower(btrim(a.asset_name))
    END,
    updated_at = now()
FROM public.master_assets a
WHERE t.asset_id = a.id
  AND t.mesin_kunci IS DISTINCT FROM (
    CASE
      WHEN btrim(COALESCE(a.lokasi, '')) <> ''
        THEN lower(btrim(a.lokasi)) || '|' || lower(btrim(a.asset_name))
      ELSE lower(btrim(a.asset_name))
    END
  );


-- 2.5 `pm_checklist_statuses` & `pm_checklist_logs`: backfill `asset_id` & sinkronkan nama
UPDATE public.pm_checklist_statuses s
SET asset_id = a.id,
    updated_at = now()
FROM public.master_assets a
WHERE s.asset_id IS NULL
  AND (
    lower(btrim(COALESCE(s.mesin_kunci, ''))) = lower(btrim(COALESCE(a.lokasi, ''))) || '|' || lower(btrim(COALESCE(a.asset_name, '')))
    OR (
      lower(btrim(COALESCE(s.lokasi, ''))) = lower(btrim(COALESCE(a.lokasi, '')))
      AND lower(btrim(COALESCE(s.mesin, ''))) = lower(btrim(COALESCE(a.asset_name, '')))
    )
  );

UPDATE public.pm_checklist_statuses s
SET mesin = a.asset_name,
    lokasi = COALESCE(NULLIF(btrim(a.lokasi), ''), s.lokasi),
    mesin_kunci = CASE
      WHEN btrim(COALESCE(a.lokasi, '')) <> ''
        THEN lower(btrim(a.lokasi)) || '|' || lower(btrim(a.asset_name))
      ELSE lower(btrim(a.asset_name))
    END,
    updated_at = now()
FROM public.master_assets a
WHERE s.asset_id = a.id
  AND NOT EXISTS (
    SELECT 1 FROM public.pm_checklist_statuses dup
    WHERE dup.id <> s.id
      AND dup.mesin_kunci = (
        CASE
          WHEN btrim(COALESCE(a.lokasi, '')) <> ''
            THEN lower(btrim(a.lokasi)) || '|' || lower(btrim(a.asset_name))
          ELSE lower(btrim(a.asset_name))
        END
      )
  );

UPDATE public.pm_checklist_logs l
SET asset_id = a.id
FROM public.master_assets a
WHERE l.asset_id IS NULL
  AND (
    lower(btrim(COALESCE(l.mesin_kunci, ''))) = lower(btrim(COALESCE(a.lokasi, ''))) || '|' || lower(btrim(COALESCE(a.asset_name, '')))
    OR (
      lower(btrim(COALESCE(l.lokasi, ''))) = lower(btrim(COALESCE(a.lokasi, '')))
      AND lower(btrim(COALESCE(l.mesin, ''))) = lower(btrim(COALESCE(a.asset_name, '')))
    )
  );

UPDATE public.pm_checklist_logs l
SET mesin = a.asset_name,
    lokasi = COALESCE(NULLIF(btrim(a.lokasi), ''), l.lokasi),
    mesin_kunci = CASE
      WHEN btrim(COALESCE(a.lokasi, '')) <> ''
        THEN lower(btrim(a.lokasi)) || '|' || lower(btrim(a.asset_name))
      ELSE lower(btrim(a.asset_name))
    END
FROM public.master_assets a
WHERE l.asset_id = a.id;


-- 2.6 `activity_logs` & `activity_outstandings`: backfill `asset_id` & sinkronkan nama/kode
UPDATE public.activity_logs al
SET asset_id = a.id,
    updated_at = now()
FROM public.master_assets a
WHERE al.asset_id IS NULL
  AND COALESCE(al.is_non_machine, false) = false
  AND (
    (COALESCE(btrim(al.id_mesin), '') <> '' AND (
      upper(btrim(al.id_mesin)) = upper(btrim(a.asset_code))
      OR upper(btrim(al.id_mesin)) = upper(btrim(COALESCE(a.legacy_machine_id, '')))
      OR upper(btrim(al.id_mesin)) = upper(btrim(COALESCE(a.id_equipment, '')))
      OR upper(btrim(al.id_mesin)) = upper(btrim(COALESCE(a.system_code, '')))
    ))
    OR (
      COALESCE(btrim(al.nama_mesin), '') <> ''
      AND lower(btrim(COALESCE(al.lokasi, ''))) = lower(btrim(COALESCE(a.lokasi, '')))
      AND lower(btrim(al.nama_mesin)) = lower(btrim(a.asset_name))
    )
  );

WITH unique_names AS (
  SELECT lower(btrim(asset_name)) AS norm_name, (array_agg(id))[1] AS asset_id
  FROM public.master_assets
  WHERE COALESCE(btrim(asset_name), '') <> ''
  GROUP BY lower(btrim(asset_name))
  HAVING count(*) = 1
)
UPDATE public.activity_logs al
SET asset_id = u.asset_id,
    updated_at = now()
FROM unique_names u
WHERE al.asset_id IS NULL
  AND COALESCE(al.is_non_machine, false) = false
  AND lower(btrim(COALESCE(al.nama_mesin, ''))) = u.norm_name;

UPDATE public.activity_logs al
SET id_mesin = a.asset_code,
    nama_mesin = a.asset_name,
    lokasi = COALESCE(NULLIF(btrim(a.lokasi), ''), al.lokasi),
    updated_at = now()
FROM public.master_assets a
WHERE al.asset_id = a.id
  AND (
    al.id_mesin IS DISTINCT FROM a.asset_code
    OR al.nama_mesin IS DISTINCT FROM a.asset_name
    OR al.lokasi IS DISTINCT FROM COALESCE(NULLIF(btrim(a.lokasi), ''), al.lokasi)
  );

UPDATE public.activity_outstandings o
SET asset_id = COALESCE(
      (SELECT a.asset_id FROM public.activity_logs a WHERE a.id = o.latest_activity_id),
      (SELECT a.asset_id FROM public.activity_logs a WHERE a.id = o.root_activity_id)
    ),
    updated_at = now()
WHERE o.asset_id IS NULL
  AND COALESCE(
      (SELECT a.asset_id FROM public.activity_logs a WHERE a.id = o.latest_activity_id),
      (SELECT a.asset_id FROM public.activity_logs a WHERE a.id = o.root_activity_id)
    ) IS NOT NULL;


-- 2.7 `machine_issue_reports`: backfill `asset_id` & sinkronkan nama/kode/lokasi
UPDATE public.machine_issue_reports r
SET asset_id = a.id,
    updated_at = now()
FROM public.master_assets a
WHERE r.asset_id IS NULL
  AND (
    (COALESCE(btrim(r.id_mesin), '') <> '' AND (
      upper(btrim(r.id_mesin)) = upper(btrim(a.asset_code))
      OR upper(btrim(r.id_mesin)) = upper(btrim(COALESCE(a.legacy_machine_id, '')))
      OR upper(btrim(r.id_mesin)) = upper(btrim(COALESCE(a.id_equipment, '')))
    ))
    OR (
      lower(btrim(COALESCE(r.lokasi, ''))) = lower(btrim(COALESCE(a.lokasi, '')))
      AND lower(btrim(COALESCE(r.nama_mesin, ''))) = lower(btrim(a.asset_name))
    )
  );

UPDATE public.machine_issue_reports r
SET id_mesin = a.asset_code,
    nama_mesin = a.asset_name,
    lokasi = COALESCE(NULLIF(btrim(a.lokasi), ''), r.lokasi),
    updated_at = now()
FROM public.master_assets a
WHERE r.asset_id = a.id
  AND (
    r.id_mesin IS DISTINCT FROM a.asset_code
    OR r.nama_mesin IS DISTINCT FROM a.asset_name
    OR r.lokasi IS DISTINCT FROM COALESCE(NULLIF(btrim(a.lokasi), ''), r.lokasi)
  );


-- 2.8 `asset_specs`: sinkronkan `id_mesin` mengikuti `asset_code`
UPDATE public.asset_specs s
SET id_mesin = a.asset_code,
    updated_at = now()
FROM public.master_assets a
WHERE s.asset_id = a.id
  AND s.id_mesin IS DISTINCT FROM a.asset_code;


-- 2.9 `asset_qr_print_logs`: backfill `asset_id` & sinkronkan `item_code` / `item_name`
UPDATE public.asset_qr_print_logs q
SET asset_id = a.id
FROM public.master_assets a
WHERE q.asset_id IS NULL
  AND q.sparepart_id IS NULL
  AND (
    upper(btrim(COALESCE(q.item_code, ''))) = upper(btrim(a.asset_code))
    OR upper(btrim(COALESCE(q.item_code, ''))) = upper(btrim(COALESCE(a.legacy_machine_id, '')))
    OR upper(btrim(COALESCE(q.item_code, ''))) = upper(btrim(COALESCE(a.system_code, '')))
  );

UPDATE public.asset_qr_print_logs q
SET item_code = a.asset_code,
    item_name = a.asset_name
FROM public.master_assets a
WHERE q.asset_id = a.id
  AND (q.item_code IS DISTINCT FROM a.asset_code OR q.item_name IS DISTINCT FROM a.asset_name);


-- 2.10 `material_requests`, `new_item_purchase_request_items`, `purchase_request_items`, `sparepart_transactions`
UPDATE public.material_requests mr
SET asset_id = a.id,
    updated_at = now()
FROM public.master_assets a
WHERE mr.asset_id IS NULL
  AND COALESCE(btrim(mr.no_wo_mesin), '') <> ''
  AND (
    upper(btrim(mr.no_wo_mesin)) = upper(btrim(a.asset_code))
    OR upper(btrim(mr.no_wo_mesin)) = upper(btrim(COALESCE(a.legacy_machine_id, '')))
    OR lower(btrim(mr.no_wo_mesin)) = lower(btrim(a.asset_name))
    OR upper(btrim(split_part(mr.no_wo_mesin, ' - ', 1))) = upper(btrim(a.asset_code))
  );

WITH unique_names AS (
  SELECT lower(btrim(asset_name)) AS norm_name, (array_agg(id))[1] AS asset_id
  FROM public.master_assets
  WHERE COALESCE(btrim(asset_name), '') <> ''
  GROUP BY lower(btrim(asset_name))
  HAVING count(*) = 1
)
UPDATE public.new_item_purchase_request_items ni
SET asset_id = u.asset_id,
    updated_at = now()
FROM unique_names u
WHERE ni.asset_id IS NULL
  AND lower(btrim(COALESCE(ni.mesin_unit, ''))) = u.norm_name;

UPDATE public.new_item_purchase_request_items ni
SET mesin_unit = a.asset_name,
    updated_at = now()
FROM public.master_assets a
WHERE ni.asset_id = a.id
  AND ni.mesin_unit IS DISTINCT FROM a.asset_name;

WITH unique_names AS (
  SELECT lower(btrim(asset_name)) AS norm_name, (array_agg(id))[1] AS asset_id
  FROM public.master_assets
  WHERE COALESCE(btrim(asset_name), '') <> ''
  GROUP BY lower(btrim(asset_name))
  HAVING count(*) = 1
)
UPDATE public.purchase_request_items pri
SET asset_id = u.asset_id,
    updated_at = now()
FROM unique_names u
WHERE pri.asset_id IS NULL
  AND lower(btrim(COALESCE(pri.mesin, ''))) = u.norm_name;

UPDATE public.purchase_request_items pri
SET mesin = a.asset_name,
    updated_at = now()
FROM public.master_assets a
WHERE pri.asset_id = a.id
  AND pri.mesin IS DISTINCT FROM a.asset_name;

UPDATE public.sparepart_transactions st
SET asset_id = wo.asset_id
FROM public.work_orders wo
WHERE st.asset_id IS NULL
  AND st.work_order_id = wo.id
  AND wo.asset_id IS NOT NULL;

UPDATE public.sparepart_transactions st
SET asset_id = a.id
FROM public.master_assets a
WHERE st.asset_id IS NULL
  AND COALESCE(btrim(st.area_mesin), '') <> ''
  AND (
    upper(btrim(st.area_mesin)) = upper(btrim(a.asset_code))
    OR upper(btrim(st.area_mesin)) = upper(btrim(COALESCE(a.legacy_machine_id, '')))
    OR upper(btrim(split_part(st.area_mesin, ' - ', 1))) = upper(btrim(a.asset_code))
  );


-- ============================================================================
-- BAGIAN 3: RECOVERY KHUSUS DATA `container cs 01` -> `container cs 1 A`
--           (dan otomatis mengamankan pasangan `container cs 02` -> `container cs 1 B`)
-- ============================================================================
DO $$
DECLARE
  v_pair record;
  v_target record;
  v_new_kunci text;
BEGIN
  FOR v_pair IN
    SELECT * FROM (
      VALUES
        ('container cs 01'::text, '%container cs 1 a%'::text),
        ('container cs 02'::text, '%container cs 1 b%'::text)
    ) AS pairs(old_name_norm, new_name_pattern)
  LOOP
    SELECT id, asset_code, asset_name, lokasi
    INTO v_target
    FROM public.master_assets
    WHERE lower(btrim(asset_name)) ILIKE v_pair.new_name_pattern
    ORDER BY
      CASE WHEN lower(btrim(asset_name)) = replace(v_pair.new_name_pattern, '%', '') THEN 0 ELSE 1 END,
      updated_at DESC NULLS LAST
    LIMIT 1;

    IF v_target.id IS NULL THEN
      CONTINUE;
    END IF;

    v_new_kunci := CASE
      WHEN btrim(COALESCE(v_target.lokasi, '')) <> ''
        THEN lower(btrim(v_target.lokasi)) || '|' || lower(btrim(v_target.asset_name))
      ELSE lower(btrim(v_target.asset_name))
    END;

    -- 1. pm_plans
    UPDATE public.pm_plans
    SET asset_id = v_target.id,
        mesin = v_target.asset_name,
        lokasi = COALESCE(NULLIF(btrim(v_target.lokasi), ''), lokasi),
        updated_at = now()
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(mesin, ''))) = v_pair.old_name_norm;

    -- 2. pm_histories
    UPDATE public.pm_histories
    SET asset_id = v_target.id,
        mesin = v_target.asset_name,
        lokasi = COALESCE(NULLIF(btrim(v_target.lokasi), ''), lokasi),
        updated_at = now()
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(mesin, ''))) = v_pair.old_name_norm;

    -- 3. pm_checklist_templates
    UPDATE public.pm_checklist_templates
    SET asset_id = v_target.id,
        mesin_kunci = v_new_kunci,
        updated_at = now()
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(mesin_kunci, ''))) = v_pair.old_name_norm
       OR lower(btrim(COALESCE(mesin_kunci, ''))) LIKE '%|' || v_pair.old_name_norm;

    -- 4. pm_checklist_statuses
    UPDATE public.pm_checklist_statuses s
    SET asset_id = v_target.id,
        mesin = v_target.asset_name,
        lokasi = COALESCE(NULLIF(btrim(v_target.lokasi), ''), s.lokasi),
        mesin_kunci = v_new_kunci,
        updated_at = now()
    WHERE (
        s.asset_id = v_target.id
        OR lower(btrim(COALESCE(s.mesin, ''))) = v_pair.old_name_norm
        OR lower(btrim(COALESCE(s.mesin_kunci, ''))) LIKE '%|' || v_pair.old_name_norm
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.pm_checklist_statuses dup
        WHERE dup.id <> s.id AND dup.mesin_kunci = v_new_kunci
      );

    -- 5. pm_checklist_logs
    UPDATE public.pm_checklist_logs
    SET asset_id = v_target.id,
        mesin = v_target.asset_name,
        lokasi = COALESCE(NULLIF(btrim(v_target.lokasi), ''), lokasi),
        mesin_kunci = v_new_kunci
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(mesin, ''))) = v_pair.old_name_norm
       OR lower(btrim(COALESCE(mesin_kunci, ''))) LIKE '%|' || v_pair.old_name_norm;

    -- 6. pm_schedule_revisions
    UPDATE public.pm_schedule_revisions
    SET asset_id = v_target.id,
        mesin = v_target.asset_name,
        lokasi = COALESCE(NULLIF(btrim(v_target.lokasi), ''), lokasi),
        updated_at = now()
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(mesin, ''))) = v_pair.old_name_norm;

    -- 7. activity_logs
    UPDATE public.activity_logs
    SET asset_id = v_target.id,
        id_mesin = v_target.asset_code,
        nama_mesin = v_target.asset_name,
        lokasi = COALESCE(NULLIF(btrim(v_target.lokasi), ''), lokasi),
        updated_at = now()
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(nama_mesin, ''))) = v_pair.old_name_norm;

    -- 8. activity_outstandings
    UPDATE public.activity_outstandings o
    SET asset_id = v_target.id,
        updated_at = now()
    WHERE o.asset_id IS NULL
      AND (
        o.root_activity_id IN (SELECT id FROM public.activity_logs WHERE asset_id = v_target.id)
        OR o.latest_activity_id IN (SELECT id FROM public.activity_logs WHERE asset_id = v_target.id)
      );

    -- 9. machine_issue_reports (Lapor QR)
    UPDATE public.machine_issue_reports
    SET asset_id = v_target.id,
        id_mesin = v_target.asset_code,
        nama_mesin = v_target.asset_name,
        lokasi = COALESCE(NULLIF(btrim(v_target.lokasi), ''), lokasi),
        updated_at = now()
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(nama_mesin, ''))) = v_pair.old_name_norm;

    -- 10. work_orders (sambungkan WO yatim jika objek_non_mesin masih berisi nama lama)
    UPDATE public.work_orders
    SET asset_id = v_target.id,
        lokasi_wo = COALESCE(NULLIF(btrim(v_target.lokasi), ''), lokasi_wo),
        updated_at = now()
    WHERE asset_id IS NULL
      AND lower(btrim(COALESCE(objek_non_mesin, ''))) = v_pair.old_name_norm;

    -- 11. material_requests
    UPDATE public.material_requests
    SET asset_id = v_target.id,
        no_wo_mesin = v_target.asset_code || ' - ' || v_target.asset_name,
        updated_at = now()
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(no_wo_mesin, ''))) = v_pair.old_name_norm
       OR lower(btrim(COALESCE(no_wo_mesin, ''))) LIKE '% - ' || v_pair.old_name_norm;

    -- 12. new_item_purchase_request_items
    UPDATE public.new_item_purchase_request_items
    SET asset_id = v_target.id,
        mesin_unit = v_target.asset_name,
        updated_at = now()
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(mesin_unit, ''))) = v_pair.old_name_norm;

    -- 13. purchase_request_items
    UPDATE public.purchase_request_items
    SET asset_id = v_target.id,
        mesin = v_target.asset_name,
        updated_at = now()
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(mesin, ''))) = v_pair.old_name_norm;

    -- 14. sparepart_transactions
    UPDATE public.sparepart_transactions
    SET asset_id = v_target.id,
        area_mesin = v_target.asset_code || ' - ' || v_target.asset_name
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(area_mesin, ''))) = v_pair.old_name_norm
       OR lower(btrim(COALESCE(area_mesin, ''))) LIKE '% - ' || v_pair.old_name_norm;

    -- 15. asset_qr_print_logs
    UPDATE public.asset_qr_print_logs
    SET asset_id = v_target.id,
        item_code = v_target.asset_code,
        item_name = v_target.asset_name
    WHERE asset_id = v_target.id
       OR lower(btrim(COALESCE(item_name, ''))) = v_pair.old_name_norm;

    -- 16. Catat alias rename di `pm_aliases` (idempoten)
    IF NOT EXISTS (
      SELECT 1 FROM public.pm_aliases
      WHERE jenis = 'Mesin'
        AND lower(btrim(nama_lama)) = lower(btrim(COALESCE(v_target.lokasi, '') || '|' || v_pair.old_name_norm))
    ) THEN
      INSERT INTO public.pm_aliases (jenis, nama_lama, nama_baru, asset_id)
      VALUES (
        'Mesin',
        COALESCE(NULLIF(btrim(v_target.lokasi), ''), 'Fac & Utl LBI 1') || '|' || initcap(v_pair.old_name_norm),
        COALESCE(NULLIF(btrim(v_target.lokasi), ''), 'Fac & Utl LBI 1') || '|' || v_target.asset_name,
        v_target.id
      );
    END IF;
  END LOOP;
END $$;


-- ============================================================================
-- BAGIAN 4: POSTGRESQL TRIGGER AUTO-CASCADE `sync_machine_rename_cascade()`
--           INDUK (`master_assets`) BERUBAH -> SEMUA TABEL ANAKAN OTOMATIS IKUT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.sync_machine_rename_cascade()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_name text := btrim(COALESCE(OLD.asset_name, ''));
  v_new_name text := btrim(COALESCE(NEW.asset_name, ''));
  v_old_name_norm text := lower(btrim(COALESCE(OLD.asset_name, '')));
  v_new_name_norm text := lower(btrim(COALESCE(NEW.asset_name, '')));

  v_old_code text := btrim(COALESCE(OLD.asset_code, ''));
  v_new_code text := btrim(COALESCE(NEW.asset_code, ''));
  v_old_code_upper text := upper(btrim(COALESCE(OLD.asset_code, '')));

  v_old_lok text := btrim(COALESCE(OLD.lokasi, ''));
  v_new_lok text := COALESCE(NULLIF(btrim(COALESCE(NEW.lokasi, '')), ''), btrim(COALESCE(OLD.lokasi, '')), '');
  v_old_lok_norm text := lower(btrim(COALESCE(OLD.lokasi, '')));
  v_new_lok_norm text := lower(v_new_lok);

  v_old_kunci text;
  v_new_kunci text;
  v_name_changed boolean;
  v_code_changed boolean;
  v_loc_changed boolean;
BEGIN
  v_name_changed := (OLD.asset_name IS DISTINCT FROM NEW.asset_name);
  v_code_changed := (OLD.asset_code IS DISTINCT FROM NEW.asset_code);
  v_loc_changed := (
    OLD.lokasi IS DISTINCT FROM NEW.lokasi
    OR OLD.gedung_area IS DISTINCT FROM NEW.gedung_area
    OR OLD.area_proses IS DISTINCT FROM NEW.area_proses
    OR OLD.room_id IS DISTINCT FROM NEW.room_id
    OR OLD.room_code IS DISTINCT FROM NEW.room_code
  );

  IF NOT (v_name_changed OR v_code_changed OR v_loc_changed) THEN
    RETURN NEW;
  END IF;

  v_old_kunci := CASE
    WHEN v_old_lok_norm <> '' THEN v_old_lok_norm || '|' || v_old_name_norm
    ELSE v_old_name_norm
  END;

  v_new_kunci := CASE
    WHEN v_new_lok_norm <> '' THEN v_new_lok_norm || '|' || v_new_name_norm
    ELSE v_new_name_norm
  END;

  -- 1. pm_plans
  UPDATE public.pm_plans
  SET asset_id = NEW.id,
      mesin = v_new_name,
      lokasi = CASE WHEN v_new_lok <> '' THEN v_new_lok ELSE lokasi END,
      updated_at = now()
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND v_old_name_norm <> ''
       AND lower(btrim(COALESCE(mesin, ''))) = v_old_name_norm
       AND (v_old_lok_norm = '' OR lower(btrim(COALESCE(lokasi, ''))) = v_old_lok_norm)
     );

  -- 2. pm_histories
  UPDATE public.pm_histories
  SET asset_id = NEW.id,
      mesin = v_new_name,
      lokasi = CASE WHEN v_new_lok <> '' THEN v_new_lok ELSE lokasi END,
      updated_at = now()
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND v_old_name_norm <> ''
       AND lower(btrim(COALESCE(mesin, ''))) = v_old_name_norm
       AND (v_old_lok_norm = '' OR lower(btrim(COALESCE(lokasi, ''))) = v_old_lok_norm)
     );

  -- 3. pm_schedule_revisions
  UPDATE public.pm_schedule_revisions
  SET asset_id = NEW.id,
      mesin = v_new_name,
      lokasi = CASE WHEN v_new_lok <> '' THEN v_new_lok ELSE lokasi END,
      updated_at = now()
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND v_old_name_norm <> ''
       AND lower(btrim(COALESCE(mesin, ''))) = v_old_name_norm
       AND (v_old_lok_norm = '' OR lower(btrim(COALESCE(lokasi, ''))) = v_old_lok_norm)
     );

  -- 4. pm_checklist_templates
  UPDATE public.pm_checklist_templates
  SET asset_id = NEW.id,
      mesin_kunci = v_new_kunci,
      updated_at = now()
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND (
         (v_old_kunci <> '' AND lower(btrim(COALESCE(mesin_kunci, ''))) = v_old_kunci)
         OR (v_old_name_norm <> '' AND lower(btrim(COALESCE(mesin_kunci, ''))) = v_old_name_norm)
         OR (v_old_code_upper <> '' AND upper(btrim(COALESCE(mesin_kunci, ''))) = v_old_code_upper)
       )
     );

  -- 5. pm_checklist_statuses (aman terhadap unique constraint `mesin_kunci`)
  UPDATE public.pm_checklist_statuses s
  SET asset_id = NEW.id,
      mesin = v_new_name,
      lokasi = CASE WHEN v_new_lok <> '' THEN v_new_lok ELSE s.lokasi END,
      mesin_kunci = v_new_kunci,
      updated_at = now()
  WHERE (
      s.asset_id = NEW.id
      OR (
        s.asset_id IS NULL
        AND (
          (v_old_kunci <> '' AND lower(btrim(COALESCE(s.mesin_kunci, ''))) = v_old_kunci)
          OR (
            v_old_name_norm <> ''
            AND lower(btrim(COALESCE(s.mesin, ''))) = v_old_name_norm
            AND (v_old_lok_norm = '' OR lower(btrim(COALESCE(s.lokasi, ''))) = v_old_lok_norm)
          )
        )
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.pm_checklist_statuses dup
      WHERE dup.id <> s.id AND dup.mesin_kunci = v_new_kunci
    );

  -- 6. pm_checklist_logs
  UPDATE public.pm_checklist_logs
  SET asset_id = NEW.id,
      mesin = v_new_name,
      lokasi = CASE WHEN v_new_lok <> '' THEN v_new_lok ELSE lokasi END,
      mesin_kunci = v_new_kunci
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND (
         (v_old_kunci <> '' AND lower(btrim(COALESCE(mesin_kunci, ''))) = v_old_kunci)
         OR (
           v_old_name_norm <> ''
           AND lower(btrim(COALESCE(mesin, ''))) = v_old_name_norm
           AND (v_old_lok_norm = '' OR lower(btrim(COALESCE(lokasi, ''))) = v_old_lok_norm)
         )
       )
     );

  -- 7. activity_logs
  UPDATE public.activity_logs
  SET asset_id = NEW.id,
      id_mesin = v_new_code,
      nama_mesin = v_new_name,
      lokasi = CASE WHEN v_new_lok <> '' THEN v_new_lok ELSE lokasi END,
      updated_at = now()
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND COALESCE(is_non_machine, false) = false
       AND (
         (v_old_code_upper <> '' AND upper(btrim(COALESCE(id_mesin, ''))) = v_old_code_upper)
         OR (
           v_old_name_norm <> ''
           AND lower(btrim(COALESCE(nama_mesin, ''))) = v_old_name_norm
           AND (v_old_lok_norm = '' OR lower(btrim(COALESCE(lokasi, ''))) = v_old_lok_norm)
         )
       )
     );

  -- 8. activity_outstandings
  UPDATE public.activity_outstandings o
  SET asset_id = NEW.id,
      updated_at = now()
  WHERE o.asset_id IS NULL
    AND (
      o.root_activity_id IN (SELECT id FROM public.activity_logs WHERE asset_id = NEW.id)
      OR o.latest_activity_id IN (SELECT id FROM public.activity_logs WHERE asset_id = NEW.id)
    );

  -- 9. work_orders (lokasi_wo ikut tersinkron jika lokasi berubah)
  IF v_loc_changed AND v_new_lok <> '' THEN
    UPDATE public.work_orders
    SET lokasi_wo = v_new_lok,
        updated_at = now()
    WHERE asset_id = NEW.id
      AND lokasi_wo IS DISTINCT FROM v_new_lok;
  END IF;

  -- 10. machine_issue_reports (Lapor QR)
  UPDATE public.machine_issue_reports
  SET asset_id = NEW.id,
      id_mesin = v_new_code,
      nama_mesin = v_new_name,
      lokasi = CASE WHEN v_new_lok <> '' THEN v_new_lok ELSE lokasi END,
      updated_at = now()
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND (
         (v_old_code_upper <> '' AND upper(btrim(COALESCE(id_mesin, ''))) = v_old_code_upper)
         OR (
           v_old_name_norm <> ''
           AND lower(btrim(COALESCE(nama_mesin, ''))) = v_old_name_norm
           AND (v_old_lok_norm = '' OR lower(btrim(COALESCE(lokasi, ''))) = v_old_lok_norm)
         )
       )
     );

  -- 11. asset_specs
  IF v_code_changed THEN
    UPDATE public.asset_specs
    SET id_mesin = v_new_code,
        updated_at = now()
    WHERE asset_id = NEW.id
      AND id_mesin IS DISTINCT FROM v_new_code;
  END IF;

  -- 12. asset_qr_print_logs
  UPDATE public.asset_qr_print_logs
  SET asset_id = NEW.id,
      item_code = v_new_code,
      item_name = v_new_name,
      lokasi = CASE WHEN v_new_lok <> '' THEN v_new_lok ELSE lokasi END
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND sparepart_id IS NULL
       AND v_old_code_upper <> ''
       AND upper(btrim(COALESCE(item_code, ''))) = v_old_code_upper
     );

  -- 13. material_requests (sinkronkan label `no_wo_mesin` bila terikat asset_id)
  UPDATE public.material_requests
  SET asset_id = NEW.id,
      no_wo_mesin = CASE
        WHEN COALESCE(btrim(no_wo_mesin), '') = ''
          OR upper(btrim(no_wo_mesin)) = v_old_code_upper
          OR lower(btrim(no_wo_mesin)) = v_old_name_norm
          OR lower(btrim(no_wo_mesin)) = lower(v_old_code || ' - ' || v_old_name)
          THEN v_new_code || ' - ' || v_new_name
        ELSE no_wo_mesin
      END,
      updated_at = now()
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND (
         (v_old_code_upper <> '' AND upper(btrim(COALESCE(no_wo_mesin, ''))) = v_old_code_upper)
         OR (v_old_name_norm <> '' AND lower(btrim(COALESCE(no_wo_mesin, ''))) = v_old_name_norm)
         OR (v_old_code <> '' AND v_old_name <> '' AND lower(btrim(COALESCE(no_wo_mesin, ''))) = lower(v_old_code || ' - ' || v_old_name))
       )
     );

  -- 14. new_item_purchase_request_items
  UPDATE public.new_item_purchase_request_items
  SET asset_id = NEW.id,
      mesin_unit = v_new_name,
      updated_at = now()
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND v_old_name_norm <> ''
       AND lower(btrim(COALESCE(mesin_unit, ''))) = v_old_name_norm
     );

  -- 15. purchase_request_items
  UPDATE public.purchase_request_items
  SET asset_id = NEW.id,
      mesin = v_new_name,
      updated_at = now()
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND v_old_name_norm <> ''
       AND lower(btrim(COALESCE(mesin, ''))) = v_old_name_norm
     );

  -- 16. sparepart_transactions
  UPDATE public.sparepart_transactions
  SET asset_id = NEW.id,
      area_mesin = CASE
        WHEN COALESCE(btrim(area_mesin), '') = ''
          OR upper(btrim(area_mesin)) = v_old_code_upper
          OR lower(btrim(area_mesin)) = v_old_name_norm
          OR lower(btrim(area_mesin)) = lower(v_old_code || ' - ' || v_old_name)
          THEN v_new_code || ' - ' || v_new_name
        ELSE area_mesin
      END
  WHERE asset_id = NEW.id
     OR (
       asset_id IS NULL
       AND (
         (v_old_code_upper <> '' AND upper(btrim(COALESCE(area_mesin, ''))) = v_old_code_upper)
         OR (v_old_name_norm <> '' AND lower(btrim(COALESCE(area_mesin, ''))) = v_old_name_norm)
       )
     );

  -- 17. asset_categories (perbarui elemen JSONB `daftar_mesin` yang sama persis)
  IF v_name_changed AND v_old_name_norm <> '' AND v_new_name <> '' THEN
    UPDATE public.asset_categories ac
    SET daftar_mesin = (
          SELECT COALESCE(
            jsonb_agg(
              CASE
                WHEN lower(btrim(elem)) = v_old_name_norm THEN to_jsonb(v_new_name)
                ELSE to_jsonb(elem)
              END
            ),
            '[]'::jsonb
          )
          FROM jsonb_array_elements_text(ac.daftar_mesin) AS elem
        ),
        updated_at = now()
    WHERE jsonb_typeof(ac.daftar_mesin) = 'array'
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(ac.daftar_mesin) AS elem
        WHERE lower(btrim(elem)) = v_old_name_norm
      );
  END IF;

  -- 18. Catat jejak alias perubahan nama di `pm_aliases`
  IF v_name_changed AND v_old_name_norm <> '' AND v_old_name_norm <> v_new_name_norm THEN
    INSERT INTO public.pm_aliases (jenis, nama_lama, nama_baru, asset_id)
    VALUES (
      'Mesin',
      CASE WHEN v_old_lok <> '' THEN v_old_lok || '|' || v_old_name ELSE v_old_name END,
      CASE WHEN v_new_lok <> '' THEN v_new_lok || '|' || v_new_name ELSE v_new_name END,
      NEW.id
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_machine_rename_cascade ON public.master_assets;

CREATE TRIGGER trg_sync_machine_rename_cascade
AFTER UPDATE ON public.master_assets
FOR EACH ROW
EXECUTE FUNCTION public.sync_machine_rename_cascade();


-- ============================================================================
-- BAGIAN 5: TRIGGER PENDUKUNG AUTO-FILL `asset_id` DI TABEL ANAKAN BARU
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_sync_outstanding_asset_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_aid uuid;
BEGIN
  IF NEW.asset_id IS NULL THEN
    SELECT a.asset_id INTO v_aid
    FROM public.activity_logs a
    WHERE a.id = COALESCE(NEW.latest_activity_id, NEW.root_activity_id)
    LIMIT 1;
    NEW.asset_id := v_aid;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_outstanding_asset_id ON public.activity_outstandings;
CREATE TRIGGER trg_sync_outstanding_asset_id
BEFORE INSERT OR UPDATE OF root_activity_id, latest_activity_id ON public.activity_outstandings
FOR EACH ROW
EXECUTE FUNCTION public.fn_sync_outstanding_asset_id();

CREATE OR REPLACE FUNCTION public.fn_sync_sparepart_tx_asset_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_aid uuid;
BEGIN
  IF NEW.asset_id IS NULL AND NEW.work_order_id IS NOT NULL THEN
    SELECT wo.asset_id INTO v_aid
    FROM public.work_orders wo
    WHERE wo.id = NEW.work_order_id
    LIMIT 1;
    NEW.asset_id := v_aid;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_sparepart_tx_asset_id ON public.sparepart_transactions;
CREATE TRIGGER trg_sync_sparepart_tx_asset_id
BEFORE INSERT OR UPDATE OF work_order_id ON public.sparepart_transactions
FOR EACH ROW
EXECUTE FUNCTION public.fn_sync_sparepart_tx_asset_id();


-- ============================================================================
-- BAGIAN 6: UPGRADE RPC (`rpc_save_asset_with_spec`, `rpc_get_public_machine_card`,
--           `rpc_get_asset_for_qr_report`, `rpc_get_public_pm_qr_schedule`,
--           `rpc_gudang_create_pr`, `rpc_gudang_handover_request`)
-- ============================================================================

-- 6.1 Preserve `legacy_machine_id` ketika `asset_code` berubah di `rpc_save_asset_with_spec`
--     agar stiker QR lama di pabrik tetap selalu terbuka.
CREATE OR REPLACE FUNCTION public.fn_preserve_legacy_asset_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.asset_code IS DISTINCT FROM NEW.asset_code
     AND COALESCE(btrim(OLD.asset_code), '') <> ''
     AND COALESCE(btrim(NEW.legacy_machine_id), '') = '' THEN
    NEW.legacy_machine_id := OLD.asset_code;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_preserve_legacy_asset_code ON public.master_assets;
CREATE TRIGGER trg_preserve_legacy_asset_code
BEFORE UPDATE OF asset_code ON public.master_assets
FOR EACH ROW
EXECUTE FUNCTION public.fn_preserve_legacy_asset_code();


-- 6.2 `rpc_get_asset_for_qr_report`: prioritas UUID `id` + support `system_code` & kode lama
CREATE OR REPLACE FUNCTION public.rpc_get_asset_for_qr_report(p_asset_code text)
RETURNS TABLE(
  id uuid,
  asset_code text,
  asset_name text,
  lokasi text,
  gedung_area text,
  divisi text,
  status text,
  room_code text,
  room_name text,
  physical_position text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    a.id,
    a.asset_code,
    a.asset_name,
    a.lokasi,
    a.gedung_area,
    a.divisi,
    a.status,
    COALESCE(mr.room_code, a.room_code, 'RM00') AS room_code,
    COALESCE(mr.room_name, a.area_proses, '') AS room_name,
    COALESCE(a.physical_position, '') AS physical_position
  FROM public.master_assets a
  LEFT JOIN public.master_rooms mr ON mr.id = a.room_id
  WHERE COALESCE(a.status, 'Active') <> 'Disposed'
    AND (
      a.id::text = trim(COALESCE(p_asset_code, ''))
      OR upper(trim(a.asset_code)) = upper(trim(COALESCE(p_asset_code, '')))
      OR upper(trim(COALESCE(a.system_code, ''))) = upper(trim(COALESCE(p_asset_code, '')))
      OR upper(trim(COALESCE(a.legacy_machine_id, ''))) = upper(trim(COALESCE(p_asset_code, '')))
      OR upper(trim(COALESCE(a.id_equipment, ''))) = upper(trim(COALESCE(p_asset_code, '')))
    )
  ORDER BY
    CASE
      WHEN a.id::text = trim(COALESCE(p_asset_code, '')) THEN 0
      WHEN upper(trim(a.asset_code)) = upper(trim(COALESCE(p_asset_code, ''))) THEN 1
      ELSE 2
    END
  LIMIT 1;
$$;


-- 6.3 `rpc_get_public_machine_card`: 100% SSOT via `asset_id` (+ fallback transisi, filter soft-delete & draft)
CREATE OR REPLACE FUNCTION public.rpc_get_public_machine_card(
  p_asset_code text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_code text := trim(COALESCE(p_asset_code, ''));
  v_asset record;
  v_spec jsonb := '{}'::jsonb;
  v_now_wib timestamp := now() AT TIME ZONE 'Asia/Jakarta';
  v_month_start date := date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_30d_ago timestamptz := now() - interval '30 days';

  v_active_wo_count integer := 0;
  v_active_report_count integer := 0;
  v_issues_30d integer := 0;
  v_avg_repair_minutes integer := NULL;
  v_downtime_month_minutes integer := 0;

  v_pm_total integer := 0;
  v_pm_normal integer := 0;
  v_pm_ng integer := 0;
  v_last_pm_date date := NULL;
  v_pm_plans jsonb := '[]'::jsonb;
  v_pm_histories jsonb := '[]'::jsonb;
  v_activities jsonb := '[]'::jsonb;
BEGIN
  IF v_clean_code = '' THEN
    RETURN jsonb_build_object('found', false, 'error', 'Kode mesin kosong.');
  END IF;

  -- 1. Cari mesin aktif (non-Disposed): prioritas UUID `id` (anti-putus!), lalu kode stabil/legacy
  SELECT
    a.id,
    a.asset_code,
    COALESCE(a.system_code, '') AS system_code,
    a.asset_name,
    COALESCE(a.facility, 'LBI 1') AS facility,
    COALESCE(a.lokasi, '') AS lokasi,
    COALESCE(a.gedung_area, '') AS gedung_area,
    COALESCE(a.divisi, '') AS divisi,
    COALESCE(a.category, '') AS category,
    COALESCE(a.status, 'Operasional') AS status,
    COALESCE(a.area_proses, '') AS area_proses,
    COALESCE(a.id_equipment, '') AS id_equipment,
    COALESCE(a.ikut_pm, true) AS ikut_pm,
    COALESCE(a.catatan_pm, '') AS catatan_pm,
    COALESCE(mr.room_code, a.room_code, '') AS room_code,
    COALESCE(mr.room_name, a.area_proses, '') AS room_name,
    COALESCE(a.physical_position, '') AS physical_position,
    a.updated_at
  INTO v_asset
  FROM public.master_assets a
  LEFT JOIN public.master_rooms mr ON mr.id = a.room_id
  WHERE COALESCE(a.status, 'Active') <> 'Disposed'
    AND (
      a.id::text = v_clean_code
      OR upper(trim(a.asset_code)) = upper(v_clean_code)
      OR upper(trim(COALESCE(a.system_code, ''))) = upper(v_clean_code)
      OR upper(trim(COALESCE(a.legacy_machine_id, ''))) = upper(v_clean_code)
      OR upper(trim(COALESCE(a.id_equipment, ''))) = upper(v_clean_code)
    )
  ORDER BY
    CASE
      WHEN a.id::text = v_clean_code THEN 0
      WHEN upper(trim(a.asset_code)) = upper(v_clean_code) THEN 1
      WHEN upper(trim(COALESCE(a.system_code, ''))) = upper(v_clean_code) THEN 2
      ELSE 3
    END
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'found', false,
      'error', format('Mesin dengan kode "%s" tidak ditemukan atau berstatus Disposed.', v_clean_code)
    );
  END IF;

  -- 2. Spesifikasi teknis mesin (`asset_specs`)
  SELECT COALESCE(
    jsonb_build_object(
      'kritikalitas', COALESCE(s.kritikalitas, 'Medium'),
      'merk', COALESCE(s.merk, ''),
      'model', COALESCE(s.model, ''),
      'no_seri', COALESCE(s.no_seri, ''),
      'tahun', COALESCE(s.tahun, ''),
      'kapasitas', COALESCE(s.kapasitas, ''),
      'daya', COALESCE(s.daya, ''),
      'tegangan', COALESCE(s.tegangan, ''),
      'vendor', COALESCE(s.vendor, ''),
      'tgl_instalasi', s.tgl_instalasi,
      'manual_url', COALESCE(s.manual_url, ''),
      'spek_lain', COALESCE(s.spek_lain, ''),
      'catatan', COALESCE(s.catatan, ''),
      'komponen_utama', COALESCE(s.komponen_utama, ''),
      'foto_url', COALESCE(s.foto_url, '')
    ),
    '{}'::jsonb
  )
  INTO v_spec
  FROM public.asset_specs s
  WHERE s.asset_id = v_asset.id
  LIMIT 1;

  -- 3. Metrik 2x2 (exclude soft-deleted WOs & Activities)
  SELECT COUNT(*)::integer
  INTO v_active_wo_count
  FROM public.work_orders wo
  WHERE wo.asset_id = v_asset.id
    AND wo.deleted_at IS NULL
    AND wo.status IN ('Approval', 'Open', 'In Progress', 'Waiting Part', 'Kurang TTD', 'SUBMITTED');

  SELECT COUNT(*)::integer
  INTO v_active_report_count
  FROM public.machine_issue_reports r
  WHERE (
      r.asset_id = v_asset.id
      OR (r.asset_id IS NULL AND upper(trim(r.id_mesin)) = upper(trim(v_asset.asset_code)))
    )
    AND r.status = 'Baru'
    AND r.work_order_id IS NULL;

  SELECT (
    (
      SELECT COUNT(*)::integer
      FROM public.machine_issue_reports r
      WHERE (
          r.asset_id = v_asset.id
          OR (r.asset_id IS NULL AND upper(trim(r.id_mesin)) = upper(trim(v_asset.asset_code)))
        )
        AND r.reported_at >= v_30d_ago
    )
    +
    (
      SELECT COUNT(*)::integer
      FROM public.work_orders wo
      WHERE wo.asset_id = v_asset.id
        AND wo.deleted_at IS NULL
        AND wo.laporan_id IS NULL
        AND wo.status <> 'Cancelled'
        AND wo.created_at >= v_30d_ago
    )
  )
  INTO v_issues_30d;

  SELECT ROUND(AVG(dur))::integer
  INTO v_avg_repair_minutes
  FROM (
    SELECT
      CASE
        WHEN COALESCE(wo.menit_kerja, 0) > 0 THEN wo.menit_kerja
        WHEN COALESCE(wo.downtime_minutes, 0) > 0 THEN wo.downtime_minutes
        ELSE NULL
      END AS dur
    FROM public.work_orders wo
    WHERE wo.asset_id = v_asset.id
      AND wo.deleted_at IS NULL
      AND wo.status IN ('Done', 'Verified')
    UNION ALL
    SELECT
      CASE
        WHEN COALESCE(al.durasi_menit, 0) > 0 THEN al.durasi_menit
        ELSE NULL
      END AS dur
    FROM public.activity_logs al
    WHERE al.asset_id = v_asset.id
      AND al.deleted_at IS NULL
      AND al.status = 'Selesai'
      AND al.work_order_id IS NULL
  ) t
  WHERE dur IS NOT NULL;

  SELECT COALESCE(SUM(COALESCE(wo.downtime_minutes, 0)), 0)::integer
  INTO v_downtime_month_minutes
  FROM public.work_orders wo
  WHERE wo.asset_id = v_asset.id
    AND wo.deleted_at IS NULL
    AND wo.status <> 'Cancelled'
    AND (wo.created_at AT TIME ZONE 'Asia/Jakarta')::date >= v_month_start;

  -- 4. Ringkasan & Riwayat PM khusus mesin ini (SSOT by `asset_id` + fallback transisi `plan_id`/nama)
  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE h.hasil = 'Normal')::integer,
    COUNT(*) FILTER (WHERE h.hasil <> 'Normal')::integer,
    MAX(h.tanggal)
  INTO v_pm_total, v_pm_normal, v_pm_ng, v_last_pm_date
  FROM public.pm_histories h
  WHERE COALESCE(h.status, 'SUBMITTED') <> 'DRAFT'
    AND (
      h.asset_id = v_asset.id
      OR (
        h.asset_id IS NULL AND (
          h.plan_id IN (SELECT id FROM public.pm_plans WHERE asset_id = v_asset.id)
          OR lower(trim(h.mesin)) = lower(trim(v_asset.asset_name))
        )
      )
    );

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'plan_code', p.plan_code,
        'frekuensi', p.frekuensi,
        'hari_pelaksanaan', COALESCE(p.hari_pelaksanaan, ''),
        'catatan', COALESCE(p.catatan, '')
      )
      ORDER BY p.frekuensi, p.plan_code
    ),
    '[]'::jsonb
  )
  INTO v_pm_plans
  FROM public.pm_plans p
  WHERE p.is_active = true
    AND (
      p.asset_id = v_asset.id
      OR (p.asset_id IS NULL AND lower(trim(p.mesin)) = lower(trim(v_asset.asset_name)))
    );

  SELECT COALESCE(
    jsonb_agg(row_obj ORDER BY tanggal DESC, created_at DESC),
    '[]'::jsonb
  )
  INTO v_pm_histories
  FROM (
    SELECT
      h.tanggal,
      h.created_at,
      jsonb_build_object(
        'id', h.id,
        'history_code', h.history_code,
        'tanggal', h.tanggal,
        'shift', h.shift,
        'frekuensi', COALESCE(h.frekuensi, 'Bulanan'),
        'hasil', COALESCE(h.hasil, 'Normal'),
        'teknisi', COALESCE(
          NULLIF(array_to_string(h.pelaksana_names, ', '), ''),
          trim(BOTH ', ' FROM concat_ws(', ', NULLIF(trim(h.teknisi_1), ''), NULLIF(trim(h.teknisi_2), ''), NULLIF(trim(h.teknisi_3), '')))
        ),
        'catatan', COALESCE(h.catatan, ''),
        'no_wo', COALESCE(h.no_wo, '')
      ) AS row_obj
    FROM public.pm_histories h
    WHERE COALESCE(h.status, 'SUBMITTED') <> 'DRAFT'
      AND (
        h.asset_id = v_asset.id
        OR (
          h.asset_id IS NULL AND (
            h.plan_id IN (SELECT id FROM public.pm_plans WHERE asset_id = v_asset.id)
            OR lower(trim(h.mesin)) = lower(trim(v_asset.asset_name))
          )
        )
      )
    ORDER BY h.tanggal DESC, h.created_at DESC
    LIMIT 100
  ) pm_sub;

  -- 5. Riwayat Aktivitas Terpadu (Kerusakan, Work Order, PM, Logbook)
  SELECT COALESCE(
    jsonb_agg(item_obj ORDER BY sort_ts DESC),
    '[]'::jsonb
  )
  INTO v_activities
  FROM (
    (
      SELECT
        r.reported_at AS sort_ts,
        jsonb_build_object(
          'id', 'rep-' || r.id::text,
          'category', 'kerusakan',
          'category_label', 'Kerusakan',
          'code', r.report_code,
          'title', COALESCE(NULLIF(trim(r.status_mesin), ''), 'Laporan Kendala') || ' — ' || left(COALESCE(r.deskripsi, ''), 120),
          'notes', COALESCE(r.deskripsi, ''),
          'status', r.status,
          'date', to_char(r.reported_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD'),
          'time', to_char(r.reported_at AT TIME ZONE 'Asia/Jakarta', 'HH24:MI'),
          'actor', trim(r.nama_pelapor || CASE WHEN COALESCE(r.departemen, '') <> '' THEN ' (' || r.departemen || ')' ELSE '' END),
          'duration_minutes', NULL
        ) AS item_obj
      FROM public.machine_issue_reports r
      WHERE r.asset_id = v_asset.id
         OR (r.asset_id IS NULL AND upper(trim(r.id_mesin)) = upper(trim(v_asset.asset_code)))
      ORDER BY r.reported_at DESC
      LIMIT 40
    )
    UNION ALL
    (
      SELECT
        wo.created_at AS sort_ts,
        jsonb_build_object(
          'id', 'wo-' || wo.id::text,
          'category', 'work_order',
          'category_label', 'Work Order',
          'code', wo.wo_number,
          'title', left(COALESCE(NULLIF(trim(wo.problem_description), ''), 'Work Order Perbaikan'), 140),
          'notes', COALESCE(NULLIF(trim(wo.action_taken), ''), NULLIF(trim(wo.penyebab), ''), COALESCE(wo.problem_description, '')),
          'status', wo.status,
          'date', to_char(wo.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD'),
          'time', to_char(wo.created_at AT TIME ZONE 'Asia/Jakarta', 'HH24:MI'),
          'actor', COALESCE(NULLIF(trim(wo.execution_team), ''), NULLIF(trim(wo.departemen), ''), ''),
          'duration_minutes', CASE WHEN COALESCE(wo.menit_kerja, 0) > 0 THEN wo.menit_kerja WHEN COALESCE(wo.downtime_minutes, 0) > 0 THEN wo.downtime_minutes ELSE NULL END
        ) AS item_obj
      FROM public.work_orders wo
      WHERE wo.asset_id = v_asset.id
        AND wo.deleted_at IS NULL
      ORDER BY wo.created_at DESC
      LIMIT 40
    )
    UNION ALL
    (
      SELECT
        h.created_at AS sort_ts,
        jsonb_build_object(
          'id', 'pm-' || h.id::text,
          'category', 'pm',
          'category_label', 'PM',
          'code', h.history_code,
          'title', 'Preventive Maintenance (' || COALESCE(h.frekuensi, 'Bulanan') || ')',
          'notes', COALESCE(NULLIF(trim(h.catatan), ''), 'Pelaksanaan PM rutin — hasil: ' || COALESCE(h.hasil, 'Normal')),
          'status', CASE WHEN h.hasil = 'Normal' THEN 'Done' ELSE h.hasil END,
          'date', to_char(h.tanggal, 'YYYY-MM-DD'),
          'time', COALESCE(NULLIF(trim(h.jam_pelaksanaan), ''), 'Shift ' || h.shift::text),
          'actor', COALESCE(
            NULLIF(array_to_string(h.pelaksana_names, ', '), ''),
            trim(BOTH ', ' FROM concat_ws(', ', NULLIF(trim(h.teknisi_1), ''), NULLIF(trim(h.teknisi_2), ''), NULLIF(trim(h.teknisi_3), '')))
          ),
          'duration_minutes', NULL
        ) AS item_obj
      FROM public.pm_histories h
      WHERE COALESCE(h.status, 'SUBMITTED') <> 'DRAFT'
        AND (
          h.asset_id = v_asset.id
          OR (
            h.asset_id IS NULL AND (
              h.plan_id IN (SELECT id FROM public.pm_plans WHERE asset_id = v_asset.id)
              OR lower(trim(h.mesin)) = lower(trim(v_asset.asset_name))
            )
          )
        )
      ORDER BY h.tanggal DESC, h.created_at DESC
      LIMIT 40
    )
    UNION ALL
    (
      SELECT
        al.created_at AS sort_ts,
        jsonb_build_object(
          'id', 'log-' || al.id::text,
          'category', 'logbook',
          'category_label', 'Logbook',
          'code', COALESCE(NULLIF(trim(al.activity_code), ''), 'LOG-' || lpad(al.no_log::text, 4, '0')),
          'title', COALESCE(NULLIF(trim(al.jenis_pekerjaan), ''), 'Aktivitas MTC') ||
                   CASE WHEN NULLIF(trim(COALESCE(al.issue_text, al.problems)), '') IS NOT NULL THEN ' — ' || left(trim(COALESCE(al.issue_text, al.problems)), 110) ELSE '' END,
          'notes', COALESCE(NULLIF(trim(al.detail_text), ''), NULLIF(trim(al.do_action), ''), NULLIF(trim(al.cara_penanganan), ''), COALESCE(al.issue_text, al.problems, '')),
          'status', CASE WHEN al.status = 'Selesai' THEN 'Done' ELSE COALESCE(al.status, al.completion_status, 'Open') END,
          'date', to_char(al.tanggal, 'YYYY-MM-DD'),
          'time', 'Shift ' || al.shift::text,
          'actor', COALESCE(NULLIF(trim(al.pic_names), ''), COALESCE(al.created_by_name, '')),
          'duration_minutes', CASE WHEN COALESCE(al.durasi_menit, 0) > 0 THEN al.durasi_menit ELSE NULL END
        ) AS item_obj
      FROM public.activity_logs al
      WHERE al.deleted_at IS NULL
        AND (
          al.asset_id = v_asset.id
          OR (al.asset_id IS NULL AND upper(trim(al.id_mesin)) = upper(trim(v_asset.asset_code)))
        )
      ORDER BY al.tanggal DESC, al.created_at DESC
      LIMIT 40
    )
  ) combined
  LIMIT 120;

  RETURN jsonb_build_object(
    'found', true,
    'synced_at', to_char(v_now_wib, 'YYYY-MM-DD HH24:MI'),
    'asset', jsonb_build_object(
      'id', v_asset.id,
      'asset_code', v_asset.asset_code,
      'system_code', v_asset.system_code,
      'asset_name', v_asset.asset_name,
      'facility', v_asset.facility,
      'lokasi', v_asset.lokasi,
      'gedung_area', v_asset.gedung_area,
      'divisi', v_asset.divisi,
      'category', v_asset.category,
      'status', v_asset.status,
      'area_proses', v_asset.area_proses,
      'id_equipment', v_asset.id_equipment,
      'ikut_pm', v_asset.ikut_pm,
      'catatan_pm', v_asset.catatan_pm,
      'room_code', v_asset.room_code,
      'room_name', v_asset.room_name,
      'physical_position', v_asset.physical_position
    ),
    'spec', v_spec,
    'metrics', jsonb_build_object(
      'active_jobs', v_active_wo_count + v_active_report_count,
      'active_wo_count', v_active_wo_count,
      'active_report_count', v_active_report_count,
      'issues_30d', v_issues_30d,
      'avg_repair_minutes', v_avg_repair_minutes,
      'downtime_month_minutes', v_downtime_month_minutes
    ),
    'pm_summary', jsonb_build_object(
      'total_count', v_pm_total,
      'normal_count', v_pm_normal,
      'ng_count', v_pm_ng,
      'last_pm_date', v_last_pm_date,
      'active_plans', v_pm_plans
    ),
    'pm_histories', v_pm_histories,
    'activities', v_activities
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_public_machine_card(text) TO anon, authenticated;


-- 6.4 `rpc_get_public_pm_qr_schedule`: sertakan `asset_id` pada `revisions` & match via `asset_id`
CREATE OR REPLACE FUNCTION public.rpc_get_public_pm_qr_schedule(p_kode text, p_year integer DEFAULT NULL::integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_clean_kode text;
  v_monitor record;
  v_wib_today date;
  v_eff_year integer;
  v_bldg_id uuid := NULL;
  v_bldg_name text := NULL;
  v_bldg_group text := NULL;
  v_room_id uuid := NULL;
  v_room_code text := NULL;
  v_room_name text := NULL;
  v_assets jsonb;
  v_plans jsonb;
  v_histories jsonb;
  v_revisions jsonb;
BEGIN
  v_clean_kode := btrim(COALESCE(p_kode, ''));
  v_wib_today := (now() AT TIME ZONE 'Asia/Jakarta')::date;

  IF v_clean_kode = '' THEN
    RETURN jsonb_build_object('found', false, 'is_active', false, 'server_wib_date', v_wib_today);
  END IF;

  SELECT
    m.id, m.kode, m.nama, m.periode_type, m.periode, m.tahun, m.bulan,
    m.lokasi, m.building_id, m.room_id, m.area_label, m.mode, m.boleh_ganti_mode, m.is_active
  INTO v_monitor
  FROM public.pm_qr_monitors m
  WHERE lower(m.kode) = lower(v_clean_kode)
  LIMIT 1;

  IF v_monitor.id IS NULL THEN
    RETURN jsonb_build_object('found', false, 'is_active', false, 'server_wib_date', v_wib_today);
  END IF;

  IF NOT v_monitor.is_active THEN
    RETURN jsonb_build_object(
      'found', true,
      'is_active', false,
      'server_wib_date', v_wib_today,
      'monitor', to_jsonb(v_monitor)
    );
  END IF;

  IF v_monitor.periode_type = 'pilih_bulan' AND v_monitor.tahun IS NOT NULL THEN
    v_eff_year := v_monitor.tahun;
  ELSE
    v_eff_year := COALESCE(p_year, EXTRACT(YEAR FROM v_wib_today)::integer);
    IF v_eff_year < 2024 THEN v_eff_year := 2024; END IF;
    IF v_eff_year > 2030 THEN v_eff_year := 2030; END IF;
  END IF;

  IF v_monitor.building_id IS NOT NULL THEN
    SELECT id, building_name, facility_group
    INTO v_bldg_id, v_bldg_name, v_bldg_group
    FROM public.master_buildings
    WHERE id = v_monitor.building_id;
  END IF;

  IF v_monitor.room_id IS NOT NULL THEN
    SELECT id, room_code, room_name
    INTO v_room_id, v_room_code, v_room_name
    FROM public.master_rooms
    WHERE id = v_monitor.room_id;
  END IF;

  WITH scoped_assets AS (
    SELECT
      a.id,
      a.asset_code,
      a.asset_name,
      a.facility,
      COALESCE(a.area_zone, '') AS area_zone,
      COALESCE(a.category, '') AS category,
      COALESCE(a.status, 'Operasional') AS status,
      COALESCE(a.divisi, 'Mesin Produksi') AS divisi,
      COALESCE(a.gedung_area, 'LBI 1') AS gedung_area,
      COALESCE(a.lokasi, 'Mesin LBI 1') AS lokasi,
      a.room_id,
      COALESCE(r.room_code, a.room_code, 'RM00') AS eff_room_code,
      COALESCE(a.area_proses, '') AS area_proses,
      a.no_urut_pm,
      COALESCE(a.sort_order, a.no_urut_pm) AS eff_sort_order,
      COALESCE(a.sort_order, a.no_urut_pm, 999999) AS sort_key,
      COALESCE(a.id_equipment, '') AS id_equipment,
      a.tgl_nonaktif_pm,
      COALESCE(a.ikut_pm, true) AS ikut_pm,
      a.tgl_disposan,
      a.updated_at,
      r.id AS joined_room_id,
      r.room_code AS joined_room_code,
      r.room_name AS joined_room_name,
      COALESCE(r.building_code, '') AS joined_room_bldg
    FROM public.master_assets a
    LEFT JOIN public.master_rooms r ON r.id = a.room_id
    WHERE COALESCE(a.status, 'Operasional') <> 'Disposed'
      AND (
        (
          v_monitor.building_id IS NULL
          AND lower(COALESCE(v_monitor.lokasi, 'semua lokasi')) LIKE 'semua lokasi%'
        )
        OR (
          v_bldg_id IS NOT NULL AND (
            lower(COALESCE(a.gedung_area, '')) = lower(COALESCE(v_bldg_name, ''))
            OR (r.parent_building_id IS NOT NULL AND r.parent_building_id = v_bldg_id)
            OR (
              lower(COALESCE(v_bldg_name, '')) = lower(COALESCE(v_bldg_group, ''))
              AND (
                lower(COALESCE(a.facility, '')) = lower(COALESCE(v_bldg_group, ''))
                OR lower(COALESCE(a.lokasi, '')) LIKE '%' || lower(COALESCE(v_bldg_group, '')) || '%'
              )
            )
          )
        )
        OR (
          v_bldg_id IS NULL AND v_monitor.lokasi IS NOT NULL AND (
            lower(COALESCE(a.lokasi, '')) = lower(v_monitor.lokasi)
            OR lower(COALESCE(a.gedung_area, '')) = lower(v_monitor.lokasi)
            OR lower(COALESCE(a.facility, '')) = lower(v_monitor.lokasi)
          )
        )
      )
      AND (
        v_monitor.room_id IS NULL
        OR a.room_id = v_monitor.room_id
        OR (
          v_room_id IS NOT NULL AND (
            lower(COALESCE(a.room_code, '')) = lower(COALESCE(v_room_code, ''))
            OR lower(COALESCE(a.area_proses, '')) = lower(COALESCE(v_room_name, ''))
            OR lower(COALESCE(a.area_zone, '')) = lower(COALESCE(v_room_name, ''))
          )
        )
      )
  )
  SELECT
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', sa.id,
            'asset_code', sa.asset_code,
            'asset_name', sa.asset_name,
            'facility', sa.facility,
            'area_zone', sa.area_zone,
            'category', sa.category,
            'status', sa.status,
            'divisi', sa.divisi,
            'gedung_area', sa.gedung_area,
            'lokasi', sa.lokasi,
            'room_id', sa.room_id,
            'room_code', sa.eff_room_code,
            'area_proses', sa.area_proses,
            'no_urut_pm', sa.no_urut_pm,
            'sort_order', sa.eff_sort_order,
            'id_equipment', sa.id_equipment,
            'tgl_nonaktif_pm', sa.tgl_nonaktif_pm,
            'catatan_pm', '',
            'ikut_pm', sa.ikut_pm,
            'tgl_disposan', sa.tgl_disposan,
            'ket_disposan', '',
            'updated_at', sa.updated_at,
            'master_rooms', CASE
              WHEN sa.joined_room_id IS NOT NULL THEN jsonb_build_object(
                'id', sa.joined_room_id,
                'room_code', sa.joined_room_code,
                'room_name', sa.joined_room_name,
                'building_code', sa.joined_room_bldg
              )
              ELSE NULL
            END
          )
          ORDER BY sa.sort_key, sa.asset_code
        )
        FROM scoped_assets sa
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(jsonb_build_object(
          'id', p.id,
          'plan_code', p.plan_code,
          'asset_id', p.asset_id,
          'lokasi', p.lokasi,
          'mesin', p.mesin,
          'frekuensi', p.frekuensi,
          'hari_pelaksanaan', COALESCE(p.hari_pelaksanaan, ''),
          'mulai_plan', p.mulai_plan,
          'akhir_plan', p.akhir_plan,
          'catatan', COALESCE(p.catatan, ''),
          'is_active', p.is_active,
          'updated_at', p.updated_at
        ))
        FROM public.pm_plans p
        WHERE p.is_active = true
          AND EXISTS (
            SELECT 1 FROM scoped_assets sa
            WHERE p.asset_id = sa.id
               OR (p.asset_id IS NULL AND lower(p.lokasi) = lower(sa.lokasi) AND lower(p.mesin) = lower(sa.asset_name))
          )
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(jsonb_build_object(
          'id', h.id,
          'history_code', h.history_code,
          'plan_id', h.plan_id,
          'asset_id', h.asset_id,
          'lokasi', h.lokasi,
          'mesin', h.mesin,
          'tanggal', h.tanggal,
          'shift', h.shift,
          'teknisi_1', '',
          'teknisi_2', '',
          'teknisi_3', '',
          'frekuensi', h.frekuensi,
          'masuk_periode', COALESCE(h.masuk_periode, ''),
          'catatan', '',
          'hasil', h.hasil,
          'detail_cek', '[]'::jsonb,
          'foto_path', '',
          'foto_url', '',
          'work_order_id', NULL,
          'no_wo', '',
          'status', COALESCE(h.status, 'SUBMITTED'),
          'created_by_name', '',
          'created_at', h.created_at
        ) ORDER BY h.tanggal DESC)
        FROM public.pm_histories h
        WHERE COALESCE(h.status, 'SUBMITTED') <> 'DRAFT'
          AND h.tanggal >= make_date(v_eff_year - 1, 12, 1)
          AND h.tanggal <= make_date(v_eff_year + 1, 1, 31)
          AND EXISTS (
            SELECT 1 FROM scoped_assets sa
            WHERE h.asset_id = sa.id
               OR (h.asset_id IS NULL AND lower(h.lokasi) = lower(sa.lokasi) AND lower(h.mesin) = lower(sa.asset_name))
          )
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(jsonb_build_object(
          'id', rv.id,
          'revision_code', rv.revision_code,
          'plan_id', rv.plan_id,
          'asset_id', rv.asset_id,
          'lokasi', rv.lokasi,
          'mesin', rv.mesin,
          'frekuensi', rv.frekuensi,
          'tgl_dalam_jendela', rv.tgl_dalam_jendela,
          'tgl_revisi', rv.tgl_revisi,
          'status_manual', rv.status_manual,
          'alasan', COALESCE(rv.alasan, ''),
          'disetujui_oleh', '',
          'tgl_persetujuan', rv.tgl_persetujuan,
          'diajukan_oleh', '',
          'diajukan_pada', rv.diajukan_pada
        ))
        FROM public.pm_schedule_revisions rv
        WHERE rv.status_manual = 'Disetujui'
          AND EXISTS (
            SELECT 1 FROM scoped_assets sa
            WHERE rv.asset_id = sa.id
               OR (rv.asset_id IS NULL AND lower(rv.lokasi) = lower(sa.lokasi) AND lower(rv.mesin) = lower(sa.asset_name))
          )
      ),
      '[]'::jsonb
    )
  INTO v_assets, v_plans, v_histories, v_revisions;

  RETURN jsonb_build_object(
    'found', true,
    'is_active', true,
    'server_wib_date', v_wib_today,
    'effective_year', v_eff_year,
    'monitor', to_jsonb(v_monitor),
    'assets', v_assets,
    'plans', v_plans,
    'histories', v_histories,
    'revisions', v_revisions
  );
END $function$;


-- 6.5 `rpc_gudang_create_pr`: ikut simpan `asset_id` ke `purchase_request_items`
CREATE OR REPLACE FUNCTION public.rpc_gudang_create_pr(
  p_tgl_pengajuan date DEFAULT NULL::date,
  p_proyek text DEFAULT ''::text,
  p_keterangan text DEFAULT ''::text,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_diajukan_oleh text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_submitter text;
  v_tgl date := COALESCE(p_tgl_pengajuan, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_year_int integer := EXTRACT(YEAR FROM v_tgl)::integer;
  v_year text := to_char(v_tgl, 'YYYY');
  v_total_in_year integer;
  v_next_req integer;
  v_req_code text;
  v_pr_id uuid;
  v_next_prl integer;
  v_prl_code text;
  v_item jsonb;
  v_part record;
  v_uom_res record;
  v_qty numeric;
  v_harga numeric;
  v_jenis text;
  v_nama text;
  v_satuan text;
  v_uom_id uuid;
  v_factor numeric;
  v_mri_id uuid;
  v_item_asset_id uuid;
  v_item_mesin text;
  v_count integer := 0;
BEGIN
  IF NOT public.is_operational_role() THEN
    RAISE EXCEPTION 'Akses ditolak: role Anda tidak diizinkan membuat Purchase Request.';
  END IF;

  PERFORM public.fn_check_gudang_lock_date(v_tgl);

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'User MTC');
  v_submitter := COALESCE(NULLIF(trim(COALESCE(p_diajukan_oleh, '')), ''), v_user_name);

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 baris barang wajib diisi pada Purchase Request.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('pr_req_code_' || v_year));

  SELECT COUNT(*)::integer INTO v_total_in_year
  FROM public.purchase_requests
  WHERE COALESCE(req_year, EXTRACT(YEAR FROM tgl_pengajuan)::integer) = v_year_int;

  SELECT s.n INTO v_next_req
  FROM generate_series(1, v_total_in_year + 1) AS s(n)
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.purchase_requests pr
    WHERE (
        COALESCE(pr.req_year, EXTRACT(YEAR FROM pr.tgl_pengajuan)::integer) = v_year_int
        AND COALESCE(pr.req_seq, NULLIF((regexp_match(pr.req_code, '(\d+)$'))[1], '')::integer) = s.n
      )
      OR pr.req_code = format('REQ-%s-%s', v_year, lpad(s.n::text, 4, '0'))
  )
  ORDER BY s.n ASC
  LIMIT 1;

  v_req_code := format('REQ-%s-%s', v_year, lpad(v_next_req::text, 4, '0'));

  INSERT INTO public.purchase_requests (
    req_code, req_year, req_seq, tgl_pengajuan, diajukan_user_id, diajukan_oleh, proyek, keterangan, status
  ) VALUES (
    v_req_code, v_year_int, v_next_req, v_tgl, v_user_id, v_submitter,
    trim(COALESCE(p_proyek, '')), trim(COALESCE(p_keterangan, '')), 'Menunggu acc'
  )
  RETURNING id INTO v_pr_id;

  PERFORM pg_advisory_xact_lock(hashtext('pr_line_code_gen'));
  SELECT COALESCE(MAX((regexp_match(pr_line_code, '(\d+)$'))[1]::integer), 0)
  INTO v_next_prl
  FROM public.purchase_request_items
  WHERE pr_line_code ~ '^PRL-\d+$';

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_item ->> 'qty')::numeric, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Qty setiap baris PR harus lebih dari 0.';
    END IF;

    v_harga := GREATEST(0, COALESCE((v_item ->> 'harga_estimasi')::numeric, 0));
    v_part := NULL;
    v_uom_id := NULL;
    v_factor := 1;

    IF NULLIF(trim(COALESCE(v_item ->> 'sparepart_id', '')), '') IS NOT NULL THEN
      SELECT id, id_item, part_code, kode_sku_accurate, part_name, jenis, unit, base_uom_id
      INTO v_part
      FROM public.master_spareparts
      WHERE id = (v_item ->> 'sparepart_id')::uuid;
    END IF;

    v_nama := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'nama_barang', '')), ''), v_part.part_name);
    IF v_nama IS NULL OR v_nama = '' THEN
      RAISE EXCEPTION 'Nama barang pada baris PR wajib diisi.';
    END IF;

    v_jenis := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'jenis', '')), ''), v_part.jenis, 'Sparepart');
    IF v_jenis NOT IN ('Sparepart', 'Consumable', 'Tool', 'Jasa', 'Project') THEN
      v_jenis := 'Sparepart';
    END IF;

    IF v_part.id IS NOT NULL THEN
      SELECT * INTO v_uom_res
      FROM public.fn_resolve_sparepart_uom_factor(
        v_part.id,
        NULLIF(trim(COALESCE(v_item ->> 'uom_id', '')), '')::uuid,
        NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), '')
      );
      v_uom_id := v_uom_res.uom_id;
      v_satuan := v_uom_res.kode_satuan;
      v_factor := v_uom_res.conversion_factor;
    ELSE
      v_satuan := COALESCE(NULLIF(trim(COALESCE(v_item ->> 'satuan', '')), ''), 'pcs');
      v_uom_id := NULLIF(trim(COALESCE(v_item ->> 'uom_id', '')), '')::uuid;
      v_factor := 1;
    END IF;

    v_next_prl := v_next_prl + 1;
    v_prl_code := 'PRL-' || lpad(v_next_prl::text, 6, '0');
    v_mri_id := NULLIF(trim(COALESCE(v_item ->> 'material_request_item_id', '')), '')::uuid;
    v_item_asset_id := CASE
      WHEN trim(COALESCE(v_item ->> 'asset_id', '')) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN trim(v_item ->> 'asset_id')::uuid
      ELSE NULL
    END;
    v_item_mesin := trim(COALESCE(v_item ->> 'mesin', ''));

    -- Jika asset_id ada, sinkronkan nama mesin dari master_assets bila mesin kosong
    IF v_item_asset_id IS NOT NULL AND v_item_mesin = '' THEN
      SELECT asset_name INTO v_item_mesin
      FROM public.master_assets
      WHERE id = v_item_asset_id;
      v_item_mesin := COALESCE(v_item_mesin, '');
    END IF;

    INSERT INTO public.purchase_request_items (
      pr_id, pr_line_code, sparepart_id, id_item, part_code, kode_sku_accurate,
      nama_barang, jenis, tipe_item, proyek, asset_id, mesin,
      qty, satuan, uom_id, conversion_factor, qty_base,
      harga_estimasi, total_estimasi, keterangan, status, material_request_item_id
    ) VALUES (
      v_pr_id, v_prl_code, v_part.id,
      COALESCE(v_part.id_item, ''),
      COALESCE(v_part.part_code, trim(COALESCE(v_item ->> 'part_code', ''))),
      COALESCE(v_part.kode_sku_accurate, trim(COALESCE(v_item ->> 'kode_sku_accurate', ''))),
      v_nama, v_jenis,
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'tipe_item', '')), ''), 'Rutin'),
      COALESCE(NULLIF(trim(COALESCE(v_item ->> 'proyek', '')), ''), trim(COALESCE(p_proyek, ''))),
      v_item_asset_id,
      v_item_mesin,
      v_qty, v_satuan, v_uom_id, v_factor, ROUND(v_qty * v_factor, 4),
      v_harga, ROUND(v_qty * v_harga, 2),
      trim(COALESCE(v_item ->> 'keterangan', '')),
      'Menunggu acc', v_mri_id
    );

    IF v_mri_id IS NOT NULL THEN
      UPDATE public.material_request_items
      SET nomor_pr_dibuat = v_req_code, updated_at = now()
      WHERE id = v_mri_id;
    END IF;

    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","admin_wh"]'::jsonb,
    format('Pengajuan PR Baru %s Menunggu Nomor PR', v_req_code),
    format('Diajukan oleh %s (%s baris barang).', v_submitter, v_count),
    'gdk_purchasing', v_req_code, 'info', v_user_id
  );

  RETURN jsonb_build_object('id', v_pr_id, 'req_code', v_req_code, 'req_seq', v_next_req, 'item_count', v_count);
END;
$function$;


-- 6.6 `rpc_gudang_handover_request`: simpan `asset_id = v_req.asset_id` pada `sparepart_transactions`
CREATE OR REPLACE FUNCTION public.rpc_gudang_handover_request(
  p_request_id uuid,
  p_ttd_penyerahan_path text DEFAULT ''::text,
  p_ttd_penyerahan_url text DEFAULT ''::text,
  p_catatan text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid;
  v_user_name text;
  v_req record;
  v_item record;
  v_tx_id uuid;
  v_deducted_count integer := 0;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  IF NOT public.is_gudang_approver() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Admin, Super Admin, atau Admin WH yang dapat menyerahkan barang.';
  END IF;

  PERFORM public.fn_check_gudang_lock_date(v_today);

  IF trim(COALESCE(p_ttd_penyerahan_path, '')) = '' AND trim(COALESCE(p_ttd_penyerahan_url, '')) = '' THEN
    RAISE EXCEPTION 'Tanda tangan digital penyerahan wajib diisi.';
  END IF;

  SELECT * INTO v_req FROM public.material_requests WHERE id = p_request_id FOR UPDATE;
  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Permintaan Barang tidak ditemukan.';
  END IF;
  IF v_req.status <> 'Disetujui' THEN
    RAISE EXCEPTION 'Permintaan % berstatus % (hanya status Disetujui yang dapat diserahkan).',
      v_req.nomor_permintaan, v_req.status;
  END IF;

  v_user_id := public.get_current_app_user_id();
  SELECT full_name INTO v_user_name FROM public.users WHERE id = v_user_id;
  v_user_name := COALESCE(v_user_name, 'Admin Gudang');

  FOR v_item IN
    SELECT *
    FROM public.material_request_items
    WHERE request_id = p_request_id
    ORDER BY sparepart_id NULLS LAST, id
  LOOP
    IF v_item.barang_baru = false AND v_item.sparepart_id IS NOT NULL THEN
      v_tx_id := public.fn_deduct_sparepart_stock(
        p_sparepart_id := v_item.sparepart_id,
        p_qty := v_item.qty,
        p_work_order_id := NULL,
        p_doc_no := v_req.nomor_permintaan,
        p_ref_id := v_item.req_line_code,
        p_area_mesin := COALESCE(NULLIF(v_req.no_wo_mesin, ''), v_req.area_departemen),
        p_oleh := v_req.nama_teknisi,
        p_notes := format('Serah terima %s (%s)', v_req.nomor_permintaan, COALESCE(NULLIF(trim(p_catatan), ''), v_req.keterangan_tujuan)),
        p_user_id := v_user_id,
        p_satuan := v_item.satuan,
        p_uom_id := v_item.uom_id
      );

      UPDATE public.sparepart_transactions
      SET
        tx_type = 'KELUAR',
        asset_id = COALESCE(asset_id, v_req.asset_id),
        nomor_dit = v_item.nomor_dit,
        tgl_dit = v_item.tgl_dit,
        nomor_rit = v_item.nomor_rit,
        tgl_rit = v_item.tgl_rit,
        dit_oleh = v_item.dit_oleh,
        rit_oleh = v_item.rit_oleh
      WHERE id = v_tx_id;

      UPDATE public.material_request_items
      SET tx_id = v_tx_id, updated_at = now()
      WHERE id = v_item.id;

      v_deducted_count := v_deducted_count + 1;
    END IF;
  END LOOP;

  UPDATE public.material_requests
  SET
    status = 'Diserahkan',
    diserahkan_oleh = v_user_id,
    diserahkan_oleh_name = v_user_name,
    tgl_diserahkan = now(),
    ttd_penyerahan_path = trim(COALESCE(p_ttd_penyerahan_path, '')),
    ttd_penyerahan_url = trim(COALESCE(p_ttd_penyerahan_url, '')),
    riwayat = riwayat || jsonb_build_array(
      jsonb_build_object('waktu', now(), 'aksi', 'Diserahkan', 'oleh', v_user_name, 'catatan', trim(COALESCE(p_catatan, '')))
    ),
    updated_at = now()
  WHERE id = p_request_id;

  IF trim(COALESCE(p_ttd_penyerahan_path, '')) <> '' THEN
    INSERT INTO public.digital_signatures (
      modul, ref_code, ref_uuid, jenis, signer_name, signer_user_id, storage_path
    ) VALUES (
      'GUDANGKU_REQ', v_req.nomor_permintaan, p_request_id, 'Penyerahan', v_user_name, v_user_id, trim(p_ttd_penyerahan_path)
    );
  END IF;

  INSERT INTO public.notifications (
    target_audience, judul, pesan, tautan_modul, ref_id, tipe, created_by
  ) VALUES (
    '["super_admin","admin","admin_wh","teknisi"]'::jsonb,
    format('Barang Diserahkan • %s', v_req.nomor_permintaan),
    format('Diserahkan kepada %s oleh %s (%s item dipotong dari stok).', v_req.nama_teknisi, v_user_name, v_deducted_count),
    'gdk_request', v_req.nomor_permintaan, 'sukses', v_user_id
  );

  RETURN jsonb_build_object('id', p_request_id, 'status', 'Diserahkan', 'deducted_items', v_deducted_count);
END;
$function$;

COMMIT;
