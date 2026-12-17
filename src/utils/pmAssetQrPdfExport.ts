import type { MasterAssetFull } from '../hooks/useMasterDatabaseQueries';
import { buildMachineIssueQrUrl, generateQrDataUrl } from '../lib/qrUtils';

export const QR_A4_STICKERS_PER_PAGE = 12; // 3 kolom x 4 baris per lembar A4

/** Deteksi string hex/UUID mentah agar tidak pernah tercetak di stiker QR. */
export function isRawHexOrUuid(value?: string | null): boolean {
  const s = String(value || '').trim();
  if (!s) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
  if (/^[0-9a-f]{12,}$/i.test(s)) return true;
  return false;
}

export function getSafeAssetDisplayCode(asset: MasterAssetFull): string {
  const code = (asset.asset_code || '').trim();
  if (!code || isRawHexOrUuid(code)) return '';
  return code;
}

export function getAssetRoomSubtitle(asset: MasterAssetFull): string {
  const room = (asset.master_rooms?.room_name || '').trim();
  if (room) return room;
  const proses = (asset.area_proses || '').trim();
  if (proses) return proses;
  const zone = (asset.area_zone || '').trim();
  if (zone) return zone;
  return '';
}

export function chunkQrAssets<T>(items: T[], size: number): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    pages.push(items.slice(i, i + size));
  }
  return pages;
}

/**
 * Mengunduh langsung stiker QR A4 mesin/aset ke file PDF multi-halaman
 * tanpa menampilkan hex ID maupun footer URL browser.
 */
export async function downloadAssetQrStickersA4Pdf(
  assets: MasterAssetFull[],
  areaSummaryLabel: string
): Promise<void> {
  if (assets.length === 0) return;

  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Generate data URL QR dalam batch agar main thread tetap responsif untuk 100+ aset
  const qrMap = new Map<string, string>();
  const batchSize = 24;
  for (let i = 0; i < assets.length; i += batchSize) {
    const slice = assets.slice(i, i + batchSize);
    const entries = await Promise.all(
      slice.map(async (asset) => {
        const payload = buildMachineIssueQrUrl(asset.asset_code || asset.asset_name);
        const dataUrl = await generateQrDataUrl(payload, 320);
        return [asset.id, dataUrl] as const;
      })
    );
    for (const [id, dataUrl] of entries) {
      qrMap.set(id, dataUrl);
    }
  }

  const pages = chunkQrAssets(assets, QR_A4_STICKERS_PER_PAGE);
  const marginX = 10;
  const marginTop = 10;
  const headerH = 9;
  const cols = 3;
  const gapX = 5;
  const gapY = 4.5;
  const cardW = (210 - marginX * 2 - gapX * (cols - 1)) / cols; // 60mm
  const cardH = 63.5;

  pages.forEach((pageAssets, pageIdx) => {
    if (pageIdx > 0) doc.addPage('a4', 'portrait');

    // Header ringkas lembar A4 (tanpa URL & tanpa hex ID)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`STIKER QR MESIN / ASET — ${areaSummaryLabel.toUpperCase()}`, marginX, marginTop + 4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `PT Laukita Bersama Indonesia · Hal ${pageIdx + 1} / ${pages.length}`,
      210 - marginX,
      marginTop + 4,
      { align: 'right' }
    );

    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.line(marginX, marginTop + 6.2, 210 - marginX, marginTop + 6.2);

    pageAssets.forEach((asset, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = marginX + col * (cardW + gapX);
      const y = marginTop + headerH + row * (cardH + gapY);

      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.35);
      doc.roundedRect(x, y, cardW, cardH, 1.5, 1.5);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(15, 23, 42);
      doc.text('PT LBI • MTC', x + 2.5, y + 4.3);
      const lokasiShort = (asset.lokasi || 'LBI').slice(0, 18);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6);
      doc.setTextColor(51, 65, 85);
      doc.text(lokasiShort, x + cardW - 2.5, y + 4.3, { align: 'right' });

      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.2);
      doc.line(x + 2, y + 5.6, x + cardW - 2, y + 5.6);

      const qrSize = 31;
      const qrX = x + (cardW - qrSize) / 2;
      const qrY = y + 7.5;
      const qrDataUrl = qrMap.get(asset.id);
      if (qrDataUrl) {
        doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      doc.setTextColor(0, 0, 0);
      const nameLines = doc.splitTextToSize(asset.asset_name || '-', cardW - 5) as string[];
      const clampedName = nameLines.slice(0, 2);
      doc.text(clampedName, x + cardW / 2, qrY + qrSize + 4.2, { align: 'center' });

      const afterNameY = qrY + qrSize + 4.2 + (clampedName.length > 1 ? 5.6 : 3.2);

      const safeCode = getSafeAssetDisplayCode(asset);
      const roomSub = getAssetRoomSubtitle(asset);
      const metaLine = [safeCode, roomSub].filter(Boolean).join(' · ');
      if (metaLine) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.6);
        doc.setTextColor(51, 65, 85);
        const trimmedMeta = metaLine.length > 36 ? `${metaLine.slice(0, 35)}…` : metaLine;
        doc.text(trimmedMeta, x + cardW / 2, afterNameY + 1.2, { align: 'center' });
      }

      doc.setDrawColor(226, 232, 240);
      doc.line(x + 3, y + cardH - 5.2, x + cardW - 3, y + cardH - 5.2);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.5);
      doc.setTextColor(15, 23, 42);
      doc.text('SCAN LAPOR MASALAH / CEK PM', x + cardW / 2, y + cardH - 2.1, {
        align: 'center',
      });
    });
  });

  const safeArea = (areaSummaryLabel || 'Area')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'Area';
  doc.save(`Stiker_QR_A4_${safeArea}.pdf`);
}
