import React from 'react';
import { Download, Printer } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/src/components/ui/dialog';

interface OrderDocumentPreviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  fileName: string;
  pdfBytes: Uint8Array | null;
}

export function OrderDocumentPreviewModal({
  open,
  onOpenChange,
  title,
  fileName,
  pdfBytes,
}: OrderDocumentPreviewModalProps) {
  const [blobUrl, setBlobUrl] = React.useState<string | null>(null);
  const iframeRef = React.useRef<HTMLIFrameElement>(null);

  React.useEffect(() => {
    if (!open || !pdfBytes) {
      setBlobUrl(null);
      return;
    }
    const copy = new Uint8Array(pdfBytes);
    const blob = new Blob([copy], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [open, pdfBytes]);

  const handleDownload = () => {
    if (!blobUrl) return;
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handlePrint = () => {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      try {
        win.focus();
        win.print();
        return;
      } catch {
        // Fallback to download if sandbox blocks direct iframe print
      }
    }
    handleDownload();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl h-[88vh] flex flex-col p-5">
        <DialogHeader className="shrink-0">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Offline A4 PDF preview generated from saved document snapshots.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 rounded-md border border-border bg-muted/40 overflow-hidden">
          {blobUrl ? (
            <iframe
              ref={iframeRef}
              src={blobUrl}
              title={title}
              className="h-full w-full"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              Generating PDF preview...
            </div>
          )}
        </div>

        <DialogFooter className="shrink-0 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button type="button" variant="secondary" onClick={handlePrint} disabled={!blobUrl}>
            <Printer className="h-4 w-4" />
            Print
          </Button>
          <Button type="button" onClick={handleDownload} disabled={!blobUrl}>
            <Download className="h-4 w-4" />
            Download PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
