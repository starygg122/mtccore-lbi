import React, { useState } from 'react';
import { Plus, List, X, Save, Edit3, Search } from 'lucide-react';
import { WorkspaceTab, useTabStore } from '../../stores/useTabStore';
import { useSpareparts, useSaveSparepart, Sparepart } from '../../hooks/useCmmsQueries';

interface Props {
  parentTab: WorkspaceTab;
}

export const MasterSparepartModule: React.FC<Props> = ({ parentTab }) => {
  const { openSubTab, setActiveSubTab, closeSubTab, setSubTabDirty } = useTabStore();
  const { data: spareparts = [], isLoading } = useSpareparts();
  const [search, setSearch] = useState('');

  const activeSub =
    parentTab.subTabs.find((s) => s.id === parentTab.activeSubTabId) || parentTab.subTabs[0];

  const handleNewForm = () => {
    openSubTab(parentTab.id, {
      id: `${parentTab.id}-new-${Date.now()}`,
      title: 'Data Baru',
      type: 'form',
    });
  };

  const handleEditForm = (item: Sparepart) => {
    openSubTab(parentTab.id, {
      id: `${parentTab.id}-edit-${item.id}`,
      title: `Edit: ${item.part_code}`,
      type: 'form',
      recordId: item.id,
    });
  };

  const filtered = spareparts.filter(
    (p) =>
      p.part_code.toLowerCase().includes(search.toLowerCase()) ||
      p.part_name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="flex flex-col h-full">
      {/* Nested Sub-Tabs Bar di dalam Modul */}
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
                    if (sub.isDirty && !window.confirm('Perubahan form belum disimpan. Tutup sub-tab?')) {
                      return;
                    }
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
          onClick={handleNewForm}
          className="ml-auto mb-1 flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Sparepart Baru
        </button>
      </div>

      {/* Keep-Alive Sub-Tab Content */}
      <div className="flex-1 p-4 sm:p-6 overflow-y-auto">
        {parentTab.subTabs.map((sub) => {
          const visible = sub.id === activeSub?.id;
          if (sub.type === 'list') {
            return (
              <div key={sub.id} className={visible ? 'block space-y-4 max-w-6xl mx-auto' : 'hidden'}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">Master Sparepart & Stok Gudang</h2>
                    <p className="text-xs text-slate-500">
                      Setiap perubahan nama atau stok di sini otomatis memperbarui dropdown di Tab Work Order.
                    </p>
                  </div>
                  <div className="relative w-64">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Cari kode / nama part..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-xs outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                      <tr>
                        <th className="py-3 px-4">Kode Part</th>
                        <th className="py-3 px-4">Nama Sparepart</th>
                        <th className="py-3 px-4">Lokasi Rak</th>
                        <th className="py-3 px-4 text-right">Stok Tersedia</th>
                        <th className="py-3 px-4 text-right">Min Stok</th>
                        <th className="py-3 px-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {isLoading ? (
                        <tr><td colSpan={6} className="p-6 text-center text-slate-400">Memuat data...</td></tr>
                      ) : (
                        filtered.map((item) => {
                          const isLow = item.current_stock <= item.min_stock;
                          return (
                            <tr key={item.id} className="hover:bg-slate-50">
                              <td className="py-3 px-4 font-mono font-bold text-slate-800">{item.part_code}</td>
                              <td className="py-3 px-4 font-semibold text-slate-900">{item.part_name}</td>
                              <td className="py-3 px-4 text-slate-600">{item.rack_location}</td>
                              <td className="py-3 px-4 text-right">
                                <span
                                  className={`px-2 py-0.5 rounded-full font-bold ${
                                    isLow ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'
                                  }`}
                                >
                                  {item.current_stock} {item.unit}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right text-slate-500">
                                {item.min_stock} {item.unit}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleEditForm(item)}
                                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-blue-50 hover:text-blue-700 font-semibold cursor-pointer"
                                >
                                  Edit
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          }

          const existingItem = spareparts.find((p) => p.id === sub.recordId);
          return (
            <div key={sub.id} className={visible ? 'block max-w-2xl mx-auto' : 'hidden'}>
              <SparepartForm
                initialData={existingItem}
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

const SparepartForm: React.FC<{
  initialData?: Sparepart;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: () => void;
}> = ({ initialData, onDirtyChange, onSaved }) => {
  const saveMutation = useSaveSparepart();
  const [partCode, setPartCode] = useState(initialData?.part_code || '');
  const [partName, setPartName] = useState(initialData?.part_name || '');
  const [unit, setUnit] = useState(initialData?.unit || 'pcs');
  const [currentStock, setCurrentStock] = useState(String(initialData?.current_stock ?? 0));
  const [minStock, setMinStock] = useState(String(initialData?.min_stock ?? 2));
  const [rackLocation, setRackLocation] = useState(initialData?.rack_location || 'Rak A-01');

  const markDirty = () => onDirtyChange(true);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveMutation.mutateAsync({
      id: initialData?.id,
      part_code: partCode.trim(),
      part_name: partName.trim(),
      unit,
      current_stock: Number(currentStock) || 0,
      min_stock: Number(minStock) || 0,
      rack_location: rackLocation.trim(),
    });
    onSaved();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4"
    >
      <h3 className="text-base font-bold text-slate-900">
        {initialData ? `Edit Sparepart (${initialData.part_code})` : 'Tambah Master Sparepart Baru'}
      </h3>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Kode Part</label>
          <input
            required
            type="text"
            value={partCode}
            onChange={(e) => { setPartCode(e.target.value); markDirty(); }}
            className="w-full p-2.5 rounded-xl border border-slate-300 text-xs font-mono font-bold"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Lokasi Rak</label>
          <input
            type="text"
            value={rackLocation}
            onChange={(e) => { setRackLocation(e.target.value); markDirty(); }}
            className="w-full p-2.5 rounded-xl border border-slate-300 text-xs"
          />
        </div>
      </div>

      <div>
        <label className="text-xs font-semibold text-slate-600 block mb-1">Nama Sparepart</label>
        <input
          required
          type="text"
          value={partName}
          onChange={(e) => { setPartName(e.target.value); markDirty(); }}
          className="w-full p-2.5 rounded-xl border border-slate-300 text-sm font-semibold"
        />
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Stok Saat Ini</label>
          <input
            type="number"
            step="0.01"
            value={currentStock}
            onChange={(e) => { setCurrentStock(e.target.value); markDirty(); }}
            className="w-full p-2.5 rounded-xl border border-slate-300 text-xs font-bold"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Minimum Stok</label>
          <input
            type="number"
            step="0.01"
            value={minStock}
            onChange={(e) => { setMinStock(e.target.value); markDirty(); }}
            className="w-full p-2.5 rounded-xl border border-slate-300 text-xs"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">Satuan</label>
          <input
            type="text"
            value={unit}
            onChange={(e) => { setUnit(e.target.value); markDirty(); }}
            className="w-full p-2.5 rounded-xl border border-slate-300 text-xs"
          />
        </div>
      </div>

      <div className="pt-2 flex justify-end">
        <button
          type="submit"
          disabled={saveMutation.isPending}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {saveMutation.isPending ? 'Menyimpan...' : 'Simpan & Sinkronkan'}
        </button>
      </div>
    </form>
  );
};