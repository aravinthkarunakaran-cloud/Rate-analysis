import React from 'react';
import { History, RotateCcw } from 'lucide-react';
import {
  AnalysisRevisionSnapshot,
  RateAnalysisRecord,
  RateHistoryEntry,
} from '../../types';
import { Modal } from './Modal';
import { useApp } from '../../context/AppContext';
import { formatCurrency, formatDateTimeShort } from '../../utils/formatters';

interface LibraryRateHistoryModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  currentRate: number;
  unit: string;
  history: RateHistoryEntry[];
}

export const LibraryRateHistoryModal: React.FC<LibraryRateHistoryModalProps> = ({
  open,
  onClose,
  title,
  currentRate,
  unit,
  history,
}) => {
  const { settings } = useApp();

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Rate History — ${title}`}
      subtitle={`Current library rate: ${formatCurrency(currentRate, settings)} / ${unit}. Historical analyses retain their applied snapshots.`}
      maxWidth="max-w-xl"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Close
        </button>
      }
    >
      {history.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-slate-500">
          <History className="h-5 w-5 text-slate-400" />
          <p>No prior rate revisions recorded yet. Future rate edits will be logged automatically.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-md border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Date</th>
                <th className="px-3 py-2.5 text-right font-semibold">Previous</th>
                <th className="px-3 py-2.5 text-right font-semibold">Updated To</th>
                <th className="px-3 py-2.5 text-right font-semibold">Delta</th>
                <th className="px-3 py-2.5 font-semibold">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.map((h) => {
                const diff = h.newRate - h.previousRate;
                const pct = h.previousRate ? (diff / h.previousRate) * 100 : 0;
                return (
                  <tr key={h.id}>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                      {formatDateTimeShort(h.date)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {formatCurrency(h.previousRate, settings)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium tabular-nums text-slate-900">
                      {formatCurrency(h.newRate, settings)}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                        diff > 0 ? 'text-red-700' : diff < 0 ? 'text-green-700' : 'text-slate-500'
                      }`}
                    >
                      {diff > 0 ? '+' : ''}
                      {formatCurrency(diff, settings)} ({pct >= 0 ? '+' : ''}
                      {pct.toFixed(1)}%)
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{h.note || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
};

interface AnalysisRevisionsModalProps {
  open: boolean;
  onClose: () => void;
  analysis: RateAnalysisRecord;
  currentUnitRate: number;
  currentMaterial: number;
  currentLabour: number;
  onRestoreSnapshot: (snap: AnalysisRevisionSnapshot) => void;
}

export const AnalysisRevisionsModal: React.FC<AnalysisRevisionsModalProps> = ({
  open,
  onClose,
  analysis,
  currentUnitRate,
  currentMaterial,
  currentLabour,
  onRestoreSnapshot,
}) => {
  const { settings } = useApp();
  const revisions = analysis.revisions || [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Revision Control — ${analysis.analysisCode}`}
      subtitle={`Compare archived submissions against current working copy (Rev ${analysis.revisionNumber}: ${formatCurrency(currentUnitRate, settings)} / ${analysis.unit})`}
      maxWidth="max-w-3xl"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Close
        </button>
      }
    >
      <div className="mb-4 grid grid-cols-3 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
        <div>
          <div className="text-slate-500">Current Working Rate</div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-teal-800">
            {formatCurrency(currentUnitRate, settings)} / {analysis.unit}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Current Material Subtotal</div>
          <div className="mt-0.5 font-mono text-sm font-medium tabular-nums text-slate-900">
            {formatCurrency(currentMaterial, settings)}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Current Labour Subtotal</div>
          <div className="mt-0.5 font-mono text-sm font-medium tabular-nums text-slate-900">
            {formatCurrency(currentLabour, settings)}
          </div>
        </div>
      </div>

      {revisions.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500">
          No archived revision snapshots yet. Use “Save Revision” inside the Rate Analysis Builder to lock a baseline before changing rates.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Rev</th>
                <th className="px-3 py-2.5 font-semibold">Saved On / By</th>
                <th className="px-3 py-2.5 text-right font-semibold">Material</th>
                <th className="px-3 py-2.5 text-right font-semibold">Labour</th>
                <th className="px-3 py-2.5 text-right font-semibold">Final Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">vs Current</th>
                <th className="px-3 py-2.5 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {revisions.map((snap) => {
                const diff = currentUnitRate - snap.finalUnitRate;
                return (
                  <tr key={snap.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {snap.revisionNumber}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="text-slate-700">{formatDateTimeShort(snap.savedAt)}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {snap.savedBy || '—'} · {snap.note}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(snap.materialSubtotal, settings)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(snap.labourSubtotal, settings)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {formatCurrency(snap.finalUnitRate, settings)}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                        diff > 0.001
                          ? 'text-red-700'
                          : diff < -0.001
                            ? 'text-green-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {Math.abs(diff) < 0.001
                        ? 'Same'
                        : `${diff > 0 ? '+' : ''}${formatCurrency(diff, settings)}`}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          onRestoreSnapshot(snap);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Restore
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
};
