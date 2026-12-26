import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

const ACCESS_KEY = 'campusline_access_token';
const REFRESH_KEY = 'campusline_refresh_token';
const API_URL_KEY = 'campusline_api_base_url';
const WALLET_CACHE_KEY = 'campusline_offline_wallet_v1';

function detectDefaultApiUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL;
  if (envUrl) return envUrl.replace(/\/$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const host = window.location.hostname || 'localhost';
    const proto = window.location.protocol === 'https:' ? 'https:' : 'http:';
    // When served from dev Metro or static preview on localhost/LAN, point to port 8000
    if (window.location.port === '8000') {
      return `${proto}//${window.location.host}`;
    }
    return `${proto}//${host}:8000`;
  }
  // Android emulator uses 10.0.2.2; physical phones configure laptop LAN IP in Settings/Login
  return Platform.OS === 'android' ? 'http://10.0.2.2:8000' : 'http://localhost:8000';
}

let cachedApiBaseUrl = detectDefaultApiUrl();

export async function loadSavedApiUrl(): Promise<string> {
  try {
    const saved = await AsyncStorage.getItem(API_URL_KEY);
    if (saved) cachedApiBaseUrl = saved.replace(/\/$/, '');
  } catch {}
  return cachedApiBaseUrl;
}

export async function saveApiUrl(url: string): Promise<string> {
  const clean = url.trim().replace(/\/$/, '');
  cachedApiBaseUrl = clean || detectDefaultApiUrl();
  try {
    await AsyncStorage.setItem(API_URL_KEY, cachedApiBaseUrl);
  } catch {}
  return cachedApiBaseUrl;
}

export function getApiBaseUrl(): string {
  return cachedApiBaseUrl;
}

export function getWsBaseUrl(): string {
  const base = getApiBaseUrl();
  return base.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
}

export async function storeTokens(access: string, refresh: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(ACCESS_KEY, access);
      window.localStorage.setItem(REFRESH_KEY, refresh);
    }
    return;
  }
  await SecureStore.setItemAsync(ACCESS_KEY, access);
  await SecureStore.setItemAsync(REFRESH_KEY, refresh);
}

export async function getAccessToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return typeof window !== 'undefined' ? window.localStorage.getItem(ACCESS_KEY) : null;
  }
  return SecureStore.getItemAsync(ACCESS_KEY);
}

export async function getRefreshToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return typeof window !== 'undefined' ? window.localStorage.getItem(REFRESH_KEY) : null;
  }
  return SecureStore.getItemAsync(REFRESH_KEY);
}

export async function clearTokens(): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(ACCESS_KEY);
      window.localStorage.removeItem(REFRESH_KEY);
    }
    return;
  }
  await SecureStore.deleteItemAsync(ACCESS_KEY);
  await SecureStore.deleteItemAsync(REFRESH_KEY);
}

export async function cacheWalletTickets(tickets: any[]): Promise<void> {
  try {
    await AsyncStorage.setItem(
      WALLET_CACHE_KEY,
      JSON.stringify({ savedAt: new Date().toISOString(), tickets })
    );
  } catch {}
}

export async function loadCachedWalletTickets(): Promise<{ savedAt: string | null; tickets: any[] }> {
  try {
    const raw = await AsyncStorage.getItem(WALLET_CACHE_KEY);
    if (!raw) return { savedAt: null, tickets: [] };
    return JSON.parse(raw);
  } catch {
    return { savedAt: null, tickets: [] };
  }
}

export class ApiError extends Error {
  status: number;
  data: any;
  constructor(status: number, message: string, data?: any) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function tryRefreshTokens(): Promise<string | null> {
  const refresh = await getRefreshToken();
  if (!refresh) return null;
  try {
    const res = await fetch(`${getApiBaseUrl()}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    if (!res.ok) {
      await clearTokens();
      return null;
    }
    const data = await res.json();
    await storeTokens(data.access_token, data.refresh_token);
    return data.access_token;
  } catch {
    return null;
  }
}

export async function apiRequest<T = any>(
  path: string,
  options: { method?: string; body?: any; auth?: boolean; retryOn401?: boolean } = {}
): Promise<T> {
  const { method = 'GET', body, auth = true, retryOn401 = true } = options;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (auth) {
    const token = await getAccessToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && auth && retryOn401) {
    const newAccess = await tryRefreshTokens();
    if (newAccess) {
      return apiRequest<T>(path, { method, body, auth, retryOn401: false });
    }
  }

  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!res.ok) {
    const detail =
      (parsed && typeof parsed === 'object' && (parsed.detail || parsed.message)) ||
      (typeof parsed === 'string' && parsed) ||
      `Request failed (${res.status})`;
    throw new ApiError(res.status, Array.isArray(detail) ? detail[0]?.msg || 'Validation error' : String(detail), parsed);
  }
  return parsed as T;
}

export function formatCollegeTime(
  isoString: string | null | undefined,
  timeZone: string = 'Asia/Kolkata',
  mode: 'full' | 'date' | 'time' | 'short' = 'short'
): string {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return isoString;
    if (mode === 'date') {
      return new Intl.DateTimeFormat('en-IN', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(d);
    }
    if (mode === 'time') {
      return new Intl.DateTimeFormat('en-IN', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
    }
    if (mode === 'full') {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZoneName: 'short',
      }).format(d);
    }
    return new Intl.DateTimeFormat('en-IN', {
      timeZone,
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(d);
  } catch {
    return isoString;
  }
}

export function formatRupees(paise: number): string {
  if (!paise || paise <= 0) return 'Free';
  const rs = paise / 100;
  return Number.isInteger(rs) ? `₹${rs}` : `₹${rs.toFixed(2)}`;
}
