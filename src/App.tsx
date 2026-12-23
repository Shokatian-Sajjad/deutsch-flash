import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookOpen,
  Cloud,
  CloudOff,
  GraduationCap,
  Loader2,
  Moon,
  Plus,
  RefreshCw,
  Settings as SettingsIcon,
  Sparkles,
  Sun,
  Upload,
} from 'lucide-react';
import {
  createDefaultSettings,
  db,
  getSettings,
  getSyncMeta,
  initializePersistence,
  saveWord,
  seedStarterVocabulary,
  softDeleteWord,
  updateSettings,
} from './db/database';
import {
  AppSettings,
  GradingOutcome,
  SentencePack,
  SyncMeta,
  Word,
} from './types/models';
import {
  applyMasteryOutcome,
  resetWordMastery,
} from './utils/german';
import { getGroqApiKey } from './services/groq';
import {
  BackgroundJobStatus,
  createSingleTenSentencePackNow,
  refreshWordSentencesNow,
  runBackgroundAiMaintenance,
} from './services/packBuilder';
import {
  completePendingWebOAuthRedirect,
  isGoogleSignedIn,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  syncWithGoogleDriveNow,
} from './services/syncEngine';
import { isTauriDesktop } from './services/platform';
import { VocabularyView } from './components/VocabularyView';
import { PracticeView } from './components/PracticeView';
import { SettingsView } from './components/SettingsView';
import { WordFormModal } from './components/WordFormModal';
import { WordDetailModal } from './components/WordDetailModal';
import { ImportExportModal } from './components/ImportExportModal';

type NavTab = 'vocabulary' | 'practice' | 'settings';

