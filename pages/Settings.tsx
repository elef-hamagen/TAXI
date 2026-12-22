import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  getSystemSettings, saveSettings, getSystemHealth, sendToBackend, setTelegramWebhook,
  deleteTelegramWebhook, resetBridgeSession, getBridgeStatus, getManagedTriggerStatus,
  setupManagedTriggers, deleteManagedTriggers, getFirebaseSyncQueueStatus,
  retryFirebaseSyncQueue, forceFirebaseSync
} from '../services/adminApi';
import { initializeApiUrl, getBothBridgeStatuses, DEFAULT_RENDER_URL } from '../services/api';
import { Toast } from '../components/Toast';
import { Save, ArrowLeft, Loader2, CheckCircle, Plus, Trash2, Zap, AlertTriangle, Power, Send, Check, Settings as SettingsIcon, Lightbulb } from 'lucide-react';
import { Checkbox } from '../components/ui/Checkbox';

const CANONICAL_SETTINGS_KEYS = [
  'COMPANY_NAME','STATION_COMMISSION_PCT','PAYMENT_REQUESTS_ENABLED','FREE_RIDES_PER_NEW_DRIVER',
  'VEHICLE_CHECK_MODE','VEHICLE_AUTO_APPROVE','VEHICLE_BLOCK_EXPIRED_TEST','VEHICLE_TEST_WARN_DAYS',
  'ADMIN_EMAIL','ADMIN_PASSWORD','SERVER_SPOT','TARGET_GROUP_JID','TELEGRAM_BOT_TOKEN','TELEGRAM_CHAT_ID',
  'TELEGRAM_WEBHOOK_SECRET','TELEGRAM_WEBHOOK_TOKEN','WHATSAPP_BRIDGE_URL','WHATSAPP_RENDER_URL',
  'WHATSAPP_FALLBACK_URL','BRIDGE_MODE','BRIDGE_API_KEY','WHATSAPP_BRIDGE_URL_UPDATED_AT',
  'WHATSAPP_BRIDGE_URL_UPDATED_BY','WHATSAPP_BRIDGE_TUNNEL_TYPE','GH_API_KEY','GOOGLE_MAPS_API_KEY',
  'BASE_PRICE','PRICE_PER_KM','STATION_PAYMENT_PHONE','STATION_PAYPAL_EMAIL',
  'BRIDGE_HEARTBEAT_INTERVAL_MINUTES','ENABLE_WHATSAPP','REQUIRE_DRIVER_APPROVAL','ENABLE_TELEGRAM',
  'ENABLE_AUTO_BOT','DEFAULT_RADIUS_KM','MAINTENANCE_MODE','TIMEZONE','WHATSAPP_BOT_NUMBER',
  'WHATSAPP_BOT_NUMBER_PASSENGER','WHATSAPP_BOT_NUMBER_DRIVER','WHATSAPP_BOT_NUMBER_ADMIN',
  'SCRIPTS_URL','APP_URL','DRIVER_APP_URL','ADMIN_APP_URL','JWT_SECRET','PEAK_MORNING_START',
  'PEAK_MORNING_END','PEAK_MORNING_MULTIPLIER','PEAK_EVENING_START','PEAK_EVENING_END',
  'PEAK_EVENING_MULTIPLIER','PEAK_NIGHT_START','PEAK_NIGHT_END','PEAK_NIGHT_MULTIPLIER',
  'FIREBASE_PROJECT_ID','FIREBASE_DB_URL','LOGIN_MAX_ATTEMPTS','LOGIN_LOCKOUT_MINUTES','FIREBASE_AUTH_SECRET',
  'MARKETING_BUDGET_GOOGLE','MARKETING_BUDGET_FACEBOOK','MARKETING_BUDGET_INSTAGRAM',
  'FACEBOOK_ADS_ACCOUNT_ID','FACEBOOK_ADS_ACCESS_TOKEN','GOOGLE_ADS_EXTERNAL_SHEET_URL',
  'PUBLISH_TELEGRAM_BOT_TOKEN','PUBLISH_TELEGRAM_CHANNEL_ID','PUBLISH_FACEBOOK_PAGE_ID',
  'PUBLISH_FACEBOOK_PAGE_TOKEN','DISABLE_SETTINGS_CLEANUP','FIREBASE_API_KEY','FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY','WEBAPP_URL','PUBLISH_BLOGGER_BLOG_ID','PUBLISH_GBUSINESS_LOCATION_NAME'
] as const;

const SETTINGS_SECTION_KEYS = {
  payments: ['PAYMENT_REQUESTS_ENABLED', 'FREE_RIDES_PER_NEW_DRIVER'],
  driverApproval: ['REQUIRE_DRIVER_APPROVAL'],
  vehicle: ['VEHICLE_CHECK_MODE', 'VEHICLE_AUTO_APPROVE', 'VEHICLE_BLOCK_EXPIRED_TEST', 'VEHICLE_TEST_WARN_DAYS'],
  bridge: [
    'WHATSAPP_BRIDGE_URL', 'WHATSAPP_RENDER_URL', 'WHATSAPP_FALLBACK_URL', 'BRIDGE_MODE',
    'BRIDGE_API_KEY', 'WHATSAPP_BRIDGE_URL_UPDATED_AT', 'WHATSAPP_BRIDGE_URL_UPDATED_BY',
    'WHATSAPP_BRIDGE_TUNNEL_TYPE', 'BRIDGE_HEARTBEAT_INTERVAL_MINUTES', 'ENABLE_WHATSAPP',
    'WHATSAPP_BOT_NUMBER', 'WHATSAPP_BOT_NUMBER_PASSENGER', 'WHATSAPP_BOT_NUMBER_DRIVER',
    'WHATSAPP_BOT_NUMBER_ADMIN'
  ]
} as const;

const SECTION_SETTING_KEYS: ReadonlySet<string> = new Set<string>(Object.values(SETTINGS_SECTION_KEYS).flat());

const compactSettingKey = (key: string) =>
  String(key || '').replace(/[^a-z0-9]/gi, '').toLowerCase();

const canonicalizeAdminSettings = (raw: Record<string, unknown>) => {
  const result: Record<string, string> = {};
  const entries = Object.entries(raw || {});
  CANONICAL_SETTINGS_KEYS.forEach(canonicalKey => {
    const compactCanonical = compactSettingKey(canonicalKey);
    const exact = entries.find(([key]) => key === canonicalKey);
    const alias = entries.find(([key]) => compactSettingKey(key) === compactCanonical);
    const chosen = exact?.[1] ?? alias?.[1];
    if (chosen !== undefined) result[canonicalKey] = String(chosen ?? '');
  });
  return result;
};

