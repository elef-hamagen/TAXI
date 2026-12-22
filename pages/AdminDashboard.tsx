import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '../store';
import {
  setOrdersLoading,
  setOrdersError,
  setActiveOrders,
  setHistoricalOrders,
  updateActiveOrder
} from '../store/slices/ordersSlice';
import {
  setActiveDrivers,
  setDriversLoading,
  setDriversError
} from '../store/slices/driversReducer';
import { setStatsData, setStatsLoading } from '../store/slices/statsSlice';
import { setSettingsData } from '../store/slices/settingsSlice';
import { arePaymentRequestsEnabled } from '../utils/paymentSettings';
import {
  Plus, RefreshCw, CheckCircle, Clock, AlertTriangle,
  DollarSign, Calendar, XCircle, Zap, UserX, UserPlus, ShieldCheck, Clipboard as ClipboardIcon, Car, MapPin, ChevronDown,
  LucideIcon, Timer, Sparkles, ArrowLeftRight, TrendingUp, BellRing
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  getOrders,
  getDashboardStats,
  getSystemSettings,
  getDashboardBundle,
  generateMonthlyReport,
  doDailyMaintenance,
  getDailyReport,
  assignDriver,
  getMapData,
  checkDocumentExpiry,
  createOrder,
  getHeatmapData,
  compareIds,
  toCamelCase,
} from '../services/adminApi';
import { useSystemHealth } from '../services/systemHealthMonitor';
import { Order, Driver, DashboardStats, SystemSettings } from '../types';

// Properly imported components (formerly lazy)
import { StatsCards } from '../components/StatsCards';
import { SystemHealth } from '../components/SystemHealth';
import { DashboardHeader } from '../components/DashboardHeader';
import { OrdersTable } from '../components/OrdersTable';
import { DriversTable } from '../components/DriversTable';
import { PendingDriversPanel } from '../components/PendingDriversPanel';
import { Toast } from '../components/Toast';
import { ConfirmationModal } from '../components/ConfirmationModal';
import { getStatusConfig } from '../config/statusConfig';
import { daysUntilVehicleTest, hasVehicleFlag } from '../utils/vehicle';

// Modals and heavy Map remain lazy to reduce initial chunk size
const AdminAnalytics = React.lazy(() => import('./AdminAnalytics').then(m => ({ default: m.AdminAnalytics })));
const LiveMap = React.lazy(() => import('../components/LiveMap').then(m => ({ default: m.LiveMap })));
const CreateOrderModal = React.lazy(() => import('../components/CreateOrderModal').then(m => ({ default: m.CreateOrderModal })));
const OrderDetailsModal = React.lazy(() => import('../components/OrderDetailsModal').then(m => ({ default: m.OrderDetailsModal })));
const AdminActivityChart = React.lazy(() => import('../components/AdminActivityChart').then(m => ({ default: m.AdminActivityChart })));
const QueueMonitor = React.lazy(() => import('../components/QueueMonitor').then(m => ({ default: m.QueueMonitor })));
import { getFirebaseInitStatus, isDbReady, isFirebaseSessionAuthenticated } from '../firebase-config';
import { auth, isAuthReady } from '../firebase-config';
import { onAuthStateChanged } from 'firebase/auth';
import { listenToDrivers, listenToActiveOrders, listenToAllOrderMessages, listenToSystemHealth, listenToStats, listenToSettings, listenToPassengerLocations } from '../services/firebase';





const PENDING_DRIVER_STATUSES = ['pending_approval', 'pending', 'unverified'];
const DRIVER_HEARTBEAT_THRESHOLD_MS = 2 * 60 * 1000; // a driver with an older heartbeat is treated as offline
const FALLBACK_REFRESH_MS = 45_000; // GAS polling interval while live updates are unavailable

const normalizeOrderKey = (orderId: unknown) => String(orderId ?? '').trim().replace(/^TAXI-/i, '').toLowerCase();

/** True when the live (Firebase) record says the driver is online and still sending heartbeats. */
const isLiveDriverOnline = (driver: any, now = Date.now()): boolean => {
  if (!driver) return false;
  if (!(driver.isOnline ?? driver.online)) return false;
  const lastActive = driver.lastHeartbeat ? new Date(driver.lastHeartbeat).getTime() : 0;
  return (now - lastActive) < DRIVER_HEARTBEAT_THRESHOLD_MS;
};

/**
 * The fleet list (every registered driver, including those waiting for
 * approval) comes from the GAS bundle. The live feed only knows who is on the
 * road right now, so it enriches the fleet instead of replacing it: replacing
 * it used to hide every pending or offline driver as soon as live updates connected.
 */
const mergeFleetWithLive = (fleet: Driver[], live: Driver[] | null): Driver[] => {
  if (!live) return fleet;
  const now = Date.now();
  const liveById = new Map<string, any>();
  live.forEach(driver => {
    if (driver?.driverId) liveById.set(String(driver.driverId), driver);
  });
  const merged = fleet.map(driver => {
    const liveDriver = liveById.get(String(driver.driverId));
    if (!liveDriver) return { ...driver, isOnline: false };
    liveById.delete(String(driver.driverId));
    return {
      ...driver,
      isOnline: isLiveDriverOnline(liveDriver, now),
      lat: liveDriver.lat ?? driver.lat,
      lng: liveDriver.lng ?? driver.lng,
      lastHeartbeat: liveDriver.lastHeartbeat ?? driver.lastHeartbeat,
      lastUpdate: liveDriver.lastUpdate ?? driver.lastUpdate,
    };
  });
  // Drivers that only the live feed knows about are shown while they are online.
  liveById.forEach(liveDriver => {
    if (isLiveDriverOnline(liveDriver, now)) merged.push({ ...liveDriver, isOnline: true });
  });
  return merged;
};

const AttentionCard: React.FC<{
  label: string;
  hint: string;
  count: number;
  icon: LucideIcon;
  onOpen: () => void;
}> = ({ label, hint, count, icon: Icon, onOpen }) => (
  <div
    role="button"
    tabIndex={0}
    onClick={onOpen}
    onKeyDown={event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onOpen();
      }
    }}
    aria-label={`${label}: ${count}. ${hint}`}
    className={`admin-attention-card admin-status ${count > 0 ? 'admin-status--warning' : 'admin-status--neutral'}`}
  >
    <span className="admin-attention-card-icon" aria-hidden="true"><Icon size={22} /></span>
    <span className="admin-attention-card-text">
      <span className="admin-attention-card-label">{label}</span>
      <span className="admin-attention-card-hint">{hint}</span>
    </span>
    <span className="admin-attention-card-count">{count}</span>
  </div>
);

const TabButton: React.FC<{ active: boolean; onClick: () => void; label: string; icon: LucideIcon }> = ({ active, onClick, label, icon: Icon }) => (
  <button
    type="button"
    onClick={onClick}
    title={label}
    data-tooltip={label}
    aria-pressed={active}
    className={`tab-pill admin-dashboard-tab ${active ? 'tab-pill-active' : ''}`}
  >
    <span className={`admin-dashboard-tab-icon ${active ? 'is-active' : ''}`} aria-hidden="true">
      <Icon size={17} />
    </span>
    {label}
  </button>
);

