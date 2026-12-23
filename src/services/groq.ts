import { z } from 'zod';
import {
  CachedSentence,
  CefrLevel,
  GradingResult,
  NounDataSchema,
  SentencePackItem,
  VerbDataSchema,
  Word,
  WordCategorySchema,
} from '../types/models';
import { getDeviceSecret } from './platform';
import {
  capitalizeGermanNoun,
  formatWordGermanDisplay,
  splitLeadingArticle,
} from '../utils/german';

export const GROQ_API_KEY_SECRET = 'groq_api_key';

export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';

export const GROQ_MODELS = [
  {
    id: 'openai/gpt-oss-120b',
    label: 'OpenAI GPT OSS 120B (Recommended — Best German Grammar)',
  },
  {
    id: 'openai/gpt-oss-20b',
    label: 'OpenAI GPT OSS 20B (Fast & High Free Quota)',
  },
  {
    id: 'llama-3.3-70b-versatile',
    label: 'Llama 3.3 70B Versatile (If enabled on your account)',
  },
  {
    id: 'llama-3.1-8b-instant',
    label: 'Llama 3.1 8B Instant (If enabled on your account)',
  },
] as const;

const NON_CHAT_MODEL_REGEX =
  /whisper|tts|orpheus|playai|guard|distil-whisper|embedding|moderation|vision-preview/i;

export async function fetchAvailableGroqModels(
  overrideKey?: string
): Promise<string[]> {
  const apiKey = (overrideKey ?? (await getGroqApiKey()))?.trim();
  if (!apiKey) return [];

  const res = await fetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) return [];
  const data = await res.json();
  const list: Array<{ id?: string; active?: boolean }> = Array.isArray(
    data?.data
  )
    ? data.data
    : [];

  return list
    .filter(
      (m) =>
        typeof m.id === 'string' &&
        m.active !== false &&
        !NON_CHAT_MODEL_REGEX.test(m.id)
    )
    .map((m) => m.id as string)
    .sort((a, b) => a.localeCompare(b));
}

function pickBestAvailableChatModel(available: string[]): string | null {
  if (available.length === 0) return null;
  const preferredOrder = [
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'llama-3.3-70b-versatile',
    'qwen/qwen3-32b',
    'meta-llama/llama-4-maverick',
    'meta-llama/llama-4-scout',
    'llama-3.1-8b-instant',
  ];
  for (const pref of preferredOrder) {
    const match = available.find((m) => m === pref || m.startsWith(pref));
    if (match) return match;
  }
  return available[0];
}

export async function getGroqApiKey(): Promise<string | null> {
  const key = await getDeviceSecret(GROQ_API_KEY_SECRET);
  return key?.trim() || null;
}

interface GroqChatOptions {
  systemPrompt: string;
  userPrompt: string;
  model: string;
  temperature?: number;
  maxRetries?: number;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callGroqJson<T>(
  options: GroqChatOptions,
  schema: z.ZodType<T>
): Promise<T> {
  const apiKey = await getGroqApiKey();
  if (!apiKey) {
    throw new Error(
      'Groq API key is not configured. Open Settings to paste your free Groq API key.'
    );
  }

  const maxRetries = options.maxRetries ?? 3;
  let activeModel = options.model || DEFAULT_GROQ_MODEL;
  let triedModelFallback = false;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(
        'https://api.groq.com/openai/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: activeModel,
            temperature: options.temperature ?? 0.2,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: options.systemPrompt },
              { role: 'user', content: options.userPrompt },
            ],
          }),
        }
      );

      if (response.status === 404 && !triedModelFallback) {
        triedModelFallback = true;
        const available = await fetchAvailableGroqModels(apiKey);
        const fallbackModel = pickBestAvailableChatModel(
          available.filter((m) => m !== activeModel)
        );
        if (fallbackModel) {
          activeModel = fallbackModel;
          // Persist the working model automatically so future calls succeed immediately
          try {
            const { updateSettings } = await import('../db/database');
            await updateSettings({ groq_model: fallbackModel });
          } catch {
            // Ignore settings persistence error during fallback
          }
          continue;
        }
      }

      if (response.status === 429 || response.status >= 500) {
        const retryAfterHeader = response.headers.get('retry-after');
        const waitMs = retryAfterHeader
          ? Math.min(15000, Number(retryAfterHeader) * 1000)
          : 1500 * Math.pow(2, attempt);
        if (attempt < maxRetries) {
          await sleep(waitMs);
          continue;
        }
      }

      if (!response.ok) {
        const errBody = await response.text();
        throw new Error(
          `Groq API error (${response.status}): ${errBody.slice(0, 220)}`
        );
      }

      const payload = await response.json();
      const rawContent = payload?.choices?.[0]?.message?.content;
      if (typeof rawContent !== 'string') {
        throw new Error('Groq returned an empty message.');
      }

      const parsedJson = JSON.parse(rawContent);
      const validated = schema.safeParse(parsedJson);
      if (!validated.success) {
        throw new Error(
          `AI JSON validation mismatch: ${validated.error.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; ')}`
        );
      }

      return validated.data;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries && /fetch|network|timeout|JSON/i.test(lastError.message)) {
        await sleep(1200 * Math.pow(2, attempt));
        continue;
      }
      break;
    }
  }

  throw lastError ?? new Error('Groq request failed');
}

