import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  applyMasteryOutcome,
  buildClozePrompt,
  gradeClozeAnswer,
  gradeOfflineTranslation,
  normalizeForDuplicateCheck,
  resetWordMastery,
} from '../utils/german';
import { filterAndSortWords } from '../components/VocabularyView';
import { buildStandardQuizQuestions } from '../utils/quizBuilder';
import {
  completePendingWebOAuthRedirect,
  getWebOAuthOrigin,
  getWebOAuthRedirectUri,
  mergeSyncEnvelopes,
} from '../services/syncEngine';
import {
  autoGuessCsvMapping,
  buildWordsFromCsvRows,
  parseAndMergeJsonBackup,
  parseCsvMatrix,
  serializeJsonBackup,
  serializeWordsToCsv,
} from '../utils/portability';
import { SyncEnvelope, Word } from '../types/models';

function makeNoun(
  id: string,
  article: 'der' | 'die' | 'das',
  german: string,
  english: string[],
  progress = 0,
  updatedAt = '2026-12-23T10:00:00.000Z'
): Word {
  return {
    id,
    category: 'noun',
    german,
    english,
    progress,
    status: progress >= 7 ? 'mastered' : 'learning',
    noun_data: { article, plural: `die ${german}e` },
    cached_sentences: [
      {
        id: `s-${id}`,
        cefr_level: 'A2',
        german_sentence: `Hier ist ${article} ${german} heute.`,
        blank_target: german,
        english_translation: `Here is the ${english[0]} today.`,
        is_stale: false,
      },
    ],
    needs_ai_enrichment: false,
    created_at: updatedAt,
    updated_at: updatedAt,
    is_deleted: false,
  };
}

describe('7-Times Mastery Lifecycle & Lenient Noun-Article Grading', () => {
  it('graduates a word at 7, floors at 0, preserves progress on lenient article warning, and resets cleanly', () => {
    let word = makeNoun('w1', 'das', 'Buch', ['book'], 0);

    // Floor at 0 when incorrect at 0
    word = applyMasteryOutcome(word, 'incorrect');
    expect(word.progress).toBe(0);
    expect(word.status).toBe('learning');

    // Climb to 6
    for (let i = 0; i < 6; i++) {
      word = applyMasteryOutcome(word, 'correct');
    }
    expect(word.progress).toBe(6);
    expect(word.status).toBe('learning');

    // Lenient article warning -> 0 progress delta
    word = applyMasteryOutcome(word, 'lenient_article_warning');
    expect(word.progress).toBe(6);
    expect(word.status).toBe('learning');

    // Incorrect deducts 1 -> 5
    word = applyMasteryOutcome(word, 'incorrect');
    expect(word.progress).toBe(5);

    // Two more correct answers -> 7 -> Mastered!
    word = applyMasteryOutcome(word, 'correct');
    word = applyMasteryOutcome(word, 'correct');
    expect(word.progress).toBe(7);
    expect(word.status).toBe('mastered');

    // Manual reset back to 0 Learning
    word = resetWordMastery(word);
    expect(word.progress).toBe(0);
    expect(word.status).toBe('learning');
  });

  it('enforces lenient noun article grading (right noun + wrong/missing article = warning, full match = correct)', () => {
    const buch = makeNoun('n1', 'das', 'Buch', ['book']);

    const fullRight = gradeOfflineTranslation({
      word: buch,
      direction: 'en_to_de',
      userAnswer: 'das Buch',
    });
    expect(fullRight.outcome).toBe('correct');

    const wrongArticle = gradeOfflineTranslation({
      word: buch,
      direction: 'en_to_de',
      userAnswer: 'der Buch',
    });
    expect(wrongArticle.outcome).toBe('lenient_article_warning');

    const missingArticle = gradeOfflineTranslation({
      word: buch,
      direction: 'en_to_de',
      userAnswer: 'Buch',
    });
    expect(missingArticle.outcome).toBe('lenient_article_warning');

    const wrongNoun = gradeOfflineTranslation({
      word: buch,
      direction: 'en_to_de',
      userAnswer: 'das Haus',
    });
    expect(wrongNoun.outcome).toBe('incorrect');
  });

  it('handles umlaut tolerance (ae/oe/ue/ss) and cloze blanking', () => {
    const adj: Word = {
      id: 'a1',
      category: 'adjective',
      german: 'zuverlässig',
      english: ['reliable'],
      progress: 2,
      status: 'learning',
      cached_sentences: [],
      needs_ai_enrichment: false,
      created_at: '2026-12-23T10:00:00.000Z',
      updated_at: '2026-12-23T10:00:00.000Z',
      is_deleted: false,
    };

    const res = gradeOfflineTranslation({
      word: adj,
      direction: 'en_to_de',
      userAnswer: 'zuverlaessig',
      allowUmlautFallback: true,
    });
    expect(res.outcome).toBe('correct');

    const prompt = buildClozePrompt(
      'Meine Kollegin ist sehr zuverlässig.',
      'zuverlässig'
    );
    expect(prompt).toBe('Meine Kollegin ist sehr _____.');
    expect(gradeClozeAnswer('zuverlaessig', 'zuverlässig', true)).toBe(true);
  });
});

