import { ApiResponse, Order, Driver, LoginPayload, DashboardStats, SystemSettings } from '../types';
import { normalizeResponseKeys, toSnakeCaseLite } from '../utils/apiUtils';


/* ============================================================================
   TELEGRAM ALERT THROTTLE
   Prevents spamming when repeated errors occur (e.g. bridge offline)
   ============================================================================ */
const TELEGRAM_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes per alert type

/* ============================================================================
   BRIDGE URL CONFIGURATION
   Render's canonical URL is read from GAS Settings. The local bridge URL may
   still be supplied through the Vite environment.
   ========================================================================== */

/**
 * Default Render WhatsApp bridge URL. The GAS setting is the source of truth
 * when present; this value is only used when the setting is empty/unavailable.
 */
export const DEFAULT_RENDER_URL = 'https://taxi-3f6x.onrender.com';

/**
 * Local WhatsApp bridge URL (ngrok or LAN).
 * Source env var: VITE_WHATSAPP_BRIDGE_URL
 * Fallback:       '' (no local bridge configured by default)
 * Used by:        Settings page (Local Bridge card)
 */
export const DEFAULT_LOCAL_BRIDGE_URL =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_WHATSAPP_BRIDGE_URL) ||
  '';

/** The bridge secret is server-side only and never bundled into the frontend. */

/**
 * Returns the Render URL fallback for synchronous display-only callers.
 */
export const getRenderUrl = (): string => {
  return DEFAULT_RENDER_URL;
};
/**
 * Returns the current local bridge URL (from env or fallback).
 * Use this in components that ping the local bridge.
 */
export const getLocalBridgeUrl = (): string => {
  return DEFAULT_LOCAL_BRIDGE_URL || '';
};

export const logBridgeEnvDiagnostics = (): void => {
  const v = (key: string) => (import.meta as any).env?.[key];
  // SAFEGUARD: never log raw API key values
  console.info('[Bridge Env]', {
    renderSource: 'GAS WHATSAPP_RENDER_URL',
    'VITE_WHATSAPP_BRIDGE_URL': v('VITE_WHATSAPP_BRIDGE_URL') ? 'set' : 'missing',
    effective: {
      render: DEFAULT_RENDER_URL,
      local: DEFAULT_LOCAL_BRIDGE_URL || '(none)'
    }
  });
};

export const DEFAULT_WEBAPP_URL = (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_WEBAPP_URL) || 'https://script.google.com/macros/s/AKfycbwwcnYqTCPHjMu10mMNe2CaxZROcNytYRb_xULmLFCQ_qqT5MbHYVS5ndLi0C3Wx40ggQ/exec';

let cachedScriptsUrl: string | null = null;

const getApiUrl = (): string => {
  // 1. Check cached URL
  if (cachedScriptsUrl && cachedScriptsUrl.startsWith('https://')) return cachedScriptsUrl;

  // 2. Main localStorage key (Unified)
  const savedUrl = localStorage.getItem('taxi_app_script_url');
  if (savedUrl && savedUrl.startsWith('https://')) {
    cachedScriptsUrl = savedUrl;
    return savedUrl;
  }

  // 3. Migration: Check legacy localStorage v3/v2 and move to unified key
  const legacyV3 = localStorage.getItem('taxi_app_script_url_v3');
  if (legacyV3 && legacyV3.startsWith('https://')) {
    localStorage.setItem('taxi_app_script_url', legacyV3);
    localStorage.removeItem('taxi_app_script_url_v3');
    cachedScriptsUrl = legacyV3;
    return legacyV3;
  }

  // 4. Use build-time VITE_WEBAPP_URL
  if (DEFAULT_WEBAPP_URL && DEFAULT_WEBAPP_URL.startsWith('https://')) {
    cachedScriptsUrl = DEFAULT_WEBAPP_URL;
    return DEFAULT_WEBAPP_URL;
  }

  return '';
};

export const initializeApiUrl = async (settingsUrl?: string): Promise<string> => {
  if (settingsUrl && settingsUrl.startsWith('https://')) {
    cachedScriptsUrl = settingsUrl;
    localStorage.setItem('taxi_app_script_url', settingsUrl);
    return settingsUrl;
  }

  const fromStore = localStorage.getItem('taxi_app_script_url');
  if (fromStore && fromStore.startsWith('https://')) {
    cachedScriptsUrl = fromStore;
    return fromStore;
  }

  return getApiUrl();
};