const AutoFillResponseSchema = z.object({
  category: WordCategorySchema,
  german: z.string().min(1),
  english: z.array(z.string().min(1)).min(1),
  verb_data: VerbDataSchema.nullable().optional(),
  noun_data: NounDataSchema.nullable().optional(),
  notes: z.string().nullable().optional(),
  sentences: z
    .array(
      z.object({
        german_sentence: z.string().min(1),
        blank_target: z.string().min(1),
        english_translation: z.string().min(1),
      })
    )
    .optional()
    .default([]),
});

export interface AutoFillDraft {
  category: Word['category'];
  german: string;
  english: string[];
  verb_data?: Word['verb_data'];
  noun_data?: Word['noun_data'];
  notes?: string;
  cached_sentences: CachedSentence[];
}

export async function autoFillWordWithGroq(params: {
  inputTerm: string;
  cefrLevel: CefrLevel;
  model: string;
}): Promise<AutoFillDraft> {
  const systemPrompt = `You are an expert German-English lexicographer. Given a German or English word/phrase, return a strict JSON object with accurate standard German orthography.
Rules:
1. "category": one of "verb", "noun", "adjective", "other".
2. "german":
   - If "noun": Singular capitalized German noun WITHOUT leading article (e.g., "Buch", NOT "das Buch").
   - If "verb": Standard German infinitive (e.g., "lernen", "aufstehen", "sich erinnern").
   - Otherwise: Base canonical German form.
3. "english": Array of 1 to 3 concise natural English translations (for verbs include "to ...", e.g. ["to learn", "to study"]).
4. "verb_data": Required ONLY if category is "verb" (null otherwise):
   {
     "auxiliary": "haben" | "sein",
     "partizip_ii": "gelernt" (just Partizip II without hat/ist),
     "praeteritum": "lernte" (3rd person singular Präteritum, e.g. "stand auf"),
     "is_separable": boolean,
     "conjugations": {
       "ich": "stehe auf",
       "du": "stehst auf",
       "er_sie_es": "steht auf",
       "wir": "stehen auf",
       "ihr": "steht auf",
       "sie_Sie": "stehen auf"
     }
   }
5. "noun_data": Required ONLY if category is "noun" (null otherwise):
   {
     "article": "der" | "die" | "das",
     "plural": "die Bücher" (include "die " before plural, or "(singular only)" if uncountable),
     "is_singular_only": boolean
   }
6. "notes": Optional helpful grammar note (e.g. comparative/superlative for adjectives, or preposition + case governance).
7. "sentences": Array of 3 varied example sentences calibrated to CEFR level ${params.cefrLevel}:
   [{ "german_sentence": "Complete German sentence containing the word", "blank_target": "Exact single word/form from german_sentence to blank out", "english_translation": "Natural English translation" }]`;

  const result = await callGroqJson(
    {
      systemPrompt,
      userPrompt: `Input term: "${params.inputTerm.trim()}"\nTarget CEFR level: ${params.cefrLevel}`,
      model: params.model,
      temperature: 0.15,
    },
    AutoFillResponseSchema
  );

  const cleanGerman =
    result.category === 'noun'
      ? capitalizeGermanNoun(splitLeadingArticle(result.german).stem)
      : result.german.trim();

  const cached_sentences: CachedSentence[] = (result.sentences ?? []).map((s) => ({
    id: crypto.randomUUID(),
    cefr_level: params.cefrLevel,
    german_sentence: s.german_sentence.trim(),
    blank_target: s.blank_target.trim(),
    english_translation: s.english_translation.trim(),
    is_stale: false,
  }));

  return {
    category: result.category,
    german: cleanGerman,
    english: result.english.map((e) => e.trim()).filter(Boolean),
    verb_data:
      result.category === 'verb' && result.verb_data
        ? result.verb_data
        : undefined,
    noun_data:
      result.category === 'noun' && result.noun_data
        ? result.noun_data
        : undefined,
    notes: result.notes?.trim() || undefined,
    cached_sentences,
  };
}