describe('Duplicate Detection, Article-Stripped Sorting & 10,000-Word Speed Benchmark', () => {
  it('normalizes German homonyms with different articles identically for duplicate warnings', () => {
    expect(normalizeForDuplicateCheck('der See')).toBe('see');
    expect(normalizeForDuplicateCheck('  DIE   See ')).toBe('see');
  });

  it('sorts nouns alphabetically ignoring leading der/die/das and executes <100 ms on 10,000 words', () => {
    const wZ = makeNoun('1', 'der', 'Zug', ['train']);
    const wA = makeNoun('2', 'die', 'Antwort', ['answer']);
    const wB = makeNoun('3', 'das', 'Buch', ['book']);

    const alpha = filterAndSortWords({
      words: [wZ, wB, wA],
      searchQuery: '',
      categoryFilter: 'all',
      masteryFilter: 'all',
      genderFilter: 'all',
      onlyQueuedEnrichment: false,
      sortBy: 'alpha_asc',
    });
    expect(alpha.map((w) => w.german)).toEqual(['Antwort', 'Buch', 'Zug']);

    // NFR 5.2: 10,000-word search + filter + sort benchmark (<100 ms)
    const tenThousand: Word[] = Array.from({ length: 10_000 }, (_, i) =>
      makeNoun(
        `perf-${i}`,
        i % 3 === 0 ? 'der' : i % 3 === 1 ? 'die' : 'das',
        `Wortnummer${i}`,
        [`meaning ${i}`],
        i % 8
      )
    );

    const t0 = performance.now();
    const matched = filterAndSortWords({
      words: tenThousand,
      searchQuery: 'wortnummer99',
      categoryFilter: 'noun',
      masteryFilter: 'learning',
      genderFilter: 'all',
      onlyQueuedEnrichment: false,
      sortBy: 'alpha_asc',
    });
    const elapsedMs = performance.now() - t0;

    expect(matched.length).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(100);
  });
});

describe('Quiz Engine Small-Pool Rule & Mastered Exclusion', () => {
  it('caps session at unique Learning words when pool < configured pack size and excludes Mastered words', () => {
    const pool: Word[] = [
      makeNoun('1', 'das', 'Buch', ['book'], 2),
      makeNoun('2', 'der', 'Tisch', ['table'], 4),
      makeNoun('3', 'die', 'Lampe', ['lamp'], 7), // Mastered -> must be excluded from prompts!
    ];

    const questions = buildStandardQuizQuestions({
      mode: 'four_choice',
      allWords: pool,
      packSize: 30,
      directionPref: 'en_to_de',
      cefrLevel: 'A2',
    });

    expect(questions).toHaveLength(2);
    expect(questions.map((q) => q.word.id).sort()).toEqual(['1', '2']);
    for (const q of questions) {
      expect(q.options).toHaveLength(4);
      expect(new Set(q.options).size).toBe(4);
    }
  });
});

