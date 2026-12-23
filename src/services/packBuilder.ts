import {
  db,
  getSettings,
  scheduleNativeBackupMirror,
} from '../db/database';
import { SentencePack, Word } from '../types/models';
import {
  autoFillWordWithGroq,
  generateBatchClozeSentencesWithGroq,
  generateTenSentencePackWithGroq,
  getGroqApiKey,
} from './groq';

const TARGET_SENTENCES_PER_WORD = 3;
const TARGET_PACK_BUFFER_SIZE = 3;
const SENTENCE_BATCH_SIZE = 5;

let maintenanceInFlight = false;

export interface BackgroundJobStatus {
  running: boolean;
  label: string | null;
}

async function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function enrichSingleWordRecord(word: Word): Promise<Word> {
  const settings = await getSettings();
  const draft = await autoFillWordWithGroq({
    inputTerm: word.german,
    cefrLevel: settings.cefr_level,
    model: settings.groq_model,
  });

  // Preserve user's existing ID, mastery progress, and merge user translations
  const mergedEnglish = Array.from(
    new Set([
      ...word.english.map((e) => e.trim()).filter(Boolean),
      ...draft.english.map((e) => e.trim()).filter(Boolean),
    ])
  );

  const updated: Word = {
    ...word,
    category: word.verb_data || word.noun_data ? word.category : draft.category,
    german: draft.german || word.german,
    english: mergedEnglish.length > 0 ? mergedEnglish : word.english,
    verb_data: word.verb_data ?? draft.verb_data,
    noun_data: word.noun_data ?? draft.noun_data,
    notes: word.notes || draft.notes,
    cached_sentences:
      draft.cached_sentences.length > 0
        ? draft.cached_sentences
        : word.cached_sentences,
    needs_ai_enrichment: false,
    updated_at: new Date().toISOString(),
  };

  await db.words.put(updated);
  scheduleNativeBackupMirror();
  return updated;
}

export async function refreshWordSentencesNow(word: Word): Promise<Word> {
  const settings = await getSettings();
  const batchMap = await generateBatchClozeSentencesWithGroq({
    words: [word],
    cefrLevel: settings.cefr_level,
    model: settings.groq_model,
  });
  const fresh = batchMap.get(word.id) ?? [];
  if (fresh.length === 0) {
    throw new Error('Groq returned no sentences for this word.');
  }

  const updated: Word = {
    ...word,
    cached_sentences: fresh,
    updated_at: new Date().toISOString(),
  };
  await db.words.put(updated);
  scheduleNativeBackupMirror();
  return updated;
}

export async function createSingleTenSentencePackNow(): Promise<SentencePack | null> {
  const apiKey = await getGroqApiKey();
  if (!apiKey) return null;

  const settings = await getSettings();
  const allWords = await db.words.toArray();
  const activeLearning = allWords.filter(
    (w) => !w.is_deleted && w.status === 'learning'
  );
  const pool =
    activeLearning.length > 0
      ? activeLearning
      : allWords.filter((w) => !w.is_deleted);

  if (pool.length === 0) return null;

  const items = await generateTenSentencePackWithGroq({
    candidateWords: pool,
    cefrLevel: settings.cefr_level,
    model: settings.groq_model,
  });

  const now = new Date().toISOString();
  const pack: SentencePack = {
    id: crypto.randomUUID(),
    cefr_level: settings.cefr_level,
    target_word_ids: Array.from(
      new Set(items.map((i) => i.target_word_id).filter(Boolean))
    ),
    items,
    completed: false,
    is_stale: false,
    created_at: now,
    updated_at: now,
    is_deleted: false,
  };

  await db.sentence_packs.put(pack);
  scheduleNativeBackupMirror();
  return pack;
}

/**
 * FR-5 Automated background pack builder:
 * 1) Enriches offline-added / CSV-imported words flagged needs_ai_enrichment
 * 2) Batch-caches 3+ CEFR-calibrated cloze sentences per active Learning word
 * 3) Maintains a rolling buffer of 3 unconsumed 10-sentence translation packs
 */
