import React, { useState } from 'react';
import { supabase } from '../supabaseClient';
import { Plus, Search, X } from 'lucide-react';

export default function SettingBatasTab({ items, onRefresh }) {
  const [catFilter, setCatFilter] = useState('suhu'); // 'suhu' | 'energi'
  const [statusFilter, setStatusFilter] = useState('active'); // 'active' | 'inactive' | 'all'
  const [search, setSearch] = useState('');
  const [editingItem, setEditingItem] = useState(null);
  const [isNew, setIsNew] = useState(false);

  const filtered = items.filter((it) => {
    if (it.category !== catFilter) return false;
    if (statusFilter === 'active' && !it.is_active) return false;
    if (statusFilter === 'inactive' && it.is_active) return false;
    const q = search.toLowerCase();
    return (
      it.code.toLowerCase().includes(q) ||
      it.name.toLowerCase().includes(q) ||
      it.sub_group.toLowerCase().includes(q)
    );
  });

  const openNewModal = () => {
    setIsNew(true);
    setEditingItem({
      sort_order: items.length + 1,
      code: '',
      name: '',
      category: catFilter,
      group_name: catFilter === 'suhu' ? 'Pendingin' : 'Energy Rutin',
      sub_group: catFilter === 'suhu' ? 'CONTAINER & COLD STORAGE' : 'UTILITAS & LISTRIK',
      min_val: 0,
      max_val: 10,
      margin: 0.5,
      unit: catFilter === 'suhu' ? '°C' : 'kWh',
      is_active: true,
    });
  };

  const handleSaveItem = async (e) => {
    e.preventDefault();
    if (isNew) {
      const { error } = await supabase.from('monitoring_items').insert([editingItem]);
      if (error) return alert('Gagal menambah item: ' + error.message);
    } else {
      const { id, created_at, ...updates } = editingItem;
      const { error } = await supabase.from('monitoring_items').update(updates).eq('id', id);
      if (error) return alert('Gagal update item: ' + error.message);
    }
    setEditingItem(null);
    onRefresh();
  };

  const toggleActive = async (item) => {
    await supabase
      .from('monitoring_items')
      .update({ is_active: !item.is_active })
      .eq('id', item.id);
    onRefresh();
  };

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Setting Batas Min & Max</h2>
          <p className="text-xs text-slate-500">
            Atur titik suhu, item energi, batas minimum dan maksimum, serta urutan form Input Monitoring Suhu
          </p>
        </div>
        <button
          onClick={openNewModal}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Tambah
        </button>
      </div>

      {/* Filter Kategori & Search */}
      <div className="space-y-3">
        <div className="flex gap-2">
          <button
            onClick={() => setCatFilter('suhu')}
            className={`px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
              catFilter === 'suhu' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            Titik Suhu (Shift 1, 2, 3)
          </button>
          <button
            onClick={() => setCatFilter('energi')}
            className={`px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
              catFilter === 'energi' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            Item Energi (Khusus Shift 3)
          </button>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kode, nama, grup..."
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-white border border-slate-200 text-sm outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex gap-2">
          {[
            { id: 'active', label: 'Aktif' },
            { id: 'inactive', label: 'Nonaktif' },
            { id: 'all', label: 'Semua' },
          ].map((st) => (
            <button
              key={st.id}
              onClick={() => setStatusFilter(st.id)}
              className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                statusFilter === st.id
                  ? 'bg-slate-800 text-white'
                  : 'bg-white border border-slate-200 text-slate-600'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tabel Master Batas Min & Max */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left border-collapse text-xs sm:text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
              <th className="py-3 px-3">Urut</th>
              <th className="py-3 px-3">Kode</th>
              <th className="py-3 px-3">Nama</th>
              <th className="py-3 px-3">Grup</th>
              <th className="py-3 px-3">Batas</th>
              <th className="py-3 px-3">Margin</th>
              <th className="py-3 px-3">Status</th>
              <th className="py-3 px-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-3 font-medium text-slate-600">{item.sort_order}</td>
                <td className="py-3 px-3 font-bold text-slate-900">{item.code}</td>
                <td className="py-3 px-3 text-slate-700">{item.name}</td>
                <td className="py-3 px-3 text-slate-500 text-xs">{item.sub_group}</td>
                <td className="py-3 px-3 font-medium text-slate-800">
                  {item.min_val}{item.unit} ... {item.max_val}{item.unit}
                </td>
                <td className="py-3 px-3 text-slate-600">±{item.margin}</td>
                <td className="py-3 px-3">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      item.is_active ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {item.is_active ? 'Aktif' : 'Nonaktif'}
                  </span>
                </td>
                <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                  <button
                    onClick={() => {
                      setIsNew(false);
                      setEditingItem(item);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Ubah
                  </button>
                  <button
                    onClick={() => toggleActive(item)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-600 cursor-pointer"
                  >
                    {item.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Modal Tambah / Ubah Batas */}
      {editingItem && (
        <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleSaveItem}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl border border-slate-200"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">
                {isNew ? 'Tambah Titik Baru' : `Ubah ${editingItem.code}`}
              </h3>
              <button type="button" onClick={() => setEditingItem(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-600 block mb-1">Urutan</label>
                <input
                  type="number"
                  required
                  value={editingItem.sort_order}
                  onChange={(e) => setEditingItem({ ...editingItem, sort_order: parseInt(e.target.value) })}
                  className="w-full p-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-600 block mb-1">Kode Unik</label>
                <input
                  type="text"
                  required
                  value={editingItem.code}
                  onChange={(e) => setEditingItem({ ...editingItem, code: e.target.value.toUpperCase() })}
                  className="w-full p-2 rounded-lg border border-slate-300"
                />
              </div>
              <div className="col-span-2">
                <label className="font-semibold text-slate-600 block mb-1">Nama Titik / Mesin</label>
                <input
                  type="text"
                  required
                  value={editingItem.name}
                  onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
                  className="w-full p-2 rounded-lg border border-slate-300"
                />
              </div>
              <div className="col-span-2">
                <label className="font-semibold text-slate-600 block mb-1">Sub Grup Area</label>
                <input
                  type="text"
                  required
                  value={editingItem.sub_group}
                  onChange={(e) => setEditingItem({ ...editingItem, sub_group: e.target.value })}
                  className="w-full p-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-600 block mb-1">Batas Minimum</label>
                <input
                  type="number"
                  step="0.1"
                  required
                  value={editingItem.min_val}
                  onChange={(e) => setEditingItem({ ...editingItem, min_val: parseFloat(e.target.value) })}
                  className="w-full p-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-600 block mb-1">Batas Maksimum</label>
                <input
                  type="number"
                  step="0.1"
                  required
                  value={editingItem.max_val}
                  onChange={(e) => setEditingItem({ ...editingItem, max_val: parseFloat(e.target.value) })}
                  className="w-full p-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-600 block mb-1">Margin Toleransi (±)</label>
                <input
                  type="number"
                  step="0.1"
                  required
                  value={editingItem.margin}
                  onChange={(e) => setEditingItem({ ...editingItem, margin: parseFloat(e.target.value) })}
                  className="w-full p-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-600 block mb-1">Satuan</label>
                <input
                  type="text"
                  required
                  value={editingItem.unit}
                  onChange={(e) => setEditingItem({ ...editingItem, unit: e.target.value })}
                  className="w-full p-2 rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                Simpan Perubahan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}