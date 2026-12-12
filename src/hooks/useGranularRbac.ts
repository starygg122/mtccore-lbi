import { useEffect, useMemo, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useTabStore, type ModuleKey } from '../stores/useTabStore';
import {
  CrudPerm,
  FULL_CRUD,
  NO_CRUD,
  resolveEffectiveCrud,
} from '../lib/rbacCatalog';
import type { SecBarItem } from '../components/layout/SecondarySidebar';

interface EffectivePermissionsPayload {
  user_id: string | null;
  role: string | null;
  role_menu_access: Record<string, unknown>;
  user_menu_access: Record<string, unknown>;
}

/**
 * Mengambil hak akses efektif user aktif (Role Default + User Override) secara reaktif.
 * Otomatis ter-invalidate oleh `useRealtimeSync` setiap kali `app_roles` atau `users` berubah.
 */
export function useEffectivePermissionsQuery() {
  const currentUser = useTabStore((s) => s.currentUser);
  const userId = currentUser?.id || null;
  const role = currentUser?.role || null;

  return useQuery<EffectivePermissionsPayload>({
    queryKey: ['my_effective_permissions', userId, role],
    enabled: Boolean(userId && role),
    staleTime: 1000 * 60 * 2,
    queryFn: async () => {
      // 1. Prioritaskan RPC SECURITY DEFINER agar tahan terhadap pembatasan RLS
      const { data: rpcData, error: rpcErr } = await supabase.rpc(
        'get_my_effective_permissions'
      );
      if (!rpcErr && rpcData && typeof rpcData === 'object') {
        const payload = rpcData as Partial<EffectivePermissionsPayload>;
        return {
          user_id: payload.user_id ?? userId,
          role: payload.role ?? role,
          role_menu_access:
            payload.role_menu_access && typeof payload.role_menu_access === 'object'
              ? payload.role_menu_access
              : {},
          user_menu_access:
            payload.user_menu_access && typeof payload.user_menu_access === 'object'
              ? payload.user_menu_access
              : {},
        };
      }

      // 2. Fallback aman bila migrasi RPC belum diterapkan di lingkungan live
      const [roleRes, userRes] = await Promise.all([
        role
          ? supabase
              .from('app_roles')
              .select('default_menu_access')
              .eq('role_key', role)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        userId
          ? supabase
              .from('users')
              .select('menu_access')
              .eq('id', userId)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);

      return {
        user_id: userId,
        role,
        role_menu_access:
          (roleRes.data?.default_menu_access as Record<string, unknown> | undefined) || {},
        user_menu_access:
          (userRes.data?.menu_access as Record<string, unknown> | undefined) ||
          (currentUser?.menu_access as Record<string, unknown> | undefined) ||
          {},
      };
    },
  });
}

/**
 * Hook global RBAC granular untuk navigasi & guard modul.
 */
export function useGranularRbac() {
  const currentUser = useTabStore((s) => s.currentUser);
  const setEffectivePermissions = useTabStore((s) => s.setEffectivePermissions);
  const { data } = useEffectivePermissionsQuery();

  const role = currentUser?.role;
  const roleAccess = data?.role_menu_access;
  const userAccess = data?.user_menu_access ?? currentUser?.menu_access;

  useEffect(() => {
    if (!data) return;
    setEffectivePermissions(data.role_menu_access || {}, data.user_menu_access || {});
  }, [data, setEffectivePermissions]);

  const getPerm = useCallback(
    (moduleKey: ModuleKey, subMenuId?: string): CrudPerm => {
      if (!role) return NO_CRUD;
      if (role === 'super_admin') return FULL_CRUD;
      return resolveEffectiveCrud({
        role,
        roleAccess,
        userAccess,
        moduleKey,
        subMenuId,
      });
    },
    [role, roleAccess, userAccess]
  );

  const canViewModule = useCallback(
    (moduleKey: ModuleKey): boolean => getPerm(moduleKey).view,
    [getPerm]
  );

  const canViewSubMenu = useCallback(
    (moduleKey: ModuleKey, subMenuId: string): boolean => getPerm(moduleKey, subMenuId).view,
    [getPerm]
  );

  return {
    role,
    roleAccess,
    userAccess,
    getPerm,
    canViewModule,
    canViewSubMenu,
  };
}

/**
 * Hook RBAC granular khusus untuk satu modul & seluruh second sub-menu di dalamnya.
 * Memudahkan filter `SecondarySidebar` dan menyembunyikan/menonaktifkan tombol Tambah/Edit/Hapus.
 */
export function useModulePermission(moduleKey: ModuleKey, activeSubMenuId?: string) {
  const { getPerm, role } = useGranularRbac();

  const modulePerm = useMemo(() => getPerm(moduleKey), [getPerm, moduleKey]);

  const activePerm = useMemo(
    () => (activeSubMenuId ? getPerm(moduleKey, activeSubMenuId) : modulePerm),
    [getPerm, moduleKey, activeSubMenuId, modulePerm]
  );

  const getSubPerm = useCallback(
    (subMenuId: string): CrudPerm => getPerm(moduleKey, subMenuId),
    [getPerm, moduleKey]
  );

  const canViewSubMenu = useCallback(
    (subMenuId: string): boolean => getPerm(moduleKey, subMenuId).view,
    [getPerm, moduleKey]
  );

  const filterSecItems = useCallback(
    <T extends SecBarItem>(items: T[]): T[] =>
      items.filter((item) => getPerm(moduleKey, item.id).view),
    [getPerm, moduleKey]
  );

  return {
    role,
    modulePerm,
    /** Hak akses efektif untuk sub-menu aktif saat ini (atau level modul bila tanpa subMenuId) */
    view: activePerm.view,
    create: activePerm.create,
    edit: activePerm.edit,
    delete: activePerm.delete,
    getSubPerm,
    canViewSubMenu,
    filterSecItems,
  };
}