const AiTranslationGradeSchema = z.object({
  outcome: z.enum(['correct', 'lenient_article_warning', 'incorrect']),
  feedback: z.string().min(1),
  corrected_answer: z.string().optional(),
});

export async function gradeTranslationWithGroq(params: {
  word: Word;
  direction: 'de_to_en' | 'en_to_de';
  userAnswer: string;
  model: string;
}): Promise<GradingResult> {
  const { word, direction, userAnswer, model } = params;
  const expectedGerman = formatWordGermanDisplay(word, true);
  const expectedEnglish = word.english.join(', ');

  const systemPrompt = `You are a fair, supportive German language teacher grading a vocabulary translation quiz.
Return strict JSON:
{
  "outcome": "correct" | "lenient_article_warning" | "incorrect",
  "feedback": "Concise 1-2 sentence explanation",
  "corrected_answer": "Canonical answer"
}

CRITICAL GRADING RULES:
- Accept valid synonyms, natural phrasing, optional "to " on English verbs, optional "the/a" on English nouns, and minor punctuation differences as "correct".
- LENIENT NOUN ARTICLE RULE (when translating English -> German for a German NOUN):
  * If the user wrote the right German noun (correct spelling or valid German noun synonym) AND the right article (der/die/das), return "correct".
  * If the user wrote the right German noun BUT omitted the article OR used the wrong article (e.g. wrote "der Buch" or "Buch" instead of "das Buch"), you MUST return "lenient_article_warning" and explain the right grammatical gender/article!
  * If the noun itself is wrong or misspelled beyond recognition, return "incorrect".`;

  const userPrompt = `Direction: ${
    direction === 'en_to_de' ? 'English -> German' : 'German -> English'
  }
Word Category: ${word.category}
Canonical German: ${expectedGerman}
Accepted English meanings: ${expectedEnglish}
Student's typed answer: "${userAnswer.trim()}"`;

  const graded = await callGroqJson(
    {
      systemPrompt,
      userPrompt,
      model,
      temperature: 0.1,
    },
    AiTranslationGradeSchema
  );

  return {
    outcome: graded.outcome,
    expectedDisplay:
      direction === 'en_to_de' ? expectedGerman : expectedEnglish,
    feedback: graded.feedback,
    correctedAnswer: graded.corrected_answer,
  };
}

const BatchSentencesResponseSchema = z.object({
  items: z.array(
    z.object({
      word_id: z.string(),
      sentences: z.array(
        z.object({
          german_sentence: z.string().min(1),
          blank_target: z.string().min(1),
          english_translation: z.string().min(1),
        })
      ),
    })
  ),
});

export async function generateBatchClozeSentencesWithGroq(params: {
  words: Word[];
  cefrLevel: CefrLevel;
  model: string;
}): Promise<Map<string, CachedSentence[]>> {
  if (params.words.length === 0) return new Map();

  const wordSummaries = params.words.map((w) => ({
    word_id: w.id,
    category: w.category,
    german: formatWordGermanDisplay(w, true),
    english: w.english.join(', '),
  }));

  const systemPrompt = `Generate 3 varied, natural German cloze practice sentences per word at CEFR level ${params.cefrLevel}.
Return strict JSON:
{
  "items": [
    {
      "word_id": "exact word_id from input",
      "sentences": [
        {
          "german_sentence": "Full natural German sentence containing the target word (conjugated or inflected appropriately)",
          "blank_target": "Exact single word token as it appears inside german_sentence to be blanked out",
          "english_translation": "Natural English translation of the sentence"
        }
      ]
    }
  ]
}`;

  const res = await callGroqJson(
    {
      systemPrompt,
      userPrompt: JSON.stringify(wordSummaries),
      model: params.model,
      temperature: 0.35,
    },
    BatchSentencesResponseSchema
  );

  const map = new Map<string, CachedSentence[]>();
  for (const item of res.items) {
    const list: CachedSentence[] = item.sentences.map((s) => ({
      id: crypto.randomUUID(),
      cefr_level: params.cefrLevel,
      german_sentence: s.german_sentence.trim(),
      blank_target: s.blank_target.trim(),
      english_translation: s.english_translation.trim(),
      is_stale: false,
    }));
    if (list.length > 0) {
      map.set(item.word_id, list);
    }
  }
  return map;
}

