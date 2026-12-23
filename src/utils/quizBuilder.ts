import {
  CachedSentence,
  CefrLevel,
  QuizMode,
  TestPackSize,
  TranslationDirection,
  Word,
} from '../types/models';
import { formatWordGermanDisplay } from './german';

export type ConcreteQuestionType = 'four_choice' | 'cloze' | 'write';

export interface QuizQuestion {
  id: string;
  word: Word;
  questionType: ConcreteQuestionType;
  direction: 'de_to_en' | 'en_to_de';
  options?: string[];
  correctOption?: string;
  clozeSentence?: CachedSentence;
}

const FALLBACK_GERMAN_DISTRACTORS = [
  'der Tisch',
  'die Zeitung',
  'das Fenster',
  'arbeiten',
  'verstehen',
  'wichtig',
  'vielleicht',
];

const FALLBACK_ENGLISH_DISTRACTORS = [
  'table',
  'newspaper',
  'window',
  'to work',
  'to understand',
  'important',
  'perhaps',
];

export function shuffleArray<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function pickBestCachedSentence(
  word: Word,
  cefrLevel: CefrLevel
): CachedSentence | undefined {
  if (!word.cached_sentences.length) return undefined;
  const exactFresh = word.cached_sentences.filter(
    (s) => s.cefr_level === cefrLevel && !s.is_stale
  );
  if (exactFresh.length > 0) {
    return exactFresh[Math.floor(Math.random() * exactFresh.length)];
  }
  const anyLevel = word.cached_sentences;
  return anyLevel[Math.floor(Math.random() * anyLevel.length)];
}

export function buildFourChoiceOptions(params: {
  targetWord: Word;
  allWords: Word[];
  direction: 'de_to_en' | 'en_to_de';
}): { options: string[]; correctOption: string } {
  const { targetWord, allWords, direction } = params;

  const formatOption = (w: Word): string =>
    direction === 'en_to_de'
      ? formatWordGermanDisplay(w, true)
      : w.english.slice(0, 2).join(', ');

  const correctOption = formatOption(targetWord);
  const activeOtherWords = allWords.filter(
    (w) => !w.is_deleted && w.id !== targetWord.id
  );

  // FR-4.2 Distractor rule: same category learning -> same category mastered -> other categories
  const sameCatLearning = shuffleArray(
    activeOtherWords.filter(
      (w) => w.category === targetWord.category && w.status === 'learning'
    )
  );
  const sameCatMastered = shuffleArray(
    activeOtherWords.filter(
      (w) => w.category === targetWord.category && w.status === 'mastered'
    )
  );
  const otherCats = shuffleArray(
    activeOtherWords.filter((w) => w.category !== targetWord.category)
  );

  const orderedPool = [...sameCatLearning, ...sameCatMastered, ...otherCats];
  const distractors: string[] = [];
  const usedNormalized = new Set<string>([correctOption.toLowerCase()]);

  // For EN -> DE nouns, occasionally include a gender-article distractor if pool is tiny
  for (const candidate of orderedPool) {
    if (distractors.length >= 3) break;
    const text = formatOption(candidate);
    const key = text.toLowerCase();
    if (!usedNormalized.has(key)) {
      usedNormalized.add(key);
      distractors.push(text);
    }
  }

  // Fallback if user has fewer than 4 words in total database
  const fallbacks =
    direction === 'en_to_de'
      ? FALLBACK_GERMAN_DISTRACTORS
      : FALLBACK_ENGLISH_DISTRACTORS;
  for (const fb of shuffleArray(fallbacks)) {
    if (distractors.length >= 3) break;
    if (!usedNormalized.has(fb.toLowerCase())) {
      usedNormalized.add(fb.toLowerCase());
      distractors.push(fb);
    }
  }

  const options = shuffleArray([correctOption, ...distractors.slice(0, 3)]);
  return { options, correctOption };
}

export function buildStandardQuizQuestions(params: {
  mode: Exclude<QuizMode, 'flip' | 'sentence_pack'>;
  allWords: Word[];
  packSize: TestPackSize;
  directionPref: TranslationDirection;
  cefrLevel: CefrLevel;
}): QuizQuestion[] {
  const { mode, allWords, packSize, directionPref, cefrLevel } = params;

  let learningPool = allWords.filter(
    (w) => !w.is_deleted && w.status === 'learning'
  );

  if (mode === 'cloze') {
    learningPool = learningPool.filter((w) => w.cached_sentences.length > 0);
  }

  // FR-4.2 Small-pool rule: cap at unique available learning words (no forced repetition)
  const selectedWords = shuffleArray(learningPool).slice(0, packSize);

  return selectedWords.map((word, index) => {
    const direction: 'de_to_en' | 'en_to_de' =
      directionPref === 'random'
        ? Math.random() < 0.5
          ? 'de_to_en'
          : 'en_to_de'
        : directionPref;

    let questionType: ConcreteQuestionType;
    if (mode === 'mixed') {
      const hasCloze = word.cached_sentences.length > 0;
      const cycle: ConcreteQuestionType[] = hasCloze
        ? ['four_choice', 'cloze', 'write']
        : ['four_choice', 'write'];
      questionType = cycle[index % cycle.length];
    } else {
      questionType = mode;
    }

    if (questionType === 'cloze') {
      const clozeSentence = pickBestCachedSentence(word, cefrLevel);
      if (clozeSentence) {
        return {
          id: `${word.id}-${index}`,
          word,
          questionType: 'cloze',
          direction: 'en_to_de',
          clozeSentence,
        };
      }
      questionType = 'write';
    }

    if (questionType === 'four_choice') {
      const { options, correctOption } = buildFourChoiceOptions({
        targetWord: word,
        allWords,
        direction,
      });
      return {
        id: `${word.id}-${index}`,
        word,
        questionType: 'four_choice',
        direction,
        options,
        correctOption,
      };
    }

    return {
      id: `${word.id}-${index}`,
      word,
      questionType: 'write',
      direction,
    };
  });
}