export async function runBackgroundAiMaintenance(
  onStatus?: (status: BackgroundJobStatus) => void
): Promise<void> {
  if (maintenanceInFlight) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const apiKey = await getGroqApiKey();
  if (!apiKey) return;

  maintenanceInFlight = true;
  const report = (running: boolean, label: string | null) =>
    onStatus?.({ running, label });

  try {
    const settings = await getSettings();

    // Step 1: Enrich queued offline words (up to 8 per pass to stay polite on RPM)
    const allWords = await db.words.toArray();
    const queuedForEnrichment = allWords
      .filter((w) => !w.is_deleted && w.needs_ai_enrichment)
      .slice(0, 8);

    for (let i = 0; i < queuedForEnrichment.length; i++) {
      const w = queuedForEnrichment[i];
      report(
        true,
        `Enriching "${w.german}" (${i + 1}/${queuedForEnrichment.length})...`
      );
      try {
        await enrichSingleWordRecord(w);
      } catch {
        // Leave flagged for next online cycle
      }
      await delay(650);
    }

    // Step 2: Cache CEFR cloze sentences for active Learning words lacking fresh ones
    const refreshedWords = await db.words.toArray();
    const needingSentences = refreshedWords.filter((w) => {
      if (w.is_deleted || w.status !== 'learning') return false;
      const freshAtLevel = w.cached_sentences.filter(
        (s) => s.cefr_level === settings.cefr_level && !s.is_stale
      );
      return freshAtLevel.length < TARGET_SENTENCES_PER_WORD;
    });

    // Process up to 3 batches (15 words) per background pass
    const batchesToRun = Math.min(
      3,
      Math.ceil(needingSentences.length / SENTENCE_BATCH_SIZE)
    );
    for (let b = 0; b < batchesToRun; b++) {
      const slice = needingSentences.slice(
        b * SENTENCE_BATCH_SIZE,
        (b + 1) * SENTENCE_BATCH_SIZE
      );
      if (slice.length === 0) break;

      report(
        true,
        `Caching ${settings.cefr_level} cloze sentences (${slice.length} words)...`
      );
      try {
        const resultMap = await generateBatchClozeSentencesWithGroq({
          words: slice,
          cefrLevel: settings.cefr_level,
          model: settings.groq_model,
        });
        const now = new Date().toISOString();
        const toSave: Word[] = [];
        for (const w of slice) {
          const generated = resultMap.get(w.id);
          if (generated && generated.length > 0) {
            toSave.push({
              ...w,
              cached_sentences: generated,
              updated_at: now,
            });
          }
        }
        if (toSave.length > 0) {
          await db.words.bulkPut(toSave);
        }
      } catch {
        break;
      }
      await delay(800);
    }

    // Step 3: Maintain rolling buffer of 3 fresh 10-sentence offline packs
    const activeVocab = (await db.words.toArray()).filter(
      (w) => !w.is_deleted
    );
    if (activeVocab.length >= 3) {
      const packs = await db.sentence_packs.toArray();
      const freshUnconsumed = packs.filter(
        (p) =>
          !p.completed &&
          !p.is_deleted &&
          !p.is_stale &&
          p.cefr_level === settings.cefr_level
      );

      const neededPacks = Math.max(
        0,
        TARGET_PACK_BUFFER_SIZE - freshUnconsumed.length
      );
      for (let i = 0; i < neededPacks; i++) {
        report(
          true,
          `Pre-generating offline 10-sentence pack (${
            freshUnconsumed.length + i + 1
          }/${TARGET_PACK_BUFFER_SIZE})...`
        );
        try {
          await createSingleTenSentencePackNow();
        } catch {
          break;
        }
        await delay(900);
      }

      // Clean up superseded stale unconsumed packs once fresh buffer is ready
      const afterPacks = await db.sentence_packs.toArray();
      const nowFreshCount = afterPacks.filter(
        (p) =>
          !p.completed &&
          !p.is_deleted &&
          !p.is_stale &&
          p.cefr_level === settings.cefr_level
      ).length;
      if (nowFreshCount >= 1) {
        const staleUnusedIds = afterPacks
          .filter((p) => !p.completed && p.is_stale)
          .map((p) => p.id);
        if (staleUnusedIds.length > 0) {
          await db.sentence_packs.bulkDelete(staleUnusedIds);
        }
      }
    }

    scheduleNativeBackupMirror();
  } finally {
    maintenanceInFlight = false;
    report(false, null);
  }
}
