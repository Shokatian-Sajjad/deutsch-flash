import React, { useState } from 'react';
import {
  Edit3,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { CefrLevel, Word } from '../types/models';
import { formatWordGermanDisplay } from '../utils/german';
import {
  ArticleBadge,
  CategoryBadge,
  MasteryMeter,
  NeedsEnrichmentBadge,
  SpeakButton,
} from './WordBadges';

interface WordDetailModalProps {
  word: Word;
  cefrLevel: CefrLevel;
  ttsRate: number;
  isOnline: boolean;
  hasGroqKey: boolean;
  onEdit: (word: Word) => void;
  onDelete: (word: Word) => Promise<void>;
  onResetMastery: (word: Word) => Promise<void>;
  onRefreshSentences: (word: Word) => Promise<void>;
  onClose: () => void;
}

export const WordDetailModal: React.FC<WordDetailModalProps> = ({
  word,
  cefrLevel,
  ttsRate,
  isOnline,
  hasGroqKey,
  onEdit,
  onDelete,
  onResetMastery,
  onRefreshSentences,
  onClose,
}) => {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const fullDisplay = formatWordGermanDisplay(word, true);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    setErr(null);
    try {
      await onRefreshSentences(word);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to generate sentences.');
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl overflow-hidden my-auto">
        {/* Top bar */}
        <div className="flex items-start justify-between px-6 py-5 bg-[#121A2E] text-white border-b border-slate-800">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <CategoryBadge category={word.category} />
              <MasteryMeter progress={word.progress} status={word.status} />
              {word.needs_ai_enrichment && <NeedsEnrichmentBadge />}
            </div>
            <div className="flex items-center gap-3 pt-1">
              {word.category === 'noun' && word.noun_data && (
                <ArticleBadge article={word.noun_data.article} size="md" />
              )}
              <h2 className="text-2xl font-bold tracking-tight">
                {word.german}
              </h2>
              <SpeakButton text={fullDisplay} rate={ttsRate} size="md" label="Speak" />
            </div>
            <p className="text-base text-slate-300 font-medium">
              {word.english.join(' · ')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Noun Grammar Card */}
          {word.category === 'noun' && word.noun_data && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-4 flex items-center justify-between">
              <div>
                <span className="text-xs uppercase font-semibold tracking-wider text-[var(--text-muted)]">
                  Plural Form
                </span>
                <p className="text-base font-semibold text-[var(--text-primary)] mt-0.5">
                  {word.noun_data.plural}
                </p>
              </div>
              {!word.noun_data.is_singular_only &&
                word.noun_data.plural &&
                !word.noun_data.plural.includes('singular') && (
                  <SpeakButton
                    text={word.noun_data.plural}
                    rate={ttsRate}
                    label="Plural Audio"
                  />
                )}
            </div>
          )}

          {/* Verb Grammar Card */}
          {word.category === 'verb' && word.verb_data && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs uppercase font-bold tracking-wider text-[var(--text-muted)]">
                  Verb Forms & Present Tense
                </span>
                {word.verb_data.is_separable && (
                  <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-[#FFB300]/15 text-[#FFB300] border border-[#FFB300]/30">
                    Separable (trennbar)
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-lg bg-[var(--bg-canvas)] p-3 border border-[var(--border-subtle)] flex items-center justify-between">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)] uppercase">
                      Perfekt
                    </div>
                    <div className="font-semibold">
                      {word.verb_data.auxiliary === 'sein' ? 'ist' : 'hat'}{' '}
                      {word.verb_data.partizip_ii || '—'}
                    </div>
                  </div>
                  {word.verb_data.partizip_ii && (
                    <SpeakButton
                      text={`${
                        word.verb_data.auxiliary === 'sein' ? 'ist' : 'hat'
                      } ${word.verb_data.partizip_ii}`}
                      rate={ttsRate}
                    />
                  )}
                </div>
                <div className="rounded-lg bg-[var(--bg-canvas)] p-3 border border-[var(--border-subtle)] flex items-center justify-between">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)] uppercase">
                      Präteritum
                    </div>
                    <div className="font-semibold">
                      {word.verb_data.praeteritum || '—'}
                    </div>
                  </div>
                  {word.verb_data.praeteritum && (
                    <SpeakButton
                      text={word.verb_data.praeteritum}
                      rate={ttsRate}
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm">
                {(
                  [
                    ['ich', word.verb_data.conjugations.ich],
                    ['du', word.verb_data.conjugations.du],
                    ['er/sie/es', word.verb_data.conjugations.er_sie_es],
                    ['wir', word.verb_data.conjugations.wir],
                    ['ihr', word.verb_data.conjugations.ihr],
                    ['sie/Sie', word.verb_data.conjugations.sie_Sie],
                  ] as const
                ).map(([pronoun, form]) => (
                  <div
                    key={pronoun}
                    className="rounded-lg bg-[var(--bg-canvas)] px-3 py-2 border border-[var(--border-subtle)]"
                  >
                    <span className="text-xs text-[var(--text-muted)] block">
                      {pronoun}
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {form || '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Notes */}
          {word.notes && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-4">
              <div className="text-xs uppercase font-semibold tracking-wider text-[var(--text-muted)] mb-1">
                Grammar & Usage Notes
              </div>
              <p className="text-sm text-[var(--text-secondary)] whitespace-pre-wrap">
                {word.notes}
              </p>
            </div>
          )}

          {/* Cached CEFR Example Sentences */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs uppercase font-bold tracking-wider text-[var(--text-muted)]">
                Cached Practice Sentences ({word.cached_sentences.length})
              </span>
              <button
                type="button"
                disabled={isRefreshing || !isOnline || !hasGroqKey}
                onClick={handleRefresh}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold bg-[#FFB300]/15 text-[#FFB300] border border-[#FFB300]/35 hover:bg-[#FFB300]/25 disabled:opacity-40 cursor-pointer"
              >
                {isRefreshing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>Generate {cefrLevel} Sentences</span>
              </button>
            </div>

            {err && <p className="text-xs text-[#EF4444]">{err}</p>}

            {word.cached_sentences.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] italic py-2">
                No cached example sentences yet. They will be pre-generated automatically when online with a Groq API key.
              </p>
            ) : (
              <div className="space-y-2">
                {word.cached_sentences.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#2563EB]/15 text-[#3B82F6]">
                          {s.cefr_level}
                        </span>
                        {s.is_stale && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#F59E0B]/15 text-[#F59E0B]">
                            Stale level
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-medium text-[var(--text-primary)]">
                        {s.german_sentence}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {s.english_translation}
                      </p>
                    </div>
                    <SpeakButton text={s.german_sentence} rate={ttsRate} />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Action Footer (incl. FR-3.4 Manual Reset) */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[var(--border-subtle)]">
            <div className="flex items-center gap-2">
              {word.progress > 0 && (
                <button
                  type="button"
                  onClick={() => onResetMastery(word)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[#F59E0B] hover:text-[#F59E0B] cursor-pointer"
                  title="Reset progress back to 0 (Learning)"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Mastery (0/7)
                </button>
              )}

              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-[#EF4444] hover:bg-[#EF4444]/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              ) : (
                <button
                  type="button"
                  onClick={async () => {
                    await onDelete(word);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-[#EF4444] text-white cursor-pointer"
                >
                  Confirm Delete?
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => onEdit(word)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold bg-[#2563EB] text-white hover:bg-[#2563EB]/90 cursor-pointer"
            >
              <Edit3 className="w-4 h-4" />
              Edit Word
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
