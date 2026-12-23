import { invoke } from '@tauri-apps/api/core';

export function isTauriDesktop(): boolean {
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
}

const LOCAL_SECRET_PREFIX = 'df_local_secret:';

export function getBrowserLocalStorage(): Storage | null {
  try {
    if (
      typeof window !== 'undefined' &&
      window.localStorage &&
      typeof window.localStorage.getItem === 'function'
    ) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted storage errors
  }
  return null;
}

export async function getDeviceSecret(key: string): Promise<string | null> {
  if (isTauriDesktop()) {
    try {
      const val = await invoke<string | null>('get_device_secret', { key });
      return val ?? null;
    } catch {
      // Fallback to localStorage if command unavailable
    }
  }
  const store = getBrowserLocalStorage();
  return store ? store.getItem(`${LOCAL_SECRET_PREFIX}${key}`) : null;
}

export async function setDeviceSecret(key: string, value: string): Promise<void> {
  if (isTauriDesktop()) {
    try {
      await invoke('set_device_secret', { key, value });
      return;
    } catch {
      // Fallback
    }
  }
  const store = getBrowserLocalStorage();
  if (!store) return;
  if (!value.trim()) {
    store.removeItem(`${LOCAL_SECRET_PREFIX}${key}`);
  } else {
    store.setItem(`${LOCAL_SECRET_PREFIX}${key}`, value);
  }
}

export async function deleteDeviceSecret(key: string): Promise<void> {
  if (isTauriDesktop()) {
    try {
      await invoke('delete_device_secret', { key });
      return;
    } catch {
      // Fallback
    }
  }
  const store = getBrowserLocalStorage();
  if (store) {
    store.removeItem(`${LOCAL_SECRET_PREFIX}${key}`);
  }
}

export async function saveRecoveryBackup(jsonContent: string): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await invoke('save_recovery_backup', { jsonContent });
  } catch {
    // Ignore background backup errors
  }
}

export async function loadRecoveryBackup(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await invoke<string | null>('load_recovery_backup');
  } catch {
    return null;
  }
}

export interface ExportSaveOutcome {
  saved: boolean;
  path?: string | null;
}

export async function saveExportFile(
  defaultName: string,
  content: string,
  mimeType = 'application/json;charset=utf-8'
): Promise<ExportSaveOutcome> {
  if (isTauriDesktop()) {
    try {
      const res = await invoke<{ saved: boolean; path: string | null }>(
        'save_exported_file',
        { defaultName, content }
      );
      return res;
    } catch {
      // Fallback to browser download below
    }
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return { saved: true, path: defaultName };
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriDesktop()) {
    try {
      await invoke('open_external_url', { url });
      return;
    } catch {
      // Fallback
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export interface LoopbackOAuthResponse {
  code: string;
  redirect_uri: string;
  state: string;
}

export async function startDesktopGoogleOAuth(params: {
  clientId: string;
  codeChallenge: string;
  state: string;
  scope: string;
}): Promise<LoopbackOAuthResponse> {
  return invoke<LoopbackOAuthResponse>('start_google_oauth_loopback', {
    clientId: params.clientId,
    codeChallenge: params.codeChallenge,
    state: params.state,
    scope: params.scope,
  });
}
