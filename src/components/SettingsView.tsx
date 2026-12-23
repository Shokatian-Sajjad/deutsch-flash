import React, { useEffect, useState } from 'react';
import {
  Copy,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Moon,
  RefreshCw,
  Sparkles,
  Sun,
  Monitor,
  Volume2,
} from 'lucide-react';
import {
  AppSettings,
  CefrLevel,
  SyncMeta,
  TestPackSize,
  ThemePreference,
} from '../types/models';
import {
  fetchAvailableGroqModels,
  GROQ_API_KEY_SECRET,
  GROQ_MODELS,
} from '../services/groq';
import {
  exchangeManualOAuthCode,
  exportDevicePairingCode,
  getWebOAuthOrigin,
  getWebOAuthRedirectUri,
  GOOGLE_CLIENT_ID_SECRET,
  GOOGLE_CLIENT_SECRET_KEY,
  importDevicePairingCode,
} from '../services/syncEngine';
import {
  getDeviceSecret,
  isTauriDesktop,
  openExternalUrl,
  setDeviceSecret,
} from '../services/platform';
import { speakGerman } from '../services/tts';

interface SettingsViewProps {
  settings: AppSettings;
  syncMeta: SyncMeta;
  isGoogleConnected: boolean;
  isOnline: boolean;
  unconsumedPackCount: number;
  queuedEnrichmentCount: number;
  onUpdateSettings: (patch: Partial<Omit<AppSettings, 'updated_at'>>) => Promise<void>;
  onGroqKeyUpdated: (hasKey: boolean) => void;
  onSignInGoogle: () => Promise<void>;
  onSignOutGoogle: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onPairingSuccess: () => Promise<void>;
  onOpenImportExport: () => void;
  onTriggerBackgroundAiNow: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  syncMeta,
  isGoogleConnected,
  isOnline,
  unconsumedPackCount,
  queuedEnrichmentCount,
  onUpdateSettings,
  onGroqKeyUpdated,
  onSignInGoogle,
  onSignOutGoogle,
  onSyncNow,
  onPairingSuccess,
  onOpenImportExport,
  onTriggerBackgroundAiNow,
}) => {
  const [groqKey, setGroqKey] = useState('');
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [groqSavedToast, setGroqSavedToast] = useState(false);
  const [liveGroqModels, setLiveGroqModels] = useState<string[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);

  const [googleClientId, setGoogleClientId] = useState('');
  const [googleClientSecret, setGoogleClientSecret] = useState('');
  const [googleCredSaved, setGoogleCredSaved] = useState(false);
  const [showOAuthGuide, setShowOAuthGuide] = useState(false);
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [showManualCodeBox, setShowManualCodeBox] = useState(false);
  const [pairingInput, setPairingInput] = useState('');
  const [pairingToast, setPairingToast] = useState<string | null>(null);
  const [isPairing, setIsPairing] = useState(false);

  useEffect(() => {
    (async () => {
      const [gk, cid, csec] = await Promise.all([
        getDeviceSecret(GROQ_API_KEY_SECRET),
        getDeviceSecret(GOOGLE_CLIENT_ID_SECRET),
        getDeviceSecret(GOOGLE_CLIENT_SECRET_KEY),
      ]);
      if (gk) {
        setGroqKey(gk);
        fetchAvailableGroqModels(gk).then((models) => {
          if (models.length > 0) setLiveGroqModels(models);
        });
      }
      if (cid) setGoogleClientId(cid);
      if (csec) setGoogleClientSecret(csec);
    })();
  }, []);

  const handleRefreshGroqModels = async (keyOverride?: string) => {
    setIsLoadingModels(true);
    try {
      const models = await fetchAvailableGroqModels(keyOverride ?? groqKey);
      if (models.length > 0) {
        setLiveGroqModels(models);
        if (!models.includes(settings.groq_model)) {
          const preferred =
            models.find((m) => m === 'openai/gpt-oss-120b') ??
            models.find((m) => m === 'openai/gpt-oss-20b') ??
            models[0];
          await onUpdateSettings({ groq_model: preferred });
        }
      }
    } finally {
      setIsLoadingModels(false);
    }
  };

  const handleSaveGroqKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = groqKey.trim();
    await setDeviceSecret(GROQ_API_KEY_SECRET, cleaned);
    onGroqKeyUpdated(Boolean(cleaned));
    setGroqSavedToast(true);
    setTimeout(() => setGroqSavedToast(false), 2500);
    if (cleaned) {
      handleRefreshGroqModels(cleaned);
    }
  };

  const handleSaveGoogleCreds = async () => {
    await Promise.all([
      setDeviceSecret(GOOGLE_CLIENT_ID_SECRET, googleClientId.trim()),
      setDeviceSecret(GOOGLE_CLIENT_SECRET_KEY, googleClientSecret.trim()),
    ]);
    setGoogleCredSaved(true);
    setTimeout(() => setGoogleCredSaved(false), 2500);
  };

  const handleGoogleSignInClick = async () => {
    setAuthError(null);
    await handleSaveGoogleCreds();
    setIsConnectingGoogle(true);
    try {
      await onSignInGoogle();
    } catch (e) {
      setAuthError(
        e instanceof Error ? e.message : 'Google Drive sign-in failed.'
      );
    } finally {
      setIsConnectingGoogle(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Settings, AI & Google Drive Sync
        </h1>
        <p className="text-sm text-[var(--text-muted)]">
          Zero-cost (\$0) local-first configuration ·{' '}
          {isTauriDesktop() ? 'macOS Native Desktop App' : 'Web / PWA Mode'}
        </p>
      </div>

      {/* 1. Learning, Theme & Audio Preferences (FR-7.1) */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 space-y-5">
        <h2 className="text-base font-bold">Learning & Appearance</h2>

        {/* CEFR Level */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              German CEFR Level (Sentence & Pack Difficulty)
            </label>
            <span className="text-xs text-[var(--text-muted)]">
              Switching marks cached sentences for background refresh
            </span>
          </div>
          <div className="grid grid-cols-6 gap-2">
            {(['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as CefrLevel[]).map(
              (lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => onUpdateSettings({ cefr_level: lvl })}
                  className={`py-2.5 rounded-xl font-bold text-sm border transition cursor-pointer ${
                    settings.cefr_level === lvl
                      ? 'bg-[#E32B30] text-white border-[#E32B30]'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {lvl}
                </button>
              )
            )}
          </div>
        </div>

        {/* Standard Test Pack Size */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Standard Quiz Pack Size
            </label>
            <div className="grid grid-cols-3 gap-2">
              {([30, 50, 80] as TestPackSize[]).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => onUpdateSettings({ test_pack_size: sz })}
                  className={`py-2 rounded-xl font-bold text-sm border transition cursor-pointer ${
                    settings.test_pack_size === sz
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                  }`}
                >
                  {sz} Words
                </button>
              ))}
            </div>
          </div>

          {/* Theme Switcher */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Color Theme
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['dark', 'Dark', Moon],
                  ['light', 'Light', Sun],
                  ['system', 'System', Monitor],
                ] as Array<[ThemePreference, string, typeof Moon]>
              ).map(([val, label, Icon]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => onUpdateSettings({ theme: val })}
                  className={`py-2 px-2.5 rounded-xl font-semibold text-xs border inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    settings.theme === val
                      ? 'bg-[#FFB300] text-[#111827] border-[#FFB300]'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Offline German TTS Speed */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[var(--border-subtle)]">
          <div className="space-y-0.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Offline German Pronunciation Speed ({settings.tts_rate.toFixed(2)}x)
            </div>
            <input
              type="range"
              min="0.65"
              max="1.25"
              step="0.05"
              value={settings.tts_rate}
              onChange={(e) =>
                onUpdateSettings({ tts_rate: Number(e.target.value) })
              }
              className="w-52 accent-[#2563EB]"
            />
          </div>
          <button
            type="button"
            onClick={() =>
              speakGerman(
                'Willkommen bei Deutsch Flash! Viel Erfolg beim Lernen.',
                settings.tts_rate
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#2563EB]/15 text-[#3B82F6] border border-[#2563EB]/30 hover:bg-[#2563EB]/25 cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            Test German Voice
          </button>
        </div>
      </section>

      {/* 2. Groq AI Credentials & Offline Pack Builder (FR-5, Section 5.3) */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#FFB300]" />
              Groq AI Engine (Free Tier)
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Stored strictly on this device only (excluded from Google Drive sync for security).
            </p>
          </div>
          <button
            type="button"
            onClick={() => openExternalUrl('https://console.groq.com/keys')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#FFB300] hover:underline cursor-pointer shrink-0"
          >
            <span>Get Free Groq Key</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        <form onSubmit={handleSaveGroqKey} className="space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <input
                type={showGroqKey ? 'text' : 'password'}
                value={groqKey}
                onChange={(e) => setGroqKey(e.target.value)}
                placeholder="gsk_..."
                className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm font-mono"
              />
              <button
                type="button"
                onClick={() => setShowGroqKey((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {showGroqKey ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
            <button
              type="submit"
              className="px-4 py-2.5 rounded-xl text-sm font-bold bg-[#FFB300] text-[#111827] hover:bg-[#FFB300]/90 cursor-pointer"
            >
              Save Key
            </button>
          </div>

          {groqSavedToast && (
            <p className="text-xs text-[#10B981] font-semibold">
              ✓ Groq API key saved securely to local device storage.
            </p>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-[var(--text-muted)]">
                Groq Model{' '}
                {liveGroqModels.length > 0
                  ? `(${liveGroqModels.length} active on your account)`
                  : ''}
              </label>
              <button
                type="button"
                disabled={isLoadingModels || !groqKey.trim() || !isOnline}
                onClick={() => handleRefreshGroqModels()}
                className="text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline disabled:opacity-40 cursor-pointer"
              >
                {isLoadingModels ? 'Loading...' : 'Refresh Account Models'}
              </button>
            </div>
            <select
              value={settings.groq_model}
              onChange={(e) => onUpdateSettings({ groq_model: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm"
            >
              {liveGroqModels.length > 0
                ? liveGroqModels.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))
                : GROQ_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
              {liveGroqModels.length > 0 &&
                !liveGroqModels.includes(settings.groq_model) && (
                  <option value={settings.groq_model}>
                    {settings.groq_model} (not active)
                  </option>
                )}
            </select>
          </div>
        </form>

        <div className="rounded-xl bg-[var(--bg-elevated)]/55 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="text-[var(--text-secondary)]">
            Offline buffer: <strong>{unconsumedPackCount}</strong> ready 10-sentence pack(s) ·{' '}
            <strong>{queuedEnrichmentCount}</strong> word(s) queued for enrichment
          </div>
          <button
            type="button"
            disabled={!isOnline || !groqKey.trim()}
            onClick={onTriggerBackgroundAiNow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold bg-[#FFB300]/15 text-[#FFB300] border border-[#FFB300]/35 hover:bg-[#FFB300]/25 disabled:opacity-40 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Refresh Offline Packs Now
          </button>
        </div>
      </section>

      {/* 3. Google Drive Sync (FR-6, Hidden appDataFolder) */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Cloud className="w-4 h-4 text-[#2563EB]" />
              Google Drive Cloud Sync (Hidden appDataFolder)
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Syncs <code className="text-[#60A5FA]">german_flashcards_sync_v1.json</code> privately across macOS, Windows & iOS via Last-Write-Wins merge.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowOAuthGuide((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
          >
            <span>5-Min Free Setup Guide</span>
            {showOAuthGuide ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {showOAuthGuide && (
          <div className="rounded-xl border border-[#2563EB]/35 bg-[#2563EB]/8 p-4 text-xs text-[var(--text-secondary)] space-y-2 leading-relaxed">
            <p className="font-bold text-[var(--text-primary)]">
              How to create your free (\$0) personal Google OAuth Client ID:
            </p>
            <ol className="list-decimal pl-5 space-y-1">
              <li>
                Open{' '}
                <button
                  type="button"
                  onClick={() =>
                    openExternalUrl('https://console.cloud.google.com/apis/library/drive.googleapis.com')
                  }
                  className="text-[#60A5FA] underline cursor-pointer"
                >
                  Google Cloud Console → Google Drive API
                </button>{' '}
                and click <strong>Enable</strong> in a free project.
              </li>
              <li>
                In <strong>Google Auth Platform / OAuth Consent Screen</strong>, choose <strong>External</strong>, enter app name <em>Deutsch Flash</em>, add scope <code className="text-[#FFB300]">.../auth/drive.appdata</code>, and add your Gmail under Audience / Test Users (or click Publish for personal use so tokens never expire after 7 days).
              </li>
              <li>
                In <strong>Clients → Create Client</strong>: for macOS/Windows Desktop choose <strong>Desktop app</strong>, then paste the <strong>Client ID</strong> (and Client Secret if shown) below! *(For the iOS PWA later, create a Web application client in the same project—both automatically share the exact same `appDataFolder`!)*
              </li>
            </ol>
          </div>
        )}

        {!isTauriDesktop() && (
          <div className="rounded-xl border border-[#FFB300]/35 bg-[#FFB300]/8 p-3.5 text-xs space-y-2">
            <div className="font-bold text-[var(--text-primary)]">
              iOS / Web PWA OAuth URLs (copy into your Google Cloud "Web application" client):
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">
                  Authorized JavaScript origin:
                </span>
                <code className="px-2 py-0.5 rounded bg-[var(--bg-canvas)] text-[#FFB300] select-all">
                  {getWebOAuthOrigin()}
                </code>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">
                  Authorized redirect URI:
                </span>
                <code className="px-2 py-0.5 rounded bg-[var(--bg-canvas)] text-[#10B981] select-all">
                  {getWebOAuthRedirectUri()}
                </code>
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
              Google OAuth Client ID {isTauriDesktop() ? '(Desktop client)' : '(Web application client)'}
            </label>
            <input
              type="text"
              value={googleClientId}
              onChange={(e) => setGoogleClientId(e.target.value)}
              placeholder="123456789-abc...apps.googleusercontent.com"
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
              Client Secret (Recommended — enables permanent auto-refresh)
            </label>
            <input
              type="password"
              value={googleClientSecret}
              onChange={(e) => setGoogleClientSecret(e.target.value)}
              placeholder="GOCSPX-..."
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-mono"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSaveGoogleCreds}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              {googleCredSaved ? '✓ Saved' : 'Save Client ID'}
            </button>

            {!isGoogleConnected ? (
              <button
                type="button"
                disabled={isConnectingGoogle || !isOnline}
                onClick={handleGoogleSignInClick}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-[#2563EB] text-white hover:bg-[#2563EB]/90 disabled:opacity-45 cursor-pointer"
              >
                {isConnectingGoogle && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>
                  {isConnectingGoogle
                    ? 'Waiting for Browser Approval...'
                    : 'Sign In with Google Drive'}
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={syncMeta.status === 'syncing' || !isOnline}
                  onClick={onSyncNow}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#10B981] text-white hover:bg-[#10B981]/90 disabled:opacity-45 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      syncMeta.status === 'syncing' ? 'animate-spin' : ''
                    }`}
                  />
                  <span>
                    {syncMeta.status === 'syncing' ? 'Syncing...' : 'Sync Now'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onSignOutGoogle}
                  className="px-3 py-2 rounded-xl text-xs font-semibold text-[#EF4444] hover:bg-[#EF4444]/10 cursor-pointer"
                >
                  Sign Out
                </button>
              </>
            )}
          </div>

          <div className="text-xs text-[var(--text-muted)]">
            {syncMeta.connected_email && (
              <span className="inline-flex items-center gap-1 text-[#10B981] font-medium mr-2">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {syncMeta.connected_email}
              </span>
            )}
            {syncMeta.last_synced_at
              ? `Last synced: ${new Date(syncMeta.last_synced_at).toLocaleTimeString()}${
                  syncMeta.cloud_word_count !== undefined
                    ? ` (${syncMeta.cloud_word_count} words)`
                    : ''
                }`
              : 'Not synced yet'}
          </div>
        </div>

        {/* Instant Mac <-> iPhone Device Pairing Box (bypasses iOS standalone Safari isolation!) */}
        <div className="rounded-xl border border-[#10B981]/35 bg-[#10B981]/8 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-[#10B981]" />
              <span>Instant Device Pairing (Mac ↔ iPhone / Windows)</span>
            </div>
            {isGoogleConnected && (
              <button
                type="button"
                onClick={async () => {
                  setAuthError(null);
                  try {
                    const code = await exportDevicePairingCode();
                    await navigator.clipboard.writeText(code);
                    setPairingToast(
                      '✓ Pairing code copied! Paste it into Settings on your iPhone.'
                    );
                    setTimeout(() => setPairingToast(null), 5000);
                  } catch (e) {
                    setAuthError(
                      e instanceof Error ? e.message : 'Could not copy pairing code.'
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-[#FFB300] text-[#111827] hover:bg-[#FFB300]/90 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Pairing Code for iPhone
              </button>
            )}
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            iOS Home-Screen apps isolate browser sign-ins. Paste a pairing code from your Mac below to transfer your Groq key & Google Drive login in 1 tap and sync immediately:
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={pairingInput}
              onChange={(e) => setPairingInput(e.target.value)}
              placeholder="Paste df_pair_v1:... code here"
              className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-mono"
            />
            <button
              type="button"
              disabled={!pairingInput.trim() || isPairing || !isOnline}
              onClick={async () => {
                setAuthError(null);
                setPairingToast(null);
                setIsPairing(true);
                try {
                  const meta = await importDevicePairingCode(pairingInput);
                  setPairingInput('');
                  const [gk, cid, csec] = await Promise.all([
                    getDeviceSecret(GROQ_API_KEY_SECRET),
                    getDeviceSecret(GOOGLE_CLIENT_ID_SECRET),
                    getDeviceSecret(GOOGLE_CLIENT_SECRET_KEY),
                  ]);
                  if (gk) {
                    setGroqKey(gk);
                    onGroqKeyUpdated(true);
                  }
                  if (cid) setGoogleClientId(cid);
                  if (csec) setGoogleClientSecret(csec);
                  await onPairingSuccess();
                  setPairingToast(
                    `✓ Paired & synced ${meta.cloud_word_count ?? ''} words from Google Drive!`
                  );
                } catch (e) {
                  setAuthError(
                    e instanceof Error ? e.message : 'Device pairing failed.'
                  );
                } finally {
                  setIsPairing(false);
                }
              }}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-[#10B981] text-white hover:bg-[#10B981]/90 disabled:opacity-45 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              {isPairing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isPairing ? 'Pairing & Syncing...' : 'Pair & Sync Now'}</span>
            </button>
          </div>
          {pairingToast && (
            <p className="text-xs font-semibold text-[#10B981]">{pairingToast}</p>
          )}
        </div>

        {syncMeta.error_message?.startsWith('OAUTH_ISOLATED_CODE:') ? (
          <div className="rounded-xl border border-[#FFB300] bg-[#FFB300]/15 p-3.5 text-xs space-y-2">
            <p className="font-bold text-[var(--text-primary)]">
              Almost done! Copy this one-time Google Sign-In code, tap "Done" at the top-left to return to your DF Home-Screen app, and paste it under "Paste Sign-In Code" in Settings:
            </p>
            <code className="block p-2 rounded bg-[var(--bg-canvas)] text-[#10B981] break-all select-all font-mono">
              {syncMeta.error_message.replace('OAUTH_ISOLATED_CODE:', '')}
            </code>
          </div>
        ) : (
          (authError || syncMeta.error_message) && (
            <p className="text-xs text-[#EF4444] font-medium leading-relaxed">
              {authError ?? syncMeta.error_message}
            </p>
          )
        )}

        {!isTauriDesktop() && !isGoogleConnected && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowManualCodeBox((v) => !v)}
              className="text-[11px] text-[var(--text-muted)] underline cursor-pointer"
            >
              {showManualCodeBox
                ? 'Hide manual code paste'
                : 'iOS opened a separate sheet? Paste one-time Sign-In code'}
            </button>
            {showManualCodeBox && (
              <div className="flex gap-2 mt-2">
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="Paste 4/0A... code here"
                  className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={async () => {
                    setAuthError(null);
                    try {
                      await exchangeManualOAuthCode(manualCode);
                      await onSyncNow();
                      window.location.reload();
                    } catch (e) {
                      setAuthError(
                        e instanceof Error ? e.message : 'Code exchange failed'
                      );
                    }
                  }}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#10B981] text-white cursor-pointer"
                >
                  Complete Sign-In
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. Data Portability Shortcut (FR-7.2 & FR-7.3) */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold">Backup & Spreadsheet Portability</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Export or import lossless JSON snapshots and spreadsheet-ready CSV word lists.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenImportExport}
          className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-[#121A2E] text-white border border-slate-700 hover:border-[#FFB300] cursor-pointer"
        >
          Open Import / Export Wizard
        </button>
      </section>
    </div>
  );
};
