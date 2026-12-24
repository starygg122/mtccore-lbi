import QRCode from 'qrcode';

/**
 * Menghasilkan URL scan QR Kartu Mesin / Lapor Masalah.
 * Prioritaskan `machineId` (UUID `master_assets.id`) agar stiker QR di pabrik
 * tetap aktif permanen meskipun nama mesin atau kode aset diubah berkali-kali.
 * Fallback ke `assetCode` hanya jika mesin belum memiliki UUID (preview form baru).
 */
export function buildMachineIssueQrUrl(machineIdOrCode: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://mtccore.lbi';
  return `${origin}/?lapor=${encodeURIComponent(machineIdOrCode.trim())}`;
}

/**
 * Menghasilkan payload QR terstruktur untuk label Sparepart (35x35 mm).
 */
export function buildSparepartQrPayload(part: { id_item?: string | null; part_code: string }): string {
  const idItem = (part.id_item || '').trim();
  const code = part.part_code.trim();
  return idItem ? `MTC-PART:${idItem}|${code}` : `MTC-PART:${code}`;
}

/**
 * Menghasilkan URL QR Monitoring Layout LBI untuk akses cepat inspeksi lapangan.
 */
export function buildLbiMonitoringQrUrl(areaKey: string, layerKey = 'penerangan'): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://mtccore.lbi';
  return `${origin}/?lbi_monitor=${encodeURIComponent(areaKey)}&layer=${encodeURIComponent(layerKey)}`;
}

export type ParsedQrPayload =
  | { kind: 'machine'; code: string }
  | { kind: 'sparepart'; code: string; idItem?: string }
  | { kind: 'lbi_monitor'; areaKey: string; layerKey?: string }
  | { kind: 'unknown'; raw: string };

/**
 * Mengurai teks hasil pemindaian kamera QR (URL lapor masalah, QR monitoring Layout LBI, kode mesin, atau kode sparepart).
 */
export function parseQrScanPayload(rawText: string): ParsedQrPayload {
  const trimmed = rawText.trim();
  if (!trimmed) return { kind: 'unknown', raw: '' };

  if (trimmed.startsWith('MTC-PART:')) {
    const body = trimmed.slice('MTC-PART:'.length);
    const [first, second] = body.split('|');
    if (second) {
      return { kind: 'sparepart', idItem: first.trim(), code: second.trim() };
    }
    return { kind: 'sparepart', code: first.trim() };
  }

  try {
    const url = new URL(trimmed);
    const lbiArea = url.searchParams.get('lbi_monitor');
    if (lbiArea && lbiArea.trim()) {
      return {
        kind: 'lbi_monitor',
        areaKey: lbiArea.trim(),
        layerKey: url.searchParams.get('layer')?.trim() || undefined,
      };
    }
    const lapor = url.searchParams.get('lapor') || url.searchParams.get('mesin');
    if (lapor && lapor.trim()) {
      return { kind: 'machine', code: lapor.trim() };
    }
  } catch {
    // Bukan URL penuh — cek pola query atau kode langsung
  }

  const lbiMatch = trimmed.match(/[?&]lbi_monitor=([^&#]+)/i);
  if (lbiMatch?.[1]) {
    const layerMatch = trimmed.match(/[?&]layer=([^&#]+)/i);
    return {
      kind: 'lbi_monitor',
      areaKey: decodeURIComponent(lbiMatch[1]).trim(),
      layerKey: layerMatch?.[1] ? decodeURIComponent(layerMatch[1]).trim() : undefined,
    };
  }

  const queryMatch = trimmed.match(/[?&](?:lapor|mesin)=([^&#]+)/i);
  if (queryMatch?.[1]) {
    return { kind: 'machine', code: decodeURIComponent(queryMatch[1]).trim() };
  }

  if (/^[A-Za-z0-9._/-]{2,80}$/.test(trimmed)) {
    return { kind: 'machine', code: trimmed };
  }

  return { kind: 'unknown', raw: trimmed };
}

/**
 * Membuat Data URL PNG QR kontras tinggi (hitam pekat di latar putih) untuk pratinjau & cetak laser.
 */
export async function generateQrDataUrl(text: string, widthPx = 220): Promise<string> {
  return QRCode.toDataURL(text, {
    width: widthPx,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });
}