describe('Per-Record Last-Write-Wins (LWW) Cloud Sync & JSON/CSV Portability', () => {
  it('merges concurrent edits, additions, and soft-delete tombstones deterministically via updated_at', () => {
    const baseSettings = {
      cefr_level: 'A2' as const,
      test_pack_size: 30 as const,
      theme: 'dark' as const,
      groq_model: 'llama-3.3-70b-versatile',
      tts_rate: 0.95,
      updated_at: '2026-12-23T10:00:00.000Z',
    };

    const localEnv: SyncEnvelope = {
      schema_version: 1,
      last_synced_at: '2026-12-23T10:00:00.000Z',
      settings: baseSettings,
      words: [
        makeNoun('only-local', 'der', 'Apfel', ['apple'], 1, '2026-12-23T11:00:00.000Z'),
        makeNoun('shared-prog', 'das', 'Buch', ['book'], 5, '2026-12-23T14:00:00.000Z'),
        {
          ...makeNoun('deleted-on-local', 'die', 'Uhr', ['clock'], 2, '2026-12-23T15:00:00.000Z'),
          is_deleted: true,
        },
      ],
      sentence_packs: [],
    };

    const remoteEnv: SyncEnvelope = {
      schema_version: 1,
      last_synced_at: '2026-12-23T12:00:00.000Z',
      settings: {
        ...baseSettings,
        cefr_level: 'B1',
        updated_at: '2026-12-23T16:00:00.000Z',
      },
      words: [
        makeNoun('only-remote', 'die', 'Stadt', ['city'], 3, '2026-12-23T12:00:00.000Z'),
        makeNoun('shared-prog', 'das', 'Buch', ['book'], 2, '2026-12-23T11:00:00.000Z'),
        makeNoun('deleted-on-local', 'die', 'Uhr', ['clock'], 2, '2026-12-23T12:00:00.000Z'),
      ],
      sentence_packs: [],
    };

    const merged = mergeSyncEnvelopes(localEnv, remoteEnv);

    expect(merged.settings.cefr_level).toBe('B1'); // Remote settings newer
    expect(merged.words).toHaveLength(4);

    const byId = new Map(merged.words.map((w) => [w.id, w]));
    expect(byId.get('only-local')?.german).toBe('Apfel');
    expect(byId.get('only-remote')?.german).toBe('Stadt');
    expect(byId.get('shared-prog')?.progress).toBe(5); // Local progress newer
    expect(byId.get('deleted-on-local')?.is_deleted).toBe(true); // Local tombstone newer
  });

  it('round-trips CSV export/import with umlauts and JSON backup merge', () => {
    const original = [
      makeNoun('1', 'das', 'Buch', ['book', 'volume'], 3),
    ];

    const csvText = serializeWordsToCsv(original, true);
    const matrix = parseCsvMatrix(csvText);
    const mapping = autoGuessCsvMapping(matrix[0]);

    // Importing against empty list -> 1 imported
    const imported = buildWordsFromCsvRows({
      dataRows: matrix.slice(1),
      mapping,
      existingWords: [],
      skipDuplicates: true,
    });
    expect(imported.wordsToSave).toHaveLength(1);
    expect(imported.wordsToSave[0].german).toBe('Buch');
    expect(imported.wordsToSave[0].noun_data?.article).toBe('das');
    expect(imported.wordsToSave[0].english).toEqual(['book', 'volume']);

    // Importing again with skipDuplicates -> skipped
    const dupCheck = buildWordsFromCsvRows({
      dataRows: matrix.slice(1),
      mapping,
      existingWords: original,
      skipDuplicates: true,
    });
    expect(dupCheck.wordsToSave).toHaveLength(0);
    expect(dupCheck.duplicatesSkipped).toBe(1);

    // Lossless JSON round-trip
    const env: SyncEnvelope = {
      schema_version: 1,
      last_synced_at: '2026-12-23T12:00:00.000Z',
      settings: {
        cefr_level: 'A2',
        test_pack_size: 50,
        theme: 'dark',
        groq_model: 'llama-3.3-70b-versatile',
        tts_rate: 0.95,
        updated_at: '2026-12-23T12:00:00.000Z',
      },
      words: original,
      sentence_packs: [],
    };
    const rawJson = serializeJsonBackup(env);
    const emptyEnv: SyncEnvelope = {
      ...env,
      words: [],
      settings: { ...env.settings, updated_at: '2026-12-20T00:00:00.000Z' },
    };
    const restored = parseAndMergeJsonBackup(rawJson, emptyEnv);
    expect(restored.wordsAdded).toBe(1);
    expect(restored.mergedEnvelope.settings.test_pack_size).toBe(50);
  });

  it('computes clean iOS PWA OAuth redirect URLs and completes hash token redirects', async () => {
    // Provide clean in-memory Storage shim for Node 26 jsdom environment
    const mem = new Map<string, string>();
    const mockStorage: Storage = {
      get length() {
        return mem.size;
      },
      clear: () => mem.clear(),
      getItem: (k: string) => mem.get(k) ?? null,
      key: (i: number) => Array.from(mem.keys())[i] ?? null,
      removeItem: (k: string) => {
        mem.delete(k);
      },
      setItem: (k: string, v: string) => {
        mem.set(k, String(v));
      },
    };
    Object.defineProperty(window, 'localStorage', {
      value: mockStorage,
      configurable: true,
    });

    expect(getWebOAuthOrigin()).toBeTruthy();
    expect(getWebOAuthRedirectUri()).toContain(getWebOAuthOrigin());

    window.localStorage.setItem('df_pending_oauth_state', 'test-state-123');
    window.history.replaceState(
      {},
      '',
      '/#access_token=mock_ios_token&expires_in=3600&state=test-state-123'
    );

    const meta = await completePendingWebOAuthRedirect();
    expect(meta).not.toBeNull();
    expect(window.location.hash).toBe('');
    expect(
      window.localStorage.getItem('df_local_secret:google_access_token')
    ).toBe('mock_ios_token');
  });
});
