import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { z } from 'zod';
import type { createDeviceBodySchema } from '@diyaf/shared';
import { request } from '../../lib/api-client';
import type {
  AreaDto,
  CategoryDto,
  CreateAreaBody,
  CreateCategoryBody,
  CreateItemBody,
  CreateModifierBody,
  CreateModifierGroupBody,
  CreateStationBody,
  CreateTableBody,
  CreateUserBody,
  DeviceAdminDto,
  DeviceDto,
  ItemAdminDto,
  ItemModifierGroupLink,
  ModifierDto,
  ModifierGroupAdminDto,
  SettingsDto,
  StaffAdminDto,
  StationDto,
  TableDto,
  UpdateAreaBody,
  UpdateCategoryBody,
  UpdateItemBody,
  UpdateModifierBody,
  UpdateModifierGroupBody,
  UpdateSettingsBody,
  UpdateStationBody,
  UpdateTableBody,
  UpdateUserBody,
} from '../../lib/types';

/*
 * TanStack Query hooks over the ARCHITECTURE §3.3 endpoints. Back-office data is online-only
 * (the POS reads the same entities from Dexie after sync). PATCH bodies always carry `version`;
 * a stale one comes back as 409 VERSION_CONFLICT and the screens show a reload prompt.
 */

const ROOT = 'admin';
export const adminKeys = {
  settings: [ROOT, 'settings'] as const,
  stations: [ROOT, 'stations'] as const,
  categories: [ROOT, 'categories'] as const,
  items: [ROOT, 'items'] as const,
  groups: [ROOT, 'modifier-groups'] as const,
  areas: [ROOT, 'areas'] as const,
  tables: [ROOT, 'tables'] as const,
  users: [ROOT, 'users'] as const,
  devices: [ROOT, 'devices'] as const,
};

interface List<T> {
  items: T[];
}

function useList<T>(key: QueryKey, path: string) {
  return useQuery({
    queryKey: key,
    queryFn: async () => (await request<List<T>>(path, { auth: 'user' })).items,
  });
}

/** Builds create/update/delete mutations for one resource; `also` lists extra keys to refresh. */
function useWrites<TDto, TCreate, TUpdate>(
  base: string,
  key: readonly unknown[],
  also: readonly (readonly unknown[])[] = [],
) {
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all([key, ...also].map((k) => qc.invalidateQueries({ queryKey: k })));
  return {
    create: useMutation({
      mutationFn: (body: TCreate) => request<TDto>(base, { method: 'POST', body, auth: 'user' }),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: ({ id, body }: { id: string; body: TUpdate }) =>
        request<TDto>(`${base}/${id}`, { method: 'PATCH', body, auth: 'user' }),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        request<void>(`${base}/${id}`, { method: 'DELETE', auth: 'user' }),
      onSuccess: refresh,
    }),
  };
}

// ───────────── Settings ─────────────

export const useSettings = () =>
  useQuery({
    queryKey: adminKeys.settings,
    queryFn: () => request<SettingsDto>('/settings', { auth: 'user' }),
  });

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateSettingsBody) =>
      request<SettingsDto>('/settings', { method: 'PATCH', body, auth: 'user' }),
    onSuccess: (data) => qc.setQueryData(adminKeys.settings, data),
  });
}

// ───────────── Stations ─────────────

export const useStations = () => useList<StationDto>(adminKeys.stations, '/stations');
export const useStationWrites = () =>
  useWrites<StationDto, CreateStationBody, UpdateStationBody>('/stations', adminKeys.stations);

// ───────────── Categories ─────────────

export const useCategories = () => useList<CategoryDto>(adminKeys.categories, '/categories');
export const useCategoryWrites = () =>
  useWrites<CategoryDto, CreateCategoryBody, UpdateCategoryBody>(
    '/categories',
    adminKeys.categories,
  );

// ───────────── Items ─────────────

export function useItems(categoryId?: string) {
  const qs = categoryId ? `?categoryId=${encodeURIComponent(categoryId)}` : '';
  return useList<ItemAdminDto>([...adminKeys.items, categoryId ?? 'all'], `/items${qs}`);
}
export const useItemWrites = () =>
  useWrites<ItemAdminDto, CreateItemBody, UpdateItemBody>('/items', adminKeys.items, [
    adminKeys.groups, // itemCount
  ]);

export function useSetItemGroups() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, groups }: { id: string; groups: ItemModifierGroupLink[] }) =>
      request<ItemAdminDto>(`/items/${id}/modifier-groups`, {
        method: 'PUT',
        body: { groups },
        auth: 'user',
      }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: adminKeys.items }),
        qc.invalidateQueries({ queryKey: adminKeys.groups }),
      ]);
    },
  });
}

// ───────────── Modifier groups and modifiers ─────────────

export const useModifierGroups = () =>
  useList<ModifierGroupAdminDto>(adminKeys.groups, '/modifier-groups');
export const useGroupWrites = () =>
  useWrites<ModifierGroupAdminDto, CreateModifierGroupBody, UpdateModifierGroupBody>(
    '/modifier-groups',
    adminKeys.groups,
    [adminKeys.items],
  );

export function useModifierWrites() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: adminKeys.groups });
  return {
    create: useMutation({
      mutationFn: ({ groupId, body }: { groupId: string; body: CreateModifierBody }) =>
        request<ModifierDto>(`/modifier-groups/${groupId}/modifiers`, {
          method: 'POST',
          body,
          auth: 'user',
        }),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: ({ id, body }: { id: string; body: UpdateModifierBody }) =>
        request<ModifierDto>(`/modifiers/${id}`, { method: 'PATCH', body, auth: 'user' }),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        request<void>(`/modifiers/${id}`, { method: 'DELETE', auth: 'user' }),
      onSuccess: refresh,
    }),
  };
}

// ───────────── Floor ─────────────

export const useAreas = () => useList<AreaDto>(adminKeys.areas, '/areas');
export const useAreaWrites = () =>
  useWrites<AreaDto, CreateAreaBody, UpdateAreaBody>('/areas', adminKeys.areas, [adminKeys.tables]);
export const useTables = () => useList<TableDto>(adminKeys.tables, '/tables');
export const useTableWrites = () =>
  useWrites<TableDto, CreateTableBody, UpdateTableBody>('/tables', adminKeys.tables);

// ───────────── Staff ─────────────

export const useStaff = () => useList<StaffAdminDto>(adminKeys.users, '/users');
export const useStaffWrites = () =>
  useWrites<StaffAdminDto, CreateUserBody, UpdateUserBody>('/users', adminKeys.users);

// ───────────── Devices ─────────────

export const useDevices = () => useList<DeviceAdminDto>(adminKeys.devices, '/devices');
export type CreateDeviceBody = z.infer<typeof createDeviceBodySchema>;

export function useRevokeDevice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<DeviceDto>(`/devices/${id}/revoke`, { method: 'POST', auth: 'user' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: adminKeys.devices }),
  });
}
