'use client';

import { useState } from 'react';
import { Download, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import { download, fetchFile } from '@/lib/api';
import { Button } from './ui';

/** El navegador puede compartir archivos (celulares: WhatsApp, mail, etc.). */
const canShareFiles = () => {
  try {
    return typeof navigator !== 'undefined' && !!navigator.canShare && navigator.canShare({ files: [new File([''], 'x.pdf', { type: 'application/pdf' })] });
  } catch {
    return false;
  }
};

/**
 * Descargar el PDF de un comprobante y, en el celular, compartirlo directo (WhatsApp, mail…) para
 * mandárselo al cliente.
 */
export function PdfActions({ path, title, size = 'sm', tour }: { path: string; title: string; size?: 'sm' | 'md'; tour?: string }) {
  const [busy, setBusy] = useState<'download' | 'share' | null>(null);
  const run = async (kind: 'download' | 'share') => {
    setBusy(kind);
    try {
      if (kind === 'download') await download(path);
      else {
        const file = await fetchFile(path);
        await navigator.share({ files: [file], title });
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <span className="inline-flex gap-1" data-tour={tour}>
      <Button variant="secondary" size={size} loading={busy === 'download'} onClick={() => run('download')} aria-label={`Descargar PDF: ${title}`}>
        <Download className="size-4" aria-hidden /> PDF
      </Button>
      {canShareFiles() && (
        <Button variant="secondary" size={size} loading={busy === 'share'} onClick={() => run('share')} aria-label={`Compartir: ${title}`}>
          <Share2 className="size-4" aria-hidden /> Compartir
        </Button>
      )}
    </span>
  );
}
