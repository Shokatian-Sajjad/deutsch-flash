import { z } from 'zod';

export const WordCategorySchema = z.enum(['verb', 'noun', 'adjective', 'other']);
export type WordCategory = z.infer<typeof WordCategorySchema>;

export const CefrLevelSchema = z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
export type CefrLevel = z.infer<typeof CefrLevelSchema>;

export const TestPackSizeSchema = z.union([
  z.literal(30),
  z.literal(50),
  z.literal(80),
]);
export type TestPackSize = z.infer<typeof TestPackSizeSchema>;

export const ThemePreferenceSchema = z.enum(['dark', 'light', 'system']);
export type ThemePreference = z.infer<typeof ThemePreferenceSchema>;

export const NounArticleSchema = z.enum(['der', 'die', 'das']);
export type NounArticle = z.infer<typeof NounArticleSchema>;

export const VerbAuxiliarySchema = z.enum(['haben', 'sein']);
export type VerbAuxiliary = z.infer<typeof VerbAuxiliarySchema>;

export const MasteryStatusSchema = z.enum(['learning', 'mastered']);
export type MasteryStatus = z.infer<typeof MasteryStatusSchema>;

export const VerbConjugationsSchema = z.object({
  ich: z.string(),
  du: z.string(),
  er_sie_es: z.string(),
  wir: z.string(),
  ihr: z.string(),
  sie_Sie: z.string(),
});
export type VerbConjugations = z.infer<typeof VerbConjugationsSchema>;

export const VerbDataSchema = z.object({
  auxiliary: VerbAuxiliarySchema,
  partizip_ii: z.string(),
  praeteritum: z.string(),
  is_separable: z.boolean(),
  conjugations: VerbConjugationsSchema,
});
export type VerbData = z.infer<typeof VerbDataSchema>;

export const NounDataSchema = z.object({
  article: NounArticleSchema,
  plural: z.string(),
  is_singular_only: z.boolean().optional(),
});
export type NounData = z.infer<typeof NounDataSchema>;

export const CachedSentenceSchema = z.object({
  id: z.string(),
  cefr_level: CefrLevelSchema,
  german_sentence: z.string(),
  blank_target: z.string(),
  english_translation: z.string(),
  is_stale: z.boolean().default(false),
});
export type CachedSentence = z.infer<typeof CachedSentenceSchema>;

export const WordSchema = z.object({
  id: z.string(),
  category: WordCategorySchema,
  german: z.string().min(1),
  english: z.array(z.string().min(1)).min(1),
  progress: z.number().int().min(0).max(7),
  status: MasteryStatusSchema,
  verb_data: VerbDataSchema.optional(),
  noun_data: NounDataSchema.optional(),
  notes: z.string().optional(),
  cached_sentences: z.array(CachedSentenceSchema).default([]),
  needs_ai_enrichment: z.boolean().default(false),
  created_at: z.string(),
  updated_at: z.string(),
  is_deleted: z.boolean().default(false),
});
export type Word = z.infer<typeof WordSchema>;

export const SentencePackItemSchema = z.object({
  german: z.string().min(1),
  english: z.string().min(1),
  target_word_id: z.string(),
  target_word_german: z.string().optional(),
});
export type SentencePackItem = z.infer<typeof SentencePackItemSchema>;

export const SentencePackSchema = z.object({
  id: z.string(),
  cefr_level: CefrLevelSchema,
  target_word_ids: z.array(z.string()),
  items: z.array(SentencePackItemSchema).min(1).max(15),
  completed: z.boolean().default(false),
  is_stale: z.boolean().default(false),
  score: z.number().optional(),
  created_at: z.string(),
  updated_at: z.string(),
  is_deleted: z.boolean().optional().default(false),
});
export type SentencePack = z.infer<typeof SentencePackSchema>;

export const AppSettingsSchema = z.object({
  cefr_level: CefrLevelSchema.default('A2'),
  test_pack_size: TestPackSizeSchema.default(30),
  theme: ThemePreferenceSchema.default('dark'),
  groq_model: z.string().default('openai/gpt-oss-120b'),
  tts_rate: z.number().min(0.5).max(1.5).default(0.95),
  updated_at: z.string(),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const SyncEnvelopeSchema = z.object({
  schema_version: z.number().int().default(1),
  last_synced_at: z.string(),
  settings: AppSettingsSchema,
  words: z.array(WordSchema),
  sentence_packs: z.array(SentencePackSchema),
});
export type SyncEnvelope = z.infer<typeof SyncEnvelopeSchema>;

export type SyncStatus = 'idle' | 'synced' | 'syncing' | 'offline' | 'error';

export interface SyncMeta {
  last_synced_at: string | null;
  status: SyncStatus;
  error_message?: string;
  drive_file_id?: string;
  connected_email?: string;
  cloud_word_count?: number;
}

export type QuizMode =
  | 'flip'
  | 'four_choice'
  | 'cloze'
  | 'write'
  | 'mixed'
  | 'sentence_pack';

export type TranslationDirection = 'de_to_en' | 'en_to_de' | 'random';

export type GradingOutcome = 'correct' | 'lenient_article_warning' | 'incorrect';

export interface GradingResult {
  outcome: GradingOutcome;
  expectedDisplay: string;
  feedback: string;
  correctedAnswer?: string;
}