const TenSentencePackResponseSchema = z.object({
  sentences: z
    .array(
      z.object({
        german: z.string().min(1),
        english: z.string().min(1),
        target_word_id: z.string().min(1),
        target_word_german: z.string().optional(),
      })
    )
    .min(5)
    .max(12),
});

export async function generateTenSentencePackWithGroq(params: {
  candidateWords: Word[];
  cefrLevel: CefrLevel;
  model: string;
}): Promise<SentencePackItem[]> {
  // Sample up to 10 active words (cycling if pool < 10)
  const shuffled = [...params.candidateWords].sort(() => Math.random() - 0.5);
  const picked: Word[] = [];
  for (let i = 0; i < 10; i++) {
    picked.push(shuffled[i % shuffled.length]);
  }

  const promptItems = picked.map((w, idx) => ({
    slot: idx + 1,
    target_word_id: w.id,
    german_word: formatWordGermanDisplay(w, true),
    english_meaning: w.english.join(', '),
  }));

  const systemPrompt = `Create an engaging 10-sentence German-English translation practice pack calibrated strictly to CEFR level ${params.cefrLevel}.
For each of the 10 input slots, write ONE complete, natural German sentence incorporating that slot's vocabulary word, along with an accurate English reference translation.
Return strict JSON:
{
  "sentences": [
    {
      "german": "Complete German sentence",
      "english": "Natural English translation",
      "target_word_id": "exact target_word_id from slot",
      "target_word_german": "the target vocabulary word"
    }
  ]
}
Ensure there are exactly 10 sentences.`;

  const res = await callGroqJson(
    {
      systemPrompt,
      userPrompt: JSON.stringify(promptItems),
      model: params.model,
      temperature: 0.45,
    },
    TenSentencePackResponseSchema
  );

  return res.sentences.slice(0, 10).map((s, i) => ({
    german: s.german.trim(),
    english: s.english.trim(),
    target_word_id: s.target_word_id || picked[i]?.id || '',
    target_word_german:
      s.target_word_german || formatWordGermanDisplay(picked[i], true),
  }));
}

const FullSentenceGradeSchema = z.object({
  is_correct: z.boolean(),
  score: z.number().min(0).max(100),
  target_word_recalled: z.boolean(),
  corrected_sentence: z.string().min(1),
  feedback: z.string().min(1),
});

export interface FullSentenceGrade {
  isCorrect: boolean;
  score: number;
  targetWordRecalled: boolean;
  correctedSentence: string;
  feedback: string;
}

export async function gradeFullSentenceWithGroq(params: {
  sourceSentence: string;
  referenceTranslation: string;
  targetWordDisplay: string;
  direction: 'de_to_en' | 'en_to_de';
  userTranslation: string;
  cefrLevel: CefrLevel;
  model: string;
}): Promise<FullSentenceGrade> {
  const systemPrompt = `You are grading a complete sentence translation (${
    params.direction === 'de_to_en' ? 'German -> English' : 'English -> German'
  }) for a ${params.cefrLevel} learner.
Return strict JSON:
{
  "is_correct": boolean (true if meaning and core grammar are accurate; accept natural synonyms and word order variations),
  "score": integer 0 to 100,
  "target_word_recalled": boolean (true if the learner successfully translated/used the embedded target vocabulary word "${params.targetWordDisplay}" or a valid synonym),
  "corrected_sentence": "Ideal natural translation",
  "feedback": "Concise, helpful grammar and vocabulary feedback (point out case, article, word-order, or conjugation improvements if any)"
}`;

  const userPrompt = `Source sentence: "${params.sourceSentence}"
Reference translation: "${params.referenceTranslation}"
Target vocabulary word: "${params.targetWordDisplay}"
Learner's translation: "${params.userTranslation.trim()}"`;

  const res = await callGroqJson(
    {
      systemPrompt,
      userPrompt,
      model: params.model,
      temperature: 0.15,
    },
    FullSentenceGradeSchema
  );

  return {
    isCorrect: res.is_correct,
    score: Math.round(res.score),
    targetWordRecalled: res.target_word_recalled,
    correctedSentence: res.corrected_sentence,
    feedback: res.feedback,
  };
}