/**
 * Sends a notification to the Telegram management bot
 * Used for critical system errors and infrastructure reports
 */
// Use in-memory Map instead of localStorage for Telegram throttle
const telegramCooldownStore = new Map<string, number>();

export const sendToTelegram = async (message: string, isError: boolean = true) => {
  const key = `${isError ? 'err' : 'info'}:${message.slice(0, 60)}`;
  const now = Date.now();
  const lastSent = telegramCooldownStore.get(key);
  if (lastSent && now - lastSent < TELEGRAM_COOLDOWN_MS) {
    return; // skip duplicate alert within cooldown window
  }
  telegramCooldownStore.set(key, now);

  try {
    const prefix = isError ? '🚨 *שגיאת מערכת:* ' : 'ℹ️ *עדכון מערכת:* ';
    const fullMessage = `${prefix}\n${message}`;
    await sendToBackend('sendSystemTelegramAlert', { message: fullMessage });
  } catch (e) {
    console.warn('Failed to send telegram alert', e);
  }
};

export const compareIds = (id1: any, id2: any): boolean => {
  if (!id1 || !id2) return false;
  const clean = (id: any) => String(id).trim().replace(/^TAXI-/, '').toLowerCase();
  return clean(id1) === clean(id2);
};

export interface SendOptions {
  raw?: boolean;
  preservePayloadKeys?: boolean;
  token?: string;
  isRetry?: boolean;
  timeoutMs?: number;
}

const IDEMPOTENT_ACTIONS = new Set([
  'createOrder',
  'updateOrder',
  'acceptRideByPhone',
  'acceptByTelegramWebApp',
  'completeOrder',
  'markPayment',
  'markPaymentCompleted',
  'cancelOrder',
  'registerDriverAndAssignOrder',
  'registerDriverSelf',
  'completeWhatsAppLogin',
  'passengerFirebaseAuth',
  'updateDriverProfile'
]);

const PASSENGER_SESSION_ACTIONS = new Set([
  'verifyPassengerToken',
  'createOrder',
  'getPassengerHistory',
  'getCustomerOrders',
  'getPassengerProfile',
  'updatePassengerProfile',
  'getOrder',
  'getOrderStatus',
  'cancelOrder',
  'loginWithGoogle'
]);

export const createRequestId = (action: string): string => {
  const random = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `web-${action}-${random}`;
};

export const ensureIdempotencyKey = (action: string, payload: any): string => {
  if (!IDEMPOTENT_ACTIONS.has(action)) return '';
  if (payload && (payload.idempotencyKey || payload.requestId)) {
    return String(payload.idempotencyKey || payload.requestId);
  }
  const key = createRequestId(action);
  if (payload && typeof payload === 'object') payload.idempotencyKey = key;
  return key;
};

/**
 * Core communication utility with GAS backend
 * [FIX IMP-001] Auto-refreshes admin token on 401 Unauthorized responses
 */
let _isRefreshingToken = false;
let _refreshPromise: Promise<string | null> | null = null;

