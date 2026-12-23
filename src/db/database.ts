import Dexie, { type Table } from 'dexie';
import {
  AppSettings,
  AppSettingsSchema,
  CefrLevel,
  SentencePack,
  SyncEnvelope,
  SyncEnvelopeSchema,
  SyncMeta,
  Word,
} from '../types/models';
import { loadRecoveryBackup, saveRecoveryBackup } from '../services/platform';

interface KvRecord {
  key: string;
  value: unknown;
}

export class DeutschFlashDatabase extends Dexie {
  words!: Table<Word, string>;
  sentence_packs!: Table<SentencePack, string>;
  kv!: Table<KvRecord, string>;

  constructor(name = 'DeutschFlashDB_v1') {
    super(name);
    this.version(1).stores({
      words:
        'id, category, status, progress, needs_ai_enrichment, updated_at, created_at, is_deleted',
      sentence_packs: 'id, cefr_level, completed, updated_at',
      kv: 'key',
    });
  }
}

export const db = new DeutschFlashDatabase();

const SETTINGS_KEY = 'app_settings';
const SYNC_META_KEY = 'sync_meta';

export function createDefaultSettings(): AppSettings {
  return {
    cefr_level: 'A2',
    test_pack_size: 30,
    theme: 'dark',
    groq_model: 'openai/gpt-oss-120b',
    tts_rate: 0.95,
    updated_at: new Date(0).toISOString(),
  };
}

export async function getSettings(): Promise<AppSettings> {
  const row = await db.kv.get(SETTINGS_KEY);
  if (!row?.value) {
    const defaults = createDefaultSettings();
    await db.kv.put({ key: SETTINGS_KEY, value: defaults });
    return defaults;
  }
  const parsed = AppSettingsSchema.safeParse(row.value);
  if (parsed.success) return parsed.data;
  return createDefaultSettings();
}

export async function updateSettings(
  patch: Partial<Omit<AppSettings, 'updated_at'>>
): Promise<AppSettings> {
  const current = await getSettings();
  const cefrChanged =
    patch.cefr_level && patch.cefr_level !== current.cefr_level;

  const updated: AppSettings = {
    ...current,
    ...patch,
    updated_at: new Date().toISOString(),
  };

  await db.kv.put({ key: SETTINGS_KEY, value: updated });

  if (cefrChanged && patch.cefr_level) {
    await markContentStaleForCefrChange(patch.cefr_level);
  }

  scheduleNativeBackupMirror();
  return updated;
}

export async function markContentStaleForCefrChange(
  newCefr: CefrLevel
): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction('rw', db.words, db.sentence_packs, async () => {
    const allWords = await db.words.toArray();
    const updatedWords: Word[] = [];
    for (const w of allWords) {
      if (w.is_deleted || w.cached_sentences.length === 0) continue;
      let changed = false;
      const nextSentences = w.cached_sentences.map((s) => {
        const shouldBeStale = s.cefr_level !== newCefr;
        if (s.is_stale !== shouldBeStale) {
          changed = true;
          return { ...s, is_stale: shouldBeStale };
        }
        return s;
      });
      if (changed) {
        updatedWords.push({
          ...w,
          cached_sentences: nextSentences,
          updated_at: now,
        });
      }
    }
    if (updatedWords.length > 0) {
      await db.words.bulkPut(updatedWords);
    }

    const packs = await db.sentence_packs.toArray();
    const updatedPacks: SentencePack[] = [];
    for (const p of packs) {
      if (p.completed) continue;
      const shouldBeStale = p.cefr_level !== newCefr;
      if (Boolean(p.is_stale) !== shouldBeStale) {
        updatedPacks.push({
          ...p,
          is_stale: shouldBeStale,
          updated_at: now,
        });
      }
    }
    if (updatedPacks.length > 0) {
      await db.sentence_packs.bulkPut(updatedPacks);
    }
  });
}

export async function getSyncMeta(): Promise<SyncMeta> {
  const row = await db.kv.get(SYNC_META_KEY);
  if (!row?.value) {
    return { last_synced_at: null, status: 'idle' };
  }
  return row.value as SyncMeta;
}

export async function setSyncMeta(patch: Partial<SyncMeta>): Promise<SyncMeta> {
  const current = await getSyncMeta();
  const next: SyncMeta = { ...current, ...patch };
  await db.kv.put({ key: SYNC_META_KEY, value: next });
  return next;
}

export async function saveWord(word: Word): Promise<Word> {
  const stamped: Word = {
    ...word,
    updated_at: new Date().toISOString(),
  };
  await db.words.put(stamped);
  scheduleNativeBackupMirror();
  return stamped;
}

