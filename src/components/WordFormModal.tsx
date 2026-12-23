import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  CefrLevel,
  NounArticle,
  VerbAuxiliary,
  VerbConjugations,
  Word,
  WordCategory,
} from '../types/models';
import {
  capitalizeGermanNoun,
  formatWordGermanDisplay,
  normalizeForDuplicateCheck,
  splitLeadingArticle,
} from '../utils/german';
import { autoFillWordWithGroq } from '../services/groq';
import { GermanCharBar } from './GermanCharBar';
import { SpeakButton } from './WordBadges';

interface WordFormModalProps {
  initialWord?: Word | null;
  existingWords: Word[];
  cefrLevel: CefrLevel;
  groqModel: string;
  isOnline: boolean;
  hasGroqKey: boolean;
  onSave: (word: Word) => Promise<void>;
  onSwitchToEditExisting: (existing: Word) => void;
  onClose: () => void;
}

const EMPTY_CONJUGATIONS: VerbConjugations = {
  ich: '',
  du: '',
  er_sie_es: '',
  wir: '',
  ihr: '',
  sie_Sie: '',
};

export const WordFormModal: React.FC<WordFormModalProps> = ({
  initialWord,
  existingWords,
  cefrLevel,
  groqModel,
  isOnline,
  hasGroqKey,
  onSave,
  onSwitchToEditExisting,
  onClose,
}) => {
  const isEditing = Boolean(initialWord);

  const [quickPrompt, setQuickPrompt] = useState('');
  const [isAutoFilling, setIsAutoFilling] = useState(false);
  const [autoFillError, setAutoFillError] = useState<string | null>(null);
  const [autoFillSuccess, setAutoFillSuccess] = useState(false);

  const [category, setCategory] = useState<WordCategory>(
    initialWord?.category ?? 'noun'
  );
  const [german, setGerman] = useState(initialWord?.german ?? '');
  const [englishList, setEnglishList] = useState<string[]>(
    initialWord?.english?.length ? initialWord.english : ['']
  );

  // Noun state
  const [article, setArticle] = useState<NounArticle>(
    initialWord?.noun_data?.article ?? 'der'
  );
  const [plural, setPlural] = useState(initialWord?.noun_data?.plural ?? '');
  const [isSingularOnly, setIsSingularOnly] = useState(
    Boolean(initialWord?.noun_data?.is_singular_only)
  );

  // Verb state
  const [auxiliary, setAuxiliary] = useState<VerbAuxiliary>(
    initialWord?.verb_data?.auxiliary ?? 'haben'
  );
  const [partizipII, setPartizipII] = useState(
    initialWord?.verb_data?.partizip_ii ?? ''
  );
  const [praeteritum, setPraeteritum] = useState(
    initialWord?.verb_data?.praeteritum ?? ''
  );
  const [isSeparable, setIsSeparable] = useState(
    Boolean(initialWord?.verb_data?.is_separable)
  );
  const [conjugations, setConjugations] = useState<VerbConjugations>(
    initialWord?.verb_data?.conjugations ?? { ...EMPTY_CONJUGATIONS }
  );

  // Notes & AI enrichment flag
  const [notes, setNotes] = useState(initialWord?.notes ?? '');
  const [cachedSentences, setCachedSentences] = useState(
    initialWord?.cached_sentences ?? []
  );
  const [needsEnrichment, setNeedsEnrichment] = useState(
    initialWord ? initialWord.needs_ai_enrichment : !isOnline || !hasGroqKey
  );

  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [dismissedDuplicateId, setDismissedDuplicateId] = useState<
    string | null
  >(null);

  const germanInputRef = useRef<HTMLInputElement | null>(null);

  // FR-2.4 Automatic non-blocking duplicate detection
  const duplicateMatches = useMemo(() => {
    const norm = normalizeForDuplicateCheck(german);
    if (!norm) return [];
    return existingWords.filter(
      (w) =>
        !w.is_deleted &&
        w.id !== initialWord?.id &&
        w.id !== dismissedDuplicateId &&
        normalizeForDuplicateCheck(w.german) === norm
    );
  }, [german, existingWords, initialWord?.id, dismissedDuplicateId]);

  const handleGermanInputChange = (val: string) => {
    const parsed = splitLeadingArticle(val);
    if (parsed.article && val.trim().includes(' ')) {
      setCategory('noun');
      setArticle(parsed.article);
      setGerman(parsed.stem);
    } else {
      setGerman(val);
    }
  };

  const handleAutoFill = async () => {
    const query =
      quickPrompt.trim() || german.trim() || englishList[0]?.trim() || '';
    if (!query) {
      setAutoFillError('Enter a German or English word first to auto-fill.');
      return;
    }
    setIsAutoFilling(true);
    setAutoFillError(null);
    setAutoFillSuccess(false);

    try {
      const draft = await autoFillWordWithGroq({
        inputTerm: query,
        cefrLevel,
        model: groqModel,
      });

      setCategory(draft.category);
      setGerman(draft.german);
      setEnglishList(draft.english.length ? draft.english : ['']);

      if (draft.category === 'noun' && draft.noun_data) {
        setArticle(draft.noun_data.article);
        setPlural(draft.noun_data.plural);
        setIsSingularOnly(Boolean(draft.noun_data.is_singular_only));
      }

      if (draft.category === 'verb' && draft.verb_data) {
        setAuxiliary(draft.verb_data.auxiliary);
        setPartizipII(draft.verb_data.partizip_ii);
        setPraeteritum(draft.verb_data.praeteritum);
        setIsSeparable(draft.verb_data.is_separable);
        setConjugations(draft.verb_data.conjugations);
      }

      if (draft.notes) {
        setNotes(draft.notes);
      }
      if (draft.cached_sentences.length > 0) {
        setCachedSentences(draft.cached_sentences);
      }

      setNeedsEnrichment(false);
      setAutoFillSuccess(true);
    } catch (err) {
      setAutoFillError(
        err instanceof Error ? err.message : 'Failed to auto-fill from Groq.'
      );
    } finally {
      setIsAutoFilling(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const parsedGerman = splitLeadingArticle(german);
    const finalArticle = parsedGerman.article ?? article;
    const cleanGerman =
      category === 'noun'
        ? capitalizeGermanNoun(parsedGerman.stem)
        : german.trim();

    if (!cleanGerman) {
      setFormError('Please enter a German word.');
      return;
    }

    const validEnglish = englishList.map((item) => item.trim()).filter(Boolean);
    if (validEnglish.length === 0) {
      setFormError('Please enter at least one English translation.');
      return;
    }

    const now = new Date().toISOString();
    const wordRecord: Word = {
      id: initialWord?.id ?? crypto.randomUUID(),
      category,
      german: cleanGerman,
      english: validEnglish,
      progress: initialWord?.progress ?? 0,
      status: initialWord?.status ?? 'learning',
      verb_data:
        category === 'verb'
          ? {
              auxiliary,
              partizip_ii: partizipII.trim(),
              praeteritum: praeteritum.trim(),
              is_separable: isSeparable,
              conjugations: {
                ich: conjugations.ich.trim(),
                du: conjugations.du.trim(),
                er_sie_es: conjugations.er_sie_es.trim(),
                wir: conjugations.wir.trim(),
                ihr: conjugations.ihr.trim(),
                sie_Sie: conjugations.sie_Sie.trim(),
              },
            }
          : undefined,
      noun_data:
        category === 'noun'
          ? {
              article: finalArticle,
              plural: isSingularOnly
                ? '(singular only)'
                : plural.trim() || `die ${cleanGerman}`,
              is_singular_only: isSingularOnly,
            }
          : undefined,
      notes: notes.trim() || undefined,
      cached_sentences: cachedSentences,
      needs_ai_enrichment: needsEnrichment,
      created_at: initialWord?.created_at ?? now,
      updated_at: now,
      is_deleted: false,
    };

    setIsSaving(true);
    try {
      await onSave(wordRecord);
      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to save word.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 bg-[#121A2E] text-white border-b border-slate-800">
          <div>
            <h2 className="text-lg font-bold tracking-tight">
              {isEditing ? 'Edit Vocabulary Entry' : 'Add New Vocabulary Word'}
            </h2>
            <p className="text-xs text-slate-400">
              {isOnline && hasGroqKey
                ? `Online · Groq AI Auto-Fill active (${cefrLevel})`
                : 'Offline / Manual Entry · Can queue for later AI enrichment'}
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

        <form
          onSubmit={handleSubmit}
          className="p-6 space-y-5 max-h-[82vh] overflow-y-auto"
        >
          {/* AI Quick Auto-Fill Box (FR-1.6) */}
          <div className="rounded-xl border border-[#FFB300]/35 bg-[#FFB300]/8 p-3.5 space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={quickPrompt}
                onChange={(e) => setQuickPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (isOnline && hasGroqKey) handleAutoFill();
                  }
                }}
                placeholder="Type any German or English word (e.g. 'empfehlen', 'decision', 'aufstehen')..."
                className="flex-1 px-3.5 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[#FFB300]"
              />
              <button
                type="button"
                disabled={isAutoFilling || !isOnline || !hasGroqKey}
                onClick={handleAutoFill}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-semibold text-sm bg-[#FFB300] text-[#111827] hover:bg-[#FFB300]/90 disabled:opacity-45 disabled:cursor-not-allowed transition cursor-pointer shrink-0 shadow-sm"
              >
                {isAutoFilling ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>{isAutoFilling ? 'Auto-Filling...' : '⚡ Auto-Fill'}</span>
              </button>
            </div>
            {!isOnline && (
              <p className="text-xs text-[#F59E0B]">
                Offline mode: fill manually below. This entry is flagged for automatic AI grammar & sentence enrichment when back online.
              </p>
            )}
            {isOnline && !hasGroqKey && (
              <p className="text-xs text-[var(--text-muted)]">
                Tip: Add your free Groq API key in <strong>Settings</strong> to enable 1-click grammar & conjugation auto-fill.
              </p>
            )}
            {autoFillError && (
              <p className="text-xs text-[#EF4444] font-medium">
                {autoFillError}
              </p>
            )}
            {autoFillSuccess && (
              <p className="text-xs text-[#10B981] font-medium">
                Auto-filled! Review or edit any field below before saving.
              </p>
            )}
          </div>

          {/* Non-Blocking Duplicate Warning (FR-2.4) */}
          {duplicateMatches.length > 0 && (
            <div className="rounded-xl border border-[#F59E0B]/45 bg-[#F59E0B]/12 p-3.5 space-y-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                <div className="flex-1 text-xs space-y-1">
                  <p className="font-semibold text-[#F59E0B]">
                    Possible Duplicate Detected
                  </p>
                  {duplicateMatches.map((dup) => (
                    <div
                      key={dup.id}
                      className="flex flex-wrap items-center justify-between gap-2 pt-1"
                    >
                      <span className="text-[var(--text-primary)]">
                        <strong>{formatWordGermanDisplay(dup, true)}</strong> (
                        {dup.category}) — {dup.english.join(', ')}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSwitchToEditExisting(dup)}
                          className="px-2.5 py-1 rounded-md bg-[#F59E0B] text-[#111827] font-semibold hover:opacity-90 cursor-pointer"
                        >
                          Edit Existing
                        </button>
                        <button
                          type="button"
                          onClick={() => setDismissedDuplicateId(dup.id)}
                          className="px-2.5 py-1 rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                        >
                          Keep Both (Homonym)
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Category Selector (FR-1.1) */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
              Word Category
            </label>
            <div className="grid grid-cols-4 gap-2">
              {(['noun', 'verb', 'adjective', 'other'] as WordCategory[]).map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`py-2 px-3 rounded-lg text-sm font-semibold capitalize border transition cursor-pointer ${
                      category === cat
                        ? 'bg-[#E32B30] text-white border-[#E32B30] shadow-xs'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {cat}
                  </button>
                )
              )}
            </div>
          </div>

          {/* German Headword + Umlaut Toolbar */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {category === 'noun'
                  ? 'German Noun (Singular)'
                  : category === 'verb'
                  ? 'German Verb (Infinitive)'
                  : 'German Word / Phrase'}
              </label>
              {german.trim() && (
                <SpeakButton
                  text={category === 'noun' ? `${article} ${german}` : german}
                  label="Listen"
                />
              )}
            </div>
            <input
              ref={germanInputRef}
              type="text"
              value={german}
              onChange={(e) => handleGermanInputChange(e.target.value)}
              placeholder={
                category === 'noun'
                  ? 'e.g. Buch or Entscheidung'
                  : category === 'verb'
                  ? 'e.g. lernen or aufstehen'
                  : 'e.g. zuverlässig'
              }
              className="w-full px-3.5 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base font-medium text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
              required
            />
            <GermanCharBar
              inputRef={germanInputRef}
              onInsert={(ch) => setGerman((prev) => prev + ch)}
              compact
            />
          </div>

          {/* English Translations (FR-1.2) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Accepted English Translation(s)
              </label>
              <button
                type="button"
                onClick={() => setEnglishList((prev) => [...prev, ''])}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Synonym
              </button>
            </div>
            <div className="space-y-2">
              {englishList.map((val, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={val}
                    onChange={(e) => {
                      const copy = [...englishList];
                      copy[idx] = e.target.value;
                      setEnglishList(copy);
                    }}
                    placeholder={
                      idx === 0
                        ? category === 'verb'
                          ? 'e.g. to learn'
                          : 'e.g. book'
                        : 'Alternative valid English synonym...'
                    }
                    className="flex-1 px-3.5 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                  />
                  {englishList.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setEnglishList((prev) =>
                          prev.filter((_, i) => i !== idx)
                        )
                      }
                      className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[#EF4444] hover:bg-[#EF4444]/10 cursor-pointer"
                      title="Remove meaning"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Noun Metadata Panel (FR-1.4) */}
          {category === 'noun' && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/55 p-4 space-y-4">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Noun Gender & Plural Grammar
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                    Definite Article (Gender)
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        {
                          art: 'der',
                          activeCls:
                            'bg-[#2563EB] text-white border-[#2563EB]',
                        },
                        {
                          art: 'die',
                          activeCls:
                            'bg-[#E32B30] text-white border-[#E32B30]',
                        },
                        {
                          art: 'das',
                          activeCls:
                            'bg-[#10B981] text-white border-[#10B981]',
                        },
                      ] as const
                    ).map(({ art, activeCls }) => (
                      <button
                        key={art}
                        type="button"
                        onClick={() => setArticle(art)}
                        className={`py-2 rounded-lg font-bold text-sm border transition cursor-pointer ${
                          article === art
                            ? activeCls
                            : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                        }`}
                      >
                        {art}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">
                      Plural Form
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isSingularOnly}
                        onChange={(e) => setIsSingularOnly(e.target.checked)}
                        className="rounded"
                      />
                      Singular-only
                    </label>
                  </div>
                  <input
                    type="text"
                    disabled={isSingularOnly}
                    value={isSingularOnly ? '(singular only)' : plural}
                    onChange={(e) => setPlural(e.target.value)}
                    placeholder="e.g. die Bücher"
                    className="w-full px-3 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] disabled:opacity-50"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Verb Metadata Panel (FR-1.3) */}
          {category === 'verb' && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/55 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Verb Past Forms & Present Conjugations
                </span>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isSeparable}
                    onChange={(e) => setIsSeparable(e.target.checked)}
                    className="rounded"
                  />
                  Separable prefix verb (trennbar)
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Perfekt Auxiliary
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['haben', 'sein'] as VerbAuxiliary[]).map((aux) => (
                      <button
                        key={aux}
                        type="button"
                        onClick={() => setAuxiliary(aux)}
                        className={`py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                          auxiliary === aux
                            ? 'bg-[#2563EB] text-white border-[#2563EB]'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                        }`}
                      >
                        {aux}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Partizip II
                  </label>
                  <input
                    type="text"
                    value={partizipII}
                    onChange={(e) => setPartizipII(e.target.value)}
                    placeholder="e.g. gelernt / aufgestanden"
                    className="w-full px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Präteritum (er/sie/es)
                  </label>
                  <input
                    type="text"
                    value={praeteritum}
                    onChange={(e) => setPraeteritum(e.target.value)}
                    placeholder="e.g. lernte / stand auf"
                    className="w-full px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {(
                  [
                    ['ich', 'ich'],
                    ['du', 'du'],
                    ['er_sie_es', 'er / sie / es'],
                    ['wir', 'wir'],
                    ['ihr', 'ihr'],
                    ['sie_Sie', 'sie / Sie'],
                  ] as const
                ).map(([fieldKey, pronounLabel]) => (
                  <div key={fieldKey}>
                    <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-0.5">
                      {pronounLabel}
                    </label>
                    <input
                      type="text"
                      value={conjugations[fieldKey]}
                      onChange={(e) =>
                        setConjugations((prev) => ({
                          ...prev,
                          [fieldKey]: e.target.value,
                        }))
                      }
                      placeholder={`${pronounLabel} ...`}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Notes (FR-1.5) */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
              Grammar / Usage Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Comparative/superlative forms, preposition + Dativ/Akkusativ, idiom..."
              className="w-full px-3.5 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <div className="flex items-center justify-between pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={needsEnrichment}
                onChange={(e) => setNeedsEnrichment(e.target.checked)}
                className="rounded"
              />
              Queue for AI grammar & example sentence enrichment when online
            </label>
            {cachedSentences.length > 0 && (
              <span className="text-xs text-[#10B981] font-medium">
                {cachedSentences.length} CEFR sentence(s) ready
              </span>
            )}
          </div>

          {formError && (
            <div className="p-3 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/35 text-xs text-[#EF4444] font-medium">
              {formError}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 rounded-lg text-sm font-semibold bg-[#E32B30] text-white hover:bg-[#E32B30]/90 disabled:opacity-50 transition cursor-pointer shadow-sm"
            >
              {isSaving
                ? 'Saving...'
                : isEditing
                ? 'Save Changes'
                : 'Save Word'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