export const AdminDashboard: React.FC = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { result: systemHealth } = useSystemHealth();

  // Warm heavy dashboard views after the first paint. The modules remain lazy
  // for initial load, while navigation to analytics/map becomes immediate.
  useEffect(() => {
    const warm = () => {
      void import('./AdminAnalytics');
      void import('../components/LiveMap');
      void import('../components/CreateOrderModal');
    };
    const idle = window.setTimeout(warm, 1200);
    return () => window.clearTimeout(idle);
  }, []);

  // Browser notifications are requested only when the dispatcher asks for
  // them: a permission prompt on page load interrupts work and is often blocked.
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(() => (
    typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'unsupported'
  ));
  const handleEnableNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const permission = await window.Notification.requestPermission();
      setNotificationPermission(permission);
      setToast(permission === 'granted'
        ? { message: 'התראות הדפדפן הופעלו', type: 'success' }
        : { message: 'התראות הדפדפן לא אושרו. אפשר לשנות זאת בהגדרות הדפדפן.', type: 'warning' });
    } catch (error) {
      console.warn('[AdminDashboard] Could not request notification permission:', error);
      setToast({ message: 'לא ניתן להפעיל התראות בדפדפן זה', type: 'error' });
    }
  };

  useEffect(() => {
    const handleFirebaseInitError = () => {
      const status = getFirebaseInitStatus();
      setFirebaseError(status.error || 'שגיאת אתחול Firebase: שירות הנתונים אינו זמין.');
    };
    window.addEventListener('firebase-init-error', handleFirebaseInitError);
    return () => window.removeEventListener('firebase-init-error', handleFirebaseInitError);
  }, []);

  // Redux State
  const orders = useSelector((state: any) => state.orders.activeOrders as Order[]);
  const stats = useSelector((state: any) => state.stats.data as DashboardStats);
  const drivers = useSelector((state: any) => state.drivers.activeDrivers as Driver[]);
  const settings = useSelector((state: any) => state.settings.data as SystemSettings);
  const [paymentRequestsEnabledFromServer, setPaymentRequestsEnabledFromServer] = useState<boolean | null>(null);
  const paymentRequestsEnabled = paymentRequestsEnabledFromServer ?? false;
  const isLoading = useSelector((state: any) => (
    state.orders.isLoading || state.drivers.isLoading || state.stats.isLoading
  ));

  useEffect(() => {
    let active = true;
    getSystemSettings({ force: true }).then(response => {
      if (!active) return;
      if (response.ok && response.data) {
        setPaymentRequestsEnabledFromServer(arePaymentRequestsEnabled(response.data));
      } else {
        console.error('[AdminDashboard] Could not load payment-request setting:', response.error || 'Missing settings');
      }
    }).catch(error => {
      if (active) console.error('[AdminDashboard] Could not load payment-request setting:', error);
    });

    return () => {
      active = false;
    };
  }, []);

  // Keep latest orders in ref for realtime listeners (avoid stale closure issues)
  const ordersRef = useRef<Order[]>([]);
  useEffect(() => {
    ordersRef.current = orders || [];
  }, [orders]);

  // Fleet (GAS bundle) and live (Firebase) driver sources, merged into the store.
  const fleetRef = useRef<Driver[]>([]);
  const liveDriversRef = useRef<Driver[] | null>(null);
  // Order ids present in the previous live snapshot: an id that disappears
  // from the live feed was closed or deleted and must leave the table.
  const liveOrderIdsRef = useRef<Set<string>>(new Set());
  const [isLiveConnected, setIsLiveConnected] = useState(false);
  const tabsRef = useRef<HTMLElement | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  // Local UI State (Remaining)
  const lastFetchTimestamp = useRef<string | undefined>(undefined);
  const [isCreateOrderModalOpen, setIsCreateOrderModalOpen] = useState(false);
  const [mapData, setMapData] = useState<{ orders: Order[], drivers: Driver[] }>({ orders: [], drivers: [] });

  const [activeTab, setActiveTab] = useState<'orders' | 'drivers' | 'map' | 'heatmap' | 'scheduled' | 'analytics' | 'queues'>('orders');
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [orderDriverFilter, setOrderDriverFilter] = useState('');
  const [selectedMapOrderId, setSelectedMapOrderId] = useState<string | null>(null);
  const [heatmapData, setHeatmapData] = useState<number[][]>([]);
  const [isFetchingHeatmap, setIsFetchingHeatmap] = useState(false);
  const [isGeneratingReport, setIsGeneratingReport] = useState<string | null>(null);
  const [messageStatuses, setMessageStatuses] = useState<Record<string, Record<string, any>>>({});
  const [bridgeStatus, setBridgeStatus] = useState<{ online: boolean; last_heartbeat?: string }>({ online: false });

  const [expiryAlerts, setExpiryAlerts] = useState<any[]>([]);
  const [passengerLocations, setPassengerLocations] = useState<Record<string, any>>({});
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' | 'warning' } | null>(null);
  const [dashboardError, setDashboardError] = useState('');
  // GAS provides the canonical snapshot. Firebase enriches it with live
  // updates and must never block the dashboard from opening.
  const [firebaseError, setFirebaseError] = useState<string | null>(null);
  const lastWhatsAppAlertState = useRef<string>('');

  // Notify the administrator as soon as any of the three WhatsApp accounts
  // drops. The bridge readiness contract is 503 in that state, while the
  // authenticated status payload still contains the role and QR details.
  useEffect(() => {
      if (!systemHealth?.ok || !systemHealth.data) return;
      const roles = systemHealth.data.userData?.roles || systemHealth.data.user_data?.roles || {};
      const roleLabels: Record<string, string> = { dispatcher: 'מערכת', driver: 'נהג', passenger: 'נוסע' };
      // FE-05: Only alert when connected is explicitly false — not when undefined (startup / missing data)
      const disconnected = Object.keys(roleLabels).filter(role => roles[role]?.connected === false);
      const state = disconnected.join(',') || 'ready';
      if (disconnected.length && state !== lastWhatsAppAlertState.current) {
        const names = disconnected.map(role => roleLabels[role]).join(', ');
        setToast({ message: `WhatsApp מנותק: ${names}. עבור להגדרות לסריקת QR.`, type: 'warning' });
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          new Notification('התראת WhatsApp', { body: `החשבונות המנותקים: ${names}. יש לסרוק QR בהגדרות.` });
        }
      }
      lastWhatsAppAlertState.current = state;
  }, [systemHealth]);

  // AI State
  const [aiCommand, setAiCommand] = useState('');
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiBriefing, setAiBriefing] = useState<string | null>(null);
  const [isAiBriefingLoading, setIsAiBriefingLoading] = useState(false);

  // Smart Assign Modal State
  const [smartAssignOrderId, setSmartAssignOrderId] = useState<string | null>(null);
  const [smartAssignLoading, setSmartAssignLoading] = useState(false);
  const smartAssignInFlight = useRef(false);
  const [smartAssignConfirmId, setSmartAssignConfirmId] = useState<string | null>(null);

  // Modal Selection
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedOrderIntent, setSelectedOrderIntent] = useState<'view' | 'assign'>('view');

  // Period Selector State
  const [statsPeriod, setStatsPeriod] = useState<'today' | 'weekly' | 'monthly'>('today');

  // Daily report modal state
  const [isDailyReportModalOpen, setIsDailyReportModalOpen] = useState(false);
  const [isDailyReportLoading, setIsDailyReportLoading] = useState(false);

  // [FIX MAP] Sync mapData from live Redux state so the map updates in real-time
  // without waiting for manual fetchData() or GAS polling.
  useEffect(() => {
    if (activeTab !== 'map' && activeTab !== 'heatmap') return;
    setMapData(prev => ({
      ...prev,
      orders: (orders || []).filter(order => order != null),
      // The store holds the whole fleet; the map shows only drivers that are on the road.
      drivers: (drivers || []).filter(driver => driver != null && (!isLiveConnected || driver.isOnline)),
    }));
  }, [activeTab, orders, drivers, isLiveConnected]);

  // "Last updated" is set only when data really arrived (GAS bundle or a live snapshot).
  const [lastRefreshTime, setLastRefreshTime] = useState<Date | null>(null);

  const handleDownloadReport = async (driverId: string) => {
    setIsGeneratingReport(driverId);
    const now = new Date();
    const res = await generateMonthlyReport({ driverId, month: now.getMonth() + 1, year: now.getFullYear() });
    if (res.ok && res.data) {
      const link = document.createElement('a');
      link.href = `data:application/pdf;base64,${res.data.pdfBase64}`;
      link.download = res.data.fileName;
      link.click();
      setToast({ message: `דו"ח חודשי הופק בהצלחה ✅`, type: 'success' });
    } else {
      // [FIX G] Replaced native alert() with Toast notification
      setToast({ message: 'שגיאה בהפקת הדו"ח: ' + (res.error || 'נסה שוב'), type: 'error' });
    }
    setIsGeneratingReport(null);
  };

  const handleDailyReport = () => {
    setIsDailyReportModalOpen(true);
  };

  const handleDailyMaintenance = async () => {
    setIsDailyReportLoading(true);
    try {
      const res = await doDailyMaintenance();
      setToast({
        message: res.ok ? 'תחזוקה יומית הושלמה בהצלחה' : 'שגיאה בתחזוקה: ' + (res.error || 'נסה שוב'),
        type: res.ok ? 'success' : 'error'
      });
    } catch (e: any) {
      setToast({
        message: 'שגיאה בתחזוקה: ' + (e?.message || 'נסה שוב'),
        type: 'error'
      });
    } finally {
      setIsDailyReportLoading(false);
    }
  };

  const confirmDailyReport = async () => {
    setIsDailyReportLoading(true);
    try {
      const res = await getDailyReport();
      if (res.ok && res.data) {
        setToast({
          message: `דוח יומי (${res.data.date}) — סה"כ הזמנות: ${res.data.orders_count}, סה"כ עמלות: ${res.data.total_commission} ${res.data.currency}`,
          type: 'info'
        });
      } else {
        setToast({
          message: 'שגיאה בהפקת הדו"ח: ' + (res.error || 'נסה שוב'),
          type: 'error'
        });
      }
    } catch (e: any) {
      setToast({
        message: 'שגיאה בהפקת הדו"ח: ' + (e?.message || 'נסה שוב'),
        type: 'error'
      });
    } finally {
      setIsDailyReportLoading(false);
      setIsDailyReportModalOpen(false);
    }
  };

  // --- Computed: Future rides scheduled >20 minutes from now ---
  const futureRides = React.useMemo(() => {
    if (!orders) return [];
    const now = Date.now();
    const TWENTY_MIN_MS = 20 * 60 * 1000;

    return orders.filter(o => {
      if (o.status === 'completed' || o.status === 'cancelled') return false;
      const pickup = o.pickupDatetime ? new Date(o.pickupDatetime).getTime() : 0;
      return pickup > 0 && (pickup - now) > TWENTY_MIN_MS;
    }).sort((a, b) => {
      const aTime = a.pickupDatetime ? new Date(a.pickupDatetime).getTime() : 0;
      const bTime = b.pickupDatetime ? new Date(b.pickupDatetime).getTime() : 0;
      return aTime - bTime; // nearest first
    });
  }, [orders]);

  // Smart assignment picks a driver on its own, so it always asks first.
  const requestSmartAssign = (orderId: string) => setSmartAssignConfirmId(orderId);

  const handleSmartAssign = async (orderId: string) => {
    if (smartAssignInFlight.current) return; // Prevent double-clicks
    smartAssignInFlight.current = true;
    setSmartAssignOrderId(orderId);
    setSmartAssignLoading(true);
    const finishSmartAssign = () => {
      smartAssignInFlight.current = false;
      setSmartAssignOrderId(null);
      setSmartAssignLoading(false);
    };

    const order = orders.find(o => normalizeOrderKey(o.orderId) === normalizeOrderKey(orderId));
    if (!order) {
      setToast({ message: 'הזמנה לא נמצאה', type: 'error' });
      finishSmartAssign();
      return;
    }

    // Filter available drivers (online + has location + not already assigned to an active ride)
    const activeRideDriverIds = new Set(
      (orders || [])
        .filter(o => {
          const s = (o.status || '').toLowerCase();
          return ['assigned', 'confirmed', 'on_route', 'arrived', 'in_progress', 'waiting_approval'].includes(s);
        })
        .map(o => o.driverId)
        .filter(Boolean)
    );
    const availableDrivers = (drivers || [])
      .filter(d => d.isOnline && d.lat && d.lng && !activeRideDriverIds.has(d.driverId));

    if (availableDrivers.length === 0) {
      setToast({ message: 'אין נהגים זמינים כרגע', type: 'warning' });
      finishSmartAssign();
      return;
    }

    // Calculate distance (Haversine approximation)
    const pickupLat = order.pickupLat || 0;
    const pickupLng = order.pickupLng || 0;

    const toRad = (deg: number) => deg * Math.PI / 180;
    const haversine = (lat1: number, lng1: number, lat2: number, lng2: number) => {
      const R = 6371;
      const dLat = toRad(lat2 - lat1);
      const dLng = toRad(lng2 - lng1);
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    };

    // Attach distances for AI, and keep fallback mechanism
    let bestFallbackDriver: Driver | null = null;
    let fallbackDist = Infinity;

    const driversWithContext = availableDrivers.map(d => {
       const dist = (pickupLat && pickupLng) ? haversine(pickupLat, pickupLng, d.lat!, d.lng!) : 0;
       if (pickupLat && pickupLng && dist < fallbackDist) {
         fallbackDist = dist;
         bestFallbackDriver = d;
       }
       return { ...d, distance: dist };
    });

    if (!bestFallbackDriver) {
        bestFallbackDriver = availableDrivers[0];
        fallbackDist = 0;
    }

    let finalDriverPhone = bestFallbackDriver.phone;
    let finalDriverName = bestFallbackDriver.driverName;
    let assignmentReason = `שיוך מבוסס מרחק (${fallbackDist.toFixed(1)} ק"מ)`;

    // AI Attempt
    try {
        const { aiRecommendDriver } = await import('../services/aiService');
        const aiRec = await aiRecommendDriver(order, driversWithContext);
        if (aiRec && aiRec.driverPhone) {
            const chosen = availableDrivers.find(d => String(d.phone) === String(aiRec.driverPhone));
            if (chosen) {
                finalDriverPhone = chosen.phone;
                finalDriverName = chosen.driverName;
                assignmentReason = `AI: ${aiRec.reason}`;
            }
        }
    } catch (err: any) {
        console.log("AI smart assign skipped/failed: ", err);
    }

    try {
      const res = await assignDriver({ orderId, phone: finalDriverPhone, driverName: finalDriverName });
      if (res.ok) {
        setToast({ message: `שובץ ${finalDriverName} 🎯 | ${assignmentReason}`, type: 'success' });
        fetchData(false);
      } else {
        setToast({ message: 'שגיאה: ' + (res.error || 'לא ניתן לשבץ'), type: 'error' });
      }
    } catch (e: any) {
      setToast({ message: 'שגיאה בשיבוץ', type: 'error' });
    }

    finishSmartAssign();
  };

  const fetchData = useCallback(async (isInitial = true, includeAuxiliary = true) => {
    let bundleSucceeded = false;
    if (isInitial) {
      dispatch(setOrdersLoading(true));
      dispatch(setStatsLoading(true));
      dispatch(setDriversLoading(true));
    }

    try {
      // Limit bundle fetch to 50 and specify 'active' explicitly to reduce GAS response payload
      const bundleRes = await getDashboardBundle(50, 'active');
      if (bundleRes.ok && bundleRes.data) {
        bundleSucceeded = true;
        const { orders: apiOrders, stats: apiStats, drivers: apiDrivers, settings: apiSettings } = bundleRes.data;
        if (apiOrders) dispatch(setActiveOrders(apiOrders));
        if (apiStats) dispatch(setStatsData(apiStats));
        if (apiDrivers) {
          const sorted = apiDrivers.filter(driver => driver != null).sort((a, b) => (b.totalRevenue || 0) - (a.totalRevenue || 0));
          fleetRef.current = sorted;
          dispatch(setActiveDrivers(mergeFleetWithLive(sorted, liveDriversRef.current)));
        }
        if (apiSettings) dispatch(setSettingsData(apiSettings));
        setLastRefreshTime(new Date());
        setDashboardError('');
      } else {
        setDashboardError(bundleRes.error || 'לא ניתן לטעון את תמונת מצב הניהול.');
      }
    } catch (e) {
      console.error('[fetchData] Bundle fetch error:', e);
      setDashboardError(e instanceof Error ? `טעינת נתוני הניהול נכשלה: ${e.message}` : 'טעינת נתוני הניהול נכשלה עקב שגיאת תקשורת.');
    } finally {
      if (isInitial) {
        dispatch(setOrdersLoading(false));
        dispatch(setStatsLoading(false));
        dispatch(setDriversLoading(false));
      }
      if (includeAuxiliary) {
        try {
          getMapData().then(mapRes => {
            if (mapRes.ok && mapRes.data) {
              setMapData({
                orders: Array.isArray(mapRes.data.orders) ? mapRes.data.orders.filter((order: Order | null) => order != null) : [],
                drivers: Array.isArray(mapRes.data.drivers) ? mapRes.data.drivers.filter((driver: Driver | null) => driver != null) : [],
              });
            }
            else setDashboardError(mapRes.error || 'לא ניתן לעדכן את נתוני המפה.');
          }).catch(error => {
            setDashboardError(error instanceof Error ? `עדכון המפה נכשל: ${error.message}` : 'עדכון המפה נכשל.');
          });
          checkDocumentExpiry().then(res => {
            if (res.ok && res.data) setExpiryAlerts(res.data);
            else setDashboardError(res.error || 'לא ניתן לבדוק את תוקף המסמכים.');
          }).catch(error => {
            setDashboardError(error instanceof Error ? `בדיקת המסמכים נכשלה: ${error.message}` : 'בדיקת המסמכים נכשלה.');
          });
        } catch (error) {
          setDashboardError(error instanceof Error ? error.message : 'טעינת נתוני עזר נכשלה.');
        }
      }
    }
    return bundleSucceeded;
  }, [dispatch]);

  const handleEditOrder = useCallback((orderId: string) => {
    setSelectedOrderIntent('view');
    setSelectedOrderId(orderId);
  }, []);

  // Opens the order with the driver list already showing ("שבץ נהג" row action).
  const handleAssignOrder = useCallback((orderId: string) => {
    setSelectedOrderIntent('assign');
    setSelectedOrderId(orderId);
  }, []);

  // The payment alert (rendered outside this page) opens an order through the URL.
  useEffect(() => {
    const orderFromUrl = searchParams.get('order');
    if (!orderFromUrl) return;
    setActiveTab('orders');
    setSelectedOrderIntent('view');
    setSelectedOrderId(orderFromUrl);
    const next = new URLSearchParams(searchParams);
    next.delete('order');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // Without live updates the dashboard would silently go stale, so it falls
  // back to refreshing the GAS snapshot on a timer while the tab is visible.
  useEffect(() => {
    if (isLiveConnected) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchData(false, false);
    }, FALLBACK_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isLiveConnected, fetchData]);

  const handleRefresh = useCallback(async () => {
    const refreshed = await fetchData(true);
    setToast(refreshed
      ? { message: 'עדכנתי את הנתונים', type: 'success' }
      : { message: 'רענון הנתונים נכשל. בדוק את הודעת השגיאה ונסה שוב.', type: 'error' });
  }, [fetchData]);

  // Filtered Stats Utility
  const currentView = React.useMemo(() => {
    const empty = { revenue: 0, orders: 0, commission: 0, chartData: [] as any[] };
    if (!stats) return empty;

    const periodData = {
      today: {
        revenue: stats.revenueToday ?? 0,
        orders: stats.ordersToday ?? 0,
        commission: stats.commissionToday ?? 0,
        chartData: (stats.dailyStats || []).slice(-7)
      },
      weekly: {
        revenue: stats.revenueWeekly ?? 0,
        orders: stats.ordersWeekly ?? 0,
        commission: stats.commissionWeekly ?? 0,
        chartData: (stats.dailyStats || []).slice(-7)
      },
      monthly: {
        revenue: stats.revenueMonthly ?? 0,
        orders: stats.ordersMonthly ?? 0,
        commission: stats.commissionMonthly ?? 0,
        chartData: (stats.dailyStats || [])
      }
    };
    return periodData[statsPeriod] || empty;
  }, [stats, statsPeriod]);


  const fetchHeatmap = useCallback(async () => {
    setIsFetchingHeatmap(true);
    try {
      const res = await getHeatmapData();
      if (res.ok && res.data) setHeatmapData(res.data);
    } catch (e) {
    } finally {
      setIsFetchingHeatmap(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'heatmap' && heatmapData.length === 0) {
      fetchHeatmap();
    }
  }, [activeTab, heatmapData.length, fetchHeatmap]);

    const unsubs = useRef<Record<string, (() => void) | undefined>>({});

  useEffect(() => {
    let isMounted = true;
    let listenersAttached = false;
    let firebaseBootstrapComplete = false;

    const attachFirebaseListeners = () => {
      if (!isMounted || listenersAttached) return;

      const fbStatus = getFirebaseInitStatus();
      const databaseReady = isDbReady();
      const sessionReady = isFirebaseSessionAuthenticated();
      if (fbStatus.status !== 'ready' || !databaseReady || !sessionReady) {
        // A missing Firebase user is expected while AdminApp is exchanging the
        // GAS session for a Firebase custom token. Wait for bootstrap completion
        // before surfacing the GAS fallback as a degraded live connection.
        if (!firebaseBootstrapComplete && fbStatus.status === 'ready' && databaseReady && !sessionReady) return;
        const reason = fbStatus.error || (!databaseReady
          ? 'Firebase Realtime Database עדיין אינו מאותחל.'
          : 'התחברות Firebase עדיין מתבצעת; נתוני GAS ממשיכים להיות זמינים.');
        console.warn('[AdminDashboard] Firebase live updates are not ready yet; continuing with GAS snapshot.', reason);
        setFirebaseError(reason);
        return;
      }

      listenersAttached = true;
      setIsLiveConnected(true);
      setFirebaseError(null);

    // Firebase is already part of the admin shell for the system status indicator.
    // Use the same static service module rather than creating a false lazy boundary.
    if (!isMounted) return;

      // Stats
      unsubs.current.stats = listenToStats((apiStats) => {
        if (!isMounted) return;
        dispatch(setStatsData(apiStats));
      });

      // Settings
      unsubs.current.settings = listenToSettings((apiSettings) => {
        if (!isMounted) return;
        dispatch(setSettingsData(apiSettings));
      });

      // Drivers
      unsubs.current.drivers = listenToDrivers((loadedDrivers) => {
        if (!isMounted) return;

        // Keep the whole fleet in the store (pending and offline drivers must
        // stay approvable); "ghost" drivers without a recent heartbeat are
        // marked offline, and only online drivers go to the map.
        liveDriversRef.current = loadedDrivers.filter(driver => driver != null);
        const mergedFleet = mergeFleetWithLive(fleetRef.current, liveDriversRef.current);
        dispatch(setActiveDrivers(mergedFleet));
        setMapData(prev => ({ ...prev, drivers: mergedFleet.filter(driver => driver.isOnline) }));
      });

      // Active Orders
      unsubs.current.activeOrders = listenToActiveOrders((activeOrders) => {
        if (!isMounted) return;

        const now = Date.now();
        const CUTOFF_MS = 5 * 60 * 1000; // 5 minutes

        // 1. Update Orders Table (O(N) Merge)
        // Use latest orders from ref to avoid stale closures
        const nowOrders = [...ordersRef.current];
        const indexedOrders = new Map();

        // Index current orders by normalized ID for O(1) lookup
        nowOrders.forEach(o => {
          indexedOrders.set(normalizeOrderKey(o.orderId), o);
        });

        let changed = false;
        const snapshotIds = new Set<string>();
        activeOrders.forEach(rawOrder => {
          const order = toCamelCase(rawOrder) as Order;
          const clean = normalizeOrderKey(order.orderId);
          snapshotIds.add(clean);

          const existing = indexedOrders.get(clean);
          // Deep compare or just check basic fields
          if (!existing || existing.status !== order.status || existing.updatedAt !== order.updatedAt || existing.paymentCompleted !== order.paymentCompleted) {

            indexedOrders.set(clean, { ...(existing || {}), ...order });
            changed = true;
          }
        });

        // An order that the live feed listed before and no longer lists was
        // closed or deleted: drop it. Orders that only the GAS snapshot knows
        // (never seen in the live feed) are left alone, because GAS is the
        // canonical source and the next snapshot decides about them.
        liveOrderIdsRef.current.forEach(previousId => {
          if (!snapshotIds.has(previousId) && indexedOrders.delete(previousId)) changed = true;
        });
        liveOrderIdsRef.current = snapshotIds;
        setLastRefreshTime(new Date());

        if (changed) {
          const merged = Array.from(indexedOrders.values())
            .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
          dispatch(setActiveOrders(merged));
        }

        // 2. Update Live Map Data (Filter out old completed orders)
        const mapOrders = activeOrders
          .map(o => toCamelCase(o))
          .filter(o => {
            if (o.status === 'cancelled') return false;
            if (o.status === 'completed') {
              const updatedAt = o.updatedAt ? new Date(o.updatedAt).getTime() : 0;
              return (now - updatedAt) < CUTOFF_MS;
            }
            return true;
          }) as Order[];

        setMapData(prev => ({ ...prev, orders: mapOrders }));
      });

      // [PHASE II] Listen to Message ACK Statuses
      unsubs.current.messages = listenToAllOrderMessages((data) => {
        if (!isMounted) return;
        setMessageStatuses(data);
      });

      unsubs.current.health = listenToSystemHealth((status) => {
        if (!isMounted) return;
        setBridgeStatus(status);
      });

      // [PHASE III] Listen to Passenger Live Locations
      if (typeof listenToPassengerLocations === 'function') {
        unsubs.current.passengers = listenToPassengerLocations((data) => {
          if (!isMounted) return;
          if (data) setPassengerLocations(data);
        });
      }
    };

    // Sync tab with URL if needed
    const currentHash = window.location.hash.replace('#', '');
    if (currentHash === 'admin' || currentHash === '') setActiveTab('orders');
    else if (currentHash.includes('analytics')) setActiveTab('analytics');
    else if (currentHash.includes('heatmap')) setActiveTab('heatmap');
    else if (currentHash.includes('publish')) setActiveTab('heatmap');
    else if (currentHash === 'admin/drivers' || currentHash === 'drivers') setActiveTab('drivers');

    // Keep the GAS snapshot immediate, then attach Firebase both when already
    // authenticated and when AdminApp finishes its asynchronous token bootstrap.
    fetchData(true);
    const handleFirebaseBootstrapComplete = () => {
      firebaseBootstrapComplete = true;
      attachFirebaseListeners();
    };
    window.addEventListener('admin-firebase-bootstrap-complete', handleFirebaseBootstrapComplete);
    const unsubscribeAuth = isAuthReady()
      ? onAuthStateChanged(auth, user => {
          if (user) attachFirebaseListeners();
          else if (firebaseBootstrapComplete) attachFirebaseListeners();
        })
      : undefined;
    attachFirebaseListeners();

    return () => {
      isMounted = false;
      window.removeEventListener('admin-firebase-bootstrap-complete', handleFirebaseBootstrapComplete);
      if (unsubscribeAuth) unsubscribeAuth();

      Object.values(unsubs.current).forEach(unsub => {
        if (typeof unsub === 'function') unsub();
      });
    };
  }, [fetchData]);

  const aiCommandInFlight = useRef(false);
  const handleAiCommandSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiCommand || aiCommandInFlight.current) return;
    aiCommandInFlight.current = true;
    setIsAiLoading(true);
    try {
      const data = await import('../services/aiService').then(m => m.aiParseOrder(aiCommand));
      setAiCommand('');
      const passengerPhone = (data.passengerPhone || '').replace(/[^0-9+]/g, '');
      const pickupAddress = (data.pickupLocation || '').slice(0, 200);
      const destinationAddress = (data.destination || '').slice(0, 200);
      const passengerName = (data.passengerName || 'לא סופק').slice(0, 50);
      const passengers = Math.min(Math.max(data.passengers || 1, 1), 8);

      if (passengerPhone.length < 9) {
        setToast({ message: 'מספר טלפון לא תקין: חובה להזין מספר בן 9 ספרות לפחות', type: 'error' });
        return;
      }
      if (!pickupAddress || !destinationAddress) {
        setToast({ message: 'חסר כתובת איסוף או יעד', type: 'error' });
        return;
      }

      const payload = {
        passengerPhone,
        pickupAddress,
        destinationAddress,
        passengerName,
        passengers,
        vehicleType: 'regular',
      };
      const res = await createOrder(payload);
      if (res.ok) {
        setToast({ message: 'הזמנה נוצרה בהצלחה מפקודת ה-AI', type: 'success' });
        fetchData(false);
      } else {
        setToast({ message: 'שגיאה ביצירת נסיעה: ' + res.error, type: 'error' });
      }
    } catch (error: any) {
      setToast({ message: error.message || 'שגיאה בפענוח AI', type: 'error' });
    } finally {
      aiCommandInFlight.current = false;
      setIsAiLoading(false);
    }
  };

  const handleAiBriefing = async () => {
    setIsAiBriefingLoading(true);
    try {
      const msg = await import('../services/aiService').then(m =>
        m.aiGenerateDailyBrief(stats, orders.length, drivers.filter((d: any) => d.isOnline).length)
      );
      setAiBriefing(msg);
    } catch (error: any) {
      setToast({ message: error.message || 'שגיאת AI', type: 'error' });
    } finally {
      setIsAiBriefingLoading(false);
    }
  };

  const liveOperationsOrders = mapData.orders.filter(
    order => !['completed', 'cancelled', 'failed', 'expired'].includes(order.status)
  );
  const waitingPaymentOrders = orders.filter(order =>
    order.status === 'waiting_approval' || String(order.paymentCompleted || '').toLowerCase() === 'waiting_approval'
  );
  const unassignedOrders = orders.filter(order =>
    !order.driverId && ['pending', 'broadcasted'].includes(order.status)
  );
  const pendingApprovalDrivers = (drivers || []).filter(driver => driver && PENDING_DRIVER_STATUSES.includes(driver.status));
  const healthRoles = systemHealth?.data?.userData?.roles || systemHealth?.data?.user_data?.roles || {};
  const whatsappHealthAvailable = Boolean(systemHealth?.data && Object.keys(healthRoles).length);
  const disconnectedRoleNames = ([
    ['dispatcher', 'מערכת'], ['driver', 'נהג'], ['passenger', 'נוסע']
  ] as const).filter(([role]) => whatsappHealthAvailable && healthRoles[role]?.connected !== true).map(([, label]) => label);

  // Attention cards filter a list that sits below the fold, so they also bring it into view.
  const scrollToTabs = () => {
    window.requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const openOrdersWithStatus = (status = '') => {
    setOrderStatusFilter(status);
    setOrderDriverFilter('');
    setActiveTab('orders');
    scrollToTabs();
  };
  const openUnassignedOrders = () => {
    setOrderStatusFilter('');
    setOrderDriverFilter('unassigned');
    setActiveTab('orders');
    scrollToTabs();
  };
  const openPendingDrivers = () => {
    setActiveTab('drivers');
    scrollToTabs();
  };

  return (
    <div className="admin-dashboard-page min-h-screen bg-slate-50 relative font-sans selection:bg-indigo-500 selection:text-slate-900" dir="rtl">
      <div className="mx-auto w-full max-w-[1580px] px-4 sm:px-6 lg:px-8 py-4">
        {dashboardError && (
          <div className="admin-banner admin-status admin-status--danger mb-4" role="alert" dir="rtl">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-bold">חלק מנתוני הניהול אינם זמינים</p>
              <p className="mt-1 text-sm">{dashboardError}</p>
            </div>
            <button type="button" onClick={() => { void handleRefresh(); }} disabled={isLoading} className="admin-button-secondary inline-flex min-h-11 shrink-0 items-center justify-center gap-2 px-4">
              <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} /> נסה שוב
            </button>
          </div>
        )}

        <DashboardHeader
          statsPeriod={statsPeriod}
          setStatsPeriod={setStatsPeriod}
          settings={settings}
          handleDailyReport={handleDailyReport}
          handleRefresh={handleRefresh}
          setIsCreateOrderModalOpen={setIsCreateOrderModalOpen}
          onCreateOrder={() => setIsCreateOrderModalOpen(true)}
          onRefresh={() => { void handleRefresh(); }}
          isLoading={isLoading}
          isLiveConnected={isLiveConnected}
          liveStatusDetail={firebaseError}
          lastRefreshTime={lastRefreshTime}
          canEnableNotifications={notificationPermission === 'default'}
          onEnableNotifications={() => { void handleEnableNotifications(); }}
        />

        {disconnectedRoleNames.length > 0 && (
          <Link to="/settings" className="admin-banner admin-status admin-status--danger mb-4 no-underline" role="alert">
            <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 font-bold">
              וואטסאפ מנותק ({disconnectedRoleNames.join(', ')}). הודעות לנהגים ולנוסעים לא יישלחו.
            </span>
            <span className="shrink-0 font-bold underline underline-offset-4">לחצו לחיבור</span>
          </Link>
        )}

        <section className="admin-attention-grid mb-5" aria-labelledby="admin-attention-title">
          <h2 id="admin-attention-title" className="sr-only">פריטים הדורשים טיפול</h2>
          <AttentionCard
            label="תשלומים לאישור"
            hint="הזמנות שממתינות לאישור תשלום"
            count={waitingPaymentOrders.length}
            icon={DollarSign}
            onOpen={() => openOrdersWithStatus('__waiting_payment__')}
          />
          <AttentionCard
            label="הזמנות ללא נהג"
            hint="הזמנות שממתינות לשיבוץ"
            count={unassignedOrders.length}
            icon={UserX}
            onOpen={openUnassignedOrders}
          />
          <AttentionCard
            label="נהגים ממתינים לאישור"
            hint="הרשמות חדשות שמחכות לאישור"
            count={pendingApprovalDrivers.length}
            icon={UserPlus}
            onOpen={openPendingDrivers}
          />
        </section>

      <nav ref={tabsRef} aria-label="אזורי מערכת הניהול" className="admin-dashboard-tabs mb-5 flex items-center justify-start gap-3 overflow-x-auto border-b border-slate-200 pb-4" dir="rtl">
        <TabButton active={activeTab === 'orders'} onClick={() => setActiveTab('orders')} label="הזמנות" icon={ClipboardIcon} />
        <TabButton active={activeTab === 'scheduled'} onClick={() => setActiveTab('scheduled')} label={`תור עתידי (${futureRides.length})`} icon={Timer} />
        <TabButton active={activeTab === 'drivers'} onClick={() => setActiveTab('drivers')} label={pendingApprovalDrivers.length ? `נהגים (${pendingApprovalDrivers.length} לאישור)` : 'נהגים'} icon={Car} />
        <TabButton active={activeTab === 'map'} onClick={() => setActiveTab('map')} label="מפה חיה" icon={MapPin} />
        <TabButton active={activeTab === 'heatmap'} onClick={() => setActiveTab('heatmap')} label="מוקדי ביקוש" icon={Zap} />
        <TabButton active={activeTab === 'analytics'} onClick={() => setActiveTab('analytics')} label="אנליטיקה" icon={TrendingUp} />
        <TabButton active={activeTab === 'queues'} onClick={() => setActiveTab('queues')} label="תורי הודעות" icon={BellRing} />
      </nav>

      {activeTab === 'orders' && (
        <div className="dashboard-panel mb-20 relative">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-xl font-black text-slate-900 tracking-tight">הזמנות</h3>
            <p className="text-slate-500 text-sm font-medium mt-1">לחיצה על שורה פותחת את ההזמנה. הזמנות שדורשות טיפול מופיעות ראשונות.</p>
          </div>
          <OrdersTable
            orders={orders}
            isLoading={isLoading}
            onEdit={handleEditOrder}
            onAssign={handleAssignOrder}
            onRefresh={handleRefresh}
            onNotify={setToast}
            stationPaymentPhone={settings.stationPaymentPhone || settings['STATION_PAYMENT_PHONE']}
            paymentRequestsEnabled={paymentRequestsEnabled}
            messageStatuses={messageStatuses}
            initialStatusFilter={orderStatusFilter}
            onStatusFilterChange={setOrderStatusFilter}
            initialDriverFilter={orderDriverFilter}
            onDriverFilterChange={setOrderDriverFilter}
          />
        </div>
      )}
      <div className="transition-all">
        {activeTab === 'scheduled' && (
          <div className="dashboard-panel mb-20">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap justify-between items-center gap-3">
              <h3 className="text-xl font-black text-slate-900">תור נסיעות עתידיות</h3>
              <div className="text-sm font-bold text-slate-500">
                {futureRides.length} נסיעות מתוכננות
              </div>
            </div>
            <div className="p-5">
              {futureRides.length === 0 ? (
                <div className="text-center py-16 text-slate-500">
                  <Timer size={48} className="mx-auto mb-4 text-slate-600" />
                  <p className="font-black text-lg">אין נסיעות מתוכננות</p>
                  <p className="text-sm mt-2">נסיעות המתוכננות ליותר מ-20 דקות מעכשיו יופיעו כאן</p>
                </div>
              ) : (
                <div className="admin-scheduled-list">
                  {futureRides.map(ride => {
                    const pickupTime = ride.pickupDatetime ? new Date(ride.pickupDatetime) : null;
                    const minutesUntil = pickupTime ? Math.round((pickupTime.getTime() - Date.now()) / 60000) : 0;
                    const hoursUntil = Math.floor(minutesUntil / 60);
                    const minsLeft = minutesUntil % 60;
                    const isAssigning = smartAssignLoading && smartAssignOrderId === ride.orderId;

                    return (
                      <div key={ride.orderId} className="bg-slate-50 p-5 rounded-2xl border border-slate-200">
                        <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
                          <div className="flex items-center gap-3">
                            <span className="text-sm text-slate-500 font-bold font-mono" dir="ltr">#{ride.orderId}</span>
                            <span className={`admin-status ${ride.driverName ? 'admin-status--info' : 'admin-status--warning'} inline-flex items-center gap-1.5 px-3 py-1 text-[13px] font-bold rounded-full`}>
                              {!ride.driverName && <AlertTriangle size={14} aria-hidden="true" />}
                              {ride.driverName ? 'משובץ' : 'ממתין לשיבוץ'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 bg-slate-100 px-4 py-2 rounded-xl border border-slate-200">
                            <Clock size={16} aria-hidden="true" />
                            <span className="text-sm font-black text-slate-900">
                              {pickupTime?.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}
                              {' · בעוד '}
                              {hoursUntil > 0 ? `${hoursUntil} שעות ${minsLeft} דק'` : `${minutesUntil} דק'`}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-start gap-4 mb-4">
                          <div className="flex-1 min-w-0">
                            <p className="font-black text-slate-900 text-base">{ride.pickupAddress}</p>
                            <p className="text-sm text-slate-600 font-medium mt-2">← {ride.destinationAddress}</p>
                          </div>
                          <p className="shrink-0 text-2xl font-black text-slate-900" dir="ltr">₪{ride.price}</p>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
                          <div className="text-sm text-slate-600">
                            {ride.driverName
                              ? <span className="flex items-center gap-2"><Car size={16} aria-hidden="true" /> נהג: <span className="text-slate-900 font-black">{ride.driverName}</span></span>
                              : <span>עדיין לא שובץ נהג</span>}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {!ride.driverName && (
                              <button
                                type="button"
                                onClick={() => handleAssignOrder(ride.orderId)}
                                className="admin-confirm-button inline-flex items-center gap-2"
                              >
                                <UserPlus size={16} aria-hidden="true" />
                                שבץ נהג
                              </button>
                            )}
                            {!ride.driverName && (
                              <button
                                type="button"
                                onClick={() => requestSmartAssign(ride.orderId)}
                                disabled={isAssigning}
                                className="inline-flex items-center gap-2"
                              >
                                {isAssigning ? <RefreshCw size={16} className="animate-spin" aria-hidden="true" /> : <Sparkles size={16} aria-hidden="true" />}
                                שיבוץ אוטומטי
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleEditOrder(ride.orderId)}
                              className="inline-flex items-center gap-2"
                            >
                              <ArrowLeftRight size={16} aria-hidden="true" /> פרטים
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'analytics' && (
          <div className="admin-analytics-stack mb-20">
            <section className="dashboard-panel p-5" aria-labelledby="admin-period-summary-title">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h3 id="admin-period-summary-title" className="text-xl font-black text-slate-900">סיכום תקופה</h3>
                <div className="flex flex-wrap gap-2" role="group" aria-label="בחירת תקופה">
                  {(['today', 'weekly', 'monthly'] as const).map(period => (
                    <button
                      key={period}
                      type="button"
                      onClick={() => setStatsPeriod(period)}
                      aria-pressed={statsPeriod === period}
                      className={`tab-pill ${statsPeriod === period ? 'tab-pill-active' : ''}`}
                    >
                      {period === 'today' ? 'היום' : period === 'weekly' ? 'שבועי' : 'חודשי'}
                    </button>
                  ))}
                </div>
              </div>
              <StatsCards stats={stats} currentView={currentView} statsPeriod={statsPeriod} onOpenOrders={openOrdersWithStatus} />
            </section>

            <section className="dashboard-panel p-5" aria-labelledby="admin-tools-title">
              <h3 id="admin-tools-title" className="mb-4 text-xl font-black text-slate-900">כלים ודוחות</h3>
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={handleDailyReport} className="inline-flex items-center gap-2">
                  <ClipboardIcon size={18} aria-hidden="true" /> דוח יומי
                </button>
                <button type="button" onClick={() => { void handleDailyMaintenance(); }} disabled={isDailyReportLoading} className="inline-flex items-center gap-2">
                  {isDailyReportLoading ? <RefreshCw size={18} className="animate-spin" aria-hidden="true" /> : <ShieldCheck size={18} aria-hidden="true" />} תחזוקה יומית
                </button>
                <button type="button" onClick={() => { void handleAiBriefing(); }} disabled={isAiBriefingLoading} className="inline-flex items-center gap-2">
                  {isAiBriefingLoading ? <RefreshCw size={18} className="animate-spin" aria-hidden="true" /> : <Sparkles size={18} aria-hidden="true" />} סיכום מנהלים
                </button>
              </div>

              <form onSubmit={handleAiCommandSubmit} className="mt-5 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <label htmlFor="admin-ai-command" className="sr-only">יצירת הזמנה מפקודה חופשית</label>
                <input
                  id="admin-ai-command"
                  type="text"
                  value={aiCommand}
                  onChange={e => setAiCommand(e.target.value)}
                  disabled={isAiLoading}
                  placeholder="יצירת הזמנה מפקודה חופשית: 'קח את יוסי מדיזנגוף לנתבג עכשיו 0541234567'"
                  className="flex-1 min-w-0 min-h-11 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-slate-900 placeholder-slate-500 font-medium w-full"
                />
                <button type="submit" disabled={isAiLoading || !aiCommand} className="inline-flex items-center justify-center gap-2">
                  {isAiLoading ? <RefreshCw className="animate-spin" size={18} aria-hidden="true" /> : <Sparkles size={18} aria-hidden="true" />}
                  צור הזמנה מהפקודה
                </button>
              </form>
              <p className="mt-2 text-[13px] text-slate-500">ההזמנה נוצרת ונשלחת לנהגים מיד עם הלחיצה, בלי מסך אישור.</p>
            </section>

            {stats && stats.dailyStats && stats.dailyStats.length > 0 && (
              <>
                <div className="dashboard-panel p-6">
                  <SystemHealth currentView={currentView} bridgeStatus={bridgeStatus} />
                </div>

                <div className="dashboard-panel p-6">
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
                    <h3 className="text-xl font-black text-slate-900 tracking-tight">מגמות פעילות והכנסה</h3>
                    <div className="text-[13px] font-bold text-slate-500 border border-slate-200 px-3 py-2 rounded-xl">7 ימים אחרונים</div>
                  </div>
                  <div className="h-[260px] md:h-[300px] w-full relative">
                    <React.Suspense fallback={<div className="flex h-full items-center justify-center text-sm font-bold text-slate-500">טוען גרף...</div>}>
                      <AdminActivityChart data={currentView.chartData} />
                    </React.Suspense>
                  </div>
                </div>
              </>
            )}

            <AdminAnalytics />
          </div>
        )}
        {activeTab === 'queues' && <React.Suspense fallback={<div className="p-10 text-center">טוען ניטור תורים...</div>}><QueueMonitor /></React.Suspense>}

        {activeTab === 'drivers' && (
          <div className="mb-20">
            <PendingDriversPanel
              authToken={localStorage.getItem('taxi_auth_token') || localStorage.getItem('taxi_admin_token') || ''}
              onChanged={async () => {
                const refreshed = await fetchData(false, false);
                if (!refreshed) throw new Error('Dashboard refresh failed');
              }}
              onNotify={setToast}
            />
            <div className="dashboard-panel mt-5">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap justify-between items-center gap-3">
                <h3 className="text-xl font-black text-slate-900">נהגים</h3>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="text-sm font-bold text-slate-500">
                    {drivers.length} נהגים · {drivers.filter(driver => driver.isOnline).length} מחוברים כעת
                  </div>
                  <div className="text-xs font-bold text-amber-800">
                    טסט שפג / יפוג בקרוב: {drivers.filter(driver => {
                      const days = daysUntilVehicleTest(driver.vehicleTestExpiry);
                      return driver.status === 'active' && days !== null && days <= 30;
                    }).length}
                  </div>
                  <div className="text-xs font-bold text-red-800">
                    רכב מבוטל / לא מונית: {drivers.filter(driver => driver.status === 'active' && (
                      ['cancelled', 'not_taxi'].includes(String(driver.vehicleCheckStatus || '')) ||
                      hasVehicleFlag(driver.vehicleFlags, 'vehicle_cancelled') ||
                      hasVehicleFlag(driver.vehicleFlags, 'vehicle_not_taxi')
                    )).length}
                  </div>
                  <Link
                    to="/manual-add-driver"
                    className="admin-button-primary admin-primary-button min-h-11 inline-flex items-center gap-2 text-sm no-underline"
                  >
                    <UserPlus size={18} aria-hidden="true" />
                    הוספת נהג
                  </Link>
                </div>
              </div>
              <DriversTable
                drivers={drivers}
                onDownloadReport={handleDownloadReport}
                isGeneratingReport={isGeneratingReport}
                isLoading={isLoading}
                onRefresh={handleRefresh}
                onActionToast={setToast}
              />
            </div>
          </div>
        )}

        {activeTab === 'map' && (
          <React.Suspense fallback={<div className="h-64 flex items-center justify-center admin-card text-slate-900">טוען מפה...</div>}>
            <section className="live-operations overflow-hidden rounded-xl border border-white/10 bg-midnight-900" aria-labelledby="live-operations-title">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-4 sm:px-6">
                <div>
                  <h2 id="live-operations-title" className="text-lg font-semibold text-text-primary">תפעול בזמן אמת</h2>
                  <p className="mt-1 text-sm text-text-muted">נסיעות פעילות ומיקומי נהגים</p>
                </div>
                <span className="inline-flex items-center gap-2 rounded-full border border-success/30 bg-success/10 px-3 py-1.5 text-xs font-medium text-success">
                  <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
                  LIVE
                </span>
              </header>

              <div className="grid grid-cols-1 xl:grid-cols-12">
                <aside className="border-b border-white/10 xl:col-span-4 xl:border-b-0 xl:border-l" aria-label="נסיעות פעילות">
                  <div className="flex items-center justify-between border-b border-white/10 px-4 py-4 sm:px-5">
                    <h3 className="text-sm font-semibold text-text-primary">נסיעות פעילות</h3>
                    <span className="rounded-full bg-midnight-700 px-2.5 py-1 text-xs font-medium text-text-secondary">
                      {liveOperationsOrders.length}
                    </span>
                  </div>
                  <div className="max-h-[280px] space-y-2 overflow-y-auto p-3 xl:max-h-[calc(100vh-370px)] xl:min-h-[420px]">
                    {liveOperationsOrders.length === 0 ? (
                      <div className="flex min-h-48 flex-col items-center justify-center px-5 text-center">
                        <Car size={28} className="mb-3 text-text-muted" aria-hidden="true" />
                        <p className="text-sm font-medium text-text-primary">אין נסיעות פעילות</p>
                        <p className="mt-1 text-xs text-text-muted">נסיעות פעילות יופיעו כאן בזמן אמת.</p>
                        <button
                          type="button"
                          onClick={() => setActiveTab('orders')}
                          className="mt-4 min-h-11 rounded-md border border-white/10 px-4 text-sm font-medium text-text-secondary transition-colors hover:bg-midnight-800"
                        >
                          מעבר להזמנות
                        </button>
                      </div>
                    ) : liveOperationsOrders.map(order => {
                      const status = getStatusConfig(order.status);
                      return (
                        <article
                          key={order.orderId}
                          className={`w-full rounded-lg border p-4 text-right transition-colors ${selectedMapOrderId === String(order.orderId) ? 'border-indigo-400 bg-indigo-950/60 ring-1 ring-indigo-400/40' : 'border-white/10 bg-midnight-800'}`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedMapOrderId(String(order.orderId))}
                            className="w-full rounded text-right focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-500"
                            aria-pressed={selectedMapOrderId === String(order.orderId)}
                            aria-label={`הדגשת הזמנה ${order.orderId} במפה, ${status.label}`}
                          >
                            <span className="mb-3 flex items-center justify-between gap-3">
                              <span className="font-mono text-sm font-semibold text-text-primary" dir="ltr">#{order.orderId}</span>
                              <span className="inline-flex items-center gap-2 text-xs text-text-secondary">
                                <span className={`h-2 w-2 rounded-full ${status.dotColor}`} aria-hidden="true" />
                                {status.label}
                              </span>
                            </span>
                            <span className="block truncate text-sm font-medium text-text-primary">{order.customerName || 'נוסע'}</span>
                            <span className="mt-1 block truncate text-xs text-text-muted">{order.driverName || 'ממתין לשיוך נהג'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEditOrder(order.orderId)}
                            className="mt-3 min-h-11 rounded-md border border-white/10 px-3 text-xs font-semibold text-text-secondary transition hover:bg-midnight-700 hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-500"
                          >
                            ניהול הזמנה
                          </button>
                        </article>
                      );
                    })}
                  </div>
                </aside>

                <div className="relative min-h-[420px] xl:col-span-8 xl:min-h-[calc(100vh-280px)]">
                  <LiveMap
                    orders={mapData.orders}
                    drivers={mapData.drivers}
                    passengers={Object.values(passengerLocations)}
                    globalMode={true}
                    apiKey={settings.googleMapsApiKey || import.meta.env.VITE_GOOGLE_MAPS_API_KEY || settings['GOOGLE_MAPS_API_KEY']}
                    heatmapData={heatmapData}
                    showHeatmap={false}
                    onSmartAssignClick={handleSmartAssign}
                    selectedOrderId={selectedMapOrderId}
                    onOrderSelect={setSelectedMapOrderId}
                    className="h-full min-h-[420px] w-full"
                  />
                  <div className="absolute left-4 top-4 z-[1000] flex gap-2 sm:left-6 sm:top-6">
                    <div className="rounded-lg border border-white/10 bg-midnight-900/95 px-3 py-2 backdrop-blur">
                      <span className="block text-xs text-text-muted">נסיעות פעילות</span>
                      <span className="text-lg font-semibold text-text-primary">{liveOperationsOrders.length}</span>
                    </div>
                    <div className="rounded-lg border border-white/10 bg-midnight-900/95 px-3 py-2 backdrop-blur">
                      <span className="block text-xs text-text-muted">נהגים מחוברים</span>
                      <span className="text-lg font-semibold text-text-primary">{mapData.drivers.filter(d => d.lat && d.lng).length}</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </React.Suspense>
        )}

        {activeTab === 'heatmap' && (
          <React.Suspense fallback={<div className="h-64 flex items-center justify-center bg-slate-900 rounded-3xl animate-pulse text-white">מנתח אזורי ביקוש...</div>}>
            <div className="card h-[calc(100vh-280px)] min-h-[500px] overflow-hidden border-none shadow-2xl relative">
              <LiveMap
                orders={[]}
                drivers={mapData.drivers}
                globalMode={true}
                heatmapData={heatmapData}
                showHeatmap={true}
              />
              {/* Heatmap Floating HUD */}
              <div className="absolute top-6 right-6 z-[1000] flex flex-col gap-3">
                <div className="admin-card p-4 flex flex-col gap-1">
                  <span className="text-[10px] text-slate-500 font-black uppercase tracking-widest">מפת אזורי ביקוש</span>
                  <span className="text-xs text-slate-600 dark:text-slate-200">מראה את {heatmapData.length} המיקומים החמים ביותר בחודש האחרון</span>
                  {isFetchingHeatmap && <div className="text-[10px] text-amber-400 mt-1 animate-pulse">מעדכן נתונים...</div>}
                </div>
              </div>
            </div>
          </React.Suspense>
        )}
      </div>

      {isDailyReportModalOpen && (
        <ConfirmationModal
          isOpen={isDailyReportModalOpen}
          onClose={() => setIsDailyReportModalOpen(false)}
          onConfirm={confirmDailyReport}
          title="הפקת דוח הכנסות יומי"
          message="האם להפיק עכשיו דוח הכנסות יומי? הפעולה עשויה לקחת מספר שניות."
          type="info"
          confirmText="הפק דוח"
          cancelText="ביטול"
          isLoading={isDailyReportLoading}
        />
      )}

      {selectedOrderId && (
        <div className="fixed inset-0 bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center z-[100] p-2 sm:p-4">
          <div className="bg-slate-50 rounded-t-3xl sm:rounded-[2rem] w-full max-w-2xl overflow-hidden shadow-2xl h-[92dvh] sm:h-[85vh] relative text-right" dir="rtl">
            <React.Suspense fallback={<div className="h-full flex items-center justify-center">טוען...</div>}>
              <OrderDetailsModal
                orderId={selectedOrderId}
                onClose={() => setSelectedOrderId(null)}
                onUpdate={() => fetchData(false)}
                paymentRequestsEnabled={paymentRequestsEnabled}
                googleMapsApiKey={settings.googleMapsApiKey || import.meta.env.VITE_GOOGLE_MAPS_API_KEY || settings['GOOGLE_MAPS_API_KEY']}
              />
            </React.Suspense>
          </div>
        </div>
      )}

      {isCreateOrderModalOpen && (
        <React.Suspense fallback={<div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[100] flex items-center justify-center"><Plus className="animate-spin text-white" /></div>}>
          <CreateOrderModal
            onClose={() => setIsCreateOrderModalOpen(false)}
            googleMapsApiKey={settings.googleMapsApiKey || import.meta.env.VITE_GOOGLE_MAPS_API_KEY || settings['GOOGLE_MAPS_API_KEY']}
            onSuccess={() => {
              // [FIX ORDER-HANG] Close modal first, then defer the heavy getDashboardBundle
              // refresh by 3s. This prevents a GAS overload scenario where the frontend
              // fires a heavy getDashboardBundle immediately after createOrder completes,
              // causing a 45s timeout that looks like the order creation failed.
              // Firebase real-time listener updates the orders list in the meantime.
              setIsCreateOrderModalOpen(false);
              setTimeout(() => fetchData(false), 3000);
            }}
          />
        </React.Suspense>
      )}

      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
          duration={8000}
        />
      )}

      {/* AI Briefing Modal */}
      <AnimatePresence>
        {aiBriefing && (
          <div className="fixed inset-0 z-[9999] bg-slate-900/80 backdrop-blur-md flex items-center justify-center p-4">
             <motion.div 
               initial={{ opacity: 0, scale: 0.95 }}
               animate={{ opacity: 1, scale: 1 }}
               exit={{ opacity: 0, scale: 0.95 }}
               className="admin-card border border-indigo-500/10 max-w-xl w-full relative max-h-[90vh] overflow-y-auto"
               dir="rtl"
             >
                <button type="button" aria-label="סגור סיכום מנהלים" className="absolute top-4 left-4 min-h-11 min-w-11 flex items-center justify-center p-2 bg-white/5 rounded-full cursor-pointer hover:bg-white/10" onClick={() => setAiBriefing(null)}>
                   <XCircle size={24} className="text-slate-400" />
                </button>
                <h2 className="text-2xl font-black mb-6 flex items-center gap-3">
                   <Sparkles className="text-indigo-400" size={28} />
                   סיכום מנהלים AI
                </h2>
                <div className="text-slate-300 leading-relaxed whitespace-pre-wrap font-medium">
                   {aiBriefing}
                </div>
                <button type="button" onClick={() => setAiBriefing(null)} className="admin-button-secondary w-full mt-8">סגור</button>
             </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  </div>
  );
};
