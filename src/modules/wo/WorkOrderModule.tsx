import React, { useState } from 'react';
import { Plus, List, Edit3, X, Save, RefreshCw } from 'lucide-react';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import {
  useWorkOrders,
  useSpareparts,
  useAssets,
  useTechnicians,
  useSaveWorkOrder,
  WorkOrder,
} from '../../hooks/useCmmsQueries';

interface Props {
  parentTab: WorkspaceTab;
}

export const WorkOrderModule: React.FC<Props> = ({ parentTab }) => {
  const { openSubTab, setActiveSubTab, closeSubTab, setSubTabDirty } = useTabStore();
  const { data: workOrders = [], isLoading } = useWorkOrders();

  const activeSub =
    parentTab.subTabs.find((s) => s.id === parentTab.activeSubTabId) || parentTab.subTabs[0];

  const handleNewWO = () => {
    openSubTab(parentTab.id, {
      id: `${parentTab.id}-new-${Date.now()}`,
      title: 'WO Baru',
      type: 'form',
    });
  };

  return (
    <div className="flex flex-col h-full">
      {/* Nested Sub-Tabs Bar */}
      <div className="bg-white border-b border-slate-200 px-4 pt-2 flex items-center gap-1.5 overflow-x-auto shrink-0">
        {parentTab.subTabs.map((sub) => {
          const isSubActive = sub.id === activeSub?.id;
          return (
            <div
              key={sub.id}
              onClick={() => setActiveSubTab(parentTab.id, sub.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-t-lg text-xs font-semibold cursor-pointer border-b-2 transition ${
                isSubActive
                  ? 'border-blue-600 text-blue-700 bg-blue-50/60'
                  : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50'
              }`}
            >
              {sub.type === 'list' ? <List className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
              <span>{sub.title}</span>
              {sub.isDirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />}
              {sub.type === 'form' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (sub.isDirty && !window.confirm('Draf WO belum disimpan. Tutup sub-tab?')) return;
                    closeSubTab(parentTab.id, sub.id);
                  }}
                  className="ml-1 p-0.5 rounded hover:bg-red-100 hover:text-red-600 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={handleNewWO}
          className="ml-auto mb-1 flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Buat Work Order
        </button>
      </div>

      {/* Keep-Alive Sub-Tabs Area */}
      <div className="flex-1 p-4 sm:p-6 overflow-y-auto">
        {parentTab.subTabs.map((sub) => {
          const visible = sub.id === activeSub?.id;
          if (sub.type === 'list') {
            return (
              <div key={sub.id} className={visible ? 'block max-w-6xl mx-auto space-y-4' : 'hidden'}>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Daftar Work Order & Perbaikan</h2>
                  <p className="text-xs text-slate-500">
                    Pemakaian sparepart otomatis terhubung dengan stok Gudangku secara real-time.
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                      <tr>
                        <th className="py-3 px-4">No. WO</th>
                        <th className="py-3 px-4">Mesin / Aset</th>
                        <th className="py-3 px-4">Keluhan / Masalah</th>
                        <th className="py-3 px-4">Sparepart Dipakai</th>
                        <th className="py-3 px-4">Teknisi</th>
                        <th className="py-3 px-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {isLoading ? (
                        <tr><td colSpan={6} className="p-6 text-center text-slate-400">Memuat WO...</td></tr>
                      ) : workOrders.length === 0 ? (
                        <tr><td colSpan={6} className="p-6 text-center text-slate-400">Belum ada Work Order.</td></tr>
                      ) : (
                        workOrders.map((wo) => (
                          <tr key={wo.id} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-mono font-bold text-blue-700">{wo.wo_number}</td>
                            <td className="py-3 px-4 font-semibold text-slate-800">
                              {wo.master_assets?.asset_name || '-'}
                              <span className="block text-[11px] font-normal text-slate-400">
                                {wo.master_assets?.facility}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-slate-700">{wo.problem_description}</td>
                            <td className="py-3 px-4 text-slate-700">
                              {wo.master_spareparts ? (
                                <span>
                                  <strong>{wo.master_spareparts.part_name}</strong> ({wo.sparepart_qty}{' '}
                                  {wo.master_spareparts.unit})
                                </span>
                              ) : (
                                <span className="text-slate-400">Tanpa part</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-slate-700">{wo.technician?.full_name || 'Belum assign'}</td>
                            <td className="py-3 px-4">
                              <span className="px-2.5 py-0.5 rounded-full font-semibold bg-amber-100 text-amber-800">
                                {wo.status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          }

          return (
            <div key={sub.id} className={visible ? 'block max-w-2xl mx-auto' : 'hidden'}>
              <WorkOrderForm
                onDirtyChange={(dirty) => setSubTabDirty(parentTab.id, sub.id, dirty)}
                onSaved={() => {
                  setSubTabDirty(parentTab.id, sub.id, false);
                  closeSubTab(parentTab.id, sub.id);
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};

const WorkOrderForm: React.FC<{
  onDirtyChange: (dirty: boolean) => void;
  onSaved: () => void;
}> = ({ onDirtyChange, onSaved }) => {
  const { currentUser } = useTabStore();
  // Live cache subscriptions: otomatis ter-update saat tab Master Sparepart menyimpan perubahan!
  const { data: spareparts = [], isFetching: isSyncingParts } = useSpareparts();
  const { data: assets = [] } = useAssets();
  const { data: technicians = [] } = useTechnicians(); // Hanya role 'teknisi' & 'admin', tanpa 'super_admin'
  const saveWo = useSaveWorkOrder();

  const [woNumber] = useState(() => `WO-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`);
  const [assetId, setAssetId] = useState('');
  const [problem, setProblem] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [priority, setPriority] = useState<WorkOrder['priority']>('Medium');
  const [techId, setTechId] = useState('');
  const [sparepartId, setSparepartId] = useState('');
  const [sparepartQty, setSparepartQty] = useState('1');

  const selectedPart = spareparts.find((p) => p.id === sparepartId);
  const markDirty = () => onDirtyChange(true);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetId) return alert('Pilih aset mesin terlebih dahulu.');

    const qtyNum = sparepartId ? Number(sparepartQty) || 0 : 0;
    if (selectedPart && qtyNum > selectedPart.current_stock) {
      return alert(`Stok ${selectedPart.part_name} tidak mencukupi (tersedia: ${selectedPart.current_stock}).`);
    }

    await saveWo.mutateAsync({
      wo_number: woNumber,
      asset_id: assetId,
      sparepart_id: sparepartId || null,
      sparepart_qty: qtyNum,
      problem_description: problem.trim(),
      action_taken: actionTaken.trim(),
      priority,
      status: techId ? 'In Progress' : 'Open',
      assigned_technician_id: techId || null,
      downtime_minutes: 0,
      user_id: currentUser.id,
    });
    onSaved();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4"
    >
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-bold text-slate-900">Input Work Order Baru</h3>
          <p className="text-xs font-mono text-blue-600">{woNumber}</p>
        </div>
        {isSyncingParts && (
          <span className="flex items-center gap-1 text-[11px] text-emerald-600 font-semibold">
            <RefreshCw className="w-3 h-3 animate-spin" /> Sinkron stok...
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Aset / Mesin</label>
          <select
            required
            value={assetId}
            onChange={(e) => { setAssetId(e.target.value); markDirty(); }}
            className="w-full p-2.5 rounded-xl border border-slate-300 text-xs font-semibold bg-white"
          >
            <option value="">-- Pilih Mesin (LBI 1 / LBI 2) --</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                [{a.facility}] {a.asset_code} — {a.asset_name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Prioritas</label>
          <select
            value={priority}
            onChange={(e) => { setPriority(e.target.value as WorkOrder['priority']); markDirty(); }}
            className="w-full p-2.5 rounded-xl border border-slate-300 text-xs font-semibold bg-white"
          >
            <option value="Low">Low</option>
            <option value="Medium">Medium</option>
            <option value="High">High</option>
            <option value="Critical">Critical</option>
          </select>
        </div>
      </div>

      <div>
        <label className="text-xs font-semibold text-slate-600 block mb-1">Deskripsi Kerusakan / Keluhan</label>
        <textarea
          required
          rows={3}
          value={problem}
          onChange={(e) => { setProblem(e.target.value); markDirty(); }}
          placeholder="Coba ketik keluhan di sini, pindah ke Tab Master Sparepart untuk edit stok, lalu kembali ke tab ini..."
          className="w-full p-2.5 rounded-xl border border-slate-300 text-xs"
        />
      </div>

      <div>
        <label className="text-xs font-semibold text-slate-600 block mb-1">
          Teknisi Pelaksana (Super Admin otomatis dikecualikan)
        </label>
        <select
          value={techId}
          onChange={(e) => { setTechId(e.target.value); markDirty(); }}
          className="w-full p-2.5 rounded-xl border border-slate-300 text-xs bg-white"
        >
          <option value="">-- Belum ditugaskan --</option>
          {technicians.map((t) => (
            <option key={t.id} value={t.id}>
              {t.full_name} ({t.department})
            </option>
          ))}
        </select>
      </div>

      {/* Bagian Pemakaian Sparepart — Tersinkron Live dengan Tab Gudangku */}
      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-700">Pemakaian Sparepart (Opsional)</span>
          <span className="text-[11px] text-emerald-700 font-medium">Live Cache Sync</span>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <select
              value={sparepartId}
              onChange={(e) => { setSparepartId(e.target.value); markDirty(); }}
              className="w-full p-2.5 rounded-xl border border-slate-300 text-xs bg-white font-semibold"
            >
              <option value="">-- Tidak memakai sparepart --</option>
              {spareparts.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.part_code} • {sp.part_name} (Stok: {sp.current_stock} {sp.unit})
                </option>
              ))}
            </select>
          </div>
          <div>
            <input
              type="number"
              min="1"
              step="0.01"
              disabled={!sparepartId}
              value={sparepartQty}
              onChange={(e) => { setSparepartQty(e.target.value); markDirty(); }}
              placeholder="Qty"
              className="w-full p-2.5 rounded-xl border border-slate-300 text-xs font-bold bg-white disabled:bg-slate-100"
            />
          </div>
        </div>
      </div>

      <div>
        <label className="text-xs font-semibold text-slate-600 block mb-1">Tindakan Perbaikan (Opsional)</label>
        <input
          type="text"
          value={actionTaken}
          onChange={(e) => { setActionTaken(e.target.value); markDirty(); }}
          placeholder="Catatan tindakan sementara..."
          className="w-full p-2.5 rounded-xl border border-slate-300 text-xs"
        />
      </div>

      <div className="pt-2 flex justify-end">
        <button
          type="submit"
          disabled={saveWo.isPending}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {saveWo.isPending ? 'Menyimpan WO...' : 'Simpan Work Order'}
        </button>
      </div>
    </form>
  );
};