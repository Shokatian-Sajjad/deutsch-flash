import {
  buildLocalSyncEnvelope,
  db,
  scheduleNativeBackupMirror,
  setSyncMeta,
} from '../db/database';
import {
  SentencePack,
  SyncEnvelope,
  SyncEnvelopeSchema,
  SyncMeta,
  Word,
} from '../types/models';
import {
  GROQ_API_KEY_SECRET,
} from './groq';
import {
  deleteDeviceSecret,
  getBrowserLocalStorage,
  getDeviceSecret,
  isTauriDesktop,
  setDeviceSecret,
  startDesktopGoogleOAuth,
} from './platform';

export const GOOGLE_CLIENT_ID_SECRET = 'google_oauth_client_id';
export const GOOGLE_CLIENT_SECRET_KEY = 'google_oauth_client_secret';
const GOOGLE_ACCESS_TOKEN_SECRET = 'google_access_token';
const GOOGLE_REFRESH_TOKEN_SECRET = 'google_refresh_token';
const GOOGLE_TOKEN_EXPIRY_SECRET = 'google_token_expiry_ms';

const PENDING_WEB_OAUTH_STATE = 'df_pending_oauth_state';
const PENDING_WEB_OAUTH_VERIFIER = 'df_pending_oauth_verifier';
const PENDING_WEB_OAUTH_REDIRECT = 'df_pending_oauth_redirect';

export function getWebOAuthRedirectUri(): string {
  if (typeof window === 'undefined') return '';
  return window.location.origin + window.location.pathname;
}

export function getWebOAuthOrigin(): string {
  if (typeof window === 'undefined') return '';
  return window.location.origin;
}

const SYNC_FILENAME = 'german_flashcards_sync_v1.json';
const DRIVE_SCOPE =
  'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.email';

/**
 * FR-6.3 Per-Record Last-Write-Wins (LWW) Merge Algorithm.
 * Deterministic, conflict-free bidirectional merge across devices:
 * - Every word carries UTC updated_at and is_deleted tombstone.
 * - Newer updated_at always wins; unique records on either side are preserved.
 * - Sentence packs and settings merge by their own updated_at timestamps.
 */
export function mergeSyncEnvelopes(
  local: SyncEnvelope,
  remote: SyncEnvelope,
  mergedAtIso = new Date().toISOString()
): SyncEnvelope {
  // 1) Merge words by word.id
  const wordMap = new Map<string, Word>();
  for (const lw of local.words) {
    wordMap.set(lw.id, lw);
  }
  for (const rw of remote.words) {
    const existing = wordMap.get(rw.id);
    if (!existing) {
      wordMap.set(rw.id, rw);
    } else {
      const localTs = Date.parse(existing.updated_at) || 0;
      const remoteTs = Date.parse(rw.updated_at) || 0;
      if (remoteTs > localTs) {
        wordMap.set(rw.id, rw);
      }
    }
  }

  // 2) Merge sentence packs by pack.id
  const packMap = new Map<string, SentencePack>();
  for (const lp of local.sentence_packs) {
    packMap.set(lp.id, lp);
  }
  for (const rp of remote.sentence_packs) {
    const existing = packMap.get(rp.id);
    if (!existing) {
      packMap.set(rp.id, rp);
    } else {
      const localTs = Date.parse(existing.updated_at) || 0;
      const remoteTs = Date.parse(rp.updated_at) || 0;
      if (remoteTs > localTs) {
        packMap.set(rp.id, rp);
      }
    }
  }

  // 3) Merge settings by updated_at
  const localSettingsTs = Date.parse(local.settings.updated_at) || 0;
  const remoteSettingsTs = Date.parse(remote.settings.updated_at) || 0;
  const winningSettings =
    remoteSettingsTs > localSettingsTs ? remote.settings : local.settings;

  return {
    schema_version: 1,
    last_synced_at: mergedAtIso,
    settings: winningSettings,
    words: Array.from(wordMap.values()),
    sentence_packs: Array.from(packMap.values()),
  };
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function createPkcePair(): Promise<{
  verifier: string;
  challenge: string;
}> {
  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  const verifier = base64UrlEncode(randomBytes);
  const encoded = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge };
}

