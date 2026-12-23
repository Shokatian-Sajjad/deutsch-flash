import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  BookOpen,
  Filter,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  CefrLevel,
  NounArticle,
  Word,
  WordCategory,
} from '../types/models';
import {
  formatWordGermanDisplay,
  getAlphabeticalSortKey,
} from '../utils/german';
import {
  ArticleBadge,
  CategoryBadge,
  MasteryMeter,
  NeedsEnrichmentBadge,
  SpeakButton,
} from './WordBadges';

export type SortOption =
  | 'date_newest'
  | 'date_oldest'
  | 'alpha_asc'
  | 'alpha_desc';

export type MasteryFilter =
  | 'all'
  | 'learning'
  | 'mastered'
  | 'p_0'
  | 'p_1_3'
  | 'p_4_6';

export function filterAndSortWords(params: {
  words: Word[];
  searchQuery: string;
  categoryFilter: WordCategory | 'all';
  masteryFilter: MasteryFilter;
  genderFilter: NounArticle | 'all';
  onlyQueuedEnrichment: boolean;
  sortBy: SortOption;
}): Word[] {
  const {
    words,
    searchQuery,
    categoryFilter,
    masteryFilter,
    genderFilter,
    onlyQueuedEnrichment,
    sortBy,
  } = params;

  const q = searchQuery.trim().toLowerCase();

  const filtered = words.filter((w) => {
    if (w.is_deleted) return false;
    if (categoryFilter !== 'all' && w.category !== categoryFilter) return false;

    if (masteryFilter === 'learning' && w.status !== 'learning') return false;
    if (masteryFilter === 'mastered' && w.status !== 'mastered') return false;
    if (masteryFilter === 'p_0' && w.progress !== 0) return false;
    if (
      masteryFilter === 'p_1_3' &&
      (w.progress < 1 || w.progress > 3 || w.status === 'mastered')
    ) {
      return false;
    }
    if (
      masteryFilter === 'p_4_6' &&
      (w.progress < 4 || w.progress > 6 || w.status === 'mastered')
    ) {
      return false;
    }

    if (genderFilter !== 'all') {
      if (w.category !== 'noun' || w.noun_data?.article !== genderFilter) {
        return false;
      }
    }

    if (onlyQueuedEnrichment && !w.needs_ai_enrichment) return false;

    if (q) {
      const fullGerman = formatWordGermanDisplay(w, true).toLowerCase();
      const hitGerman =
        w.german.toLowerCase().includes(q) || fullGerman.includes(q);
      const hitEnglish = w.english.some((e) => e.toLowerCase().includes(q));
      const hitPlural =
        w.noun_data?.plural.toLowerCase().includes(q) ?? false;
      const hitPartizip =
        w.verb_data?.partizip_ii.toLowerCase().includes(q) ?? false;
      const hitPraeteritum =
        w.verb_data?.praeteritum.toLowerCase().includes(q) ?? false;

      if (
        !hitGerman &&
        !hitEnglish &&
        !hitPlural &&
        !hitPartizip &&
        !hitPraeteritum
      ) {
        return false;
      }
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (sortBy) {
      case 'date_newest':
        return b.created_at.localeCompare(a.created_at);
      case 'date_oldest':
        return a.created_at.localeCompare(b.created_at);
      case 'alpha_asc':
        return getAlphabeticalSortKey(a).localeCompare(
          getAlphabeticalSortKey(b),
          'de'
        );
      case 'alpha_desc':
        return getAlphabeticalSortKey(b).localeCompare(
          getAlphabeticalSortKey(a),
          'de'
        );
    }
  });

  return sorted;
}

interface VocabularyViewProps {
  words: Word[];
  cefrLevel: CefrLevel;
  ttsRate: number;
  isOnline: boolean;
  hasGroqKey: boolean;
  isBatchEnriching: boolean;
  onAddWord: () => void;
  onSelectWord: (word: Word) => void;
  onSeedStarter: () => Promise<void>;
  onOpenImport: () => void;
  onRunBatchEnrichment: () => Promise<void>;
}

export const VocabularyView: React.FC<VocabularyViewProps> = ({
  words,
  cefrLevel,
  ttsRate,
  isOnline,
  hasGroqKey,
  isBatchEnriching,
  onAddWord,
  onSelectWord,
  onSeedStarter,
  onOpenImport,
  onRunBatchEnrichment,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<WordCategory | 'all'>(
    'all'
  );
  const [masteryFilter, setMasteryFilter] = useState<MasteryFilter>('all');
  const [genderFilter, setGenderFilter] = useState<NounArticle | 'all'>('all');
  const [onlyQueuedEnrichment, setOnlyQueuedEnrichment] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('date_newest');

  const activeWords = useMemo(
    () => words.filter((w) => !w.is_deleted),
    [words]
  );

  const stats = useMemo(() => {
    let learning = 0;
    let mastered = 0;
    let queued = 0;
    for (const w of activeWords) {
      if (w.status === 'mastered') mastered++;
      else learning++;
      if (w.needs_ai_enrichment) queued++;
    }
    return { total: activeWords.length, learning, mastered, queued };
  }, [activeWords]);

  const displayedWords = useMemo(
    () =>
      filterAndSortWords({
        words: activeWords,
        searchQuery,
        categoryFilter,
        masteryFilter,
        genderFilter,
        onlyQueuedEnrichment,
        sortBy,
      }),
    [
      activeWords,
      searchQuery,
      categoryFilter,
      masteryFilter,
      genderFilter,
      onlyQueuedEnrichment,
      sortBy,
    ]
  );

  return (
    <div className="space-y-5">
      {/* Top Overview Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            Vocabulary Library
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            {stats.total} words ·{' '}
            <span className="text-[#FFB300] font-medium">
              {stats.learning} Learning
            </span>{' '}
            ·{' '}
            <span className="text-[#10B981] font-medium">
              {stats.mastered} Mastered
            </span>{' '}
            · Level {cefrLevel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {stats.queued > 0 && isOnline && hasGroqKey && (
            <button
              type="button"
              disabled={isBatchEnriching}
              onClick={onRunBatchEnrichment}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#FFB300]/15 text-[#FFB300] border border-[#FFB300]/40 hover:bg-[#FFB300]/25 transition cursor-pointer"
            >
              {isBatchEnriching ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>Enrich {stats.queued} Queued Word(s)</span>
            </button>
          )}
          <button
            type="button"
            onClick={onAddWord}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-[#E32B30] text-white hover:bg-[#E32B30]/90 shadow-sm transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Word</span>
          </button>
        </div>
      </div>

      {/* Search, Sort & Filters Bar (FR-2.1–2.3) */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 space-y-3.5 shadow-xs">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search German, English, plural (Bücher), or Partizip II (gelernt)..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <div className="flex items-center gap-2">
            <ArrowUpDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="px-3 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB] cursor-pointer"
            >
              <option value="date_newest">Date Added (Newest)</option>
              <option value="date_oldest">Date Added (Oldest)</option>
              <option value="alpha_asc">Alphabetical (A → Z)</option>
              <option value="alpha_desc">Alphabetical (Z → A)</option>
            </select>
          </div>
        </div>

        {/* Filter Chips */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-muted)] mr-1">
            <Filter className="w-3.5 h-3.5" />
            Filters:
          </span>

          {/* Category */}
          {(['all', 'noun', 'verb', 'adjective', 'other'] as const).map(
            (cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategoryFilter(cat);
                  if (cat !== 'all' && cat !== 'noun') {
                    setGenderFilter('all');
                  }
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize border transition cursor-pointer ${
                  categoryFilter === cat
                    ? 'bg-[#2563EB] text-white border-[#2563EB]'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                }`}
              >
                {cat === 'all' ? 'All Categories' : `${cat}s`}
              </button>
            )
          )}

          <span className="h-4 w-px bg-[var(--border-subtle)] mx-1" />

          {/* Mastery Status & Range */}
          <select
            value={masteryFilter}
            onChange={(e) => setMasteryFilter(e.target.value as MasteryFilter)}
            aria-label="Filter by mastery"
            className="px-2.5 py-1 rounded-lg text-xs font-semibold border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
          >
            <option value="all">All Mastery (0–7)</option>
            <option value="learning">Learning (0–6)</option>
            <option value="mastered">Mastered (7/7)</option>
            <option value="p_0">New (0/7)</option>
            <option value="p_1_3">In Progress (1–3)</option>
            <option value="p_4_6">Almost Mastered (4–6)</option>
          </select>

          {/* Noun Gender */}
          {(['all', 'der', 'die', 'das'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => {
                setGenderFilter(g);
                if (g !== 'all') setCategoryFilter('noun');
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                genderFilter === g
                  ? g === 'der'
                    ? 'bg-[#2563EB] text-white border-[#2563EB]'
                    : g === 'die'
                    ? 'bg-[#E32B30] text-white border-[#E32B30]'
                    : g === 'das'
                    ? 'bg-[#10B981] text-white border-[#10B981]'
                    : 'bg-[var(--text-primary)] text-[var(--bg-canvas)] border-transparent'
                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
              }`}
            >
              {g === 'all' ? 'Any Gender' : g}
            </button>
          ))}

          {stats.queued > 0 && (
            <button
              type="button"
              onClick={() => setOnlyQueuedEnrichment((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer ${
                onlyQueuedEnrichment
                  ? 'bg-[#F59E0B] text-[#111827] border-[#F59E0B]'
                  : 'bg-[#F59E0B]/12 text-[#F59E0B] border-[#F59E0B]/30'
              }`}
            >
              Queued AI ({stats.queued})
            </button>
          )}
        </div>
      </div>

      {/* Empty Library State */}
      {activeWords.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-card)] p-10 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#FFB300]/15 text-[#FFB300] flex items-center justify-center mx-auto">
            <BookOpen className="w-7 h-7" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">
              Your German Vocabulary Deck is Empty
            </h3>
            <p className="text-sm text-[var(--text-muted)]">
              Add your own German or English words with 1-click Groq AI grammar auto-fill, import a CSV/JSON list, or load 8 sample German words to try every quiz mode right away.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onAddWord}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-[#E32B30] text-white hover:bg-[#E32B30]/90 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add First Word
            </button>
            <button
              type="button"
              onClick={onSeedStarter}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-[#FFB300] text-[#111827] hover:bg-[#FFB300]/90 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              Load 8 Starter Words
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              Import CSV / JSON
            </button>
          </div>
        </div>
      ) : displayedWords.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-8 text-center text-sm text-[var(--text-muted)]">
          No words match your current search or filter criteria.
        </div>
      ) : (
        /* Word Cards List */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {displayedWords.map((word) => {
            const fullGerman = formatWordGermanDisplay(word, true);
            return (
              <div
                key={word.id}
                onClick={() => onSelectWord(word)}
                className="group rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] hover:border-[#2563EB]/55 p-4 transition cursor-pointer flex items-start justify-between gap-3 shadow-2xs"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {word.category === 'noun' && word.noun_data && (
                      <ArticleBadge article={word.noun_data.article} />
                    )}
                    <span className="text-base font-bold text-[var(--text-primary)] truncate">
                      {word.german}
                    </span>
                    <CategoryBadge category={word.category} />
                    {word.needs_ai_enrichment && <NeedsEnrichmentBadge />}
                  </div>

                  <p className="text-sm text-[var(--text-secondary)] truncate">
                    {word.english.join(' · ')}
                  </p>

                  {/* Sub-metadata preview */}
                  <div className="text-xs text-[var(--text-muted)] flex flex-wrap items-center gap-x-3 gap-y-1">
                    {word.category === 'noun' && word.noun_data?.plural && (
                      <span>Pl: {word.noun_data.plural}</span>
                    )}
                    {word.category === 'verb' && word.verb_data?.partizip_ii && (
                      <span>
                        Perfekt:{' '}
                        {word.verb_data.auxiliary === 'sein' ? 'ist' : 'hat'}{' '}
                        {word.verb_data.partizip_ii}
                      </span>
                    )}
                    {word.verb_data?.praeteritum && (
                      <span>Prät: {word.verb_data.praeteritum}</span>
                    )}
                    {word.cached_sentences.length > 0 && (
                      <span className="text-[#10B981]">
                        {word.cached_sentences.length} sentence
                        {word.cached_sentences.length === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-end justify-between gap-2 shrink-0">
                  <SpeakButton text={fullGerman} rate={ttsRate} />
                  <MasteryMeter
                    progress={word.progress}
                    status={word.status}
                    compact
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