export async function softDeleteWord(wordId: string): Promise<void> {
  const existing = await db.words.get(wordId);
  if (!existing) return;
  await db.words.put({
    ...existing,
    is_deleted: true,
    updated_at: new Date().toISOString(),
  });
  scheduleNativeBackupMirror();
}

export async function buildLocalSyncEnvelope(): Promise<SyncEnvelope> {
  const [settings, words, sentencePacks, syncMeta] = await Promise.all([
    getSettings(),
    db.words.toArray(),
    db.sentence_packs.toArray(),
    getSyncMeta(),
  ]);

  return {
    schema_version: 1,
    last_synced_at: syncMeta.last_synced_at ?? new Date().toISOString(),
    settings,
    words,
    sentence_packs: sentencePacks,
  };
}

let mirrorTimeout: ReturnType<typeof setTimeout> | null = null;

export function scheduleNativeBackupMirror(): void {
  if (mirrorTimeout) clearTimeout(mirrorTimeout);
  mirrorTimeout = setTimeout(async () => {
    try {
      const envelope = await buildLocalSyncEnvelope();
      await saveRecoveryBackup(JSON.stringify(envelope));
    } catch {
      // Ignore background recovery mirror error
    }
  }, 1200);
}

export async function initializePersistence(): Promise<void> {
  // Request persistent IndexedDB storage so WebKit / Safari avoids eviction
  if (
    typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.persist === 'function'
  ) {
    try {
      await navigator.storage.persist();
    } catch {
      // Ignore
    }
  }

  // Self-heal from native macOS Application Support snapshot if IndexedDB was cleared
  const count = await db.words.count();
  if (count === 0) {
    const rawBackup = await loadRecoveryBackup();
    if (rawBackup) {
      try {
        const parsed = SyncEnvelopeSchema.safeParse(JSON.parse(rawBackup));
        if (parsed.success && parsed.data.words.length > 0) {
          await db.transaction(
            'rw',
            db.words,
            db.sentence_packs,
            db.kv,
            async () => {
              await db.words.bulkPut(parsed.data.words);
              if (parsed.data.sentence_packs.length > 0) {
                await db.sentence_packs.bulkPut(parsed.data.sentence_packs);
              }
              await db.kv.put({
                key: SETTINGS_KEY,
                value: parsed.data.settings,
              });
            }
          );
        }
      } catch {
        // Ignore malformed recovery backup
      }
    }
  }
}

