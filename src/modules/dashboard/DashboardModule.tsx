import React from 'react';
import { useWorkOrders, useSpareparts, useAssets } from '../../hooks/useCmmsQueries';
import { useTabStore } from '../../stores/useTabStore';
import { Wrench, Package, Cpu, ArrowUpRight, Activity, ShieldCheck } from 'lucide-react';
import { SplitWordHeading, AnimatedCard } from '../../components/ui/MotionPrimitives';

export const DashboardModule: React.FC = () => {
  const { data: wos = [] } = useWorkOrders();
  const { data: parts = [] } = useSpareparts();
  const { data: assets = [] } = useAssets();
  const { openTab } = useTabStore();

  const openWoCount = wos.filter((w) => w.status !== 'Done' && w.status !== 'Verified').length;
  const lowStockCount = parts.filter((p) => p.current_stock <= p.min_stock).length;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-8 pb-20">
      {/* Header Section dengan GSAP Word-by-Word Reveal */}
      <div className="space-y-1.5">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
          <Activity className="w-3 h-3" /> Live Operations Center
        </span>
        <SplitWordHeading
          as="h1"
          text="Dashboard Operasional MTCCore LBI"
          scrollerSelector=".lenis-scroller"
          className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight"
        />
        <p className="text-xs sm:text-sm text-slate-500">
          PT Laukita Bersama Indonesia (LBI 1 &amp; LBI 2) • Multi-Tab Keep-Alive Workspace
        </p>
      </div>

      {/* KPI Cards dengan Motion Entrance & Micro-Hover */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <AnimatedCard
          index={0}
          onClick={() =>
            openTab({
              id: 'tab-wo-main',
              moduleKey: 'wo_list',
              title: 'Work Order & Activity',
              defaultSubTabTitle: 'Daftar Work Order',
            })
          }
          className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs hover:shadow-md hover:border-blue-300 transition-colors cursor-pointer group"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Work Order Aktif</span>
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center group-hover:scale-110 transition-transform">
              <Wrench className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between">
            <span className="text-3xl font-extrabold text-slate-900">{openWoCount}</span>
            <span className="text-xs text-blue-600 font-semibold flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
              Buka Tab WO <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </AnimatedCard>

        <AnimatedCard
          index={1}
          onClick={() =>
            openTab({
              id: 'tab-gdk-sparepart',
              moduleKey: 'gdk_sparepart',
              title: 'Master Sparepart & Stok',
              defaultSubTabTitle: 'Daftar Master Sparepart',
            })
          }
          className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs hover:shadow-md hover:border-amber-300 transition-colors cursor-pointer group"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Stok Sparepart Kritis / Min</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center group-hover:scale-110 transition-transform">
              <Package className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between">
            <span className="text-3xl font-extrabold text-slate-900">{lowStockCount}</span>
            <span className="text-xs text-amber-700 font-semibold flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
              Buka Gudangku <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </AnimatedCard>

        <AnimatedCard
          index={2}
          className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs hover:shadow-md transition-shadow"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Total Aset Terdaftar</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Cpu className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-3xl font-extrabold text-slate-900">{assets.length}</span>
            <span className="text-xs text-slate-400 ml-2">Unit LBI 1 &amp; LBI 2</span>
          </div>
        </AnimatedCard>
      </div>

      {/* Seksi Bawah untuk Menguji GSAP ScrollTrigger Per-Kata & Lenis Smooth Scroll */}
      <div className="pt-4 space-y-4">
        <SplitWordHeading
          as="h2"
          text="Ringkasan Status Aset Fasilitas LBI 1 & LBI 2"
          scrollerSelector=".lenis-scroller"
          className="text-lg font-bold text-slate-900"
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {assets.map((asset, i) => (
            <AnimatedCard
              key={asset.id}
              index={i}
              className="bg-white p-4 rounded-2xl border border-slate-200 flex items-center justify-between hover:border-slate-300 transition-colors"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-slate-100 text-slate-700">
                    {asset.facility}
                  </span>
                  <span className="text-xs font-mono text-blue-600 font-semibold">
                    {asset.asset_code}
                  </span>
                </div>
                <p className="text-sm font-bold text-slate-900 mt-1">{asset.asset_name}</p>
                <p className="text-xs text-slate-500">
                  {asset.category} • Zona {asset.area_zone}
                </p>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                <ShieldCheck className="w-3.5 h-3.5" /> {asset.status}
              </span>
            </AnimatedCard>
          ))}
        </div>
      </div>
    </div>
  );
};