export const App: React.FC = () => {
  const [navTab, setNavTab] = useState<NavTab>('vocabulary');
  const [settings, setSettings] = useState<AppSettings>(createDefaultSettings);
  const [syncMeta, setSyncMetaState] = useState<SyncMeta>({
    last_synced_at: null,
    status: 'idle',
  });
  const [isGoogleConnected, setIsGoogleConnected] = useState(false);
  const [hasGroqKey, setHasGroqKey] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [bgStatus, setBgStatus] = useState<BackgroundJobStatus>({
    running: false,
    label: null,
  });
  const [isGeneratingSinglePack, setIsGeneratingSinglePack] = useState(false);

  // Modals
  const [showAddEditModal, setShowAddEditModal] = useState(false);
  const [editingWord, setEditingWord] = useState<Word | null>(null);
  const [inspectingWordId, setInspectingWordId] = useState<string | null>(null);
  const [showImportExport, setShowImportExport] = useState(false);
  const [showIosInstallTip, setShowIosInstallTip] = useState<boolean>(() => {
    if (typeof window === 'undefined' || isTauriDesktop()) return false;
    const ua = window.navigator.userAgent || '';
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    const isStandalone =
      ('standalone' in window.navigator &&
        Boolean((window.navigator as { standalone?: boolean }).standalone)) ||
      window.matchMedia?.('(display-mode: standalone)').matches;
    return isIos && !isStandalone;
  });

  const logoSrc = `${import.meta.env.BASE_URL}logo.png`;

  // Live reactive IndexedDB queries
  const words = useLiveQuery(() => db.words.toArray(), [], [] as Word[]);
  const sentencePacks = useLiveQuery(
    () => db.sentence_packs.toArray(),
    [],
    [] as SentencePack[]
  );

  const inspectingWord = useMemo(
    () => words.find((w) => w.id === inspectingWordId && !w.is_deleted) ?? null,
    [words, inspectingWordId]
  );

  // Apply Dark / Light / System theme to <html>
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const prefersDark =
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldBeDark =
        settings.theme === 'dark' ||
        (settings.theme === 'system' && prefersDark);
      root.classList.toggle('dark', shouldBeDark);
    };
    apply();

    if (settings.theme === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [settings.theme]);

  const triggerBackgroundJobs = useCallback(async () => {
    await runBackgroundAiMaintenance((st) => setBgStatus(st));
  }, []);

  // Network online/offline listeners
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      syncWithGoogleDriveNow().then(setSyncMetaState);
      triggerBackgroundJobs();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSyncMetaState((prev) => ({ ...prev, status: 'offline' }));
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [triggerBackgroundJobs]);

  // Initial startup bootstrap (OAuth redirect completion + FR-6.2 silent sync + FR-5 background pack cache)
  useEffect(() => {
    (async () => {
      await initializePersistence();
      const completedRedirectMeta = await completePendingWebOAuthRedirect();
      const [loadedSettings, loadedSync, gk, gSigned] = await Promise.all([
        getSettings(),
        getSyncMeta(),
        getGroqApiKey(),
        isGoogleSignedIn(),
      ]);
      setSettings(loadedSettings);
      setSyncMetaState(completedRedirectMeta ?? loadedSync);
      setHasGroqKey(Boolean(gk));
      setIsGoogleConnected(gSigned);
      if (completedRedirectMeta) {
        setNavTab('settings');
      }

      if (navigator.onLine) {
        if (gSigned) {
          const synced = await syncWithGoogleDriveNow();
          setSyncMetaState(synced);
          setSettings(await getSettings());
        }
        if (gk) {
          triggerBackgroundJobs();
        }
      }
    })();
  }, [triggerBackgroundJobs]);

  const scheduleAutoCloudSync = useCallback(() => {
    if (!isOnline || !isGoogleConnected) return;
    window.setTimeout(async () => {
      const meta = await syncWithGoogleDriveNow();
      setSyncMetaState(meta);
    }, 1500);
  }, [isOnline, isGoogleConnected]);

  const handleUpdateSettings = async (
    patch: Partial<Omit<AppSettings, 'updated_at'>>
  ) => {
    const next = await updateSettings(patch);
    setSettings(next);
    scheduleAutoCloudSync();
    if (patch.cefr_level && isOnline && hasGroqKey) {
      triggerBackgroundJobs();
    }
  };

  const handleSaveWord = async (wordRecord: Word) => {
    await saveWord(wordRecord);
    scheduleAutoCloudSync();
    if (isOnline && hasGroqKey) {
      triggerBackgroundJobs();
    }
  };

  const handleApplyWordOutcome = async (
    wordId: string,
    outcome: GradingOutcome
  ): Promise<Word | undefined> => {
    const existing = await db.words.get(wordId);
    if (!existing) return undefined;
    const updated = applyMasteryOutcome(existing, outcome);
    await saveWord(updated);
    scheduleAutoCloudSync();
    return updated;
  };

  const handleResetWordMastery = async (word: Word) => {
    const reset = resetWordMastery(word);
    await saveWord(reset);
    scheduleAutoCloudSync();
  };

  const handleCompleteSentencePack = async (
    packId: string,
    scorePercent: number
  ) => {
    const existing = await db.sentence_packs.get(packId);
    if (!existing) return;
    await db.sentence_packs.put({
      ...existing,
      completed: true,
      score: scorePercent,
      updated_at: new Date().toISOString(),
    });
    scheduleAutoCloudSync();
    if (isOnline && hasGroqKey) {
      triggerBackgroundJobs();
    }
  };

  const handleGenerateNewPackNow = async (): Promise<SentencePack | null> => {
    setIsGeneratingSinglePack(true);
    try {
      return await createSingleTenSentencePackNow();
    } finally {
      setIsGeneratingSinglePack(false);
    }
  };

  const handleSyncNow = async () => {
    const signed = await isGoogleSignedIn();
    setIsGoogleConnected(signed);
    const meta = await syncWithGoogleDriveNow();
    setSyncMetaState(meta);
    setSettings(await getSettings());
    if (isOnline && hasGroqKey) {
      triggerBackgroundJobs();
    }
  };

  const activeWords = useMemo(
    () => words.filter((w) => !w.is_deleted),
    [words]
  );
  const learningCount = useMemo(
    () => activeWords.filter((w) => w.status === 'learning').length,
    [activeWords]
  );
  const queuedEnrichmentCount = useMemo(
    () => activeWords.filter((w) => w.needs_ai_enrichment).length,
    [activeWords]
  );
  const unconsumedPackCount = useMemo(
    () => sentencePacks.filter((p) => !p.completed && !p.is_deleted).length,
    [sentencePacks]
  );

  return (
    <div className="min-h-dvh flex flex-col md:flex-row bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Left Sidebar (Deutsch Navy #121A2E) */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:justify-between bg-[#121A2E] text-white border-r border-slate-800/80 p-5 shrink-0 select-none">
        <div className="space-y-6">
          {/* Brand Logo Header */}
          <div className="flex items-center gap-3">
            <img
              src={logoSrc}
              alt="Deutsch Flash Logo"
              className="w-11 h-11 rounded-xl shadow-md object-contain"
            />
            <div>
              <div className="font-extrabold text-base tracking-tight leading-tight">
                Deutsch Flash
              </div>
              <div className="text-[11px] text-slate-400 font-medium">
                German ↔ English · {settings.cefr_level}
              </div>
            </div>
          </div>

          {/* Primary Quick Action */}
          <button
            type="button"
            onClick={() => {
              setEditingWord(null);
              setShowAddEditModal(true);
            }}
            className="w-full py-2.5 px-4 rounded-xl bg-[#FFB300] text-[#111827] font-bold text-sm hover:bg-[#FFB300]/90 transition inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>New Word</span>
          </button>

          {/* Navigation */}
          <nav className="space-y-1.5">
            <button
              type="button"
              onClick={() => setNavTab('vocabulary')}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
                navTab === 'vocabulary'
                  ? 'bg-[#E32B30] text-white shadow-xs'
                  : 'text-slate-300 hover:bg-white/8 hover:text-white'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <BookOpen className="w-4 h-4" />
                Vocabulary
              </span>
              <span className="text-xs px-2 py-0.5 rounded-full bg-black/25">
                {activeWords.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setNavTab('practice')}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
                navTab === 'practice'
                  ? 'bg-[#E32B30] text-white shadow-xs'
                  : 'text-slate-300 hover:bg-white/8 hover:text-white'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <GraduationCap className="w-4 h-4" />
                Practice & Quiz
              </span>
              {learningCount > 0 && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-[#FFB300]/20 text-[#FFB300]">
                  {learningCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setNavTab('settings')}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
                navTab === 'settings'
                  ? 'bg-[#E32B30] text-white shadow-xs'
                  : 'text-slate-300 hover:bg-white/8 hover:text-white'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <SettingsIcon className="w-4 h-4" />
                Settings & Sync
              </span>
            </button>
          </nav>
        </div>

        {/* Bottom Status Cards */}
        <div className="space-y-3 pt-4 border-t border-slate-800">
          {bgStatus.running && (
            <div className="rounded-xl bg-[#FFB300]/12 border border-[#FFB300]/30 p-2.5 flex items-center gap-2 text-[11px] text-[#FFB300]">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="truncate">{bgStatus.label ?? 'AI syncing...'}</span>
            </div>
          )}

          {/* Connectivity & Sync Bar */}
          <div className="rounded-xl bg-white/5 border border-slate-800 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                {isOnline ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                    <span className="text-slate-200">Online</span>
                  </>
                ) : (
                  <>
                    <CloudOff className="w-3.5 h-3.5 text-[#F59E0B]" />
                    <span className="text-[#F59E0B]">Offline Mode</span>
                  </>
                )}
              </span>

              {isGoogleConnected ? (
                <button
                  type="button"
                  disabled={!isOnline || syncMeta.status === 'syncing'}
                  onClick={handleSyncNow}
                  title="Sync with Google Drive now"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#60A5FA] hover:underline disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${
                      syncMeta.status === 'syncing' ? 'animate-spin' : ''
                    }`}
                  />
                  {syncMeta.status === 'syncing' ? 'Syncing' : 'Sync'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setNavTab('settings')}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
                >
                  <Cloud className="w-3 h-3" />
                  Drive
                </button>
              )}
            </div>

            {syncMeta.status === 'error' && (
              <button
                type="button"
                onClick={() => setNavTab('settings')}
                className="text-[10px] text-[#EF4444] font-semibold text-left truncate block w-full hover:underline cursor-pointer"
                title={syncMeta.error_message}
              >
                ⚠ Sync error — view in Settings
              </button>
            )}
            {syncMeta.status !== 'error' && syncMeta.last_synced_at && (
              <div className="text-[10px] text-slate-400 truncate">
                Synced {new Date(syncMeta.last_synced_at).toLocaleTimeString()}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setShowImportExport(true)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Import / Export
            </button>

            <button
              type="button"
              onClick={() =>
                handleUpdateSettings({
                  theme: settings.theme === 'dark' ? 'light' : 'dark',
                })
              }
              title="Toggle Dark / Light theme"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              {settings.theme === 'light' ? (
                <Moon className="w-4 h-4" />
              ) : (
                <Sun className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile / iOS Top Header (Dynamic Island safe-area aware) */}
      <header
        className="md:hidden flex items-center justify-between px-4 pb-3 bg-[#121A2E] text-white border-b border-slate-800 sticky top-0 z-30 select-none"
        style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
      >
        <div className="flex items-center gap-2.5">
          <img
            src={logoSrc}
            alt="DF"
            className="w-8 h-8 rounded-lg object-contain"
          />
          <span className="font-bold text-base">Deutsch Flash</span>
          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-white/10">
            {settings.cefr_level}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {bgStatus.running && (
            <Sparkles className="w-4 h-4 text-[#FFB300] animate-pulse" />
          )}
          {isGoogleConnected && (
            <button
              type="button"
              disabled={!isOnline || syncMeta.status === 'syncing'}
              onClick={handleSyncNow}
              title="Sync with Google Drive"
              className="p-2 rounded-lg bg-white/8 text-[#60A5FA] disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 ${
                  syncMeta.status === 'syncing' ? 'animate-spin' : ''
                }`}
              />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setEditingWord(null);
              setShowAddEditModal(true);
            }}
            className="px-3 py-1.5 rounded-lg bg-[#FFB300] text-[#111827] text-xs font-bold cursor-pointer"
          >
            + Add
          </button>
        </div>
      </header>

      {/* iOS Safari Browser Install Reminder Banner */}
      {showIosInstallTip && (
        <div className="md:hidden bg-[#FFB300]/15 border-b border-[#FFB300]/35 px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
          <span className="text-[var(--text-primary)] leading-snug">
            <strong>Install on iPhone:</strong> Tap Safari <strong>Share (↑) → Add to Home Screen</strong> first, then enter your API keys inside the Home Screen app.
          </span>
          <button
            type="button"
            onClick={() => setShowIosInstallTip(false)}
            className="px-2 py-1 rounded bg-[var(--bg-elevated)] font-semibold shrink-0"
          >
            Got it
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto p-5 sm:p-8 pb-24 md:pb-8">
        <div className="max-w-5xl mx-auto">
          {navTab === 'vocabulary' && (
            <VocabularyView
              words={words}
              cefrLevel={settings.cefr_level}
              ttsRate={settings.tts_rate}
              isOnline={isOnline}
              hasGroqKey={hasGroqKey}
              isBatchEnriching={bgStatus.running}
              onAddWord={() => {
                setEditingWord(null);
                setShowAddEditModal(true);
              }}
              onSelectWord={(w) => setInspectingWordId(w.id)}
              onSeedStarter={async () => {
                await seedStarterVocabulary();
                if (isOnline && hasGroqKey) triggerBackgroundJobs();
              }}
              onOpenImport={() => setShowImportExport(true)}
              onRunBatchEnrichment={triggerBackgroundJobs}
            />
          )}

          {navTab === 'practice' && (
            <PracticeView
              words={words}
              sentencePacks={sentencePacks}
              packSize={settings.test_pack_size}
              cefrLevel={settings.cefr_level}
              groqModel={settings.groq_model}
              ttsRate={settings.tts_rate}
              isOnline={isOnline}
              hasGroqKey={hasGroqKey}
              isGeneratingPack={isGeneratingSinglePack}
              onApplyWordOutcome={handleApplyWordOutcome}
              onCompleteSentencePack={handleCompleteSentencePack}
              onGenerateNewSentencePack={handleGenerateNewPackNow}
            />
          )}

          {navTab === 'settings' && (
            <SettingsView
              settings={settings}
              syncMeta={syncMeta}
              isGoogleConnected={isGoogleConnected}
              isOnline={isOnline}
              unconsumedPackCount={unconsumedPackCount}
              queuedEnrichmentCount={queuedEnrichmentCount}
              onUpdateSettings={handleUpdateSettings}
              onGroqKeyUpdated={(has) => {
                setHasGroqKey(has);
                if (has && isOnline) triggerBackgroundJobs();
              }}
              onSignInGoogle={async () => {
                const meta = await signInWithGoogleDrive();
                setSyncMetaState(meta);
                const nowConnected = await isGoogleSignedIn();
                setIsGoogleConnected(nowConnected);
                if (nowConnected) {
                  const synced = await syncWithGoogleDriveNow();
                  setSyncMetaState(synced);
                  setSettings(await getSettings());
                }
              }}
              onSignOutGoogle={async () => {
                const meta = await signOutGoogleDrive();
                setIsGoogleConnected(false);
                setSyncMetaState(meta);
              }}
              onSyncNow={handleSyncNow}
              onPairingSuccess={async () => {
                setIsGoogleConnected(await isGoogleSignedIn());
                setSyncMetaState(await getSyncMeta());
                setSettings(await getSettings());
                const gk = await getGroqApiKey();
                setHasGroqKey(Boolean(gk));
                if (isOnline && gk) triggerBackgroundJobs();
              }}
              onOpenImportExport={() => setShowImportExport(true)}
              onTriggerBackgroundAiNow={triggerBackgroundJobs}
            />
          )}
        </div>
      </main>

      {/* Mobile / Portrait Bottom Navigation Bar */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#121A2E] text-white border-t border-slate-800 grid grid-cols-3 py-2 px-4"
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
      >
        {(
          [
            ['vocabulary', 'Words', BookOpen],
            ['practice', 'Practice', GraduationCap],
            ['settings', 'Settings', SettingsIcon],
          ] as Array<[NavTab, string, typeof BookOpen]>
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setNavTab(id)}
            className={`flex flex-col items-center gap-0.5 py-1 text-xs font-semibold cursor-pointer ${
              navTab === id ? 'text-[#FFB300]' : 'text-slate-400'
            }`}
          >
            <Icon className="w-5 h-5" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Add / Edit Modal */}
      {showAddEditModal && (
        <WordFormModal
          initialWord={editingWord}
          existingWords={activeWords}
          cefrLevel={settings.cefr_level}
          groqModel={settings.groq_model}
          isOnline={isOnline}
          hasGroqKey={hasGroqKey}
          onSave={handleSaveWord}
          onSwitchToEditExisting={(existing) => setEditingWord(existing)}
          onClose={() => {
            setShowAddEditModal(false);
            setEditingWord(null);
          }}
        />
      )}

      {/* Word Detail Inspector Modal */}
      {inspectingWord && (
        <WordDetailModal
          word={inspectingWord}
          cefrLevel={settings.cefr_level}
          ttsRate={settings.tts_rate}
          isOnline={isOnline}
          hasGroqKey={hasGroqKey}
          onEdit={(w) => {
            setInspectingWordId(null);
            setEditingWord(w);
            setShowAddEditModal(true);
          }}
          onDelete={async (w) => {
            await softDeleteWord(w.id);
            scheduleAutoCloudSync();
          }}
          onResetMastery={handleResetWordMastery}
          onRefreshSentences={async (w) => {
            await refreshWordSentencesNow(w);
          }}
          onClose={() => setInspectingWordId(null)}
        />
      )}

      {/* Import / Export Modal */}
      {showImportExport && (
        <ImportExportModal
          existingWords={activeWords}
          onCompletedImport={() => {
            if (isOnline && hasGroqKey) triggerBackgroundJobs();
          }}
          onClose={() => setShowImportExport(false)}
        />
      )}
    </div>
  );
};
export default App;