const PAIRING_PREFIX = 'df_pair_v1:';

/**
 * Exports a local device pairing code containing Groq key + Google OAuth refresh credentials
 * so the user can pair their iOS Home-Screen PWA (or Windows PC) in 1 paste without fighting
 * iOS Safari standalone container isolation.
 */
export async function exportDevicePairingCode(): Promise<string> {
  const [groqKey, clientId, clientSecret, refreshToken, accessToken] =
    await Promise.all([
      getDeviceSecret(GROQ_API_KEY_SECRET),
      getDeviceSecret(GOOGLE_CLIENT_ID_SECRET),
      getDeviceSecret(GOOGLE_CLIENT_SECRET_KEY),
      getDeviceSecret(GOOGLE_REFRESH_TOKEN_SECRET),
      getDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET),
    ]);

  if (!clientId || (!refreshToken && !accessToken)) {
    throw new Error(
      'Sign in to Google Drive on this device first before generating a pairing code.'
    );
  }

  const payload = JSON.stringify({
    v: 1,
    gk: groqKey ?? '',
    cid: clientId,
    cs: clientSecret ?? '',
    rt: refreshToken ?? '',
    at: accessToken ?? '',
  });

  const encoded = btoa(unescape(encodeURIComponent(payload)));
  return `${PAIRING_PREFIX}${encoded}`;
}

export async function importDevicePairingCode(rawCode: string): Promise<SyncMeta> {
  const trimmed = rawCode.trim();
  if (!trimmed.startsWith(PAIRING_PREFIX)) {
    throw new Error(
      'Invalid pairing code. Copy the full code starting with "df_pair_v1:" from your Mac.'
    );
  }

  let parsed: {
    v?: number;
    gk?: string;
    cid?: string;
    cs?: string;
    rt?: string;
    at?: string;
  };
  try {
    const jsonStr = decodeURIComponent(
      escape(atob(trimmed.slice(PAIRING_PREFIX.length)))
    );
    parsed = JSON.parse(jsonStr);
  } catch {
    throw new Error('Could not decode pairing code. Make sure the full text was copied.');
  }

  if (!parsed.cid || (!parsed.rt && !parsed.at)) {
    throw new Error('Pairing code is missing Google Drive credentials.');
  }

  if (parsed.gk?.trim()) {
    await setDeviceSecret(GROQ_API_KEY_SECRET, parsed.gk.trim());
  }
  await setDeviceSecret(GOOGLE_CLIENT_ID_SECRET, parsed.cid.trim());
  if (parsed.cs?.trim()) {
    await setDeviceSecret(GOOGLE_CLIENT_SECRET_KEY, parsed.cs.trim());
  }
  if (parsed.rt?.trim()) {
    await setDeviceSecret(GOOGLE_REFRESH_TOKEN_SECRET, parsed.rt.trim());
    // Force immediate refresh_token exchange to mint a fresh access_token inside this container
    await deleteDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET);
    await setDeviceSecret(GOOGLE_TOKEN_EXPIRY_SECRET, '0');
  } else if (parsed.at?.trim()) {
    await setDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET, parsed.at.trim());
    await setDeviceSecret(
      GOOGLE_TOKEN_EXPIRY_SECRET,
      String(Date.now() + 3000 * 1000)
    );
  }

  const freshToken = await getValidGoogleAccessToken();
  const email = await fetchGoogleUserEmail(freshToken);
  await setSyncMeta({
    status: 'idle',
    connected_email: email ?? 'Google Drive Paired',
    error_message: undefined,
  });

  return syncWithGoogleDriveNow();
}

export async function isGoogleSignedIn(): Promise<boolean> {
  const [access, refresh] = await Promise.all([
    getDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET),
    getDeviceSecret(GOOGLE_REFRESH_TOKEN_SECRET),
  ]);
  return Boolean(access || refresh);
}

export async function signOutGoogleDrive(): Promise<SyncMeta> {
  await Promise.all([
    deleteDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET),
    deleteDeviceSecret(GOOGLE_REFRESH_TOKEN_SECRET),
    deleteDeviceSecret(GOOGLE_TOKEN_EXPIRY_SECRET),
  ]);
  return setSyncMeta({
    status: 'idle',
    connected_email: undefined,
    error_message: undefined,
  });
}

