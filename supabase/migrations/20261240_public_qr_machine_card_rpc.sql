-- ============================================================================
-- MTCCore LBI — Public QR Kartu Mesin RPC (`rpc_get_public_machine_card`)
-- Menyediakan data terpadu (Identitas, Spek Teknis, Metrik 2x2, Riwayat Aktivitas
-- lintas modul, dan Riwayat PM khusus mesin) untuk halaman hasil scan QR
-- (`?lapor=<kode_mesin>` / `?mesin=<kode_mesin>`) baik untuk anon maupun authenticated.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.rpc_get_public_machine_card(text);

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

  -- 1. Cari mesin aktif (non-Disposed) berdasarkan asset_code, legacy_machine_id, id_equipment, atau UUID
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
      upper(trim(a.asset_code)) = upper(v_clean_code)
      OR upper(trim(COALESCE(a.legacy_machine_id, ''))) = upper(v_clean_code)
      OR upper(trim(COALESCE(a.id_equipment, ''))) = upper(v_clean_code)
      OR a.id::text = v_clean_code
    )
  ORDER BY
    CASE WHEN upper(trim(a.asset_code)) = upper(v_clean_code) THEN 0 ELSE 1 END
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

  -- 3. Metrik 2x2
  -- 3a. Pekerjaan aktif (WO aktif + Laporan QR Baru yg belum jadi WO)
  SELECT COUNT(*)::integer
  INTO v_active_wo_count
  FROM public.work_orders wo
  WHERE wo.asset_id = v_asset.id
    AND wo.status IN ('Approval', 'Open', 'In Progress', 'Waiting Part', 'Kurang TTD', 'SUBMITTED');

  SELECT COUNT(*)::integer
  INTO v_active_report_count
  FROM public.machine_issue_reports r
  WHERE (
      r.asset_id = v_asset.id
      OR upper(trim(r.id_mesin)) = upper(trim(v_asset.asset_code))
    )
    AND r.status = 'Baru'
    AND r.work_order_id IS NULL;

  -- 3b. Masalah 30 hari terakhir (laporan QR + WO non-cancelled yang tidak duplikat dari laporan QR)
  SELECT (
    (
      SELECT COUNT(*)::integer
      FROM public.machine_issue_reports r
      WHERE (
          r.asset_id = v_asset.id
          OR upper(trim(r.id_mesin)) = upper(trim(v_asset.asset_code))
        )
        AND r.reported_at >= v_30d_ago
    )
    +
    (
      SELECT COUNT(*)::integer
      FROM public.work_orders wo
      WHERE wo.asset_id = v_asset.id
        AND wo.laporan_id IS NULL
        AND wo.status <> 'Cancelled'
        AND wo.created_at >= v_30d_ago
    )
  )
  INTO v_issues_30d;

  -- 3c. Rata-rata durasi perbaikan (menit) dari WO selesai/verified yang memiliki menit_kerja/downtime_minutes > 0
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
      AND wo.status IN ('Done', 'Verified')
    UNION ALL
    SELECT
      CASE
        WHEN COALESCE(al.durasi_menit, 0) > 0 THEN al.durasi_menit
        ELSE NULL
      END AS dur
    FROM public.activity_logs al
    WHERE al.asset_id = v_asset.id
      AND al.status = 'Selesai'
      AND al.work_order_id IS NULL
  ) t
  WHERE dur IS NOT NULL;

  -- 3d. Downtime bulan ini (WIB)
  SELECT COALESCE(SUM(COALESCE(wo.downtime_minutes, 0)), 0)::integer
  INTO v_downtime_month_minutes
  FROM public.work_orders wo
  WHERE wo.asset_id = v_asset.id
    AND wo.status <> 'Cancelled'
    AND (wo.created_at AT TIME ZONE 'Asia/Jakarta')::date >= v_month_start;

  -- 4. Ringkasan & Riwayat PM khusus mesin ini
  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE h.hasil = 'Normal')::integer,
    COUNT(*) FILTER (WHERE h.hasil <> 'Normal')::integer,
    MAX(h.tanggal)
  INTO v_pm_total, v_pm_normal, v_pm_ng, v_last_pm_date
  FROM public.pm_histories h
  WHERE h.asset_id = v_asset.id
     OR (h.asset_id IS NULL AND lower(trim(h.mesin)) = lower(trim(v_asset.asset_name)));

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
        'teknisi', trim(BOTH ', ' FROM concat_ws(', ', NULLIF(trim(h.teknisi_1), ''), NULLIF(trim(h.teknisi_2), ''), NULLIF(trim(h.teknisi_3), ''))),
        'catatan', COALESCE(h.catatan, ''),
        'no_wo', COALESCE(h.no_wo, '')
      ) AS row_obj
    FROM public.pm_histories h
    WHERE h.asset_id = v_asset.id
       OR (h.asset_id IS NULL AND lower(trim(h.mesin)) = lower(trim(v_asset.asset_name)))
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
      -- Kerusakan (Laporan QR)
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
         OR upper(trim(r.id_mesin)) = upper(trim(v_asset.asset_code))
      ORDER BY r.reported_at DESC
      LIMIT 40
    )
    UNION ALL
    (
      -- Work Order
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
      ORDER BY wo.created_at DESC
      LIMIT 40
    )
    UNION ALL
    (
      -- PM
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
          'time', 'Shift ' || h.shift::text,
          'actor', trim(BOTH ', ' FROM concat_ws(', ', NULLIF(trim(h.teknisi_1), ''), NULLIF(trim(h.teknisi_2), ''), NULLIF(trim(h.teknisi_3), ''))),
          'duration_minutes', NULL
        ) AS item_obj
      FROM public.pm_histories h
      WHERE h.asset_id = v_asset.id
         OR (h.asset_id IS NULL AND lower(trim(h.mesin)) = lower(trim(v_asset.asset_name)))
      ORDER BY h.tanggal DESC, h.created_at DESC
      LIMIT 40
    )
    UNION ALL
    (
      -- Activity Logbook
      SELECT
        al.created_at AS sort_ts,
        jsonb_build_object(
          'id', 'log-' || al.id::text,
          'category', 'logbook',
          'category_label', 'Logbook',
          'code', 'LOG-' || lpad(al.no_log::text, 4, '0'),
          'title', COALESCE(NULLIF(trim(al.jenis_pekerjaan), ''), 'Aktivitas MTC') ||
                   CASE WHEN NULLIF(trim(al.problems), '') IS NOT NULL THEN ' — ' || left(trim(al.problems), 110) ELSE '' END,
          'notes', COALESCE(NULLIF(trim(al.do_action), ''), NULLIF(trim(al.cara_penanganan), ''), COALESCE(al.problems, '')),
          'status', CASE WHEN al.status = 'Selesai' THEN 'Done' ELSE al.status END,
          'date', to_char(al.tanggal, 'YYYY-MM-DD'),
          'time', 'Shift ' || al.shift::text,
          'actor', COALESCE(NULLIF(trim(al.pic_names), ''), COALESCE(al.created_by_name, '')),
          'duration_minutes', CASE WHEN COALESCE(al.durasi_menit, 0) > 0 THEN al.durasi_menit ELSE NULL END
        ) AS item_obj
      FROM public.activity_logs al
      WHERE al.asset_id = v_asset.id
         OR (al.asset_id IS NULL AND upper(trim(al.id_mesin)) = upper(trim(v_asset.asset_code)))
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

COMMIT;
