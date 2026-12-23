import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Upload,
  X,
} from 'lucide-react';
import {
  buildLocalSyncEnvelope,
  db,
  scheduleNativeBackupMirror,
} from '../db/database';
import { Word } from '../types/models';
import {
  autoGuessCsvMapping,
  buildWordsFromCsvRows,
  CsvColumnMapping,
  parseAndMergeJsonBackup,
  parseCsvMatrix,
  serializeJsonBackup,
  serializeWordsToCsv,
} from '../utils/portability';
import { saveExportFile } from '../services/platform';

interface ImportExportModalProps {
  existingWords: Word[];
  onCompletedImport: () => void;
  onClose: () => void;
}

export const ImportExportModal: React.FC<ImportExportModalProps> = ({
  existingWords,
  onCompletedImport,
  onClose,
}) => {
  const [tab, setTab] = useState<'export' | 'import'>('import');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // CSV column-mapping state
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvDataRows, setCsvDataRows] = useState<string[][]>([]);
  const [hasHeaderRow, setHasHeaderRow] = useState(true);
  const [rawMatrix, setRawMatrix] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<CsvColumnMapping>({
    germanCol: 0,
    englishCol: 1,
  });
  const [skipDuplicates, setSkipDuplicates] = useState(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleExportJson = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const envelope = await buildLocalSyncEnvelope();
      const jsonStr = serializeJsonBackup(envelope);
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await saveExportFile(
        `deutsch_flash_backup_${stamp}.json`,
        jsonStr,
        'application/json;charset=utf-8'
      );
      if (res.saved) {
        setStatusMsg(
          `Saved lossless JSON backup${res.path ? ` to ${res.path}` : ''}.`
        );
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'JSON export failed.');
    }
  };

  const handleExportCsv = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const csvStr = serializeWordsToCsv(existingWords, true);
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await saveExportFile(
        `deutsch_flash_words_${stamp}.csv`,
        csvStr,
        'text/csv;charset=utf-8'
      );
      if (res.saved) {
        setStatusMsg(
          `Exported spreadsheet CSV${res.path ? ` to ${res.path}` : ''}.`
        );
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'CSV export failed.');
    }
  };

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setRawMatrix([]);

    try {
      const content = await file.text();
      const isJson =
        file.name.toLowerCase().endsWith('.json') ||
        content.trim().startsWith('{') ||
        content.trim().startsWith('[');

      if (isJson) {
        const currentEnv = await buildLocalSyncEnvelope();
        const result = parseAndMergeJsonBackup(content, currentEnv);

        await db.transaction(
          'rw',
          db.words,
          db.sentence_packs,
          db.kv,
          async () => {
            if (result.mergedEnvelope.words.length > 0) {
              await db.words.bulkPut(result.mergedEnvelope.words);
            }
            if (result.mergedEnvelope.sentence_packs.length > 0) {
              await db.sentence_packs.bulkPut(
                result.mergedEnvelope.sentence_packs
              );
            }
            await db.kv.put({
              key: 'app_settings',
              value: result.mergedEnvelope.settings,
            });
          }
        );
        scheduleNativeBackupMirror();
        setStatusMsg(
          `JSON backup merged! Added ${result.wordsAdded} word(s), updated ${result.wordsUpdated} word(s), and merged ${result.packsAdded} sentence pack(s).`
        );
        onCompletedImport();
        return;
      }

      // CSV file
      const matrix = parseCsvMatrix(content);
      if (matrix.length === 0) {
        throw new Error('CSV file appears empty.');
      }
      setRawMatrix(matrix);
      const headers = matrix[0];
      setCsvHeaders(headers);
      setCsvDataRows(matrix.slice(1));
      setHasHeaderRow(true);
      setMapping(autoGuessCsvMapping(headers));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to parse import file.'
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const effectiveDataRows = useMemo(() => {
    if (!rawMatrix.length) return [];
    return hasHeaderRow ? rawMatrix.slice(1) : rawMatrix;
  }, [rawMatrix, hasHeaderRow]);

  const csvPreview = useMemo(() => {
    if (!effectiveDataRows.length) return null;
    return buildWordsFromCsvRows({
      dataRows: effectiveDataRows,
      mapping,
      existingWords,
      skipDuplicates,
    });
  }, [effectiveDataRows, mapping, existingWords, skipDuplicates]);

  const commitCsvImport = async () => {
    if (!csvPreview || csvPreview.wordsToSave.length === 0) return;
    await db.words.bulkPut(csvPreview.wordsToSave);
    scheduleNativeBackupMirror();
    setStatusMsg(
      `Imported ${csvPreview.wordsToSave.length} word(s)! (${csvPreview.duplicatesSkipped} duplicate(s) skipped; ${csvPreview.flaggedForEnrichment} queued for AI grammar enrichment when online.)`
    );
    setRawMatrix([]);
    setCsvDataRows([]);
    onCompletedImport();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 bg-[#121A2E] text-white border-b border-slate-800">
          <div>
            <h2 className="text-lg font-bold">Import & Export Vocabulary</h2>
            <p className="text-xs text-slate-400">
              Lossless JSON backups & spreadsheet CSV portability (FR-7.2 & FR-7.3)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[var(--bg-elevated)]">
            <button
              type="button"
              onClick={() => setTab('import')}
              className={`py-2 rounded-lg text-sm font-semibold transition cursor-pointer ${
                tab === 'import'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              Import (JSON / CSV)
            </button>
            <button
              type="button"
              onClick={() => setTab('export')}
              className={`py-2 rounded-lg text-sm font-semibold transition cursor-pointer ${
                tab === 'export'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              Export Backup
            </button>
          </div>

          {statusMsg && (
            <div className="rounded-xl border border-[#10B981]/40 bg-[#10B981]/12 p-3.5 flex items-start gap-2.5 text-xs text-[#10B981] font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{statusMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/12 p-3.5 text-xs text-[#EF4444] font-medium">
              {errorMsg}
            </div>
          )}

          {tab === 'export' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-5 flex flex-col justify-between gap-4">
                <div className="space-y-1.5">
                  <FileText className="w-7 h-7 text-[#FFB300]" />
                  <h3 className="font-bold text-base">Lossless JSON Backup</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Includes every word, verb conjugation, noun article/plural, mastery score, cached CEFR sentences, and 10-sentence packs.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="w-full py-2.5 rounded-xl text-sm font-bold bg-[#FFB300] text-[#111827] hover:bg-[#FFB300]/90 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Export JSON
                </button>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-5 flex flex-col justify-between gap-4">
                <div className="space-y-1.5">
                  <FileSpreadsheet className="w-7 h-7 text-[#10B981]" />
                  <h3 className="font-bold text-base">Spreadsheet CSV</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    UTF-8 tabular export compatible with Apple Numbers, Excel, and Google Sheets (with German umlauts preserved).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="w-full py-2.5 rounded-xl text-sm font-semibold bg-[#10B981] text-white hover:bg-[#10B981]/90 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Export CSV
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border-2 border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] p-6 text-center space-y-3">
                <Upload className="w-8 h-8 text-[#2563EB] mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold">
                    Select a <code className="text-[#FFB300]">.json</code> backup or{' '}
                    <code className="text-[#10B981]">.csv</code> word list
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">
                    JSON merges losslessly via Last-Write-Wins. CSV opens an interactive column mapper and flags incomplete rows for Groq AI enrichment.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.csv,.tsv,text/csv,application/json"
                  onChange={handleFileChosen}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#2563EB] text-white hover:bg-[#2563EB]/90 cursor-pointer"
                >
                  Choose File...
                </button>
              </div>

              {/* CSV Column Mapping Wizard */}
              {rawMatrix.length > 0 && csvDataRows !== null && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      CSV Column Mapping ({effectiveDataRows.length} rows)
                    </span>
                    <div className="flex items-center gap-4 text-xs">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={hasHeaderRow}
                          onChange={(e) => setHasHeaderRow(e.target.checked)}
                        />
                        First row is header
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={skipDuplicates}
                          onChange={(e) => setSkipDuplicates(e.target.checked)}
                        />
                        Skip duplicates
                      </label>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    {(
                      [
                        ['germanCol', 'German Column *', true],
                        ['englishCol', 'English Column *', true],
                        ['categoryCol', 'Category (Optional)', false],
                        ['articleCol', 'Article der/die/das', false],
                        ['pluralCol', 'Plural (Optional)', false],
                        ['notesCol', 'Notes (Optional)', false],
                      ] as const
                    ).map(([field, label, required]) => (
                      <div key={field}>
                        <label className="block font-medium text-[var(--text-secondary)] mb-1">
                          {label}
                        </label>
                        <select
                          value={
                            mapping[field] !== undefined
                              ? String(mapping[field])
                              : ''
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            setMapping((prev) => ({
                              ...prev,
                              [field]: val === '' ? undefined : Number(val),
                            }));
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                        >
                          {!required && <option value="">— None —</option>}
                          {csvHeaders.map((h, i) => (
                            <option key={i} value={i}>
                              Col {i + 1}: {h.slice(0, 24)}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>

                  {csvPreview && (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
                      <div className="text-xs text-[var(--text-secondary)]">
                        Ready to import:{' '}
                        <strong className="text-[#10B981]">
                          {csvPreview.wordsToSave.length} words
                        </strong>{' '}
                        · {csvPreview.duplicatesSkipped} duplicate(s) skipped ·{' '}
                        {csvPreview.flaggedForEnrichment} queued for AI enrichment
                      </div>
                      <button
                        type="button"
                        disabled={csvPreview.wordsToSave.length === 0}
                        onClick={commitCsvImport}
                        className="px-4 py-2 rounded-xl text-xs font-bold bg-[#E32B30] text-white hover:bg-[#E32B30]/90 disabled:opacity-40 cursor-pointer"
                      >
                        Import {csvPreview.wordsToSave.length} Words
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