async function fetchGoogleUserEmail(accessToken: string): Promise<string | undefined> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return undefined;
    const data = await res.json();
    return typeof data?.email === 'string' ? data.email : undefined;
  } catch {
    return undefined;
  }
}

export async function signInWithGoogleDrive(): Promise<SyncMeta> {
  const clientId = (await getDeviceSecret(GOOGLE_CLIENT_ID_SECRET))?.trim();
  const clientSecret = (
    await getDeviceSecret(GOOGLE_CLIENT_SECRET_KEY)
  )?.trim();

  if (!clientId) {
    throw new Error(
      'Enter your Google Cloud OAuth Client ID in Settings first (see the 5-minute setup guide below).'
    );
  }

  if (isTauriDesktop()) {
    const { verifier, challenge } = await createPkcePair();
    const state = crypto.randomUUID();

    const loopback = await startDesktopGoogleOAuth({
      clientId,
      codeChallenge: challenge,
      state,
      scope: DRIVE_SCOPE,
    });

    if (loopback.state !== state) {
      throw new Error('OAuth state mismatch. Please try signing in again.');
    }

    const tokenParams = new URLSearchParams({
      client_id: clientId,
      code: loopback.code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: loopback.redirect_uri,
    });
    if (clientSecret) {
      tokenParams.set('client_secret', clientSecret);
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenParams.toString(),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      throw new Error(
        `Google token exchange failed (${tokenRes.status}): ${errText.slice(0, 220)}`
      );
    }

    const tokenJson = await tokenRes.json();
    const accessToken = tokenJson.access_token as string;
    const refreshToken = tokenJson.refresh_token as string | undefined;
    const expiresInSec = Number(tokenJson.expires_in ?? 3500);
    const expiryMs = Date.now() + (expiresInSec - 60) * 1000;

    await setDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET, accessToken);
    await setDeviceSecret(GOOGLE_TOKEN_EXPIRY_SECRET, String(expiryMs));
    if (refreshToken) {
      await setDeviceSecret(GOOGLE_REFRESH_TOKEN_SECRET, refreshToken);
    }

    const email = await fetchGoogleUserEmail(accessToken);
    return setSyncMeta({
      status: 'idle',
      connected_email: email ?? 'Google Drive Connected',
      error_message: undefined,
    });
  }

  // Web / iOS Standalone PWA OAuth 2.0 Top-Level Redirect flow
  // Avoids popups completely so iOS Safari & "Add to Home Screen" standalone apps never block login.
  const state = crypto.randomUUID();
  const redirectUri = getWebOAuthRedirectUri();
  const store = getBrowserLocalStorage();
  store?.setItem(PENDING_WEB_OAUTH_STATE, state);
  store?.setItem(PENDING_WEB_OAUTH_REDIRECT, redirectUri);

  if (clientSecret) {
    // Full Authorization Code + PKCE -> yields a long-lived refresh_token on iOS PWA!
    const { verifier, challenge } = await createPkcePair();
    store?.setItem(PENDING_WEB_OAUTH_VERIFIER, verifier);
    const authUrl =
      `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(
        clientId
      )}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&response_type=code` +
      `&scope=${encodeURIComponent(DRIVE_SCOPE)}` +
      `&code_challenge=${encodeURIComponent(challenge)}` +
      `&code_challenge_method=S256` +
      `&access_type=offline` +
      `&prompt=consent` +
      `&state=${encodeURIComponent(state)}`;
    window.location.assign(authUrl);
  } else {
    // Client-ID-only implicit token redirect fallback
    store?.removeItem(PENDING_WEB_OAUTH_VERIFIER);
    const authUrl =
      `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(
        clientId
      )}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&response_type=token` +
      `&scope=${encodeURIComponent(DRIVE_SCOPE)}` +
      `&state=${encodeURIComponent(state)}` +
      `&prompt=consent`;
    window.location.assign(authUrl);
  }

  return setSyncMeta({ status: 'syncing' });
}

