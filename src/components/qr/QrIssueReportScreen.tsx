import React, { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { FlaticonIcon } from '../ui/FlaticonIcon';
import { TactileButton } from '../ui/MotionPrimitives';
import { SignatureCanvas, SignatureUploadResult } from '../ui/SignatureCanvas';
import { StatusBadge } from '../ui/StatusBadge';
import { SkeletonBlock } from '../ui/SkeletonShimmer';
import { QrScannerModal } from './QrScannerModal';

interface QrLookupAsset {
  id: string;
  asset_code: string;
  asset_name: string;
  lokasi: string;
  gedung_area: string;
  divisi?: string;
  status?: string;
  room_code?: string;
  room_name?: string;
  physical_position?: string;
}

interface QrIssueReportScreenProps {
  initialMachineCode?: string;
  defaultReporterName?: string;
  isAuthenticated?: boolean;
  onExitToApp?: () => void;
  onSubmitted?: (reportCode: string) => void;
  embedded?: boolean;
}

const DEPARTEMEN_OPTIONS = ['Produksi', 'Warehouse', 'QC', 'Maintenance', 'Lainnya'] as const;
const STATUS_MESIN_OPTIONS = [
  {
    value: 'Berhenti' as const,
    label: 'Berhenti Total',
    desc: 'Mesin mati / stop produksi segera ditangani',
    tone: 'kritis' as const,
  },
  {
    value: 'Beroperasi dengan Kendala' as const,
    label: 'Jalan dengan Kendala',
    desc: 'Mesin masih beroperasi namun ada bunyi/error/kebocoran',
    tone: 'waspada' as const,
  },
  {
    value: 'Rusak' as const,
    label: 'Rusak / Butuh Perbaikan',
    desc: 'Komponen rusak dan memerlukan tindakan teknisi',
    tone: 'kritis' as const,
  },
];

export const QrIssueReportScreen: React.FC<QrIssueReportScreenProps> = ({
  initialMachineCode = '',
  defaultReporterName = '',
  isAuthenticated = false,
  onExitToApp,
  onSubmitted,
  embedded = false,
}) => {
  const [machineCodeInput, setMachineCodeInput] = useState(initialMachineCode);
  const [selectedAsset, setSelectedAsset] = useState<QrLookupAsset | null>(null);
  const [assetOptions, setAssetOptions] = useState<QrLookupAsset[]>([]);
  const [loadingLookup, setLoadingLookup] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [namaPelapor, setNamaPelapor] = useState(defaultReporterName);
  const [departemen, setDepartemen] = useState<(typeof DEPARTEMEN_OPTIONS)[number]>('Produksi');
  const [statusMesin, setStatusMesin] = useState<
    'Berhenti' | 'Beroperasi dengan Kendala' | 'Rusak'
  >('Beroperasi dengan Kendala');
  const [deskripsi, setDeskripsi] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [signatureResult, setSignatureResult] = useState<SignatureUploadResult | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedReceipt, setSubmittedReceipt] = useState<{
    report_code: string;
    asset_code: string;
    asset_name: string;
    status_mesin: string;
  } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const lookupMachineByCode = async (code: string) => {
    const clean = code.trim();
    if (!clean) return;
    setLoadingLookup(true);
    setLookupError(null);
    try {
      const { data, error } = await supabase.rpc('rpc_get_asset_for_qr_report', {
        p_asset_code: clean,
      });
      if (error) throw error;
      const rows = (data || []) as QrLookupAsset[];
      if (rows.length === 0) {
        setSelectedAsset(null);
        setLookupError(`Mesin dengan kode "${clean}" tidak ditemukan atau berstatus Disposed.`);
      } else {
        setSelectedAsset(rows[0]);
      }
    } catch (err: unknown) {
      setLookupError(err instanceof Error ? err.message : 'Gagal memuat data mesin.');
    } finally {
      setLoadingLookup(false);
    }
  };

  useEffect(() => {
    let active = true;
    const initLoad = async () => {
      if (initialMachineCode.trim()) {
        const { data, error } = await supabase.rpc('rpc_get_asset_for_qr_report', {
          p_asset_code: initialMachineCode.trim(),
        });
        if (active) {
          if (error) {
            setLookupError(error.message);
          } else {
            const rows = (data || []) as QrLookupAsset[];
            if (rows.length === 0) {
              setSelectedAsset(null);
              setLookupError(
                `Mesin dengan kode "${initialMachineCode.trim()}" tidak ditemukan atau berstatus Disposed.`
              );
            } else {
              setSelectedAsset(rows[0]);
            }
          }
        }
      }

      const { data: listData } = await supabase.rpc('rpc_list_active_assets_for_qr');
      if (active && Array.isArray(listData)) {
        setAssetOptions(listData as QrLookupAsset[]);
      }
    };
    void initLoad();
    return () => {
      active = false;
    };
  }, [initialMachineCode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!selectedAsset) {
      setSubmitError('Pilih atau scan QR mesin terlebih dahulu.');
      return;
    }
    if (namaPelapor.trim().length < 2) {
      setSubmitError('Nama pelapor wajib diisi minimal 2 karakter.');
      return;
    }
    if (deskripsi.trim().length < 5) {
      setSubmitError('Deskripsi masalah wajib diisi minimal 5 karakter.');
      return;
    }
    if (!signatureResult) {
      setSubmitError('Goreskan dan klik "Simpan Tanda Tangan" pelapor terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    try {
      const { data, error } = await supabase.rpc('rpc_submit_qr_issue_report', {
        p_asset_id: selectedAsset.id,
        p_asset_code: selectedAsset.asset_code,
        p_nama_pelapor: namaPelapor.trim(),
        p_departemen: departemen,
        p_status_mesin: statusMesin,
        p_deskripsi: deskripsi.trim(),
        p_ttd_storage_path: signatureResult.storagePath || '',
        p_ttd_data_url: signatureResult.storagePath ? '' : signatureResult.dataUrl,
        p_honeypot: honeypot,
      });

      if (error) throw error;

      const receipt = data as {
        report_code: string;
        asset_code: string;
        asset_name: string;
        status_mesin: string;
      };
      setSubmittedReceipt(receipt);
      onSubmitted?.(receipt.report_code);
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Gagal mengirim laporan masalah.');
    } finally {
      setSubmitting(false);
    }
  };

  const resetFormForAnother = () => {
    setSubmittedReceipt(null);
    setDeskripsi('');
    setSignatureResult(null);
    setSubmitError(null);
  };

  const formCard = (
    <div className="bg-[#0E1117] rounded-2xl border border-white/[0.10] shadow-[var(--shadow-luxury-popover)] p-5 sm:p-7 space-y-5 relative">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E8C670]">
            <FlaticonIcon name="qrcode" variant="rr" size="xs" />
            Lapor masalah mesin (QR)
          </span>
          <h1 className="text-xl font-semibold text-[#F8FAFC] mt-1">
            Form Pelaporan Kendala Lapangan
          </h1>
          <p className="text-xs text-[#A1A1AA] mt-0.5">
            Laporan langsung memancarkan notifikasi real-time ke seluruh tim Maintenance PT LBI.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <TactileButton
            variant="obsidian"
            onClick={() => setScannerOpen(true)}
            icon="barcode-read"
            className="px-3 py-2 text-xs"
          >
            Scan QR
          </TactileButton>
          {onExitToApp && (
            <TactileButton
              variant="secondary"
              onClick={onExitToApp}
              icon="arrow-left"
              className="px-3 py-2 text-xs"
            >
              {isAuthenticated ? 'Kembali' : 'Login MTC'}
            </TactileButton>
          )}
        </div>
      </div>

      {submittedReceipt ? (
        <div className="bg-[#141821] rounded-2xl border border-emerald-500/35 p-6 text-center space-y-3 relative">
          <div className="w-12 h-12 rounded-2xl mieruka-pill-normal mx-auto flex items-center justify-center">
            <FlaticonIcon name="check-circle" variant="sr" size="xl" />
          </div>
          <p className="text-xs font-medium text-emerald-300">
            Laporan terkirim ke tim maintenance
          </p>
          <h2 className="text-2xl font-semibold font-mono text-[#F3DC99]">
            {submittedReceipt.report_code}
          </h2>
          <p className="text-xs text-[#E4E4E7]">
            Mesin <strong>{submittedReceipt.asset_code}</strong> — {submittedReceipt.asset_name} (
            <span className="text-[#FCD34D] font-semibold">{submittedReceipt.status_mesin}</span>)
          </p>
          <div className="pt-2 flex flex-wrap justify-center gap-2">
            <TactileButton
              variant="gold"
              onClick={resetFormForAnother}
              icon="plus"
              className="px-4 py-2 text-xs"
            >
              Buat Laporan Lain
            </TactileButton>
            {onExitToApp && (
              <TactileButton
                variant="secondary"
                onClick={onExitToApp}
                className="px-4 py-2 text-xs"
              >
                Selesai
              </TactileButton>
            )}
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 relative">
          {/* Anti-spam Honeypot */}
          <input
            type="text"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
            className="hidden"
          />

          {/* Pemilihan / Verifikasi Mesin */}
          <div className="bg-[#141821] rounded-2xl border border-white/[0.08] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#E8C670]">
                1. Identitas Mesin Terpindai
              </label>
              {selectedAsset && <StatusBadge tone="normal" label="Mesin Terverifikasi" />}
            </div>

            {loadingLookup ? (
              <SkeletonBlock className="h-14 w-full rounded-xl" />
            ) : selectedAsset ? (
              <div className="p-3 rounded-xl bg-[#0B0D12] border border-[#D4AF37]/30 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-mono font-semibold text-[#F3DC99] break-all">
                    {selectedAsset.asset_code}
                  </p>
                  <p className="text-sm font-bold text-[#F8FAFC]">{selectedAsset.asset_name}</p>
                  <p className="text-[11px] text-[#A1A1AA]">
                    {selectedAsset.lokasi} • {selectedAsset.gedung_area}
                    {selectedAsset.room_code && selectedAsset.room_code !== 'RM00'
                      ? ` • ${selectedAsset.room_code}${selectedAsset.room_name ? ` - ${selectedAsset.room_name}` : ''}`
                      : selectedAsset.room_name
                      ? ` • ${selectedAsset.room_name}`
                      : ''}
                  </p>
                  {selectedAsset.physical_position && (
                    <p className="text-[11px] text-[#E8C670] mt-0.5">
                      Posisi Fisik: {selectedAsset.physical_position}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAsset(null);
                    setMachineCodeInput('');
                  }}
                  className="luxury-tactile px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-[#E4E4E7] cursor-pointer"
                >
                  Ganti Mesin
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={machineCodeInput}
                    onChange={(e) => setMachineCodeInput(e.target.value)}
                    placeholder="Ketik kode mesin (mis. MSN-001)..."
                    className="luxury-input flex-1 px-3 py-2 rounded-xl text-xs font-mono"
                  />
                  <TactileButton
                    variant="obsidian"
                    onClick={() => lookupMachineByCode(machineCodeInput)}
                    icon="search"
                    className="px-3.5 py-2 text-xs"
                  >
                    Cek Kode
                  </TactileButton>
                </div>

                {assetOptions.length > 0 && (
                  <select
                    value=""
                    onChange={(e) => {
                      const picked = assetOptions.find((a) => a.id === e.target.value);
                      if (picked) {
                        setSelectedAsset(picked);
                        setMachineCodeInput(picked.asset_code);
                        setLookupError(null);
                      }
                    }}
                    className="luxury-input w-full px-3 py-2 rounded-xl text-xs"
                  >
                    <option value="">-- Atau pilih langsung dari daftar mesin aktif --</option>
                    {assetOptions.map((a) => (
                      <option key={a.id} value={a.id}>
                        [{a.asset_code}] {a.asset_name} ({a.lokasi})
                      </option>
                    ))}
                  </select>
                )}

                {lookupError && (
                  <p className="text-[11px] text-[#FCA5A5] font-medium flex items-center gap-1">
                    <FlaticonIcon name="triangle-warning" variant="sr" size="xs" /> {lookupError}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Pelapor & Departemen */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-[#A1A1AA] block mb-1.5">
                Nama Pelapor <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <FlaticonIcon
                  name="user"
                  size="sm"
                  className="text-[#71717A] absolute left-3 top-2.5"
                />
                <input
                  required
                  type="text"
                  value={namaPelapor}
                  onChange={(e) => setNamaPelapor(e.target.value)}
                  placeholder="Nama operator / pelapor"
                  className="luxury-input w-full pl-9 pr-3 py-2 rounded-xl text-xs font-semibold"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#A1A1AA] block mb-1.5">
                Departemen <span className="text-red-400">*</span>
              </label>
              <select
                value={departemen}
                onChange={(e) =>
                  setDepartemen(e.target.value as (typeof DEPARTEMEN_OPTIONS)[number])
                }
                className="luxury-input w-full px-3 py-2 rounded-xl text-xs font-semibold"
              >
                {DEPARTEMEN_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Status Mesin */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#A1A1AA] block">
              Status Kondisi Mesin Saat Ini <span className="text-red-400">*</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {STATUS_MESIN_OPTIONS.map((opt) => {
                const active = statusMesin === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setStatusMesin(opt.value)}
                    className={`luxury-tactile p-3 rounded-xl border text-left cursor-pointer transition-[transform,background-color,border-color,color] duration-[180ms] ${
                      active
                        ? opt.tone === 'kritis'
                          ? 'bg-red-500/16 border-red-500/55 text-[#FCA5A5]'
                          : 'bg-amber-500/16 border-amber-500/55 text-[#FCD34D]'
                        : 'bg-[#141821] border-white/[0.08] text-[#A1A1AA] hover:border-white/[0.20]'
                    }`}
                  >
                    <p className="text-xs font-bold">{opt.label}</p>
                    <p className="text-[10px] opacity-80 mt-0.5 leading-snug">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Deskripsi */}
          <div>
            <label className="text-xs font-semibold text-[#A1A1AA] block mb-1.5">
              Deskripsi Kendala / Kerusakan <span className="text-red-400">*</span>
            </label>
            <textarea
              required
              rows={3}
              value={deskripsi}
              onChange={(e) => setDeskripsi(e.target.value)}
              placeholder="Jelaskan gejala, bunyi tidak normal, kode error panel, atau bagian yang bermasalah..."
              className="luxury-input w-full px-3.5 py-2.5 rounded-xl text-xs leading-relaxed"
            />
          </div>

          {/* TTD Pelapor Kanvas Langsung */}
          <SignatureCanvas
            label="Tanda Tangan Digital Pelapor *"
            signerName={namaPelapor || 'Pelapor Lapangan'}
            filePrefix={`pelapor_${selectedAsset?.asset_code || 'qr'}`}
            uploadToStorage={isAuthenticated}
            onSave={(res) => setSignatureResult(res)}
            onClear={() => setSignatureResult(null)}
            height={130}
          />

          {submitError && (
            <div className="p-3 rounded-xl mieruka-pill-kritis text-xs font-medium flex items-start gap-2">
              <FlaticonIcon name="shield-exclamation" variant="sr" size="md" className="mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          <TactileButton
            type="submit"
            variant="gold"
            disabled={submitting}
            icon="check-circle"
            iconVariant="sr"
            className="w-full py-3 text-xs font-bold"
          >
            {submitting ? 'Mengirim Laporan...' : 'Kirim Laporan Masalah & Notifikasi MTC'}
          </TactileButton>
        </form>
      )}

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(parsed) => {
          if (parsed.kind === 'machine') {
            setMachineCodeInput(parsed.code);
            void lookupMachineByCode(parsed.code);
          } else {
            setLookupError('QR yang dipindai bukan QR Mesin.');
          }
        }}
      />
    </div>
  );

  if (embedded) return formCard;

  return (
    <div className="min-h-screen w-full bg-[#07080B] text-[#F8FAFC] overflow-y-auto py-6 px-4 lenis-scroller">
      <div className="max-w-2xl mx-auto">{formCard}</div>
    </div>
  );
};
