import React, { useEffect, useMemo, useState } from 'react';
import { DraggableModal } from '../../components/ui/DraggableModal';
import { FlaticonIcon } from '../../components/ui/FlaticonIcon';
import { TactileButton } from '../../components/ui/MotionPrimitives';
import { StatusBadge } from '../../components/ui/StatusBadge';
import {
  DEFAULT_ESCALATION_MESSAGE,
  formatAbnormalWaTags,
  normalizeWaPhoneNumber,
  type MonitoringWaContact,
} from '../../config/monitoringReportConfig';
import {
  useMonitoringWaSettings,
  useSaveMonitoringWaSettings,
} from '../../hooks/useMonitoringQueries';
import { isAdminOrSuper } from '../../lib/rbac';
import { useTabStore } from '../../stores/useTabStore';
import { useShiftSessionStore } from '../../store/useShiftSessionStore';

interface MonitoringWaSettingsModalProps {
  open: boolean;
  onClose: () => void;
}

export const MonitoringWaSettingsModal: React.FC<MonitoringWaSettingsModalProps> = ({
  open,
  onClose,
}) => {
  const currentUser = useTabStore((s) => s.currentUser);
  const showRealtimeToast = useShiftSessionStore((s) => s.showRealtimeToast);
  const canManage = isAdminOrSuper(currentUser?.role);

  const { data: settings, isLoading } = useMonitoringWaSettings();
  const saveMutation = useSaveMonitoringWaSettings();

  const [escalationMessage, setEscalationMessage] = useState(DEFAULT_ESCALATION_MESSAGE);
  const [contacts, setContacts] = useState<MonitoringWaContact[]>([]);
  const [newNama, setNewNama] = useState('');
  const [newNoWa, setNewNoWa] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !settings) return;
    const id = window.setTimeout(() => {
      setEscalationMessage(settings.escalation_message || DEFAULT_ESCALATION_MESSAGE);
      setContacts(settings.escalation_contacts.map((c) => ({ ...c })));
      setNewNama('');
      setNewNoWa('');
      setFormError(null);
    }, 0);
    return () => window.clearTimeout(id);
  }, [open, settings]);

  const previewLine = useMemo(() => {
    const msg = escalationMessage.trim() || DEFAULT_ESCALATION_MESSAGE;
    const tags = formatAbnormalWaTags(contacts);
    return tags ? `${msg} ${tags}` : msg;
  }, [escalationMessage, contacts]);

  const activeCount = useMemo(
    () => contacts.filter((c) => c.is_active && normalizeWaPhoneNumber(c.no_wa)).length,
    [contacts]
  );

  if (!open || !canManage) return null;

  const handleAddContact = () => {
    setFormError(null);
    const norm = normalizeWaPhoneNumber(newNoWa);
    if (!norm || norm.length < 9 || norm.length > 16) {
      setFormError('Nomor WhatsApp tidak valid. Masukkan format 08xxx, +628xxx, atau 628xxx (min. 9 digit).');
      return;
    }
    if (contacts.some((c) => normalizeWaPhoneNumber(c.no_wa) === norm)) {
      setFormError(`Nomor ${norm} sudah terdaftar di daftar kontak eskalasi.`);
      return;
    }
    const cleanName = newNama.trim() || `PIC ${norm}`;
    setContacts((prev) => [
      ...prev,
      {
        id: `wa-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        nama: cleanName,
        no_wa: norm,
        is_active: true,
      },
    ]);
    setNewNama('');
    setNewNoWa('');
  };

  const handleUpdateContact = (id: string, patch: Partial<MonitoringWaContact>) => {
    setFormError(null);
    setContacts((prev) =>
      prev.map((c) => (c.id === id ? { ...c, ...patch } : c))
    );
  };

  const handleDeleteContact = (id: string) => {
    setFormError(null);
    setContacts((prev) => prev.filter((c) => c.id !== id));
  };

  const handleSave = async () => {
    setFormError(null);
    const seen = new Set<string>();
    const normalizedContacts: MonitoringWaContact[] = [];

    for (const c of contacts) {
      const norm = normalizeWaPhoneNumber(c.no_wa);
      if (!norm || norm.length < 9 || norm.length > 16) {
        setFormError(`Nomor WhatsApp "${c.no_wa}" pada "${c.nama || 'Kontak'}" tidak valid.`);
        return;
      }
      if (seen.has(norm)) {
        setFormError(`Terdapat duplikasi nomor WhatsApp: ${norm}.`);
        return;
      }
      seen.add(norm);
      normalizedContacts.push({
        id: c.id,
        nama: c.nama.trim() || `PIC ${norm}`,
        no_wa: norm,
        is_active: c.is_active,
      });
    }

    try {
      await saveMutation.mutateAsync({
        escalation_message: escalationMessage.trim() || DEFAULT_ESCALATION_MESSAGE,
        escalation_contacts: normalizedContacts,
        callerRole: currentUser?.role,
      });
      showRealtimeToast('Pengaturan Notifikasi & Eskalasi WhatsApp berhasil disimpan.', 'info', 3500);
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan WA.');
    }
  };

  return (
    <DraggableModal
      open={open}
      onClose={onClose}
      title="Pengaturan Notifikasi WA (Eskalasi Abnormal)"
      icon="bell"
      size="lg"
      badge={<StatusBadge tone="waspada" label="Admin & Super Admin" icon="shield-check" />}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2 w-full">
          <TactileButton
            variant="secondary"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold"
          >
            Batal
          </TactileButton>
          <TactileButton
            variant="gold"
            icon="disk"
            iconVariant="sr"
            iconSize="sm"
            disabled={saveMutation.isPending || isLoading}
            onClick={() => void handleSave()}
            className="px-5 py-2 text-xs font-bold"
          >
            {saveMutation.isPending ? 'Menyimpan...' : 'Simpan Pengaturan WA'}
          </TactileButton>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-500/15 border border-sky-400/25 text-xs text-sky-700 dark:text-sky-300 flex items-start gap-2.5">
          <FlaticonIcon name="info" variant="sr" size="sm" className="text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            Saat laporan monitoring memiliki minimal 1 temuan <strong className="text-red-700 dark:text-red-300">ABNORMAL</strong>,
            sistem otomatis menambahkan teks tindak lanjut dan tag seluruh kontak dengan status{' '}
            <strong className="text-emerald-700 dark:text-emerald-300">Aktif</strong> dari database. Input nomor{' '}
            <code className="font-mono text-amber-800 dark:text-amber-300">08xxx</code> atau{' '}
            <code className="font-mono text-amber-800 dark:text-amber-300">+62 8xxx</code> otomatis dinormalisasi ke format{' '}
            <code className="font-mono text-amber-800 dark:text-amber-300">628xxx</code>.
          </p>
        </div>

        {formError && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-500/45 text-xs text-red-700 dark:text-red-300 font-semibold flex items-center gap-2">
            <FlaticonIcon name="shield-exclamation" variant="sr" size="sm" className="text-red-600 dark:text-red-400" />
            <span>{formError}</span>
          </div>
        )}

        {/* Kalimat Ajakan Tindak Lanjut */}
        <div>
          <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block mb-1.5">
            Kalimat Ajakan Tindak Lanjut (`escalation_message`)
          </label>
          <input
            type="text"
            value={escalationMessage}
            onChange={(e) => setEscalationMessage(e.target.value)}
            placeholder="Mohon tindak lanjut:"
            className="luxury-input w-full px-3.5 py-2.5 rounded-xl text-xs font-medium"
          />
        </div>

        {/* Form Tambah Nomor WA Baru */}
        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 space-y-2.5">
          <p className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
            <FlaticonIcon name="plus-small" size="sm" />
            Tambah Kontak PIC Eskalasi Baru
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              type="text"
              value={newNama}
              onChange={(e) => setNewNama(e.target.value)}
              placeholder="Nama PIC (mis. SPV MTC / Kepala Teknik)"
              className="luxury-input sm:col-span-5 px-3 py-2 rounded-xl text-xs"
            />
            <input
              type="text"
              value={newNoWa}
              onChange={(e) => setNewNoWa(e.target.value)}
              onBlur={() => {
                if (newNoWa.trim()) setNewNoWa(normalizeWaPhoneNumber(newNoWa));
              }}
              placeholder="No. WA (08xxx / +628xxx / 628xxx)"
              className="luxury-input sm:col-span-5 px-3 py-2 rounded-xl text-xs font-mono"
            />
            <TactileButton
              variant="gold"
              icon="plus"
              iconSize="xs"
              onClick={handleAddContact}
              className="sm:col-span-2 py-2 text-xs font-bold justify-center"
            >
              Tambah
            </TactileButton>
          </div>
        </div>

        {/* Daftar Kontak Eskalasi */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-700 dark:text-slate-200">
              Daftar Kontak Eskalasi ({contacts.length} kontak · {activeCount} aktif)
            </span>
          </div>

          {contacts.length === 0 ? (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-700/60 text-center text-xs text-slate-500 dark:text-slate-400">
              Belum ada nomor WA eskalasi. Tambahkan nomor baru di atas.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {contacts.map((contact) => (
                <div
                  key={contact.id}
                  className={`p-3 rounded-xl border flex flex-wrap sm:flex-nowrap items-center gap-2.5 transition-colors ${
                    contact.is_active
                      ? 'bg-white dark:bg-[#152033] border-slate-200 dark:border-slate-700/60'
                      : 'bg-slate-50/60 dark:bg-[#0b1220]/60 border-slate-200 dark:border-slate-700/60 opacity-65'
                  }`}
                >
                  <input
                    type="text"
                    value={contact.nama}
                    onChange={(e) => handleUpdateContact(contact.id, { nama: e.target.value })}
                    placeholder="Nama PIC"
                    aria-label="Nama PIC eskalasi"
                    className="luxury-input flex-1 min-w-[130px] px-2.5 py-1.5 rounded-lg text-xs font-semibold"
                  />
                  <input
                    type="text"
                    value={contact.no_wa}
                    onChange={(e) => handleUpdateContact(contact.id, { no_wa: e.target.value })}
                    onBlur={(e) =>
                      handleUpdateContact(contact.id, {
                        no_wa: normalizeWaPhoneNumber(e.target.value),
                      })
                    }
                    placeholder="628xxx"
                    aria-label="Nomor WhatsApp"
                    className="luxury-input w-36 px-2.5 py-1.5 rounded-lg text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateContact(contact.id, { is_active: !contact.is_active })
                    }
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer shrink-0 ${
                      contact.is_active
                        ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-100 dark:bg-zinc-800 border-slate-300 dark:border-white/10 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {contact.is_active ? 'Aktif' : 'Nonaktif'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteContact(contact.id)}
                    title="Hapus kontak"
                    className="w-8 h-8 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-500/30 hover:bg-red-500/25 text-red-700 dark:text-red-300 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <FlaticonIcon name="trash" size="xs" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Preview Baris Tag Output */}
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-amber-400/60 dark:border-[#f59e0b]/40 space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
            Preview Baris Tag Eskalasi di WhatsApp
          </span>
          <p className="text-xs font-mono text-[#0f172a] dark:text-[#f8fafc] break-all">{previewLine}</p>
        </div>
      </div>
    </DraggableModal>
  );
};