/**
 * Completes an incoming Google OAuth redirect on Web / iOS Standalone PWA startup.
 * Handles both `?code=...` (PKCE + refresh token) and `#access_token=...` (Client-ID-only).
 */
export async function completePendingWebOAuthRedirect(): Promise<SyncMeta | null> {
  if (isTauriDesktop() || typeof window === 'undefined') return null;

  const store = getBrowserLocalStorage();
  if (!store) return null;

  const expectedState = store.getItem(PENDING_WEB_OAUTH_STATE);
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(
    window.location.hash.startsWith('#')
      ? window.location.hash.slice(1)
      : window.location.hash
  );

  const oauthError = searchParams.get('error') ?? hashParams.get('error');
  if (oauthError && expectedState) {
    store.removeItem(PENDING_WEB_OAUTH_STATE);
    store.removeItem(PENDING_WEB_OAUTH_VERIFIER);
    window.history.replaceState({}, document.title, window.location.pathname);
    return setSyncMeta({
      status: 'error',
      error_message: `Google Sign-In error: ${oauthError}`,
    });
  }

  const code = searchParams.get('code');
  const returnedQueryState = searchParams.get('state');
  if (code && !expectedState) {
    // iOS isolated in-app Safari sheet edge case: localStorage partition differs from Home-Screen app.
    // Leave a clear message with the one-time code so user can paste it after tapping Done if needed.
    return setSyncMeta({
      status: 'error',
      error_message: `OAUTH_ISOLATED_CODE:${code}`,
    });
  }
  if (code && expectedState && returnedQueryState === expectedState) {
    const verifier = store.getItem(PENDING_WEB_OAUTH_VERIFIER) ?? '';
    const redirectUri =
      store.getItem(PENDING_WEB_OAUTH_REDIRECT) ||
      getWebOAuthRedirectUri();
    store.removeItem(PENDING_WEB_OAUTH_STATE);
    store.removeItem(PENDING_WEB_OAUTH_VERIFIER);
    store.removeItem(PENDING_WEB_OAUTH_REDIRECT);
    window.history.replaceState({}, document.title, window.location.pathname);

    const [clientId, clientSecret] = await Promise.all([
      getDeviceSecret(GOOGLE_CLIENT_ID_SECRET),
      getDeviceSecret(GOOGLE_CLIENT_SECRET_KEY),
    ]);
    if (!clientId) {
      return setSyncMeta({
        status: 'error',
        error_message: 'Missing Google Client ID after redirect.',
      });
    }

    const tokenParams = new URLSearchParams({
      client_id: clientId.trim(),
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });
    if (clientSecret?.trim()) {
      tokenParams.set('client_secret', clientSecret.trim());
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenParams.toString(),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      return setSyncMeta({
        status: 'error',
        error_message: `Token exchange failed (${tokenRes.status}): ${errText.slice(0, 180)}`,
      });
    }

    const tokenJson = await tokenRes.json();
    const accessToken = tokenJson.access_token as string;
    const refreshToken = tokenJson.refresh_token as string | undefined;
    const expiresInSec = Number(tokenJson.expires_in ?? 3500);
    await setDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET, accessToken);
    await setDeviceSecret(
      GOOGLE_TOKEN_EXPIRY_SECRET,
      String(Date.now() + (expiresInSec - 60) * 1000)
    );
    if (refreshToken) {
      await setDeviceSecret(GOOGLE_REFRESH_TOKEN_SECRET, refreshToken);
    }
    const email = await fetchGoogleUserEmail(accessToken);
    return setSyncMeta({
      status: 'idle',
      connected_email: email ?? 'Google Drive Connected',
      error_message: undefined,
    });
  }

  const hashAccessToken = hashParams.get('access_token');
  const returnedHashState = hashParams.get('state');
  if (
    hashAccessToken &&
    expectedState &&
    returnedHashState === expectedState
  ) {
    const expiresInSec = Number(hashParams.get('expires_in') ?? '3500');
    store.removeItem(PENDING_WEB_OAUTH_STATE);
    store.removeItem(PENDING_WEB_OAUTH_REDIRECT);
    window.history.replaceState({}, document.title, window.location.pathname);

    await setDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET, hashAccessToken);
    await setDeviceSecret(
      GOOGLE_TOKEN_EXPIRY_SECRET,
      String(Date.now() + (expiresInSec - 60) * 1000)
    );
    const email = await fetchGoogleUserEmail(hashAccessToken);
    return setSyncMeta({
      status: 'idle',
      connected_email: email ?? 'Google Drive Connected',
      error_message: undefined,
    });
  }

  return null;
}

