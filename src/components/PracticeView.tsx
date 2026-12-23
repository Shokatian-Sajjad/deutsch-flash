import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  FileText,
  Layers,
  ListChecks,
  Loader2,
  PenTool,
  RotateCw,
  Shuffle,
  Sparkles,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  CefrLevel,
  GradingOutcome,
  GradingResult,
  QuizMode,
  SentencePack,
  TestPackSize,
  TranslationDirection,
  Word,
} from '../types/models';
import {
  buildClozePrompt,
  formatWordGermanDisplay,
  gradeClozeAnswer,
  gradeOfflineTranslation,
} from '../utils/german';
import {
  buildStandardQuizQuestions,
  QuizQuestion,
  shuffleArray,
} from '../utils/quizBuilder';
import { gradeTranslationWithGroq } from '../services/groq';
import { GermanCharBar } from './GermanCharBar';
import {
  ArticleBadge,
  CategoryBadge,
  MasteryMeter,
  SpeakButton,
} from './WordBadges';
import { TenSentencePackSession } from './TenSentencePackSession';

interface PracticeViewProps {
  words: Word[];
  sentencePacks: SentencePack[];
  packSize: TestPackSize;
  cefrLevel: CefrLevel;
  groqModel: string;
  ttsRate: number;
  isOnline: boolean;
  hasGroqKey: boolean;
  isGeneratingPack: boolean;
  onApplyWordOutcome: (wordId: string, outcome: GradingOutcome) => Promise<Word | undefined>;
  onCompleteSentencePack: (packId: string, scorePercent: number) => Promise<void>;
  onGenerateNewSentencePack: () => Promise<SentencePack | null>;
}

interface SessionOutcomeLog {
  wordId: string;
  germanDisplay: string;
  outcome: GradingOutcome;
  graduatedToMastered: boolean;
}