export const sendToBackend = async <T>(
  action: string,
  payload: any = {},
  options: SendOptions | boolean = false
): Promise<ApiResponse<T>> => {
  try {
    const isRaw = typeof options === 'boolean' ? options : !!options.raw;
    const providedToken = typeof options === 'object' ? options.token : null;

    // Keep application tokens verbatim and prefer the matching passenger
    // session for passenger actions so unrelated stored sessions cannot shadow it.
    const passengerToken = localStorage.getItem('taxi_passenger_token') || '';
    const token = providedToken || (PASSENGER_SESSION_ACTIONS.has(action) ? passengerToken : '') ||
      localStorage.getItem('taxi_auth_token') || localStorage.getItem('taxi_driver_token') || passengerToken || '';

    const url = getApiUrl();
    if (!url) return { ok: false, error: 'כתובת השרת לא הוגדרה.' };

    const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('TIMEOUT')), ms);
        promise.then(
          value => {
            clearTimeout(timeout);
            resolve(value);
          },
          error => {
            clearTimeout(timeout);
            reject(error);
          }
        );
      });

    const requestPayload = { ...payload };
    const idempotencyKey = ensureIdempotencyKey(action, payload);
    if (idempotencyKey && !requestPayload.idempotencyKey && !requestPayload.requestId) {
      requestPayload.idempotencyKey = idempotencyKey;
    }

    const response = await withTimeout(
      fetch(url, {
        method: 'POST',
        mode: 'cors',
        cache: 'no-cache',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action,
          payload: typeof options === 'object' && options.preservePayloadKeys
            ? requestPayload
            : toSnakeCaseLite(requestPayload),
          authToken: token,
        }),
      }),
      typeof options === 'object' && options.timeoutMs ? options.timeoutMs : 45000
    );

    if (!response.ok) {
      const err = `שגיאת שרת (${response.status})`;
      if (response.status >= 500) sendToTelegram(`כשל שרת (HTTP ${response.status}) בפעולה: ${action}`);
      return { ok: false, error: err, error_code: `HTTP_${response.status}` };
    }

    const text = await response.text();
    try {
      const data = JSON.parse(text);
      const result = isRaw ? data : normalizeResponseKeys(data);

      const isRetry = typeof options === 'object' && !!options.isRetry;
      const adminToken = localStorage.getItem('taxi_auth_token');
      const canRefreshAdminToken = !!adminToken && token === adminToken && (!providedToken || providedToken === adminToken);
      if (!result.ok && result.error && String(result.error).toLowerCase().includes('unauthorized') && !isRetry && canRefreshAdminToken) {
        // FE-03: Capture reference before await — prevents race when concurrent 401s share this promise
        const existingRefreshPromise = _refreshPromise;
        if (existingRefreshPromise) {
          const newToken = await existingRefreshPromise;
          if (newToken) {
            const nextOpts: SendOptions = typeof options === 'object' ? { ...options, token: newToken, isRetry: true } : { token: newToken, isRetry: true, raw: options };
            return sendToBackend<T>(action, payload, nextOpts);
          }
        } else {
          if (adminToken) {
            _refreshPromise = (async () => {
              try {
                const refreshRes = await sendToBackend<{ token: string; expiresIn?: number }>('refreshAdminToken', {}, { token: adminToken, isRetry: true });
                if (refreshRes.ok && refreshRes.data?.token) {
                  localStorage.setItem('taxi_auth_token', refreshRes.data.token);
                  const expiresInSeconds = Number(refreshRes.data.expiresIn) || 3600;
                  localStorage.setItem('taxi_auth_expires_at', String(Date.now() + expiresInSeconds * 1000));
                  return refreshRes.data.token;
                }
                if (!refreshRes.ok && /unauthorized/i.test(String(refreshRes.error || ''))) {
                  localStorage.removeItem('taxi_auth_token');
                  localStorage.removeItem('taxi_auth_expires_at');
                  window.dispatchEvent(new Event('admin-session-expired'));
                }
              } catch (e) {
                console.error('Token refresh failed:', e);
              }
              return null;
            })();

            const thisRefreshPromise = _refreshPromise;
            try {
              const newToken = await thisRefreshPromise;
              if (newToken) {
                const nextOpts: SendOptions = typeof options === 'object' ? { ...options, token: newToken, isRetry: true } : { token: newToken, isRetry: true, raw: options };
                return sendToBackend<T>(action, payload, nextOpts);
              }
            } finally {
              // FE-03: Only clear if we are still the initiating caller
              if (_refreshPromise === thisRefreshPromise) _refreshPromise = null;
            }
          }
        }
      }

      if (!result.ok && result.error && String(result.error).includes('Messaging gateway offline')) {
        sendToTelegram(`⚠️ וואטסאפ אופליין! פעולה: ${action}`);
        return {
          ok: false,
          error: 'שירות ההודעות אינו זמין כרגע. נסו שוב בעוד רגע.',
          error_code: 'GATEWAY_OFFLINE',
        };
      }

      return result;
    } catch (e) {
      if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
        sendToTelegram(`🔥 שרת גוגל עמוס/כשל (HTML Error Response)`);
        return { ok: false, error: 'השרת עמוס מדי כרגע, אנא נסה שוב בעוד מספר רגעים.', error_code: 'SERVER_BUSY_HTML' };
      }
      return { ok: false, error: 'תגובה לא תקינה מהשרת', error_code: 'PARSE_ERROR' };
    }
  } catch (error: any) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError' || error.message === 'TIMEOUT') {
      return { ok: false, error: 'הבקשה ארכה מדי. אנא בדוק את החיבור לאינטרנט.' };
    }
    const errMsg = error.message || 'Error occurred';
    if (!errMsg.includes('AbortError')) {
      sendToTelegram(`🔌 שגיאת תקשורת קריטית: ${errMsg}`);
    }
    return { ok: false, error: 'בעיה בתקשורת לשרת.' };
  }
};

/* ===============================
   Admin & Core Infrastructure
================================ */