async function getValidGoogleAccessToken(): Promise<string> {
  const [access, refresh, expiryStr, clientId, clientSecret] =
    await Promise.all([
      getDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET),
      getDeviceSecret(GOOGLE_REFRESH_TOKEN_SECRET),
      getDeviceSecret(GOOGLE_TOKEN_EXPIRY_SECRET),
      getDeviceSecret(GOOGLE_CLIENT_ID_SECRET),
      getDeviceSecret(GOOGLE_CLIENT_SECRET_KEY),
    ]);

  const expiryMs = Number(expiryStr ?? '0');
  if (access && expiryMs > Date.now()) {
    return access;
  }

  if (refresh && clientId) {
    const params = new URLSearchParams({
      client_id: clientId.trim(),
      refresh_token: refresh,
      grant_type: 'refresh_token',
    });
    if (clientSecret?.trim()) {
      params.set('client_secret', clientSecret.trim());
    }

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    if (res.ok) {
      const data = await res.json();
      const newToken = data.access_token as string;
      const expiresIn = Number(data.expires_in ?? 3500);
      await setDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET, newToken);
      await setDeviceSecret(
        GOOGLE_TOKEN_EXPIRY_SECRET,
        String(Date.now() + (expiresIn - 60) * 1000)
      );
      return newToken;
    }
  }

  throw new Error(
    'Google Drive session expired. Please click "Reconnect Google Drive" in Settings.'
  );
}

export async function exchangeManualOAuthCode(rawCodeInput: string): Promise<SyncMeta> {
  const code = rawCodeInput.trim();
  const [clientId, clientSecret] = await Promise.all([
    getDeviceSecret(GOOGLE_CLIENT_ID_SECRET),
    getDeviceSecret(GOOGLE_CLIENT_SECRET_KEY),
  ]);
  if (!clientId) {
    throw new Error('Save your Google Client ID first.');
  }
  const store = getBrowserLocalStorage();
  const verifier = store?.getItem(PENDING_WEB_OAUTH_VERIFIER) ?? '';
  const redirectUri =
    store?.getItem(PENDING_WEB_OAUTH_REDIRECT) || getWebOAuthRedirectUri();

  const tokenParams = new URLSearchParams({
    client_id: clientId.trim(),
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });
  if (verifier) tokenParams.set('code_verifier', verifier);
  if (clientSecret?.trim()) tokenParams.set('client_secret', clientSecret.trim());

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenParams.toString(),
  });
  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Token exchange failed (${tokenRes.status}): ${errText.slice(0, 200)}`);
  }
  const tokenJson = await tokenRes.json();
  const accessToken = tokenJson.access_token as string;
  const refreshToken = tokenJson.refresh_token as string | undefined;
  const expiresInSec = Number(tokenJson.expires_in ?? 3500);
  await setDeviceSecret(GOOGLE_ACCESS_TOKEN_SECRET, accessToken);
  await setDeviceSecret(
    GOOGLE_TOKEN_EXPIRY_SECRET,
    String(Date.now() + (expiresInSec - 60) * 1000)
  );
  if (refreshToken) {
    await setDeviceSecret(GOOGLE_REFRESH_TOKEN_SECRET, refreshToken);
  }
  store?.removeItem(PENDING_WEB_OAUTH_STATE);
  store?.removeItem(PENDING_WEB_OAUTH_VERIFIER);
  store?.removeItem(PENDING_WEB_OAUTH_REDIRECT);
  const email = await fetchGoogleUserEmail(accessToken);
  return setSyncMeta({
    status: 'idle',
    connected_email: email ?? 'Google Drive Connected',
    error_message: undefined,
  });
}

async function extractGoogleApiError(res: Response, prefix: string): Promise<string> {
  try {
    const text = await res.text();
    const json = JSON.parse(text);
    const msg = json?.error?.message;
    if (typeof msg === 'string' && msg.length > 0) {
      return `${prefix} (${res.status}): ${msg}`;
    }
    return `${prefix} (${res.status}): ${text.slice(0, 220)}`;
  } catch {
    return `${prefix} (${res.status}).`;
  }
}

async function findAppDataSyncFile(accessToken: string): Promise<string | null> {
  const q = encodeURIComponent(
    `name='${SYNC_FILENAME}' and trashed=false`
  );
  const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime)&pageSize=5`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(await extractGoogleApiError(res, 'Drive lookup failed'));
  }
  const data = await res.json();
  const files = Array.isArray(data?.files) ? data.files : [];
  return files[0]?.id ?? null;
}