export async function seedStarterVocabulary(): Promise<number> {
  const now = new Date().toISOString();
  const starterWords: Word[] = [
    {
      id: crypto.randomUUID(),
      category: 'verb',
      german: 'lernen',
      english: ['to learn', 'to study'],
      progress: 0,
      status: 'learning',
      verb_data: {
        auxiliary: 'haben',
        partizip_ii: 'gelernt',
        praeteritum: 'lernte',
        is_separable: false,
        conjugations: {
          ich: 'lerne',
          du: 'lernst',
          er_sie_es: 'lernt',
          wir: 'lernen',
          ihr: 'lernt',
          sie_Sie: 'lernen',
        },
      },
      cached_sentences: [
        {
          id: crypto.randomUUID(),
          cefr_level: 'A2',
          german_sentence: 'Ich lerne jeden Tag zwanzig Minuten Deutsch.',
          blank_target: 'lerne',
          english_translation: 'I learn German for twenty minutes every day.',
          is_stale: false,
        },
        {
          id: crypto.randomUUID(),
          cefr_level: 'A2',
          german_sentence: 'Wir haben gestern viele neue Wörter gelernt.',
          blank_target: 'gelernt',
          english_translation: 'We learned many new words yesterday.',
          is_stale: false,
        },
      ],
      needs_ai_enrichment: false,
      created_at: now,
      updated_at: now,
      is_deleted: false,
    },
    {
      id: crypto.randomUUID(),
      category: 'verb',
      german: 'aufstehen',
      english: ['to get up', 'to stand up'],
      progress: 0,
      status: 'learning',
      verb_data: {
        auxiliary: 'sein',
        partizip_ii: 'aufgestanden',
        praeteritum: 'stand auf',
        is_separable: true,
        conjugations: {
          ich: 'stehe auf',
          du: 'stehst auf',
          er_sie_es: 'steht auf',
          wir: 'stehen auf',
          ihr: 'steht auf',
          sie_Sie: 'stehen auf',
        },
      },
      cached_sentences: [
        {
          id: crypto.randomUUID(),
          cefr_level: 'A2',
          german_sentence: 'Heute bin ich schon um sechs Uhr aufgestanden.',
          blank_target: 'aufgestanden',
          english_translation: 'Today I already got up at six o’clock.',
          is_stale: false,
        },
      ],
      needs_ai_enrichment: false,
      created_at: now,
      updated_at: now,
      is_deleted: false,
    },
    {
      id: crypto.randomUUID(),
      category: 'noun',
      german: 'Buch',
      english: ['book'],
      progress: 0,
      status: 'learning',
      noun_data: {
        article: 'das',
        plural: 'die Bücher',
      },
      cached_sentences: [
        {
          id: crypto.randomUUID(),
          cefr_level: 'A2',
          german_sentence: 'Dieses Buch ist wirklich spannend.',
          blank_target: 'Buch',
          english_translation: 'This book is really exciting.',
          is_stale: false,
        },
      ],
      needs_ai_enrichment: false,
      created_at: now,
      updated_at: now,
      is_deleted: false,
    },
    {
      id: crypto.randomUUID(),
      category: 'noun',
      german: 'Entscheidung',
      english: ['decision', 'choice'],
      progress: 0,
      status: 'learning',
      noun_data: {
        article: 'die',
        plural: 'die Entscheidungen',
      },
      cached_sentences: [
        {
          id: crypto.randomUUID(),
          cefr_level: 'A2',
          german_sentence: 'Das war eine sehr gute Entscheidung.',
          blank_target: 'Entscheidung',
          english_translation: 'That was a very good decision.',
          is_stale: false,
        },
      ],
      needs_ai_enrichment: false,
      created_at: now,
      updated_at: now,
      is_deleted: false,
    },
    {
      id: crypto.randomUUID(),
      category: 'noun',
      german: 'Bahnhof',
      english: ['train station', 'railway station'],
      progress: 0,
      status: 'learning',
      noun_data: {
        article: 'der',
        plural: 'die Bahnhöfe',
      },
      cached_sentences: [
        {
          id: crypto.randomUUID(),
          cefr_level: 'A2',
          german_sentence: 'Der Zug fährt gleich vom Bahnhof ab.',
          blank_target: 'Bahnhof',
          english_translation: 'The train is departing from the train station shortly.',
          is_stale: false,
        },
      ],
      needs_ai_enrichment: false,
      created_at: now,
      updated_at: now,
      is_deleted: false,
    },
    {
      id: crypto.randomUUID(),
      category: 'adjective',
      german: 'zuverlässig',
      english: ['reliable', 'dependable'],
      progress: 0,
      status: 'learning',
      notes: 'Comparative: zuverlässiger · Superlative: am zuverlässigsten',
      cached_sentences: [
        {
          id: crypto.randomUUID(),
          cefr_level: 'A2',
          german_sentence: 'Meine Kollegin ist immer pünktlich und zuverlässig.',
          blank_target: 'zuverlässig',
          english_translation: 'My colleague is always punctual and reliable.',
          is_stale: false,
        },
      ],
      needs_ai_enrichment: false,
      created_at: now,
      updated_at: now,
      is_deleted: false,
    },
    {
      id: crypto.randomUUID(),
      category: 'other',
      german: 'trotzdem',
      english: ['nevertheless', 'anyway', 'even so'],
      progress: 0,
      status: 'learning',
      notes: 'Conjunctive adverb — triggers verb-second inversion (trotzdem gehe ich...)',
      cached_sentences: [
        {
          id: crypto.randomUUID(),
          cefr_level: 'A2',
          german_sentence: 'Es regnet stark, trotzdem gehen wir spazieren.',
          blank_target: 'trotzdem',
          english_translation: 'It is raining heavily; nevertheless we are going for a walk.',
          is_stale: false,
        },
      ],
      needs_ai_enrichment: false,
      created_at: now,
      updated_at: now,
      is_deleted: false,
    },
    {
      id: crypto.randomUUID(),
      category: 'verb',
      german: 'empfehlen',
      english: ['to recommend'],
      progress: 0,
      status: 'learning',
      verb_data: {
        auxiliary: 'haben',
        partizip_ii: 'empfohlen',
        praeteritum: 'empfahl',
        is_separable: false,
        conjugations: {
          ich: 'empfehle',
          du: 'empfiehlst',
          er_sie_es: 'empfiehlt',
          wir: 'empfehlen',
          ihr: 'empfehlt',
          sie_Sie: 'empfehlen',
        },
      },
      cached_sentences: [
        {
          id: crypto.randomUUID(),
          cefr_level: 'A2',
          german_sentence: 'Welches Gericht können Sie mir heute empfehlen?',
          blank_target: 'empfehlen',
          english_translation: 'Which dish can you recommend to me today?',
          is_stale: false,
        },
      ],
      needs_ai_enrichment: false,
      created_at: now,
      updated_at: now,
      is_deleted: false,
    },
  ];

  await db.words.bulkPut(starterWords);
  scheduleNativeBackupMirror();
  return starterWords.length;
}