// Core search address utility remains in api.ts as it might be used across components
export const searchAddress = (q: string, lat?: number, lon?: number) =>
  sendToBackend<{ display_name: string, lat: string, lon: string }[]>('searchAddress', { q, lat, lon });

export const getRenderUrlFromSettings = async (): Promise<string> => {
  const response = await sendToBackend<SystemSettings>('getSystemSettings', {}, {
    raw: true,
    timeoutMs: 15_000
  });
  if (!response.ok) {
    console.warn('[WhatsApp login] Could not load the Render URL from GAS settings; using the configured default.');
    return DEFAULT_RENDER_URL;
  }

  const setting = response.data?.WHATSAPP_RENDER_URL || response.data?.WHATSAPPRENDERURL;
  const configuredUrl = typeof setting === 'string' ? setting.trim() : '';
  const renderUrl = (configuredUrl || DEFAULT_RENDER_URL).replace(/\/+$/, '');
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(renderUrl);
  } catch {
    throw new Error('כתובת Render בהגדרות GAS אינה תקינה');
  }
  if (parsedUrl.protocol !== 'https:' || !parsedUrl.hostname || parsedUrl.username || parsedUrl.password) {
    throw new Error('כתובת Render בהגדרות GAS אינה תקינה');
  }
  return renderUrl;
};

const getBridgeProxyData = async (
  bridgeUrl: string,
  healthCheck: boolean = false
): Promise<ApiResponse<any>> => {
  if (!bridgeUrl) return { ok: false, error: 'No Bridge URL' };

  const cleanUrl = bridgeUrl.replace(/\/$/, '');

  // GAS checks the admin session and reads BRIDGE_API_KEY from Script Properties.
  // The browser must never send bridge credentials directly to Render.
  try {
    const res = await sendToBackend<any>('proxyBridgeStatus', { bridgeUrl: cleanUrl, healthCheck });
    if (res?.ok) {
      // GAS wraps the Bridge's { ok, data } response in another API envelope.
      // Normalize it so consumers always receive the actual status payload.
      const bridgeResponse = res.data;
      if (bridgeResponse?.ok === false) {
        return { ...res, ok: false, error: bridgeResponse.error || 'Bridge status unavailable' };
      }
      if (
        bridgeResponse?.ok === true &&
        bridgeResponse.data &&
        typeof bridgeResponse.data === 'object'
      ) {
        return { ...res, data: bridgeResponse.data };
      }
      return res;
    }
    return res || { ok: false, error: 'Bridge status unavailable' };
  } catch (error) {
    console.error('Bridge status proxy failed:', error);
    return { ok: false, error: 'Bridge status unavailable through the authenticated backend' };
  }
};

export const getBridgeStatus = async (bridgeUrl: string, _legacyApiKey?: string): Promise<ApiResponse<any>> =>
  getBridgeProxyData(bridgeUrl);

export const getBridgeHealth = async (bridgeUrl: string): Promise<ApiResponse<any>> =>
  getBridgeProxyData(bridgeUrl, true);

/**
 * Fetches status for both Local and Render bridges simultaneously with timeout protection.
 */
export const getBothBridgeStatuses = async (localUrl: string, renderUrl: string) => {
  // Wrap each call with timeout to prevent hanging
  const withTimeout = (promise: Promise<any>, timeoutMs: number = 8000) => {
    return Promise.race([
      promise,
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Bridge check timeout')), timeoutMs)
      )
    ]);
  };

  const checkBridge = async (url: string, missingMessage: string) => {
    if (!url) return { ok: false, error: missingMessage, health: { ok: false, error: missingMessage } };
    const [status, health] = await Promise.allSettled([
      withTimeout(getBridgeStatus(url)),
      withTimeout(getBridgeHealth(url))
    ]);
    return {
      ...(status.status === 'fulfilled' ? status.value : { ok: false, error: 'Bridge status check failed' }),
      health: health.status === 'fulfilled' ? health.value : { ok: false, error: 'Bridge health check failed' }
    };
  };

  const [localRes, renderRes] = await Promise.allSettled([
    checkBridge(localUrl, 'לא הוגדר URL מקומי'),
    checkBridge(renderUrl, 'לא הוגדר URL לענן')
  ]);

  return {
    local: localRes.status === 'fulfilled' ? localRes.value : { ok: false, error: 'Bridge check failed' },
    render: renderRes.status === 'fulfilled' ? renderRes.value : { ok: false, error: 'Bridge check failed' }
  };
};
