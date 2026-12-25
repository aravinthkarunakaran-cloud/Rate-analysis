import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { RateAnalysisRecord } from '../../types';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import { downloadAnalysisPdf, getAnalysisPdfBlobUrl } from '../../services/pdfService';

interface PdfPreviewModalProps {
  open: boolean;
  onClose: () => void;
  analysis: RateAnalysisRecord | null;
}

export const PdfPreviewModal: React.FC<PdfPreviewModalProps> = ({
  open,
  onClose,
  analysis,
}) => {
  const { customColumns, settings, pushToast } = useApp();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !analysis) return;
    let url: string | null = null;
    try {
      url = getAnalysisPdfBlobUrl(analysis, customColumns, settings);
      setBlobUrl(url);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate PDF preview.');
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
      setBlobUrl(null);
    };
  }, [open, analysis, customColumns, settings]);

  if (!analysis) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`PDF Report Preview — ${analysis.analysisCode}`}
      subtitle={`${settings.companyName} · ${settings.defaultReportTitle} · Rev ${analysis.revisionNumber}`}
      maxWidth="max-w-4xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => {
              downloadAnalysisPdf(analysis, customColumns, settings);
              pushToast(`Downloaded PDF for ${analysis.analysisCode}`);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800"
          >
            <Download className="h-3.5 w-3.5" />
            Download PDF
          </button>
        </>
      }
    >
      {error ? (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          {error}
        </div>
      ) : blobUrl ? (
        <iframe
          title="PDF Preview"
          src={blobUrl}
          className="h-[65vh] w-full rounded-md border border-slate-200 bg-slate-100"
        />
      ) : (
        <div className="flex h-[50vh] items-center justify-center text-xs text-slate-500">
          Generating PDF preview…
        </div>
      )}
    </Modal>
  );
};