export const Settings: React.FC = () => {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'idle' | 'loading' | 'saving' | 'success'>('loading');
  const [savingSection, setSavingSection] = useState<string | null>(null);
  const [savedSection, setSavedSection] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  const formatKey = (k: string) => k.replace(/_/g, ' ');

  // Dual Bridge Status State
  type SessionStatus = { connected: boolean; error?: string; qr?: string; qrDataUrl?: string; hebrewName?: string };
  type BridgeStatus = {
    available?: boolean;
    connected: boolean;
    statusReady?: boolean;
    uptime?: number;
    error?: string;
    qr?: string;
    sessions?: Record<string, SessionStatus>;
  };
  const [localStatus, setLocalStatus] = useState<BridgeStatus | null>(null);
  const [renderStatus, setRenderStatus] = useState<BridgeStatus | null>(null);
  const [isCheckingBridge, setIsCheckingBridge] = useState(false);
  const [resettingRole, setResettingRole] = useState<'dispatcher' | 'driver' | 'passenger' | null>(null);


  // New Setting State
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');

  // Auto-refresh bridge status every 60 seconds so the page always shows
  // up-to-date connection state (helps catch Render cold-starts early).
  // Render's free tier sleeps after 15 min of inactivity – the keep-alive
  // self-ping in bridge/multi-bot.js runs every 9 min, so 60s polling is plenty.
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const [isWakingUp, setIsWakingUp] = useState(false);
  const [isSettingWebhook, setIsSettingWebhook] = useState(false);
  const [isRunningSystemAction, setIsRunningSystemAction] = useState(false);
  const [triggerStatus, setTriggerStatus] = useState<any>(null);
  const [syncQueueStatus, setSyncQueueStatus] = useState<any>(null);
  const pollIntervalRef = useRef<number | null>(null);
  const savedBridgeUrlsRef = useRef<{ local: string; render: string } | null>(null);
  const savedSettingsRef = useRef<Record<string, string>>({});

  useEffect(() => {
    fetchSettings();
    refreshOperationalStatus();
  }, []);

  useEffect(() => {
    if (!autoRefreshEnabled) {
      if (pollIntervalRef.current !== null) {
        window.clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
      return;
    }
    pollIntervalRef.current = window.setInterval(() => {
      // Silent re-check (no loading spinner for the periodic poll)
      checkBridgeConnection(undefined, true);
    }, 60_000);
    return () => {
      if (pollIntervalRef.current !== null) {
        window.clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
  }, [autoRefreshEnabled, settings]);

  /**
   * Explicitly "wake up" the Render bridge.
   * Render free tier spins down after 15 min of inactivity – the first
   * request after a sleep takes 30–60 s. We do a direct fetch with a
   * 75-second timeout (longer than the standard 8s) to give the server
   * time to spin up.
   */
  const handleWakeUp = async () => {
    const renderUrl = settings['WHATSAPP_RENDER_URL'] || DEFAULT_RENDER_URL;
    if (!renderUrl) {
      setToast({ message: 'לא הוגדר Render URL', type: 'error' });
      return;
    }
    setIsWakingUp(true);
    setRenderStatus({ available: false, connected: false, error: 'מעיר את השרת... (עד 60 שניות)' });
    try {
      const cleanUrl = renderUrl.replace(/\/$/, '');
      // Direct fetch with 75s timeout – longer than the 8s default to allow
      // a Render free-tier instance to spin up from a cold sleep.
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 75_000);
      try {
        const res = await fetch(`${cleanUrl}/health`, {
          method: 'GET',
          signal: controller.signal,
          mode: 'cors'
        });
        window.clearTimeout(timeout);
        if (res.ok) {
          const health = await res.json().catch(() => ({}));
          setRenderStatus({
            available: true,
            connected: false,
            statusReady: false,
            uptime: Number.isFinite(Number(health.uptime)) ? Number(health.uptime) : undefined
          });
          setToast({ message: '✅ השרת הוער בהצלחה!', type: 'success' });
        } else {
          setRenderStatus({ available: false, connected: false, error: `שרת הגיב עם HTTP ${res.status}` });
        }
      } catch (err: any) {
        window.clearTimeout(timeout);
        setRenderStatus({ available: false, connected: false, error: err?.message || 'שגיאת הערה' });
      }
    } finally {
      setIsWakingUp(false);
      checkBridgeConnection();
    }
  };

  const handleSetWebhook = async () => {
    const renderUrl = settings['WHATSAPP_RENDER_URL'] || '';
    if (!renderUrl) {
      setToast({ message: 'הגדר WHATSAPP_RENDER_URL לפני הגדרת Webhook', type: 'error' });
      return;
    }
    setIsSettingWebhook(true);
    try {
      const webhookUrl = renderUrl.replace(/\/$/, '') + '/webhook';
      const res = await setTelegramWebhook(webhookUrl);
      if (res.ok) setToast({ message: '✅ Telegram Webhook הוגדר בהצלחה!', type: 'success' });
      else setToast({ message: 'שגיאה: ' + (res.error || 'לא ידוע'), type: 'error' });
    } finally {
      setIsSettingWebhook(false);
    }
  };

  const handleDeleteWebhook = async () => {
    setIsSettingWebhook(true);
    try {
      await deleteTelegramWebhook();
      setToast({ message: 'Telegram Webhook הוסר', type: 'info' });
    } finally {
      setIsSettingWebhook(false);
    }
  };

  const refreshOperationalStatus = async () => {
    setIsRunningSystemAction(true);
    try {
      const [triggers, queue] = await Promise.all([
        getManagedTriggerStatus(),
        getFirebaseSyncQueueStatus()
      ]);
      if (triggers.ok) setTriggerStatus(triggers.data);
      if (queue.ok) setSyncQueueStatus(queue.data);
      const errors = [triggers, queue].filter(result => !result.ok).map(result => result.error || 'שגיאה לא ידועה');
      if (errors.length) setToast({ message: `שגיאה בטעינת סטטוס תפעולי: ${errors.join('; ')}`, type: 'error' });
    } catch (error) {
      setToast({ message: error instanceof Error ? error.message : 'שגיאה בטעינת סטטוס תפעולי', type: 'error' });
    } finally {
      setIsRunningSystemAction(false);
    }
  };

  const handleInstallManagedTriggers = async () => {
    setIsRunningSystemAction(true);
    try {
      const result = await setupManagedTriggers();
      if (!result.ok) {
        setToast({ message: `התקנת הטריגרים נכשלה: ${result.error || 'בדוק את פרטי הסטטוס'}`, type: 'error' });
      } else {
        setToast({ message: 'טריגרי TAXI SYSTEM הותקנו ונבדקו', type: 'success' });
      }
      await refreshOperationalStatus();
    } catch (error) {
      setToast({ message: error instanceof Error ? error.message : 'שגיאה בהתקנת הטריגרים', type: 'error' });
    } finally {
      setIsRunningSystemAction(false);
    }
  };

  const handleDeleteManagedTriggers = async () => {
    if (!confirm('להסיר רק את טריגרי TAXI SYSTEM? טריגרים אחרים בפרויקט יישארו.')) return;
    setIsRunningSystemAction(true);
    try {
      const result = await deleteManagedTriggers();
      if (result.ok) setToast({ message: `הוסרו ${result.data?.deleted ?? 0} טריגרים מנוהלים`, type: 'success' });
      else setToast({ message: `הסרת טריגרים חלקית: ${result.error || 'בדוק את סטטוס הטריגרים'}`, type: 'error' });
      await refreshOperationalStatus();
    } catch (error) {
      setToast({ message: error instanceof Error ? error.message : 'שגיאה בהסרת הטריגרים', type: 'error' });
    } finally {
      setIsRunningSystemAction(false);
    }
  };

  const handleRetryFirebaseQueue = async () => {
    setIsRunningSystemAction(true);
    try {
      const result = await retryFirebaseSyncQueue();
      if (result.ok) {
        const processed = result.data?.processed ?? 0;
        const requeued = result.data?.requeued ?? 0;
        setToast({ message: `ניסיון הסנכרון הסתיים: ${requeued} כשלונות הוחזרו לתור, ${processed} רשומות עובדו`, type: 'success' });
      } else {
        const details = (result.data?.failures || []).map((failure: any) => `${failure.entityType} ${failure.entityId}: ${failure.error}`).join('; ');
        setToast({ message: `ניסיון הסנכרון נכשל: ${details || result.error || 'בדוק את תור הסנכרון'}`, type: 'error' });
      }
      await refreshOperationalStatus();
    } catch (error) {
      setToast({ message: error instanceof Error ? error.message : 'שגיאה בניסיון חוזר לסנכרון', type: 'error' });
    } finally {
      setIsRunningSystemAction(false);
    }
  };

  const handleForceFirebaseSync = async () => {
    if (!confirm('הסנכרון המלא יעדכן את snapshot ההזמנות הפעילות, הנהגים ונתוני הניהול ב-Firebase. להמשיך?')) return;
    setIsRunningSystemAction(true);
    try {
      const result = await forceFirebaseSync();
      if (result.ok) {
        const orders = result.data?.data?.orders ?? 0;
        const drivers = result.data?.data?.drivers ?? 0;
        setToast({ message: `הסנכרון המלא הסתיים: ${orders} הזמנות ו-${drivers} נהגים`, type: 'success' });
      } else {
        const details = (result.data?.failures || []).map((failure: any) => `${failure.step}: ${failure.error}`).join('; ');
        setToast({ message: `הסנכרון נכשל או הושלם חלקית: ${details || result.error || 'בדוק את הלוגים'}`, type: 'error' });
      }
      await refreshOperationalStatus();
    } catch (error) {
      setToast({ message: error instanceof Error ? error.message : 'שגיאה בסנכרון המלא', type: 'error' });
    } finally {
      setIsRunningSystemAction(false);
    }
  };

  const fetchSettings = async () => {
    setStatus('loading');
    const res = await getSystemSettings({ force: true });
    if (res.ok && res.data) {
      const formattedData = canonicalizeAdminSettings(res.data as Record<string, unknown>);
      if (!Object.prototype.hasOwnProperty.call(formattedData, 'REQUIRE_DRIVER_APPROVAL')) {
        formattedData.REQUIRE_DRIVER_APPROVAL = 'FALSE';
      }
      if (!Object.prototype.hasOwnProperty.call(formattedData, 'PAYMENT_REQUESTS_ENABLED')) {
        formattedData.PAYMENT_REQUESTS_ENABLED = 'FALSE';
      }
      if (!Object.prototype.hasOwnProperty.call(formattedData, 'FREE_RIDES_PER_NEW_DRIVER')) {
        formattedData.FREE_RIDES_PER_NEW_DRIVER = '10';
      }
      if (!Object.prototype.hasOwnProperty.call(formattedData, 'VEHICLE_CHECK_MODE')) {
        formattedData.VEHICLE_CHECK_MODE = 'warn';
      }
      if (!Object.prototype.hasOwnProperty.call(formattedData, 'VEHICLE_AUTO_APPROVE')) {
        formattedData.VEHICLE_AUTO_APPROVE = 'TRUE';
      }
      if (!Object.prototype.hasOwnProperty.call(formattedData, 'VEHICLE_BLOCK_EXPIRED_TEST')) {
        formattedData.VEHICLE_BLOCK_EXPIRED_TEST = 'FALSE';
      }
      if (!Object.prototype.hasOwnProperty.call(formattedData, 'VEHICLE_TEST_WARN_DAYS')) {
        formattedData.VEHICLE_TEST_WARN_DAYS = '30';
      }

      if (!formattedData['WHATSAPP_RENDER_URL']) {
        formattedData['WHATSAPP_RENDER_URL'] = DEFAULT_RENDER_URL;
      }

      setSettings(formattedData);
      savedSettingsRef.current = { ...formattedData };
      savedBridgeUrlsRef.current = {
        local: formattedData['WHATSAPP_BRIDGE_URL'] || '',
        render: formattedData['WHATSAPP_RENDER_URL'] || ''
      };
      // Initialize API URL from settings on load
      const responseData = formattedData;
      const scriptsUrl = responseData['SCRIPTS_URL'] || responseData['SCRIPTS_GAS_URL'] || responseData['WEBAPP_URL'];
      if (scriptsUrl && scriptsUrl.startsWith('https://')) {
        initializeApiUrl(scriptsUrl);
      }
      checkBridgeConnection(formattedData);
    } else {
      setToast({ message: 'שגיאה בטעינת הגדרות', type: 'error' });
    }
    setStatus('idle');
  };

  const checkBridgeConnection = async (
    currentSettings?: Record<string, string>,
    silent: boolean = false
  ) => {
    if (!silent) setIsCheckingBridge(true);
    if (!silent) {
      setLocalStatus(null);
      setRenderStatus(null);
    }

    try {
      const activeSettings = currentSettings || settings;
      const localUrl = activeSettings['WHATSAPP_BRIDGE_URL'];
      const renderUrl = activeSettings['WHATSAPP_RENDER_URL'];
      
      // If no URLs configured, show placeholder state
      if (!localUrl && !renderUrl) {
        setLocalStatus({ connected: false, error: 'לא הוגדר URL' });
        setRenderStatus({ connected: false, error: 'לא הוגדר URL' });
        setIsCheckingBridge(false);
        return;
      }
      
      const res = await getBothBridgeStatuses(localUrl, renderUrl);
      
      // Process local bridge result
      if (res.local) {
        const statusData = res.local.ok ? res.local.data : null;
        const healthData = res.local.health?.ok ? res.local.health.data : null;
        const available = !!healthData || !!statusData;
        setLocalStatus({
          available,
          connected: !!statusData?.connected,
          statusReady: !!statusData,
          uptime: Number.isFinite(Number(healthData?.uptime)) ? Number(healthData.uptime) : undefined,
          qr: statusData?.qr || undefined,
          sessions: statusData?.userData?.roles || statusData?.user_data?.roles || {},
          error: !available ? res.local.error || res.local.health?.error || 'הגשר לא מגיב' : undefined
        });
      } else {
        setLocalStatus({ connected: false, error: 'שגיאה בבדיקה' });
      }

      // Process render bridge result
      if (res.render) {
        const statusData = res.render.ok ? res.render.data : null;
        const healthData = res.render.health?.ok ? res.render.health.data : null;
        const available = !!healthData || !!statusData;
        setRenderStatus({
          available,
          connected: !!statusData?.connected,
          statusReady: !!statusData,
          uptime: Number.isFinite(Number(healthData?.uptime)) ? Number(healthData.uptime) : undefined,
          qr: statusData?.qr || undefined,
          sessions: statusData?.userData?.roles || statusData?.user_data?.roles || {},
          error: !available ? res.render.error || res.render.health?.error || 'הגשר לא מגיב' : undefined
        });
      } else {
        setRenderStatus({ connected: false, error: 'שגיאה בבדיקה' });
      }
      
      // Log to console for debugging
      console.log('Bridge status check completed:', { local: res.local, render: res.render });
    } catch (e: any) {
      const errMsg = e?.message || String(e);
      const displayError = errMsg.length > 50 ? 'שגיאת תקשורת' : errMsg;
      setLocalStatus({ available: false, connected: false, error: displayError });
      setRenderStatus({ available: false, connected: false, error: displayError });
      console.error('Bridge check error:', e);
    } finally {
      if (!silent) setIsCheckingBridge(false);
      setLastChecked(new Date());
    }
  };

  const handleResetWhatsAppSession = async (role: 'dispatcher' | 'driver' | 'passenger') => {
    const mode = settings['BRIDGE_MODE'] || 'AUTO';
    const localUrl = settings['WHATSAPP_BRIDGE_URL'];
    const renderUrl = settings['WHATSAPP_RENDER_URL'];
    const bridgeUrl = mode === 'LOCAL'
      ? (localUrl || renderUrl)
      : (renderUrl || localUrl);
    const targetIsRender = mode === 'LOCAL' ? !localUrl && !!renderUrl : !!renderUrl;
    if (!bridgeUrl) {
      setToast({ message: 'לא הוגדר URL לגשר WhatsApp', type: 'error' });
      return;
    }
    setToast({ message: `מכין QR חדש עבור ${role === 'dispatcher' ? 'מערכת' : role === 'driver' ? 'נהג' : 'נוסע'}...`, type: 'info' });
    setResettingRole(role);
    try {
      const res = await resetBridgeSession(bridgeUrl, role);
      if (!res.ok) {
        setToast({ message: res.error || 'איפוס החשבון נכשל', type: 'error' });
        return;
      }

      setToast({ message: 'האיפוס אושר. ממתין ל־QR מה־bridge...', type: 'info' });
      const deadline = Date.now() + 60_000;
      let lastError = '';
      while (Date.now() < deadline) {
        const statusPromise = getBridgeStatus(bridgeUrl);
        let statusTimeoutId: number | undefined;
        const statusTimeout = new Promise<never>((_, reject) => {
          statusTimeoutId = window.setTimeout(() => reject(new Error('Bridge status check timed out')), 8000);
        });
        let statusResult;
        try {
          statusResult = await Promise.race([statusPromise, statusTimeout]);
        } catch (error: any) {
          lastError = error?.message || 'Bridge status check failed';
          await new Promise(resolve => window.setTimeout(resolve, 2000));
          continue;
        } finally {
          if (statusTimeoutId !== undefined) window.clearTimeout(statusTimeoutId);
        }

        if (!statusResult.ok || !statusResult.data) {
          lastError = statusResult.error || 'Bridge status is unavailable';
          await new Promise(resolve => window.setTimeout(resolve, 2000));
          continue;
        }

        const data = statusResult.data;
        const sessions = data.userData?.roles || data.user_data?.roles || {};
        const roleStatus = sessions[role];
        const nextStatus = {
          available: true,
          connected: !!data.connected,
          statusReady: true,
          qr: undefined,
          sessions
        };
        if (targetIsRender) setRenderStatus(nextStatus);
        else setLocalStatus(nextStatus);

        if (roleStatus?.connected) {
          setToast({ message: 'החשבון התחבר בהצלחה. אין צורך לסרוק QR.', type: 'success' });
          return;
        }
        if (roleStatus?.qrDataUrl || roleStatus?.qr) {
          setToast({ message: 'ה־QR מוכן. סרקו אותו כעת מהטלפון.', type: 'success' });
          return;
        }
        lastError = roleStatus?.error || '';
        await new Promise(resolve => window.setTimeout(resolve, 2000));
      }

      setToast({
        message: lastError
          ? `ה־bridge לא הצליח להכין QR: ${lastError}`
          : 'השרת אישר את האיפוס אך לא יצר QR בתוך 60 שניות. בדוק את לוגי ה־bridge ופריסת השרת.',
        type: 'error'
      });
    } finally {
      setResettingRole(null);
      checkBridgeConnection(undefined, true);
    }
  };


  const bridgeMeta = {
    url: settings['WHATSAPP_BRIDGE_URL'] || '',
    updatedAt: settings['WHATSAPP_BRIDGE_URL_UPDATED_AT'] || '',
    updatedBy: settings['WHATSAPP_BRIDGE_URL_UPDATED_BY'] || '',
    tunnelType: settings['WHATSAPP_BRIDGE_TUNNEL_TYPE'] || ''
  };

  const handleSave = async (sectionId?: string, sectionKeys?: readonly string[]) => {
    const isFullSave = !sectionId;
    const baseline = savedSettingsRef.current;
    const candidateKeys = isFullSave
      ? Object.keys(settings)
      : [...new Set([...Object.keys(settings), ...Object.keys(baseline)])].filter(key => sectionKeys?.includes(key));
    const settingsToSave: Record<string, string> = {};
    const deleteKeys: string[] = [];
    candidateKeys.forEach(key => {
      if (Object.prototype.hasOwnProperty.call(settings, key)) {
        if (settings[key] !== baseline[key]) settingsToSave[key] = settings[key];
      } else if (Object.prototype.hasOwnProperty.call(baseline, key)) {
        deleteKeys.push(key);
      }
    });
    if (isFullSave) Object.assign(settingsToSave, settings);

    if (!isFullSave && !Object.keys(settingsToSave).length && !deleteKeys.length) {
      setToast({ message: 'אין שינויים לשמירה בחלק זה.', type: 'info' });
      return;
    }

    const validationKeys = new Set(isFullSave ? Object.keys(settings) : Object.keys(settingsToSave));
    if (validationKeys.has('FREE_RIDES_PER_NEW_DRIVER')) {
      const freeRidesValue = settingsToSave.FREE_RIDES_PER_NEW_DRIVER ?? settings.FREE_RIDES_PER_NEW_DRIVER ?? '';
      const freeRides = Number(freeRidesValue);
      if (!/^\d+$/.test(freeRidesValue) || !Number.isSafeInteger(freeRides)) {
        setToast({ message: 'מספר הנסיעות החינמיות חייב להיות מספר שלם שאינו שלילי.', type: 'error' });
        return;
      }
    }
    if (validationKeys.has('VEHICLE_TEST_WARN_DAYS')) {
      const vehicleWarnDaysValue = settingsToSave.VEHICLE_TEST_WARN_DAYS ?? settings.VEHICLE_TEST_WARN_DAYS ?? '';
      const vehicleWarnDays = Number(vehicleWarnDaysValue);
      if (!/^\d+$/.test(vehicleWarnDaysValue) || !Number.isInteger(vehicleWarnDays) || vehicleWarnDays < 1 || vehicleWarnDays > 365) {
        setToast({ message: 'מספר ימי האזהרה לטסט חייב להיות מספר שלם בין 1 ל-365.', type: 'error' });
        return;
      }
    }

    setSavingSection(sectionId || 'all');
    setStatus('saving');
    const bridgeUrlsBeforeSave = savedBridgeUrlsRef.current;
    const bridgeSettingsIncluded = isFullSave ||
      Object.prototype.hasOwnProperty.call(settingsToSave, 'WHATSAPP_BRIDGE_URL') ||
      Object.prototype.hasOwnProperty.call(settingsToSave, 'WHATSAPP_RENDER_URL') ||
      deleteKeys.includes('WHATSAPP_BRIDGE_URL') ||
      deleteKeys.includes('WHATSAPP_RENDER_URL');
    const bridgeUrlsChanged = bridgeSettingsIncluded && !!bridgeUrlsBeforeSave && (
      bridgeUrlsBeforeSave.local !== (settings['WHATSAPP_BRIDGE_URL'] || '') ||
      bridgeUrlsBeforeSave.render !== (settings['WHATSAPP_RENDER_URL'] || '')
    );
    let res;
    try {
      res = await saveSettings(settingsToSave, isFullSave ? 'full' : 'patch', deleteKeys);
    } catch (error) {
      setStatus('idle');
      setSavingSection(null);
      setToast({
        message: `שגיאה בשמירת ההגדרות: ${error instanceof Error ? error.message : 'שגיאת תקשורת'}`,
        type: 'error'
      });
      return;
    }

    if (res.ok) {
      let savedSettings;
      try {
        savedSettings = await getSystemSettings({ force: true });
      } catch (error) {
        setStatus('idle');
        setSavingSection(null);
        setToast({
          message: `ההגדרות נשלחו לשמירה, אך לא ניתן לאמת אותן מול השרת: ${error instanceof Error ? error.message : 'שגיאת תקשורת'}`,
          type: 'error'
        });
        return;
      }

      const paymentSettingChanged = isFullSave ||
        Object.prototype.hasOwnProperty.call(settingsToSave, 'PAYMENT_REQUESTS_ENABLED') ||
        deleteKeys.includes('PAYMENT_REQUESTS_ENABLED');
      const expectedPaymentRequests = String(
        settingsToSave.PAYMENT_REQUESTS_ENABLED ?? settings.PAYMENT_REQUESTS_ENABLED ?? 'FALSE'
      ).trim().toUpperCase();
      const savedPaymentRequests = String(savedSettings.data?.PAYMENT_REQUESTS_ENABLED ?? '').trim().toUpperCase();
      if (paymentSettingChanged && (!savedSettings.ok || savedPaymentRequests !== expectedPaymentRequests)) {
        setStatus('idle');
        setSavingSection(null);
        setToast({ message: 'שמירת בקשות התשלום לא אומתה. ההגדרה לא סונכרנה לערך שנבחר.', type: 'error' });
        return;
      }

      // Update API URL from settings if SCRIPTS_URL or SCRIPTS_GAS_URL is provided
      const scriptsUrl = settingsToSave['SCRIPTS_URL'] || settingsToSave['SCRIPTS_GAS_URL'] ||
        settingsToSave['WEBAPP_URL'] || (isFullSave ? settings['SCRIPTS_URL'] || settings['SCRIPTS_GAS_URL'] || settings['WEBAPP_URL'] : '');
      if (scriptsUrl && scriptsUrl.startsWith('https://')) {
        initializeApiUrl(scriptsUrl);
      }
      if (isFullSave) {
        savedSettingsRef.current = { ...settings };
      } else {
        savedSettingsRef.current = { ...baseline, ...settingsToSave };
        deleteKeys.forEach(key => delete savedSettingsRef.current[key]);
      }
      savedBridgeUrlsRef.current = {
        local: savedSettingsRef.current['WHATSAPP_BRIDGE_URL'] || '',
        render: savedSettingsRef.current['WHATSAPP_RENDER_URL'] || ''
      };
      setStatus('success');
      setSavedSection(sectionId || 'all');
      setSavingSection(null);
      setTimeout(() => {
        setStatus('idle');
        setSavedSection(null);
      }, 2000);
      if (res.message) setToast({ message: res.message, type: 'info' });
      if (bridgeUrlsChanged) checkBridgeConnection(settings);
    } else {
      setStatus('idle');
      setSavingSection(null);
      setToast({ message: 'שגיאה בשמירה: ' + res.error, type: 'error' });
    }
  };

  const getRawEditorSettingKeys = () =>
    [...new Set([...Object.keys(settings), ...Object.keys(savedSettingsRef.current)])]
      .filter(key => !SECTION_SETTING_KEYS.has(key));

  const renderSectionSave = (sectionId: string, keys: readonly string[]) => (
    <div className="flex justify-end">
      <button
        type="button"
        onClick={() => handleSave(sectionId, keys)}
        disabled={status === 'saving' || status === 'loading'}
        className="admin-button-primary admin-primary-button inline-flex min-h-11 items-center gap-2 disabled:opacity-50"
      >
        {savingSection === sectionId
          ? <Loader2 className="animate-spin" size={18} />
          : savedSection === sectionId ? <Check size={18} /> : <Save size={18} />}
        {savingSection === sectionId ? 'שומר...' : savedSection === sectionId ? 'נשמר!' : 'שמור הגדרות'}
      </button>
    </div>
  );

  const handleDelete = (key: string) => {
    if (confirm(`למחוק את המפתח "${key}"?`)) {
      const next = { ...settings };
      delete next[key];
      setSettings(next);
    }
  };

  const handleAdd = () => {
    if (!newKey.trim()) return;
    if (settings[newKey]) {
      setToast({ message: 'מפתח זה כבר קיים!', type: 'error' });
      return;
    }
    setSettings({ ...settings, [newKey]: newValue });
    setNewKey('');
    setNewValue('');
  };

  const getType = (key: string) => {
    const k = key.toUpperCase();
    if (k.includes('KEY') || k.includes('PASSWORD') || k.includes('TOKEN') || k.includes('SECRET')) return 'password';
    // List of fields that are strictly numeric
    const numericFields = [
      'STATION_COMMISSION_PCT', 'DEFAULT_RADIUS_KM', 'BASE_PRICE', 'PRICE_PER_KM',
      'CACHE_TTL_DASHBOARD', 'CACHE_TTL_ORDERS', 'CACHE_TTL_DRIVERS',
      'MAX_LOGIN_ATTEMPTS', 'LOGIN_LOCKOUT_SEC', 'ORDER_RATE_LIMIT_SEC',
      'FORCE_SYNC_LIMIT', 'BRIDGE_HEARTBEAT_INTERVAL_MINUTES', 'LAST_ORDER_ID'
    ];
    if (numericFields.includes(k) || ((k.endsWith('_PCT') || k.endsWith('_SEC') || k.endsWith('_MINUTES')) && !k.includes('project') && !k.includes('jid'))) return 'number';
    return 'text';
  };

  return (
    <div className="admin-settings-page min-h-screen bg-slate-50 p-2 md:p-10 font-sans" dir="rtl">
      <div className="admin-settings-card max-w-4xl mx-auto bg-white rounded-[3rem] shadow-xl border border-gray-100 overflow-hidden">

        {/* Header */}
        <header className="admin-settings-header p-8 border-b border-gray-100 flex items-center justify-between bg-white sticky top-0 z-10">
          <div>
            <h1 className="text-3xl font-black text-slate-900">הגדרות מערכת (Raw Editor)</h1>
            <p className="text-gray-500 text-sm">עריכה ישירה של נתוני הגוגל-שיטס</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={fetchSettings} className="admin-action-sync admin-button-secondary inline-flex min-h-11 items-center gap-2">
              <Loader2 className={status === 'loading' ? "animate-spin" : ""} size={20} />
              רענן
            </button>
            <button type="button" onClick={async () => {
              if (!confirm('ההתקנה תיצור גיבוי של הגיליון, תשלים ותאמת סכמות, תתקין ותבדוק טריגרים, תגבה את הקרנות Firebase לגיליונות גיבוי, ואז תריץ סנכרון מלא. הסנכרון מחליף את הקרנת active_orders ב-Firebase ומעדכן את הנהגים. להמשיך?')) return;
              setStatus('saving');
              try {
                const res = await sendToBackend<any>('setupSystem', {}, { timeoutMs: 300000 });
                if (res.ok) {
                  const completedSteps = (res.data?.steps || []).filter((step: any) => step.ok).map((step: any) => step.name);
                  const initStep = (res.data?.steps || []).find((step: any) => step.name === 'systemInit');
                  const warnings = initStep?.data?.warnings || [];
                  setToast({
                    message: [
                      `ההתקנה הושלמה. שלבים שאומתו: ${completedSteps.join(', ') || 'לא התקבל פירוט שלבים'}`,
                      warnings.length ? `אזהרות תצורה: ${warnings.join('; ')}` : ''
                    ].filter(Boolean).join(' | '),
                    type: warnings.length ? 'info' : 'success'
                  });
                  await fetchSettings();
                } else {
                  const steps = res.data?.steps || [];
                  const failedStep = steps.find((step: any) => !step.ok);
                  const nestedFailure = failedStep?.data?.steps?.find((step: any) => !step.ok);
                  const downstreamFailures = failedStep?.data?.failures;
                  const detail = nestedFailure
                    ? `${failedStep.name}/${nestedFailure.name}: ${nestedFailure.error || 'נכשל'}`
                    : downstreamFailures?.length
                      ? `${failedStep.name}: ${downstreamFailures.map((failure: any) => `${failure.step}: ${failure.error}`).join('; ')}`
                      : failedStep?.data?.missing?.length || failedStep?.data?.duplicates?.length || failedStep?.data?.invalid?.length
                        ? `${failedStep.name}: ${[
                          failedStep.data.missing?.length ? `חסרים: ${failedStep.data.missing.join(', ')}` : '',
                          failedStep.data.duplicates?.length ? `כפולים: ${failedStep.data.duplicates.join(', ')}` : '',
                          failedStep.data.invalid?.length ? `לא תקינים: ${failedStep.data.invalid.map((trigger: any) => trigger.handler).join(', ')}` : ''
                        ].filter(Boolean).join('; ')}`
                    : failedStep
                      ? `${failedStep.name}: ${failedStep.error || 'נכשל'}`
                      : res.error || 'בדוק את דוח השלבים';
                  setToast({ message: `ההתקנה נעצרה: ${detail}`, type: 'error' });
                }
              } catch (error) {
                setToast({ message: error instanceof Error ? error.message : 'שגיאה בהרצת התקנת המערכת', type: 'error' });
              } finally {
                setStatus('idle');
              }
            }} disabled={status === 'saving'} className="admin-action-setup admin-button-secondary inline-flex min-h-11 items-center gap-2">
              <Zap size={20} />
              התקן
            </button>
            <button type="button" onClick={() => handleSave()} disabled={status === 'saving'} className="admin-button-primary admin-primary-button inline-flex min-h-11 items-center gap-2">
              {status === 'saving' ? <Loader2 className="animate-spin" size={20} /> : <Save size={20} />}
              {status === 'success' ? 'נשמר!' : 'שמור שינויים'}
            </button>
            <Link to="/admin" className="admin-button-secondary inline-flex min-h-11 items-center gap-2"><ArrowLeft size={20} />חזרה</Link>
          </div>
        </header>

        <div className="admin-settings-content p-8 space-y-8">

          <section className="rounded-3xl border border-emerald-200 bg-emerald-50/60 p-5 space-y-4">
            <div>
              <h2 className="text-lg font-black text-slate-900">תשלומי נהגים ותקופת הפיילוט</h2>
              <p className="mt-1 text-sm text-slate-600">
                ההגדרות נאכפות גם בשרת. כשהבקשה כבויה, הנהג עובר ישירות לפרטי הנסיעה; נסיעות בתקופה זו אינן מנוכות ממכסת ההטבה.
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-100 bg-white p-4 space-y-4">
              <Checkbox
                checked={String(settings.PAYMENT_REQUESTS_ENABLED ?? 'FALSE').trim().toUpperCase() !== 'FALSE'}
                onChange={(checked) => setSettings({
                  ...settings,
                  PAYMENT_REQUESTS_ENABLED: checked ? 'TRUE' : 'FALSE'
                })}
                label="בקשות תשלום פעילות (כבוי כברירת מחדל)"
                color="emerald"
                size="md"
              />
              <div className="max-w-sm">
                <label htmlFor="free-rides-per-new-driver" className="mb-2 block text-sm font-bold text-slate-700">
                  מספר נסיעות חינם לכל נהג חדש
                </label>
                <input
                  id="free-rides-per-new-driver"
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm font-bold text-slate-900"
                  value={settings.FREE_RIDES_PER_NEW_DRIVER ?? '10'}
                  onChange={(event) => setSettings({
                    ...settings,
                    FREE_RIDES_PER_NEW_DRIVER: event.target.value
                  })}
                />
                <p className="mt-1 text-xs text-slate-500">
                  המכסה ניתנת פעם אחת בעת הרשמת נהג חדש; נסיעה נספרת לאחר השלמתה.
                </p>
              </div>
            </div>
            {renderSectionSave('payments', SETTINGS_SECTION_KEYS.payments)}
          </section>

          <section className="rounded-3xl border border-amber-200 bg-amber-50/60 p-5 space-y-3">
            <div>
              <h2 className="text-lg font-black text-slate-900">אישור נהגים חדשים</h2>
              <p className="mt-1 text-sm text-slate-600">
                ברירת המחדל היא הפעלת נהג מיד לאחר אימות מספר הטלפון בוואטסאפ.
                ניתן לדרוש אישור מנהל תחנה לפני שהנהג יוכל להתחבר ולקבל נסיעות.
              </p>
            </div>
            <div className="rounded-2xl border border-amber-100 bg-white p-4">
              <Checkbox
                checked={String(settings.REQUIRE_DRIVER_APPROVAL || 'FALSE').trim().toUpperCase() === 'TRUE'}
                onChange={(checked) => setSettings({
                  ...settings,
                  REQUIRE_DRIVER_APPROVAL: checked ? 'TRUE' : 'FALSE'
                })}
                label="לדרוש אישור מנהל תחנה לנהגים חדשים"
                color="amber"
                size="md"
              />
            </div>
            {renderSectionSave('driverApproval', SETTINGS_SECTION_KEYS.driverApproval)}
          </section>

          <section className="rounded-3xl border border-blue-200 bg-blue-50/60 p-5 space-y-4">
            <div>
              <h2 className="text-lg font-black text-slate-900">אימות רכב ואישור אוטומטי</h2>
              <p className="mt-1 text-sm text-slate-600">השרת בודק את הרכב ומחליט אם לאשר נהג או להעביר את הבקשה לבדיקה ידנית.</p>
            </div>
            <fieldset className="rounded-2xl border border-blue-100 bg-white p-4 space-y-3">
              <legend className="px-1 text-sm font-bold text-slate-700">מצב בדיקת רכב</legend>
              {([
                ['off', 'כבוי', 'לא מתבצעת בדיקת רכב במהלך ההרשמה.'],
                ['warn', 'אזהרה בלבד', 'הבדיקה מציגה מידע למנהל ואינה חוסמת הרשמה.'],
                ['block', 'חסימה', 'השרת יכול לחסום רישום לפי תוצאת הבדיקה וההגדרות.']
              ] as const).map(([value, label, description]) => (
                <label key={value} className="flex items-start gap-3 rounded-xl border border-slate-100 p-3">
                  <input
                    type="radio"
                    name="vehicle-check-mode"
                    value={value}
                    checked={(settings.VEHICLE_CHECK_MODE || 'warn') === value}
                    onChange={() => setSettings({ ...settings, VEHICLE_CHECK_MODE: value })}
                    className="mt-1"
                  />
                  <span><span className="block font-bold text-slate-900">{label}</span><span className="text-sm text-slate-600">{description}</span></span>
                </label>
              ))}
            </fieldset>
            <div className="rounded-2xl border border-blue-100 bg-white p-4 space-y-4">
              <div>
                <Checkbox
                  checked={String(settings.VEHICLE_AUTO_APPROVE ?? 'TRUE').trim().toUpperCase() === 'TRUE'}
                  onChange={checked => setSettings({ ...settings, VEHICLE_AUTO_APPROVE: checked ? 'TRUE' : 'FALSE' })}
                  label="אשר אוטומטית נהג שהרכב שלו נמצא במאגר והטסט בתוקף"
                  color="emerald"
                  size="md"
                  disabled={(settings.VEHICLE_CHECK_MODE || 'warn') === 'off'}
                />
                <p className="mr-8 mt-1 text-xs text-slate-500">הרכב נמצא במאגר מוניות פעילות והתוקף בתוקף. המאגר אינו מוכיח שהנהג הוא בעל הרכב</p>
              </div>
              <Checkbox
                checked={String(settings.VEHICLE_BLOCK_EXPIRED_TEST ?? 'FALSE').trim().toUpperCase() === 'TRUE'}
                onChange={checked => setSettings({ ...settings, VEHICLE_BLOCK_EXPIRED_TEST: checked ? 'TRUE' : 'FALSE' })}
                label="חסום רכב עם טסט שפג"
                color="amber"
                size="md"
                disabled={(settings.VEHICLE_CHECK_MODE || 'warn') !== 'block'}
              />
              <div className="max-w-sm">
                <label htmlFor="vehicle-test-warn-days" className="mb-2 block text-sm font-bold text-slate-700">ימים להצגת אזהרה לפני פקיעת הטסט</label>
                <input
                  id="vehicle-test-warn-days"
                  type="number"
                  min="1"
                  max="365"
                  step="1"
                  inputMode="numeric"
                  value={settings.VEHICLE_TEST_WARN_DAYS ?? '30'}
                  onChange={event => setSettings({ ...settings, VEHICLE_TEST_WARN_DAYS: event.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm font-bold text-slate-900"
                />
              </div>
            </div>
            {renderSectionSave('vehicle', SETTINGS_SECTION_KEYS.vehicle)}
          </section>

          <section className="rounded-3xl border border-indigo-100 bg-indigo-50/50 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-black text-slate-900">תפעול מערכת וסנכרון</h2>
                <p className="text-xs text-slate-600 mt-1">ניהול טריגרים של המערכת ומעקב אחר סנכרון Firebase. טריגרים אחרים בפרויקט אינם מושפעים.</p>
              </div>
              <button
                type="button"
                onClick={refreshOperationalStatus}
                disabled={isRunningSystemAction}
                className="admin-action-sync admin-button-secondary inline-flex min-h-11 items-center gap-2 text-sm disabled:opacity-50"
              >
                <Loader2 size={16} className={isRunningSystemAction ? 'animate-spin' : ''} />
                רענן סטטוס
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-black text-slate-900">טריגרים אוטומטיים</h3>
                  <span className={`text-xs font-black ${triggerStatus?.ok ? 'text-green-700' : 'text-amber-700'}`}>
                    {triggerStatus
                      ? `${triggerStatus.configuredCount}/${triggerStatus.expectedCount} פעילים`
                      : 'לא נטען'}
                  </span>
                </div>
                {triggerStatus?.missing?.length > 0 && (
                  <p className="text-xs text-amber-800">חסרים: {triggerStatus.missing.join(', ')}</p>
                )}
                {triggerStatus?.duplicates?.length > 0 && (
                  <p className="text-xs text-red-700">כפולים: {triggerStatus.duplicates.join(', ')}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleInstallManagedTriggers}
                    disabled={isRunningSystemAction}
                    className="admin-action-setup min-h-11 rounded-xl bg-slate-800 px-4 text-sm font-bold disabled:opacity-50"
                  >
                    התקן / תקן טריגרים
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteManagedTriggers}
                    disabled={isRunningSystemAction}
                    className="admin-danger-button admin-danger-button--solid min-h-11 rounded-xl px-4 text-sm font-bold disabled:opacity-50"
                  >
                    הסר טריגרים מנוהלים
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-black text-slate-900">תור סנכרון Firebase</h3>
                  <span className={`text-xs font-black ${(syncQueueStatus?.failed || 0) > 0 ? 'text-amber-700' : 'text-green-700'}`}>
                    {syncQueueStatus
                      ? `${syncQueueStatus.pending} ממתינים · ${syncQueueStatus.failed} נכשלו`
                      : 'לא נטען'}
                  </span>
                </div>
                <p className="text-xs text-slate-600">
                  מוכנים לניסיון: {syncQueueStatus?.due ?? '—'} · הושלמו: {syncQueueStatus?.done ?? '—'}
                </p>
                {syncQueueStatus?.failures?.length > 0 && (
                  <p className="text-xs text-red-700">
                    כשל אחרון: {syncQueueStatus.failures[0].entityType} {syncQueueStatus.failures[0].entityId} — {syncQueueStatus.failures[0].lastError}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleRetryFirebaseQueue}
                    disabled={isRunningSystemAction}
                    className="admin-action-sync min-h-11 rounded-xl bg-slate-800 px-4 text-sm font-bold disabled:opacity-50"
                  >
                    נסה שוב רשומות שנכשלו
                  </button>
                  <button
                    type="button"
                    onClick={handleForceFirebaseSync}
                    disabled={isRunningSystemAction}
                    className="admin-action-sync min-h-11 rounded-xl bg-slate-800 px-4 text-sm font-bold disabled:opacity-50"
                  >
                    סנכרון מלא עכשיו
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Script URL Setup Hint */}
          <div className="p-4 rounded-xl border border-blue-200 bg-blue-50 flex gap-3 min-w-0">
            <AlertTriangle className="text-blue-600 shrink-0" size={20} />
            <div className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
              <p className="mb-1 flex items-center gap-2 font-bold text-blue-900">
                <SettingsIcon size={15} aria-hidden="true" />
                הגדרת Script URL
              </p>
              <p className="text-blue-800 text-xs">
                אם קיבלת שגיאה "כתובת השרת לא הוגדרה", הוסף את ה-Google Apps Script URL כ-<code className="bg-blue-100 px-1 rounded">SCRIPTS_URL</code> או <code className="bg-blue-100 px-1 rounded">SCRIPTS_GAS_URL</code> בהגדרות למטה ועדכנו את השרת.
                <br />
                דוגמה: <code className="bg-blue-100 px-1.5 py-0.5 text-xs font-mono break-all">https://script.google.com/macros/s/YOUR_ID/exec</code>
              </p>
            </div>
          </div>
          {/* Bridge Redundancy & Status */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">סטטוס גשר ווטסאפ</h3>
                {lastChecked && (
                  <p className="text-[10px] text-slate-400 font-bold mt-1">
                    נבדק לאחרונה: {lastChecked.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    {autoRefreshEnabled && ' • רענון אוטומטי כל 60 שניות'}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleWakeUp}
                  disabled={isWakingUp || isCheckingBridge}
                  className="admin-action-sync min-h-11 flex items-center gap-2 px-4 rounded-xl font-bold text-sm disabled:opacity-50 transition-all"
                  title="שולח בקשה ארוכה (75 שניות) כדי להעיר את שרת Render ממצב שינה"
                >
                  <Power size={16} className={isWakingUp ? 'animate-pulse' : ''} />
                  {isWakingUp ? 'מעיר...' : 'הער שרת'}
                </button>
                <div className="px-3 py-2 bg-slate-100 rounded-xl">
                  <Checkbox
                    checked={autoRefreshEnabled}
                    onChange={setAutoRefreshEnabled}
                    label="רענון אוטומטי"
                    color="indigo"
                    size="sm"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => checkBridgeConnection()}
                  disabled={isCheckingBridge}
                  className="admin-action-sync min-h-11 flex items-center gap-2 px-4 rounded-xl font-bold text-sm disabled:opacity-50 transition-all"
                >
                  <Loader2 size={16} className={isCheckingBridge ? 'animate-spin' : ''} />
                  {isCheckingBridge ? 'בודק...' : 'בדוק שוב'}
                </button>
              </div>
            </div>
            <p className="flex items-start gap-2 text-[10px] text-slate-500 leading-relaxed">
              <Lightbulb size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span><b>טיפ:</b> שרת Render בתוכנית החינמית נרדם אחרי 15 דקות ללא פעילות.
              שרת ה-keep-alive ב-<code className="bg-slate-100 px-1 rounded">bridge/multi-bot.js</code> שולח ping כל 10 דקות.
              אם הסטטוס מציג "לא מגיב" – לחץ <b>הער שרת</b> והמתן עד 60 שניות.</span>
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Local Bridge Card */}
              <div className={`p-5 rounded-3xl border ${localStatus?.available ? localStatus.connected ? 'bg-green-50 border-green-200' : 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'} transition-all`}>
                <div className="flex justify-between items-start mb-4">
                  <div className="flex items-center gap-3">
                    <div className={`p-2.5 rounded-2xl ${localStatus?.available ? localStatus.connected ? 'bg-green-100 text-green-600' : 'bg-amber-100 text-amber-600' : 'bg-slate-200 text-slate-500'}`}>
                      <Zap size={20} className={isCheckingBridge ? 'animate-pulse' : ''} />
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-800">גשר מקומי (Local)</h3>
                      <p className={`text-[10px] font-bold ${localStatus?.available ? localStatus.connected ? 'text-green-600' : 'text-amber-600' : 'text-slate-400'}`}>
                        {localStatus?.available
                          ? `שרת זמין${localStatus.uptime !== undefined ? ` · uptime ${localStatus.uptime}s` : ''}`
                          : localStatus?.error || 'לא בדוק עדיין'}
                      </p>
                      {localStatus?.available && (
                        <p className="text-[10px] font-bold text-slate-500">
                          {!localStatus.statusReady
                            ? 'סטטוס WhatsApp לא זמין'
                            : localStatus.connected ? 'כל חשבונות WhatsApp מחוברים' : 'חלק מחשבונות WhatsApp מנותקים'}
                        </p>
                      )}
                    </div>
                  </div>
                  {localStatus?.qr && !localStatus.connected && (
                    <div className="bg-white p-1.5 rounded-xl border border-slate-200 shadow-sm">
                      <img src={localStatus.qr} className="w-16 h-16" alt="QR" />
                    </div>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 font-mono mb-1 truncate">{settings['WHATSAPP_BRIDGE_URL'] || 'לא הוגדר URL מקומי'}</p>
              </div>

              {/* Cloud Bridge Card (Render) */}
              <div className={`p-5 rounded-3xl border ${renderStatus?.available ? renderStatus.connected ? 'bg-blue-50 border-blue-200' : 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'} transition-all`}>
                <div className="flex justify-between items-start mb-4">
                  <div className="flex items-center gap-3">
                    <div className={`p-2.5 rounded-2xl ${renderStatus?.available ? renderStatus.connected ? 'bg-blue-100 text-blue-600' : 'bg-amber-100 text-amber-600' : 'bg-slate-200 text-slate-500'}`}>
                      <CheckCircle size={20} className={isCheckingBridge ? 'animate-pulse' : ''} />
                    </div>
                  <div>
                    <h3 className="font-bold text-slate-800">גשר ענן (Render)</h3>
                    <p className={`text-[10px] font-bold ${renderStatus?.available ? renderStatus.connected ? 'text-blue-600' : 'text-amber-600' : 'text-slate-400'}`}>
                      {renderStatus?.available
                        ? `Render online${renderStatus.uptime !== undefined ? ` · uptime ${renderStatus.uptime}s` : ''}`
                        : renderStatus?.error ? `Render offline · ${renderStatus.error}` : 'Render offline · לא נבדק עדיין'}
                    </p>
                    {renderStatus?.available && (
                      <p className="text-[10px] font-bold text-slate-500">
                        {!renderStatus.statusReady
                          ? 'סטטוס WhatsApp לא זמין'
                          : renderStatus.connected ? 'כל חשבונות WhatsApp מחוברים' : 'חלק מחשבונות WhatsApp מנותקים'}
                      </p>
                    )}
                  </div>
                </div>
                {renderStatus?.qr && !renderStatus.connected && (
                  <div className="bg-white p-1.5 rounded-xl border border-slate-200 shadow-sm">
                    <img src={renderStatus.qr} className="w-16 h-16" alt="QR" />
                  </div>
                )}
              </div>
              <p className="text-[11px] text-slate-500 font-mono mb-1 truncate">{settings['WHATSAPP_RENDER_URL'] || 'לא הוגדר URL ענן'}</p>
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2">
                {([
                  ['dispatcher', 'מערכת'],
                  ['driver', 'נהג'],
                  ['passenger', 'נוסע']
                ] as const).map(([role, label]) => {
                  const mode = settings['BRIDGE_MODE'] || 'AUTO';
                  const useRenderSession = mode === 'LOCAL'
                    ? !settings['WHATSAPP_BRIDGE_URL'] && !!settings['WHATSAPP_RENDER_URL']
                    : !!settings['WHATSAPP_RENDER_URL'];
                  const session = useRenderSession
                    ? renderStatus?.sessions?.[role] || localStatus?.sessions?.[role]
                    : localStatus?.sessions?.[role] || renderStatus?.sessions?.[role];
                  const qr = session?.qrDataUrl || session?.qr;
                  const roleConnected = session?.connected;
                  return (
                    <div key={role} className={`rounded-2xl border p-3 ${roleConnected ? 'bg-green-50 border-green-200' : roleConnected === false ? 'bg-red-50 border-red-200' : 'bg-slate-50 border-slate-200'}`}>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="font-black text-xs text-slate-700">WhatsApp {label}</span>
                        <span className={`text-[10px] font-bold ${roleConnected ? 'text-green-700' : roleConnected === false ? 'text-red-700' : 'text-slate-500'}`}>
                          {roleConnected === undefined ? 'לא ידוע' : roleConnected ? 'מחובר' : 'מנותק'}
                        </span>
                      </div>
                      {roleConnected === false && qr && <img src={qr} className="w-28 h-28 mx-auto bg-white rounded-xl p-1" alt={`QR ${label}`} />}
                      {roleConnected === false && !qr && <div className="h-28 flex flex-col items-center justify-center gap-1 text-[10px] text-red-600 text-center">{resettingRole === role ? <><Loader2 size={14} className="animate-spin" />ממתין ל־QR מהשרת...</> : session?.error || 'ממתין ל־QR מהשרת'}</div>}
                      {roleConnected === undefined && <div className="h-28 flex items-center justify-center text-[10px] text-slate-500 text-center">סטטוס התפקיד לא התקבל</div>}
                      <button type="button" disabled={resettingRole !== null} onClick={() => handleResetWhatsAppSession(role)} className="w-full min-h-11 mt-2 px-3 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50">{resettingRole === role ? 'מכין QR...' : roleConnected ? 'החלף חשבון' : 'צור QR חדש'}</button>
                    </div>
                  );
                })}
              </div>
            </div>
            </div>
          </div>

          {/* Bridge Mode Selector */}
          <div className="p-6 bg-slate-900 rounded-[2.5rem] text-white shadow-xl">
            <div className="flex flex-col md:flex-row justify-between items-center gap-6">
              <div>
                <h3 className="text-xl font-black mb-1">מצב עבודה (Bridge Mode)</h3>
                <p className="text-slate-400 text-sm">קבע איזה שרת יבצע את שליחת ההודעות בפועל</p>
              </div>
              
              <div className="bg-slate-800 p-1.5 rounded-2xl flex gap-1 border border-slate-700" role="group" aria-label="מצב עבודה של הגשר">
                {[
                  { id: 'AUTO', label: 'אוטומטי (AUTO)', desc: 'מעדיף מקומי, עובר לענן אם נכשל' },
                  { id: 'LOCAL', label: 'מקומי בלבד', desc: 'שליחה רק דרך המחשב במשרד' },
                  { id: 'RENDER', label: 'ענן בלבד', desc: 'שליחה רק דרך שרת Render' }
                ].map(mode => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setSettings({ ...settings, BRIDGE_MODE: mode.id })}
                    aria-pressed={(settings['BRIDGE_MODE'] || 'AUTO') === mode.id}
                    className={`tab-pill px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
                      (settings['BRIDGE_MODE'] || 'AUTO') === mode.id 
                      ? 'bg-white text-slate-900 shadow-lg' 
                      : 'text-slate-400 hover:text-white hover:bg-slate-700'
                    }`}
                    title={mode.desc}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {renderSectionSave('bridge', SETTINGS_SECTION_KEYS.bridge)}

          {/* Telegram Bot Webhook */}
          <div className="p-6 bg-slate-50 rounded-[2.5rem] border border-slate-200">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Send size={18} className="text-indigo-500" />
                  Telegram Bot Webhook
                </h3>
                <p className="text-xs text-slate-500 mt-1">הגדר או הסר את כתובת ה-Webhook של בוט Telegram (דרוש WHATSAPP_RENDER_URL)</p>
              </div>
              <div className="flex gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleSetWebhook}
                  disabled={isSettingWebhook}
                  className="min-h-11 flex items-center gap-2 px-4 bg-indigo-600 text-white rounded-xl font-bold text-sm hover:bg-indigo-700 disabled:opacity-50 transition-all"
                >
                  {isSettingWebhook ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                  הגדר Webhook
                </button>
                <button
                  type="button"
                  onClick={handleDeleteWebhook}
                  disabled={isSettingWebhook}
                  className="min-h-11 flex items-center gap-2 px-4 bg-red-50 text-red-600 border border-red-200 rounded-xl font-bold text-sm hover:bg-red-100 disabled:opacity-50 transition-all"
                >
                  <Trash2 size={16} />
                  הסר Webhook
                </button>
              </div>
            </div>
          </div>

          {status === 'loading' ? (
            <div className="flex justify-center p-20"><Loader2 className="animate-spin text-slate-400" size={40} /></div>
          ) : (
            <div className="space-y-2">
              {/* Headers */}
              <div className="hidden sm:grid grid-cols-12 gap-4 px-4 py-2 bg-slate-100 rounded-lg text-xs font-bold text-slate-500 uppercase">
                <div className="col-span-4">Setting Key</div>
                <div className="col-span-7">Value</div>
                <div className="col-span-1 text-center">Action</div>
              </div>

              {/* Rows */}
              {Object.keys(settings).sort().map(key => (
                <div key={key} className="grid grid-cols-1 gap-2 items-center group rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-12 sm:gap-4 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0">
                  <div className="sm:col-span-4">
                    <span className="mb-1 block text-[10px] font-bold uppercase text-slate-400 sm:hidden">Key</span>
                    <input
                      className="w-full bg-transparent font-bold text-slate-700 text-sm focus:outline-none cursor-default"
                      value={formatKey(key)}
                      readOnly
                      title={key}
                    />
                  </div>
                  <div className="sm:col-span-7">
                    <span className="mb-1 block text-[10px] font-bold uppercase text-slate-400 sm:hidden">Value</span>
                    <input
                      type={getType(key) === 'password' ? 'text' : getType(key)} // Show passwords in raw editor? Usually yes for debugging, but let's be safe. User said "Raw Editor". Actually user needs to see keys. I'll make it text but standard input.
                      className="w-full p-2 bg-slate-50 border border-transparent hover:border-slate-200 focus:border-yellow-400 focus:bg-white rounded-lg transition-all text-sm font-mono"
                      value={settings[key]}
                      onChange={(e) => setSettings({ ...settings, [key]: e.target.value })}
                    />
                  </div>
                  <div className="flex justify-end transition-opacity sm:col-span-1 sm:justify-center sm:opacity-0 sm:group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => handleDelete(key)}
                      className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-xl text-red-500 hover:bg-red-50 hover:text-red-700"
                      aria-label={`מחק הגדרה ${formatKey(key)}`}
                    >
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}

              {/* Add New Row */}
              <div className="grid grid-cols-1 gap-2 items-center pt-4 mt-4 border-t border-dashed border-slate-200 sm:grid-cols-12 sm:gap-4 sm:pt-6 sm:mt-6">
                <div className="sm:col-span-4">
                  <input
                    placeholder="NEW_KEY_NAME"
                    className="w-full p-2 bg-white border border-slate-200 rounded-lg text-sm uppercase font-bold placeholder-slate-300"
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value.toUpperCase().replace(/\s/g, '_'))}
                  />
                </div>
                <div className="sm:col-span-7">
                  <input
                    placeholder="Value..."
                    className="w-full p-2 bg-white border border-slate-200 rounded-lg text-sm"
                    value={newValue}
                    onChange={(e) => setNewValue(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
                  />
                </div>
                <div className="flex justify-end sm:col-span-1 sm:justify-center">
                  <button type="button" onClick={handleAdd} disabled={!newKey} className="admin-button-primary admin-primary-button inline-flex min-h-11 items-center gap-2 disabled:opacity-50">
                    <Plus size={16} />
                    הוסף
                  </button>
                </div>
              </div>
              {renderSectionSave('rawEditor', getRawEditorSettingKeys())}
            </div>
          )}
        </div>
      </div>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  );
};