export const PracticeView: React.FC<PracticeViewProps> = ({
  words,
  sentencePacks,
  packSize,
  cefrLevel,
  groqModel,
  ttsRate,
  isOnline,
  hasGroqKey,
  isGeneratingPack,
  onApplyWordOutcome,
  onCompleteSentencePack,
  onGenerateNewSentencePack,
}) => {
  const [directionPref, setDirectionPref] =
    useState<TranslationDirection>('random');
  const [activeMode, setActiveMode] = useState<QuizMode | null>(null);

  // Flip-Flashcard session state
  const [flipDeck, setFlipDeck] = useState<Word[]>([]);
  const [flipIdx, setFlipIdx] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);

  // Graded Quiz session state
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [qIdx, setQIdx] = useState(0);
  const [typedInput, setTypedInput] = useState('');
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [showClozeHint, setShowClozeHint] = useState(false);
  const [isAiGrading, setIsAiGrading] = useState(false);
  const [gradeResult, setGradeResult] = useState<GradingResult | null>(null);
  const [pendingOutcome, setPendingOutcome] = useState<GradingOutcome | null>(
    null
  );
  const [sessionLogs, setSessionLogs] = useState<SessionOutcomeLog[]>([]);
  const [sessionFinished, setSessionFinished] = useState(false);

  // Active 10-Sentence Pack
  const [activePack, setActivePack] = useState<SentencePack | null>(null);
  const [launcherError, setLauncherError] = useState<string | null>(null);

  const answerInputRef = useRef<HTMLInputElement | null>(null);

  const activeWords = useMemo(
    () => words.filter((w) => !w.is_deleted),
    [words]
  );
  const learningWords = useMemo(
    () => activeWords.filter((w) => w.status === 'learning'),
    [activeWords]
  );
  const clozeEligibleWords = useMemo(
    () => learningWords.filter((w) => w.cached_sentences.length > 0),
    [learningWords]
  );
  const unconsumedPacks = useMemo(
    () =>
      sentencePacks
        .filter((p) => !p.completed && !p.is_deleted)
        .sort((a, b) => Number(Boolean(a.is_stale)) - Number(Boolean(b.is_stale))),
    [sentencePacks]
  );

  const wordsById = useMemo(() => {
    const m = new Map<string, Word>();
    for (const w of activeWords) m.set(w.id, w);
    return m;
  }, [activeWords]);

  const currentQuestion = questions[qIdx];

  // Keyboard navigation for Flip Flashcards on macOS
  useEffect(() => {
    if (activeMode !== 'flip') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        setIsFlipped((v) => !v);
      } else if (e.code === 'ArrowRight') {
        setIsFlipped(false);
        setFlipIdx((i) => Math.min(flipDeck.length - 1, i + 1));
      } else if (e.code === 'ArrowLeft') {
        setIsFlipped(false);
        setFlipIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeMode, flipDeck.length]);

  const resetActiveSession = () => {
    setActiveMode(null);
    setQuestions([]);
    setQIdx(0);
    setTypedInput('');
    setSelectedChoice(null);
    setShowClozeHint(false);
    setGradeResult(null);
    setPendingOutcome(null);
    setSessionLogs([]);
    setSessionFinished(false);
    setActivePack(null);
    setLauncherError(null);
  };

  const startFlipMode = () => {
    const pool = learningWords.length > 0 ? learningWords : activeWords;
    if (pool.length === 0) {
      setLauncherError('Add some vocabulary words first to start studying!');
      return;
    }
    setLauncherError(null);
    setFlipDeck(shuffleArray(pool).slice(0, packSize));
    setFlipIdx(0);
    setIsFlipped(false);
    setActiveMode('flip');
  };

  const startQuizMode = (
    mode: Exclude<QuizMode, 'flip' | 'sentence_pack'>
  ) => {
    setLauncherError(null);
    if (learningWords.length === 0) {
      setLauncherError(
        'No words currently in Learning status (0–6). Add new words or reset a Mastered word to practice!'
      );
      return;
    }
    if (mode === 'cloze' && clozeEligibleWords.length === 0) {
      setLauncherError(
        'No Learning words have cached example sentences yet. Connect online with your Groq API key to auto-cache sentences!'
      );
      return;
    }

    const built = buildStandardQuizQuestions({
      mode,
      allWords: activeWords,
      packSize,
      directionPref,
      cefrLevel,
    });
    setQuestions(built);
    setQIdx(0);
    setTypedInput('');
    setSelectedChoice(null);
    setShowClozeHint(false);
    setGradeResult(null);
    setPendingOutcome(null);
    setSessionLogs([]);
    setSessionFinished(false);
    setActiveMode(mode);
  };

  const startSentencePackMode = async () => {
    setLauncherError(null);
    if (unconsumedPacks.length > 0) {
      setActivePack(unconsumedPacks[0]);
      setActiveMode('sentence_pack');
      return;
    }
    if (!isOnline || !hasGroqKey) {
      setLauncherError(
        'No cached 10-sentence packs available offline yet. Go online with your Groq API key to pre-generate offline packs.'
      );
      return;
    }
    if (activeWords.length === 0) {
      setLauncherError('Add at least a few words before generating a 10-sentence pack.');
      return;
    }
    const created = await onGenerateNewSentencePack();
    if (created) {
      setActivePack(created);
      setActiveMode('sentence_pack');
    } else {
      setLauncherError('Could not generate a 10-sentence pack. Check your Groq API key in Settings.');
    }
  };

  const handleFourChoicePick = (option: string) => {
    if (!currentQuestion || gradeResult) return;
    setSelectedChoice(option);
    const isRight = option === currentQuestion.correctOption;
    const outcome: GradingOutcome = isRight ? 'correct' : 'incorrect';
    setPendingOutcome(outcome);
    setGradeResult({
      outcome,
      expectedDisplay: currentQuestion.correctOption ?? '',
      feedback: isRight
        ? 'Richtig! (+1 mastery)'
        : `Incorrect — right answer: "${currentQuestion.correctOption}" (-1 mastery).`,
    });
  };

  const handleSubmitTypedQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentQuestion || gradeResult || isAiGrading) return;

    if (currentQuestion.questionType === 'cloze') {
      const target = currentQuestion.clozeSentence?.blank_target ?? currentQuestion.word.german;
      const isRight = gradeClozeAnswer(typedInput, target, true);
      const outcome: GradingOutcome = isRight ? 'correct' : 'incorrect';
      setPendingOutcome(outcome);
      setGradeResult({
        outcome,
        expectedDisplay: target,
        feedback: isRight
          ? `Richtig! "${target}" fits the sentence (+1 mastery).`
          : `Expected "${target}" in: "${currentQuestion.clozeSentence?.german_sentence}" (-1 mastery).`,
      });
      return;
    }

    // Write the Translation (FR-4.5)
    // First check instant exact local match to save API latency on obvious exact hits!
    const localGrade = gradeOfflineTranslation({
      word: currentQuestion.word,
      direction: currentQuestion.direction,
      userAnswer: typedInput,
      allowUmlautFallback: true,
    });

    if (
      localGrade.outcome === 'correct' ||
      localGrade.outcome === 'lenient_article_warning'
    ) {
      setPendingOutcome(localGrade.outcome);
      setGradeResult(localGrade);
      return;
    }

    // If online with Groq key, ask AI semantic grader (handles synonyms & grammar feedback)
    if (isOnline && hasGroqKey && typedInput.trim()) {
      setIsAiGrading(true);
      try {
        const aiRes = await gradeTranslationWithGroq({
          word: currentQuestion.word,
          direction: currentQuestion.direction,
          userAnswer: typedInput,
          model: groqModel,
        });
        setPendingOutcome(aiRes.outcome);
        setGradeResult(aiRes);
        return;
      } catch {
        // Fallback smoothly to offline local grade + override buttons
      } finally {
        setIsAiGrading(false);
      }
    }

    setPendingOutcome(localGrade.outcome);
    setGradeResult(localGrade);
  };

  const commitQuestionAndAdvance = async (
    overrideOutcome?: GradingOutcome
  ) => {
    if (!currentQuestion) return;
    const finalOutcome = overrideOutcome ?? pendingOutcome ?? 'incorrect';
    const updatedWord = await onApplyWordOutcome(
      currentQuestion.word.id,
      finalOutcome
    );

    setSessionLogs((prev) => [
      ...prev,
      {
        wordId: currentQuestion.word.id,
        germanDisplay: formatWordGermanDisplay(currentQuestion.word, true),
        outcome: finalOutcome,
        graduatedToMastered: updatedWord?.status === 'mastered',
      },
    ]);

    if (qIdx + 1 >= questions.length) {
      setSessionFinished(true);
      return;
    }

    setQIdx((i) => i + 1);
    setTypedInput('');
    setSelectedChoice(null);
    setShowClozeHint(false);
    setGradeResult(null);
    setPendingOutcome(null);
    requestAnimationFrame(() => answerInputRef.current?.focus());
  };

  // 1) Active 10-Sentence Pack Player
  if (activeMode === 'sentence_pack' && activePack) {
    return (
      <TenSentencePackSession
        pack={activePack}
        wordsById={wordsById}
        directionPref={directionPref}
        cefrLevel={cefrLevel}
        groqModel={groqModel}
        ttsRate={ttsRate}
        isOnline={isOnline}
        hasGroqKey={hasGroqKey}
        onApplyWordOutcome={async (wId, outcome) => {
          await onApplyWordOutcome(wId, outcome);
        }}
        onCompletePack={onCompleteSentencePack}
        onExit={resetActiveSession}
      />
    );
  }

  // 2) Active Classic Flip-Flashcard Mode
  if (activeMode === 'flip' && flipDeck.length > 0) {
    const cardWord = wordsById.get(flipDeck[flipIdx].id) ?? flipDeck[flipIdx];
    const fullGerman = formatWordGermanDisplay(cardWord, true);
    const frontShowsGerman =
      directionPref === 'de_to_en' ||
      (directionPref === 'random' && flipIdx % 2 === 0);

    return (
      <div className="max-w-2xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={resetActiveSession}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Practice Hub
          </button>
          <span className="text-xs font-semibold text-[var(--text-muted)]">
            Card {flipIdx + 1} of {flipDeck.length} · Ungraded Review (Space to flip)
          </span>
        </div>

        <div
          onClick={() => setIsFlipped((v) => !v)}
          className="perspective-1000 cursor-pointer select-none"
        >
          <div
            className={`relative min-h-[340px] w-full rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-8 shadow-lg flex flex-col justify-between transition-all duration-200 hover:border-[#FFB300]/55`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CategoryBadge category={cardWord.category} />
                <MasteryMeter
                  progress={cardWord.progress}
                  status={cardWord.status}
                  compact
                />
              </div>
              <SpeakButton text={fullGerman} rate={ttsRate} label="Speak" />
            </div>

            {!isFlipped ? (
              <div className="py-10 text-center space-y-3">
                <span className="text-xs font-bold uppercase tracking-widest text-[var(--text-muted)]">
                  {frontShowsGerman ? 'Deutsch' : 'English'}
                </span>
                <div className="flex items-center justify-center gap-3">
                  {frontShowsGerman &&
                    cardWord.category === 'noun' &&
                    cardWord.noun_data && (
                      <ArticleBadge
                        article={cardWord.noun_data.article}
                        size="md"
                      />
                    )}
                  <h2 className="text-3xl sm:text-4xl font-extrabold text-[var(--text-primary)]">
                    {frontShowsGerman
                      ? cardWord.german
                      : cardWord.english.join(' · ')}
                  </h2>
                </div>
                <p className="text-xs text-[var(--text-muted)] pt-4">
                  Click card or press <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)]">Space</kbd> to flip
                </p>
              </div>
            ) : (
              <div className="py-4 space-y-4">
                <div className="text-center space-y-1">
                  <div className="flex items-center justify-center gap-2.5">
                    {cardWord.category === 'noun' && cardWord.noun_data && (
                      <ArticleBadge
                        article={cardWord.noun_data.article}
                        size="md"
                      />
                    )}
                    <h3 className="text-2xl font-bold text-[var(--text-primary)]">
                      {cardWord.german}
                    </h3>
                  </div>
                  <p className="text-lg font-semibold text-[#FFB300]">
                    {cardWord.english.join(' · ')}
                  </p>
                </div>

                {cardWord.category === 'noun' && cardWord.noun_data && (
                  <p className="text-center text-sm text-[var(--text-secondary)]">
                    Plural: <strong>{cardWord.noun_data.plural}</strong>
                  </p>
                )}

                {cardWord.category === 'verb' && cardWord.verb_data && (
                  <div className="rounded-xl bg-[var(--bg-elevated)]/65 p-3 text-xs space-y-2">
                    <div className="flex justify-center gap-4 font-semibold">
                      <span>
                        Perfekt:{' '}
                        {cardWord.verb_data.auxiliary === 'sein'
                          ? 'ist'
                          : 'hat'}{' '}
                        {cardWord.verb_data.partizip_ii}
                      </span>
                      <span>Prät: {cardWord.verb_data.praeteritum}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 text-center">
                      <span>ich {cardWord.verb_data.conjugations.ich}</span>
                      <span>du {cardWord.verb_data.conjugations.du}</span>
                      <span>
                        er/sie {cardWord.verb_data.conjugations.er_sie_es}
                      </span>
                      <span>wir {cardWord.verb_data.conjugations.wir}</span>
                      <span>ihr {cardWord.verb_data.conjugations.ihr}</span>
                      <span>
                        sie/Sie {cardWord.verb_data.conjugations.sie_Sie}
                      </span>
                    </div>
                  </div>
                )}

                {cardWord.cached_sentences[0] && (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-center space-y-0.5">
                    <p className="text-sm font-medium">
                      “{cardWord.cached_sentences[0].german_sentence}”
                    </p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {cardWord.cached_sentences[0].english_translation}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>{isFlipped ? 'Answer & Grammar' : 'Prompt'}</span>
              <span className="inline-flex items-center gap-1">
                <RotateCw className="w-3.5 h-3.5" /> Flip
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={flipIdx === 0}
            onClick={() => {
              setIsFlipped(false);
              setFlipIdx((i) => Math.max(0, i - 1));
            }}
            className="px-4 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-sm font-semibold disabled:opacity-40 cursor-pointer"
          >
            ← Previous
          </button>
          <button
            type="button"
            onClick={() => setIsFlipped((v) => !v)}
            className="px-5 py-2.5 rounded-xl bg-[#FFB300] text-[#111827] text-sm font-bold cursor-pointer"
          >
            {isFlipped ? 'Show Prompt' : 'Flip Card'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (flipIdx + 1 >= flipDeck.length) {
                resetActiveSession();
              } else {
                setIsFlipped(false);
                setFlipIdx((i) => i + 1);
              }
            }}
            className="px-4 py-2.5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold cursor-pointer"
          >
            {flipIdx + 1 >= flipDeck.length ? 'Finish Review' : 'Next →'}
          </button>
        </div>
      </div>
    );
  }

  // 3) Graded Quiz Session Summary
  if (activeMode && sessionFinished) {
    const plusCount = sessionLogs.filter((l) => l.outcome === 'correct').length;
    const warnCount = sessionLogs.filter(
      (l) => l.outcome === 'lenient_article_warning'
    ).length;
    const wrongCount = sessionLogs.filter(
      (l) => l.outcome === 'incorrect'
    ).length;
    const graduated = sessionLogs.filter((l) => l.graduatedToMastered);

    return (
      <div className="max-w-2xl mx-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-16 h-16 rounded-2xl bg-[#10B981]/15 text-[#10B981] flex items-center justify-center mx-auto">
            <Trophy className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-bold">Session Complete!</h2>
          <p className="text-sm text-[var(--text-muted)]">
            {sessionLogs.length} unique words practiced
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl bg-[#10B981]/12 border border-[#10B981]/30 p-3">
            <div className="text-2xl font-extrabold text-[#10B981]">
              {plusCount}
            </div>
            <div className="text-xs text-[var(--text-muted)]">
              Correct (+1)
            </div>
          </div>
          <div className="rounded-xl bg-[#F59E0B]/12 border border-[#F59E0B]/30 p-3">
            <div className="text-2xl font-extrabold text-[#F59E0B]">
              {warnCount}
            </div>
            <div className="text-xs text-[var(--text-muted)]">
              Article Warning (0)
            </div>
          </div>
          <div className="rounded-xl bg-[#EF4444]/12 border border-[#EF4444]/30 p-3">
            <div className="text-2xl font-extrabold text-[#EF4444]">
              {wrongCount}
            </div>
            <div className="text-xs text-[var(--text-muted)]">
              Incorrect (-1)
            </div>
          </div>
        </div>

        {graduated.length > 0 && (
          <div className="rounded-xl border border-[#FFB300]/40 bg-[#FFB300]/10 p-4 space-y-1.5">
            <div className="text-xs font-bold uppercase tracking-wider text-[#FFB300]">
              🎉 Graduated to Mastered (7/7)!
            </div>
            <p className="text-sm font-medium">
              {graduated.map((g) => g.germanDisplay).join(' · ')}
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={resetActiveSession}
          className="w-full py-3 rounded-xl font-semibold bg-[#2563EB] text-white hover:bg-[#2563EB]/90 cursor-pointer"
        >
          Return to Practice Hub
        </button>
      </div>
    );
  }

  // 4) Active Graded Question (4-Choice / Cloze / Write / Mixed)
  if (activeMode && currentQuestion) {
    const qWord =
      wordsById.get(currentQuestion.word.id) ?? currentQuestion.word;
    const fullGerman = formatWordGermanDisplay(qWord, true);

    return (
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={resetActiveSession}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            End Quiz
          </button>
          <span className="text-xs font-semibold text-[var(--text-muted)]">
            Question {qIdx + 1} of {questions.length}
          </span>
        </div>

        {/* Progress Bar */}
        <div className="h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
          <div
            className="h-full bg-[#E32B30] transition-all duration-300"
            style={{ width: `${((qIdx + 1) / questions.length) * 100}%` }}
          />
        </div>

        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 space-y-6 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CategoryBadge category={qWord.category} />
              <MasteryMeter
                progress={qWord.progress}
                status={qWord.status}
                compact
              />
            </div>
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {currentQuestion.questionType === 'four_choice'
                ? '4-Choice'
                : currentQuestion.questionType === 'cloze'
                ? `Sentence Cloze (${
                    currentQuestion.clozeSentence?.cefr_level ?? cefrLevel
                  })`
                : 'Write Translation'}
            </span>
          </div>

          {/* Prompt Area */}
          {currentQuestion.questionType === 'cloze' &&
          currentQuestion.clozeSentence ? (
            <div className="space-y-3">
              <p className="text-xl font-bold leading-relaxed text-[var(--text-primary)]">
                {buildClozePrompt(
                  currentQuestion.clozeSentence.german_sentence,
                  currentQuestion.clozeSentence.blank_target
                )}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                <span>
                  Base word hint:{' '}
                  <strong className="text-[var(--text-secondary)]">
                    {qWord.english.join(', ')}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => setShowClozeHint((v) => !v)}
                  className="inline-flex items-center gap-1 text-[#2563EB] dark:text-[#60A5FA] font-semibold hover:underline cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {showClozeHint
                    ? 'Hide Sentence Translation'
                    : 'Show Sentence Translation'}
                </button>
              </div>
              {showClozeHint && (
                <p className="text-sm text-[#FFB300] italic">
                  “{currentQuestion.clozeSentence.english_translation}”
                </p>
              )}
            </div>
          ) : (
            <div className="py-3 space-y-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {currentQuestion.direction === 'de_to_en'
                  ? 'Translate German → English'
                  : qWord.category === 'noun'
                  ? 'Translate English → German (include der / die / das)'
                  : 'Translate English → German'}
              </span>
              <div className="flex items-center gap-3">
                <h2 className="text-2xl sm:text-3xl font-extrabold text-[var(--text-primary)]">
                  {currentQuestion.direction === 'de_to_en'
                    ? fullGerman
                    : qWord.english.join(' · ')}
                </h2>
                {currentQuestion.direction === 'de_to_en' && (
                  <SpeakButton text={fullGerman} rate={ttsRate} />
                )}
              </div>
            </div>
          )}

          {/* Answer Input Area */}
          {currentQuestion.questionType === 'four_choice' &&
          currentQuestion.options ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {currentQuestion.options.map((opt, idx) => {
                const isPicked = selectedChoice === opt;
                const isAnswer = opt === currentQuestion.correctOption;
                let btnStyle =
                  'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[#2563EB] text-[var(--text-primary)]';
                if (gradeResult) {
                  if (isAnswer) {
                    btnStyle =
                      'border-[#10B981] bg-[#10B981]/15 text-[#10B981] font-bold';
                  } else if (isPicked && !isAnswer) {
                    btnStyle =
                      'border-[#EF4444] bg-[#EF4444]/15 text-[#EF4444]';
                  } else {
                    btnStyle =
                      'border-[var(--border-subtle)] bg-[var(--bg-canvas)] opacity-55';
                  }
                }
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={Boolean(gradeResult)}
                    onClick={() => handleFourChoicePick(opt)}
                    className={`p-4 rounded-xl border text-left text-base font-medium transition cursor-pointer flex items-center gap-3 ${btnStyle}`}
                  >
                    <span className="w-6 h-6 rounded-md bg-[var(--bg-elevated)] text-xs font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <span>{opt}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <form onSubmit={handleSubmitTypedQuestion} className="space-y-3">
              <input
                ref={answerInputRef}
                type="text"
                autoFocus
                disabled={Boolean(gradeResult) || isAiGrading}
                value={typedInput}
                onChange={(e) => setTypedInput(e.target.value)}
                placeholder={
                  currentQuestion.questionType === 'cloze'
                    ? 'Type the missing German word...'
                    : currentQuestion.direction === 'en_to_de'
                    ? qWord.category === 'noun'
                      ? 'e.g. das Buch'
                      : 'Type German translation...'
                    : 'Type English translation...'
                }
                className="w-full px-4 py-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base font-medium text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
              />

              {(currentQuestion.questionType === 'cloze' ||
                currentQuestion.direction === 'en_to_de') &&
                !gradeResult && (
                  <GermanCharBar
                    inputRef={answerInputRef}
                    onInsert={(ch) => setTypedInput((p) => p + ch)}
                  />
                )}

              {!gradeResult && (
                <button
                  type="submit"
                  disabled={!typedInput.trim() || isAiGrading}
                  className="w-full py-3 rounded-xl font-semibold text-sm bg-[#E32B30] text-white hover:bg-[#E32B30]/90 disabled:opacity-45 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isAiGrading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Grading with Groq AI...</span>
                    </>
                  ) : (
                    <span>Check Answer</span>
                  )}
                </button>
              )}
            </form>
          )}

          {/* Feedback & Manual Override Banner */}
          {gradeResult && (
            <div
              className={`rounded-xl border p-4 space-y-3 ${
                (pendingOutcome ?? gradeResult.outcome) === 'correct'
                  ? 'border-[#10B981]/45 bg-[#10B981]/12'
                  : (pendingOutcome ?? gradeResult.outcome) ===
                    'lenient_article_warning'
                  ? 'border-[#F59E0B]/45 bg-[#F59E0B]/12'
                  : 'border-[#EF4444]/45 bg-[#EF4444]/12'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  {(pendingOutcome ?? gradeResult.outcome) === 'correct' ? (
                    <CheckCircle2 className="w-5 h-5 text-[#10B981] shrink-0 mt-0.5" />
                  ) : (pendingOutcome ?? gradeResult.outcome) ===
                    'lenient_article_warning' ? (
                    <AlertTriangle className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-5 h-5 text-[#EF4444] shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1">
                    <p className="text-sm font-bold">
                      {(pendingOutcome ?? gradeResult.outcome) === 'correct'
                        ? 'Correct! (+1 Mastery)'
                        : (pendingOutcome ?? gradeResult.outcome) ===
                          'lenient_article_warning'
                        ? 'Article Warning — Progress Unchanged (0)'
                        : 'Incorrect (-1 Mastery)'}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      {gradeResult.feedback}
                    </p>
                  </div>
                </div>
                <SpeakButton
                  text={
                    currentQuestion.clozeSentence
                      ? currentQuestion.clozeSentence.german_sentence
                      : fullGerman
                  }
                  rate={ttsRate}
                  label="Audio"
                />
              </div>

              {/* FR-4.5 Offline / Typed Manual Override Buttons */}
              {currentQuestion.questionType !== 'four_choice' && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]/60 text-xs">
                  <span className="text-[var(--text-muted)]">
                    Self-grade override:
                  </span>
                  <div className="flex items-center gap-2">
                    {pendingOutcome !== 'correct' && (
                      <button
                        type="button"
                        onClick={() => commitQuestionAndAdvance('correct')}
                        className="px-2.5 py-1 rounded-lg font-semibold bg-[#10B981]/20 text-[#10B981] hover:bg-[#10B981]/30 cursor-pointer"
                      >
                        Mark Correct (+1)
                      </button>
                    )}
                    {pendingOutcome !== 'incorrect' && (
                      <button
                        type="button"
                        onClick={() => commitQuestionAndAdvance('incorrect')}
                        className="px-2.5 py-1 rounded-lg font-semibold bg-[#EF4444]/20 text-[#EF4444] hover:bg-[#EF4444]/30 cursor-pointer"
                      >
                        Mark Wrong (-1)
                      </button>
                    )}
                  </div>
                </div>
              )}

              <button
                type="button"
                autoFocus
                onClick={() => commitQuestionAndAdvance()}
                className="w-full py-2.5 rounded-xl font-semibold text-sm bg-[#2563EB] text-white hover:bg-[#2563EB]/90 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>
                  {qIdx + 1 >= questions.length
                    ? 'View Quiz Results'
                    : 'Next Question'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 5) Practice Hub Launcher
  const effectivePackCount = Math.min(packSize, learningWords.length);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Practice & Quiz Engine
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            7-Times Mastery Rule · Active Pool:{' '}
            <strong className="text-[#FFB300]">
              {learningWords.length} Learning
            </strong>{' '}
            · Configured Pack Size: <strong>{packSize}</strong>
            {learningWords.length > 0 && learningWords.length < packSize
              ? ` (capped at ${effectivePackCount} unique words)`
              : ''}
          </p>
        </div>

        {/* Translation Direction Selector */}
        <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-1 text-xs font-semibold">
          {(
            [
              ['random', 'Random 50/50'],
              ['de_to_en', 'DE → EN'],
              ['en_to_de', 'EN → DE'],
            ] as const
          ).map(([dir, label]) => (
            <button
              key={dir}
              type="button"
              onClick={() => setDirectionPref(dir)}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                directionPref === dir
                  ? 'bg-[#E32B30] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {launcherError && (
        <div className="rounded-xl border border-[#F59E0B]/45 bg-[#F59E0B]/12 p-4 text-sm text-[#F59E0B] font-medium">
          {launcherError}
        </div>
      )}

      {/* Mode Selection Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* Mode 0: Flip Flashcards */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 flex flex-col justify-between gap-4 hover:border-[#FFB300]/55 transition">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#FFB300]/15 text-[#FFB300] flex items-center justify-center">
              <Layers className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold">Classic Flip-Flashcards</h3>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Ungraded rapid card review with German TTS pronunciation, verb conjugation grids, noun plurals, and example sentences.
            </p>
          </div>
          <button
            type="button"
            onClick={startFlipMode}
            className="w-full py-2.5 rounded-xl text-sm font-bold bg-[#FFB300] text-[#111827] hover:bg-[#FFB300]/90 cursor-pointer"
          >
            Start Flip Study
          </button>
        </div>

        {/* Mode 1: 4-Choice */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 flex flex-col justify-between gap-4 hover:border-[#2563EB]/55 transition">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#2563EB]/15 text-[#3B82F6] flex items-center justify-center">
              <ListChecks className="w-5 h-5" />
            </div>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">4-Choice Quiz</h3>
              <span className="text-[11px] font-semibold text-[#10B981]">
                100% Offline
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Fast recognition testing with smart same-category distractors and noun gender articles.
            </p>
          </div>
          <button
            type="button"
            onClick={() => startQuizMode('four_choice')}
            className="w-full py-2.5 rounded-xl text-sm font-semibold bg-[#2563EB] text-white hover:bg-[#2563EB]/90 cursor-pointer"
          >
            Launch 4-Choice ({effectivePackCount})
          </button>
        </div>

        {/* Mode 2: Typed Cloze */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 flex flex-col justify-between gap-4 hover:border-[#10B981]/55 transition">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#10B981]/15 text-[#10B981] flex items-center justify-center">
              <FileText className="w-5 h-5" />
            </div>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Sentence Filling (Cloze)</h3>
              <span className="text-[11px] font-semibold text-[#10B981]">
                {clozeEligibleWords.length} Ready
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Type the missing German word inside a cached {cefrLevel}-level sentence with optional English hint.
            </p>
          </div>
          <button
            type="button"
            onClick={() => startQuizMode('cloze')}
            className="w-full py-2.5 rounded-xl text-sm font-semibold bg-[#10B981] text-white hover:bg-[#10B981]/90 cursor-pointer"
          >
            Launch Cloze ({Math.min(packSize, clozeEligibleWords.length)})
          </button>
        </div>

        {/* Mode 3: Write Translation */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 flex flex-col justify-between gap-4 hover:border-[#E32B30]/55 transition">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#E32B30]/15 text-[#F87171] flex items-center justify-center">
              <PenTool className="w-5 h-5" />
            </div>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Write the Translation</h3>
              <span className="text-[11px] font-semibold text-[#FFB300]">
                {isOnline && hasGroqKey ? 'AI Graded' : 'Offline + Override'}
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Active recall typing with lenient noun-article warnings (0 delta), Groq synonym awareness, and manual override.
            </p>
          </div>
          <button
            type="button"
            onClick={() => startQuizMode('write')}
            className="w-full py-2.5 rounded-xl text-sm font-semibold bg-[#E32B30] text-white hover:bg-[#E32B30]/90 cursor-pointer"
          >
            Launch Write Quiz ({effectivePackCount})
          </button>
        </div>

        {/* Mixed Mode */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 flex flex-col justify-between gap-4 hover:border-[#2563EB]/55 transition">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#64748B]/20 text-[var(--text-primary)] flex items-center justify-center">
              <Shuffle className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold">Mixed Quiz Session</h3>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Dynamically blends 4-Choice, Typed Cloze, and Write Translation across {effectivePackCount} words in one session.
            </p>
          </div>
          <button
            type="button"
            onClick={() => startQuizMode('mixed')}
            className="w-full py-2.5 rounded-xl text-sm font-semibold border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[#2563EB] hover:text-white hover:border-[#2563EB] transition cursor-pointer"
          >
            Launch Mixed Quiz ({effectivePackCount})
          </button>
        </div>

        {/* Mode 4: 10-Sentence Translation Packs */}
        <div className="rounded-2xl border border-[#FFB300]/35 bg-[var(--bg-card)] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#FFB300]/15 text-[#FFB300] flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">10-Sentence Pack</h3>
              <span className="text-[11px] font-semibold text-[#10B981]">
                {unconsumedPacks.length} Cached Offline
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              Translate 10 complete {cefrLevel} sentences built around your vocabulary. Pre-cached automatically for offline practice!
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={isGeneratingPack}
              onClick={startSentencePackMode}
              className="flex-1 py-2.5 rounded-xl text-sm font-bold bg-[#FFB300] text-[#111827] hover:bg-[#FFB300]/90 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isGeneratingPack && (
                <Loader2 className="w-4 h-4 animate-spin" />
              )}
              <span>
                {unconsumedPacks.length > 0
                  ? 'Start 10-Pack'
                  : 'Generate & Start'}
              </span>
            </button>
            {isOnline && hasGroqKey && (
              <button
                type="button"
                disabled={isGeneratingPack || activeWords.length === 0}
                onClick={onGenerateNewSentencePack}
                title="Pre-generate an extra 10-sentence offline pack now"
                className="px-3 py-2.5 rounded-xl text-xs font-semibold border border-[#FFB300]/45 text-[#FFB300] hover:bg-[#FFB300]/15 disabled:opacity-40 cursor-pointer"
              >
                +1 Pack
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
