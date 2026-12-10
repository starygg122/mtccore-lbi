import type { NewItemPriority, NewItemPrStatus } from '../../../hooks/useNewItemPrQueries';
import type { MierukaStatusTone } from '../../../components/ui/StatusBadge';

export const JENIS_KEBUTUHAN_OPTIONS = [
  'Sparepart',
  'Perbaikan',
  'Consumable',
  'Proyek MEP',
] as const;

export const DEFAULT_SATUAN_OPTIONS = [
  'Pcs',
  'Set',
  'Batang',
  'Meter',
  'Unit',
  'Roll',
  'Pack',
  'Box',
  'Kg',
  'Liter',
  'Lembar',
] as const;

export const PRIORITAS_OPTIONS: NewItemPriority[] = ['Normal', 'Urgent', 'Emergency'];

export function newItemStatusTone(status: NewItemPrStatus): MierukaStatusTone {
  if (status === 'Sudah Diajukan PR') return 'normal';
  if (status === 'Diproses Admin') return 'info';
  if (status === 'Ditolak') return 'kritis';
  return 'waspada';
}