async function downloadAppDataSyncFile(
  accessToken: string,
  fileId: string
): Promise<SyncEnvelope | null> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?alt=media`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(await extractGoogleApiError(res, 'Drive download failed'));
  }
  const json = await res.json();
  const parsed = SyncEnvelopeSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

async function uploadAppDataSyncFile(
  accessToken: string,
  existingFileId: string | null,
  envelope: SyncEnvelope
): Promise<string> {
  const jsonBody = JSON.stringify(envelope);

  if (existingFileId) {
    const url = `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
      existingFileId
    )}?uploadType=media`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: jsonBody,
    });
    if (!res.ok) {
      throw new Error(`Drive update failed (${res.status}).`);
    }
    return existingFileId;
  }

  // Multipart create in appDataFolder
  const boundary = 'df_sync_boundary_' + crypto.randomUUID().replace(/-/g, '');
  const metadata = JSON.stringify({
    name: SYNC_FILENAME,
    parents: ['appDataFolder'],
    mimeType: 'application/json',
  });

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${jsonBody}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Drive create failed (${res.status}): ${text.slice(0, 180)}`);
  }
  const created = await res.json();
  return created.id as string;
}

let syncInFlight = false;

export async function syncWithGoogleDriveNow(): Promise<SyncMeta> {
  if (syncInFlight) {
    return setSyncMeta({});
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return setSyncMeta({
      status: 'offline',
      error_message: 'Offline — changes are saved locally and will sync when online.',
    });
  }

  const signedIn = await isGoogleSignedIn();
  if (!signedIn) {
    return setSyncMeta({
      status: 'error',
      error_message:
        'Not signed in on this device yet. Paste a Device Pairing Code from your Mac or tap Sign In.',
    });
  }

  syncInFlight = true;
  await setSyncMeta({ status: 'syncing', error_message: undefined });

  try {
    const accessToken = await getValidGoogleAccessToken();
    const localEnvelope = await buildLocalSyncEnvelope();
    const remoteFileId = await findAppDataSyncFile(accessToken);
    const remoteEnvelope = remoteFileId
      ? await downloadAppDataSyncFile(accessToken, remoteFileId)
      : null;

    const nowIso = new Date().toISOString();
    const merged = remoteEnvelope
      ? mergeSyncEnvelopes(localEnvelope, remoteEnvelope, nowIso)
      : { ...localEnvelope, last_synced_at: nowIso };

    await db.transaction(
      'rw',
      db.words,
      db.sentence_packs,
      db.kv,
      async () => {
        if (merged.words.length > 0) {
          await db.words.bulkPut(merged.words);
        }
        if (merged.sentence_packs.length > 0) {
          await db.sentence_packs.bulkPut(merged.sentence_packs);
        }
        await db.kv.put({ key: 'app_settings', value: merged.settings });
      }
    );

    const savedFileId = await uploadAppDataSyncFile(
      accessToken,
      remoteFileId,
      merged
    );

    const activeWordCount = merged.words.filter((w) => !w.is_deleted).length;
    scheduleNativeBackupMirror();
    return await setSyncMeta({
      status: 'synced',
      last_synced_at: nowIso,
      drive_file_id: savedFileId,
      cloud_word_count: activeWordCount,
      error_message: undefined,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google Drive sync failed.';
    return await setSyncMeta({
      status: 'error',
      error_message: msg,
    });
  } finally {
    syncInFlight = false;
  }
}
