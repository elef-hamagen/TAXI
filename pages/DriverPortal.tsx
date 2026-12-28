import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getDriverPortalData, getAvailableRides, sendToBackend, acceptRideByPhone, updateDriverProfile, driverApi } from '../services/driverApi';
import { Toast } from '../components/Toast';
import { DriverPortalData, Order, Driver } from '../types';
import { DriverStatePanel } from '../components/DriverStatePanel';
import { DynamicIslandAlert, AlertData } from '../components/DynamicIslandAlert';
import { PredictiveHeatmap } from '../components/PredictiveHeatmap';
import { DriverMap } from '../components/DriverMap';
import { Skeleton } from '../components/Skeleton';
import { LogOut, User, DollarSign, List, Check, Shield, BarChart, Edit3, Loader2, Star, AlertCircle, Bell, Clock, TrendingUp, FileText, MapPin, Calendar, Download, Send, Settings, Headset, Menu, Home, ChevronLeft, Briefcase, UserCircle, Car, Zap, Phone, History } from 'lucide-react';
import { isValidPhone, normalizePhone } from '../utils/phone';
import { daysUntilVehicleTest, formatVehicleDate, normalizeVehiclePlate, TEST_EXPIRY_LABEL, vehicleStatusLabel } from '../utils/vehicle';
import { useVehicleLookup } from '../hooks/useVehicleLookup';
import { listenToAvailableRides, listenToDriverOrders } from '../services/firebase';
import { isDbReady, isFirebaseSessionAuthenticated } from '../firebase-config';

interface DriverPortalProps {
  onLogout: () => void;
}

const SYNC_DISTANCE_THRESHOLD = 50;
const canShowRideDestination = (ride: Order) => {
  const isApproved = (value: boolean | string | undefined) =>
    value === true || ['true', '1', 'yes', 'approved'].includes(String(value ?? '').trim().toLowerCase());
  return ride.status === 'completed'
    || (isApproved(ride.paymentApproved) && isApproved(ride.managerApproved));
};

const getDistanceMeters = (a: { lat: number, lng: number }, b: { lat: number, lng: number }) => {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const latDiff = toRad(b.lat - a.lat);
  const lngDiff = toRad(b.lng - a.lng);
  const radLat1 = toRad(a.lat);
  const radLat2 = toRad(b.lat);
  const earthRadius = 6371000;
  const sinLat = Math.sin(latDiff / 2);
  const sinLng = Math.sin(lngDiff / 2);
  const h = sinLat * sinLat + Math.cos(radLat1) * Math.cos(radLat2) * sinLng * sinLng;
  return earthRadius * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

const StatusIndicator: React.FC<{ icon: any, label: string, status: 'success' | 'danger' | 'warning' }> = ({ icon: Icon, label, status }) => (
    <div className="flex items-center gap-1.5">
        <div className={`p-1 rounded-md ${status === 'success' ? 'bg-success/20 text-success' : status === 'warning' ? 'bg-warning/20 text-warning' : 'bg-danger/20 text-danger'}`}>
            <Icon size={12} strokeWidth={3} />
        </div>
        <span className={`text-[11px] font-black uppercase tracking-widest ${status === 'success' ? 'text-success' : status === 'warning' ? 'text-warning' : 'text-danger'}`}>{label}</span>
    </div>
);

export const DriverPortal: React.FC<DriverPortalProps> = ({ onLogout }) => {
  const [data, setData] = useState<DriverPortalData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState(searchParams.get('tab') === 'profile' ? 'profile' : 'home');
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [dynamicAlerts, setDynamicAlerts] = useState<AlertData[]>([]);
   const [isOnline, setIsOnline] = useState(true);
   const [location, setLocation] = useState<{ lat: number, lng: number } | null>(null);
   const [activeRide, setActiveRide] = useState<Order | null>(null);
  const [lastLocSync, setLastLocSync] = useState<number | null>(null);
  const [apiStatus, setApiStatus] = useState<'online' | 'offline' | 'checking'>('checking');
  const [gpsStatus, setGpsStatus] = useState<'searching' | 'active' | 'error'>('searching');

  // Queue State
  const [pendingRides, setPendingRides] = useState<Order[]>([]);
  const [queueFetchFailed, setQueueFetchFailed] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const seenOfferIds = useRef<Set<string> | null>(null);
  const initialDriverOrdersLoaded = useRef(false);
  const previousActiveRideId = useRef<string | null>(null);

  const signalDriver = useCallback((title: string, subtitle: string) => {
    setToast({ message: `${title}: ${subtitle}`, type: 'success' });
    const id = `driver-signal-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setDynamicAlerts(prev => [...prev, { id, type: 'new_order', title, subtitle }]);
    window.setTimeout(() => setDynamicAlerts(prev => prev.filter(alert => alert.id !== id)), 6000);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body: subtitle });
    }
  }, []);

  // Edit Mode State
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<Partial<Driver>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [phoneOtpSent, setPhoneOtpSent] = useState(false);
  const [phoneOtp, setPhoneOtp] = useState('');
  const vehicleLookup = useVehicleLookup(String(editForm.taxiPlateNumber || ''));

  const navigate = useNavigate();

  useEffect(() => {
    let isMounted = true;
    const fetchData = async () => {
      setIsLoading(true);
      const res = await getDriverPortalData();
      if (!isMounted) return;

      if (res.ok && res.data) {
        setData(res.data);
        // Initialize edit form with current data
        setEditForm({
          driverName: res.data.driver.driverName,
          phone: res.data.driver.phone,
          serviceArea: res.data.driver.serviceArea,
          licenseNumber: res.data.driver.licenseNumber,
          taxiPlateNumber: res.data.driver.taxiPlateNumber
        });
      } else {
        onLogout();
        navigate('/driver/login');
      }
      setIsLoading(false);
    };
    fetchData();
    return () => { isMounted = false; };
  }, [navigate]);

  // Firebase provides a server-written, reduced offer projection. GAS remains
  // authoritative for accepting a ride and every status transition.
  useEffect(() => {
    if (!isOnline || !data?.driver?.driverId) return;
    let stopped = false;
    let fallbackTimer: number | undefined;
    const applyRides = (rides: Order[]) => {
      const sorted = [...rides].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      const ids = new Set(sorted.map(ride => String(ride.orderId)));
      if (seenOfferIds.current) {
        const added = sorted.some(ride => !seenOfferIds.current?.has(String(ride.orderId)));
        if (added) {
          signalDriver('נסיעה חדשה זמינה', 'פתח את תור הנסיעות באתר לצפייה בפרטים ולקבלה.');
        }
      }
      seenOfferIds.current = ids;
      setPendingRides(sorted);
      setQueueFetchFailed(false);
    };
    const fetchQueue = async () => {
      try {
        const res = await getAvailableRides();
        if (stopped) return;
        if (res.ok && res.data) applyRides(res.data.items || []);
        else setQueueFetchFailed(true);
      } catch {
        if (!stopped) setQueueFetchFailed(true);
      }
    };
    const startFallback = () => {
      if (fallbackTimer || stopped) return;
      void fetchQueue();
      fallbackTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible') void fetchQueue();
      }, 45000);
    };
    const unsubscribe = isDbReady() && isFirebaseSessionAuthenticated()
      ? listenToAvailableRides(applyRides, () => { setQueueFetchFailed(true); startFallback(); })
      : null;
    if (!unsubscribe) startFallback();
    const refreshOnReturn = () => {
      if (fallbackTimer && document.visibilityState === 'visible') void fetchQueue();
    };
    window.addEventListener('online', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);

    return () => {
      stopped = true;
      if (fallbackTimer !== undefined) window.clearInterval(fallbackTimer);
      unsubscribe?.();
      window.removeEventListener('online', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, [isOnline, data?.driver?.driverId, signalDriver]);

  // Keep assigned rides live via the existing per-driver Firebase projection.
  useEffect(() => {
    if (!data?.driver?.driverId) return;
    let stopped = false;
    let fallbackTimer: number | undefined;
    const updateActiveRide = (rides: Order[]) => {
      const active = rides.find((ride: any) =>
        ['assigned', 'confirmed', 'on_route', 'arrived', 'in_progress', 'waiting_approval', 'paid'].includes(String(ride.status || '').toLowerCase())
      ) || null;
      const nextId = active ? String(active.orderId) : null;
      if (initialDriverOrdersLoaded.current && nextId && nextId !== previousActiveRideId.current) {
        signalDriver('נסיעה שויכה אליך', `נסיעה ${nextId} והמשך הטיפול זמינים בפורטל הנהג.`);
      }
      initialDriverOrdersLoaded.current = true;
      previousActiveRideId.current = nextId;
      setActiveRide(active);
    };
    const fetchAssignedRide = async () => {
      try {
        const res = await getDriverPortalData(1, 50);
        if (!stopped && res.ok && res.data?.recentRides) updateActiveRide(res.data.recentRides);
      } catch { /* fallback read errors are retried on the next interval */ }
    };
    const startFallback = () => {
      if (fallbackTimer || stopped) return;
      void fetchAssignedRide();
      fallbackTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible') void fetchAssignedRide();
      }, 45000);
    };
    const unsubscribe = isDbReady() && isFirebaseSessionAuthenticated()
      ? listenToDriverOrders(data.driver.driverId, updateActiveRide, () => startFallback())
      : null;
    if (!unsubscribe) startFallback();
    const refreshOnReturn = () => {
      if (fallbackTimer && document.visibilityState === 'visible') void fetchAssignedRide();
    };
    window.addEventListener('online', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => {
      stopped = true;
      if (fallbackTimer !== undefined) window.clearInterval(fallbackTimer);
      unsubscribe?.();
      window.removeEventListener('online', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, [data?.driver?.driverId, signalDriver]);

  const handleAcceptRide = async (orderId: string) => {
    if (!data?.driver?.phone) return;
    if (acceptingId) return;
    setAcceptingId(orderId);
    try {
      const res = await acceptRideByPhone({ orderId, phone: data.driver.phone });
      if (res.ok) {
        setToast({ message: `נסיעה ${orderId} התקבלה בהצלחה! 🎉`, type: 'success' });
        // [FIX #3] Redirect to complete-ride instead of broken /ride/ path
        navigate(`/complete-ride?orderId=${orderId}&phone=${data.driver.phone}`);
      } else {
        setToast({ message: res.error || 'הנסיעה כבר נתפסה', type: 'error' });
      }
    } catch {
      setToast({ message: 'שגיאת תקשורת', type: 'error' });
    }
    setAcceptingId(null);
  };

  // [GETT-Level Quality] Background Tracking & Status Sync
  const lastSyncTime = React.useRef<number>(Date.now());
  const lastLocation = React.useRef<{ lat: number, lng: number } | null>(null);

  // Sync Status with robustness
  const syncStatus = useCallback(async (loc?: { lat: number, lng: number }, retryCount = 0) => {
    if (!data?.driver?.driverId) return;
    
    const finalLoc = loc || lastLocation.current || undefined;
    if (finalLoc) setGpsStatus('active');

    try {
      const statusResponse = await driverApi.updateStatus(
        data.driver.driverId,
        isOnline ? 'online' : 'offline',
        finalLoc
      );
      if (!statusResponse.ok) {
        const errorCode = statusResponse.error_code || statusResponse.errorCode;
        if (errorCode === 'VEHICLE_TEST_EXPIRED' && isOnline) {
          setIsOnline(false);
          setApiStatus('offline');
          setToast({ message: 'תוקף הטסט פג. לא ניתן לעבור למצב מקוון', type: 'error' });
          return;
        }
        throw new Error(statusResponse.error || 'Driver status update failed');
      }
      lastSyncTime.current = Date.now();
      setLastLocSync(Date.now());
      setApiStatus('online');
    } catch (e) {
      console.error("Sync Status Failed:", e);
      setApiStatus('offline');
      if (retryCount < 2) {
          setTimeout(() => syncStatus(loc, retryCount + 1), 3000);
      }
    }
  }, [data?.driver?.driverId, isOnline]);

  useEffect(() => {
    if (!data?.driver?.driverId) return;

    let watchId: number;
    const heartbeatTimerRef = { current: undefined as ReturnType<typeof setTimeout> | undefined }; // FE-06

    const startHeartbeat = () => {
      if (heartbeatTimerRef.current) clearTimeout(heartbeatTimerRef.current);
      heartbeatTimerRef.current = setTimeout(async () => {
        if (isOnline) {
          await syncStatus(lastLocation.current || undefined);
          startHeartbeat();
        }
      }, 30000);
    };

    if (isOnline) {
      if ("geolocation" in navigator) {
        const lastSyncTimestamp = { current: 0 };
        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            const newLoc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            setLocation(newLoc);
            const last = lastLocation.current;
            const distanceMoved = last ? getDistanceMeters(last, newLoc) : Infinity;
            const now = Date.now();
            const timeSinceLastSync = now - (lastSyncTimestamp.current || 0);
            lastLocation.current = newLoc;
            setGpsStatus('active');
            if ((distanceMoved >= SYNC_DISTANCE_THRESHOLD || timeSinceLastSync >= 30000) && timeSinceLastSync >= 5000) {
              lastSyncTimestamp.current = now;
              syncStatus(newLoc);
            }
          }
        );
      }

      startHeartbeat();

      const handleVisibility = () => {
        if (document.visibilityState === 'visible') {
           syncStatus(lastLocation.current || undefined);
        }
      };
      document.addEventListener('visibilitychange', handleVisibility);

      return () => {
        if (watchId) navigator.geolocation.clearWatch(watchId);
        if (heartbeatTimerRef.current) clearTimeout(heartbeatTimerRef.current);
        document.removeEventListener('visibilitychange', handleVisibility);
      };
    } else {
      syncStatus();
    }
  }, [data?.driver?.driverId, isOnline, syncStatus]);

  // Connection Status (Offline/Online)
  const [isConnected, setIsConnected] = useState(true);

  // Connection Listener
  useEffect(() => {
    let unsub = () => { };
    let mounted = true; // FE-20: guard dynamic import race
    import('../services/firebase').then(({ listenToConnectionStatus }) => {
      if (mounted) unsub = listenToConnectionStatus((connected) => {
        setIsConnected(connected);
        if (!connected) {
          setToast({ message: 'חיבור לרשת נותק 🔌', type: 'error' });
        }
      });
    });
    return () => { mounted = false; unsub(); }; // FE-20
  }, []);

  // Notifications Listener
  useEffect(() => {
    if (!data?.driver?.driverId) return;

    let unsub = () => { };
    let mounted = true; // FE-20
    import('../services/firebase').then(({ listenToNotifications }) => {
      if (mounted) unsub = listenToNotifications(data.driver.driverId, (notifs) => {
        if (notifs.length > 0) {
          const latest = notifs[0];
          const now = Date.now();
          if (latest.createdAt && now - latest.createdAt < 15000) {
            setToast({ message: `${latest.title || 'הודעה'}: ${latest.body || ''}`, type: 'success' });
            setDynamicAlerts(prev => [...prev, {
              id: Math.random().toString(),
              type: latest.title?.includes('נסיעה') ? 'new_order' : 'info',
              title: latest.title || 'הודעה',
              subtitle: latest.body
            }]);
            
            setTimeout(() => {
              setDynamicAlerts(prev => prev.filter(a => a.id !== latest.id));
            }, 5000);
          }
        }
      });
    });

    return () => unsub();
  }, [data?.driver?.driverId]);

  const handleLogout = () => {
    onLogout();
    navigate('/driver/login');
  };

  const handleSaveProfile = async () => {
    if (!editForm) return;
    setIsSaving(true);
    try {
      const payload = {
        driverName: editForm.driverName,
        serviceArea: editForm.serviceArea,
        licenseNumber: editForm.licenseNumber,
        taxiPlateNumber: normalizeVehiclePlate(String(editForm.taxiPlateNumber || ''))
      };

      const res = await updateDriverProfile(payload);

      if (res.ok && res.data) {
        const vehicle = res.data.vehicle;
        setToast({ message: 'הפרופיל עודכן בהצלחה!', type: 'success' });
        setIsEditing(false);
        setData(current => current ? {
          ...current,
          driver: {
            ...current.driver,
            ...editForm,
            taxiPlateNumber: payload.taxiPlateNumber,
            vehicleCheckStatus: vehicle.status,
            vehicleStatus: vehicle.status,
            vehicleManufacturer: vehicle.manufacturer,
            vehicleModel: vehicle.model,
            vehicleYear: vehicle.year,
            vehicleType: vehicle.vehicleType,
            vehicleSeats: vehicle.seats,
            vehicleTestExpiry: vehicle.testExpiry,
            vehicleCheckedAt: vehicle.checkedAt,
            vehicleCancelled: vehicle.status === 'cancelled'
          }
        } : current);
      } else {
        setToast({ message: 'שגיאה בעדכון: ' + res.error, type: 'error' });
      }
    } catch (e) {
      setToast({ message: 'שגיאת תקשורת', type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadMonthlyReport = async () => {
    if (!data?.driver?.driverId) return;
    setToast({ message: 'מפיק דוח חודשי...', type: 'success' });
    const now = new Date();
    const result = await driverApi.getMonthlyReport(data.driver.driverId, now.getMonth() + 1, now.getFullYear());
    if (result.ok && result.data?.pdfBase64) {
      const link = document.createElement('a');
      link.href = `data:application/pdf;base64,${result.data.pdfBase64}`;
      link.download = result.data.fileName || `Report_${now.getFullYear()}_${now.getMonth() + 1}.pdf`;
      link.click();
      setToast({ message: 'הדוח החודשי הורד בהצלחה ✅', type: 'success' });
    } else {
      setToast({ message: result.error || 'הפקת הדוח נכשלה', type: 'error' });
    }
  };

  const handleRequestPhoneOtp = async () => {
    const phone = normalizePhone(String(editForm.phone || ''));
    if (!isValidPhone(phone) || phone === normalizePhone(data?.driver?.phone || '') /* FE-01: use data?.driver safely */) {
      setToast({ message: 'יש להזין מספר טלפון חדש ותקין', type: 'error' });
      return;
    }
    setIsSaving(true);
    const result = await driverApi.requestPhoneChangeOtp(phone);
    setIsSaving(false);
    if (result.ok) {
      setPhoneOtpSent(true);
      setToast({ message: 'קוד אימות נשלח למספר החדש', type: 'success' });
    } else setToast({ message: result.error || 'שליחת קוד האימות נכשלה', type: 'error' });
  };

  const handleVerifyPhoneOtp = async () => {
    const phone = normalizePhone(String(editForm.phone || ''));
    setIsSaving(true);
    const result = await driverApi.verifyPhoneChangeOtp(phone, phoneOtp);
    setIsSaving(false);
    const dataResult = result.data as any;
    if (result.ok && dataResult?.token) {
      localStorage.setItem('taxi_driver_token', dataResult.token);
      localStorage.setItem('driver_phone', dataResult.phone || phone);
      setData(current => current ? { ...current, driver: { ...current.driver, phone: dataResult.phone || phone } } : current);
      setPhoneOtpSent(false);
      setPhoneOtp('');
      setToast({ message: 'מספר הטלפון אומת ועודכן', type: 'success' });
    } else setToast({ message: result.error || 'אימות המספר נכשל', type: 'error' });
  };

  if (isLoading || !data) {
    return (
      <div className="driver-loading-skeleton min-h-screen bg-midnight-950 p-4 sm:p-6" dir="rtl" aria-busy="true" aria-label="טוען את פורטל הנהג">
        <div className="sr-only" role="status">טוען את פורטל הנהג</div>
        <div className="mx-auto w-full max-w-2xl space-y-6">
          <div className="flex items-center justify-between rounded-lg border border-white/10 bg-midnight-900 p-4">
            <div className="flex items-center gap-3">
              <Skeleton width={40} height={40} variant="circle" />
              <div className="space-y-2">
                <Skeleton width={160} height={20} variant="text" />
                <Skeleton width={96} height={14} variant="text" />
              </div>
            </div>
            <Skeleton width={72} height={24} variant="text" />
          </div>
          <div className="rounded-lg border border-white/10 bg-midnight-900 p-5">
            <div className="mb-6 flex items-center justify-between">
              <Skeleton width={132} height={18} variant="text" />
              <Skeleton width={64} height={24} variant="rect" />
            </div>
            <div className="space-y-4">
              <Skeleton width="78%" height={18} variant="text" />
              <Skeleton width="58%" height={16} variant="text" />
              <Skeleton width="38%" height={28} variant="text" />
            </div>
            <Skeleton className="mt-6" height={44} variant="rect" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Skeleton height={92} variant="card" />
            <Skeleton height={92} variant="card" />
          </div>
        </div>
      </div>
    );
  }

  const { driver, stats, recentRides } = data;

  return (
    <div className="driver-portal-shell min-h-screen flex flex-col relative pb-24 font-sans" dir="rtl">
      <DynamicIslandAlert 
        alerts={dynamicAlerts} 
        onDismiss={(id) => setDynamicAlerts(prev => prev.filter(a => a.id !== id))} 
      />
      {/* Connection Stability Bar */}
      <div className="driver-status-bar dashboard-panel relative z-[60] mx-3 px-4 py-2 flex flex-col gap-2 sm:flex-row sm:items-center justify-between backdrop-blur-md bg-white/95 border-slate-200">
        <div className="flex flex-wrap gap-3">
            <StatusIndicator 
                icon={Zap} 
                label="שרת" 
                status={apiStatus === 'online' ? 'success' : apiStatus === 'checking' ? 'warning' : 'danger'} 
            />
            <StatusIndicator 
                icon={MapPin} 
                label="GPS" 
                status={gpsStatus === 'active' ? 'success' : gpsStatus === 'searching' ? 'warning' : 'danger'} 
            />
            <StatusIndicator 
                icon={Shield} 
                label="רשת" 
                status={isConnected ? 'success' : 'danger'} 
            />
        </div>
        {lastLocSync && (
          <div className="text-[10px] font-black text-slate-600 uppercase tracking-widest">
                סנכרון אחרון: {new Date(lastLocSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </div>
        )}
      </div>

      {!isConnected && (
        <div className="bg-danger text-white p-3 text-center text-[10px] font-black flex items-center justify-center gap-3 animate-pulse fixed top-0 w-full z-[100] shadow-2xl backdrop-blur-xl border-b border-white/10 tracking-widest uppercase">
          <Loader2 size={16} className="animate-spin" /> חיבור נותק - מנסה להתחבר מחדש...
        </div>
      )}

      {/* Modern Header for Driver */}
      <header className="driver-topbar dashboard-panel border-slate-200 px-4 sm:px-6 py-3 sm:py-4 flex flex-row items-center justify-between gap-4 sticky top-0 z-50">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 w-full md:w-auto">
          <button
            onClick={() => setActiveTab('profile')}
            title="פרופיל"
            className="h-11 w-11 min-w-11 rounded-xl bg-primary-600/20 text-primary-400 flex items-center justify-center border border-primary-500/20 shadow-lg shadow-primary-900/40 hover:bg-primary-600/30 transition-all active:scale-90"
          >
            <Menu size={22} />
          </button>
          <div>
             <h1 className="text-xl font-black tracking-tight text-slate-900 leading-tight">{driver.driverName || 'פורטל נהג'}</h1>
            <p className="text-[10px] font-black text-primary-400 uppercase tracking-widest">{driver.serviceArea || 'אזור כללי'}</p>
          </div>
        </div>
        <div className="text-2xl font-black italic text-accent drop-shadow-[0_0_10px_rgba(245,158,11,0.3)] tracking-tighter">1515</div>
      </header>

      {/* Main Content Area */}
      <main key={activeTab} aria-live="polite" className="driver-content driver-tab-transition flex-1 w-full max-w-6xl mx-auto">

        {activeTab === 'home' && (
          <div className="driver-home-layout p-4 sm:p-6 lg:p-8 animate-in fade-in duration-500">
            {activeRide && (
              <button
                type="button"
                onClick={() => navigate(`/complete-ride?orderId=${activeRide.orderId}&phone=${driver.phone}`)}
                className="driver-active-ride w-full text-right bg-midnight-800 p-5 rounded-lg border border-gold-500/30 flex flex-col sm:flex-row sm:items-center justify-between cursor-pointer transition-colors group overflow-hidden relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400"
                aria-label={`ניהול נסיעה ${activeRide.orderId}`}
              >
                <div className="flex items-center gap-5 relative z-10">
                  <div className="w-12 h-12 rounded-md bg-gold-500/10 flex items-center justify-center text-gold-300 border border-gold-500/20">
                    <Zap size={28} />
                  </div>
                  <div>
                    <p className="text-white font-black text-xl tracking-tight leading-none">נסיעה פעילה בביצוע</p>
                    <p className="text-slate-600 text-xs font-medium mt-2 flex items-center gap-2">
                       {activeRide.pickupAddress} <ChevronLeft size={10} /> 
                    </p>
                  </div>
                </div>
                <div className="bg-gold-500 text-midnight-950 px-4 py-2.5 rounded-md font-semibold text-sm relative z-10">
                  נהל נסיעה
                </div>
              </button>
            )}

            <div className={`driver-availability-card p-5 rounded-lg border transition-colors flex flex-col gap-4 ${isOnline ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-100 border-slate-200'}`}>
              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <div className={`w-12 h-12 rounded-lg flex items-center justify-center transition-colors ${isOnline ? 'bg-emerald-600 text-white' : 'bg-slate-600 text-white'}`}>
                  <Car size={28} strokeWidth={2.2} />
                </div>
                <div>
                  <p className={`font-bold text-lg tracking-tight ${isOnline ? 'text-emerald-800' : 'text-slate-700'}`}>{isOnline ? 'מחובר וזמין' : 'במצב לא מקוון'}</p>
                  <p className="text-xs font-semibold text-slate-500 mt-0.5">{isOnline ? 'מוכן לקבל נסיעות חדשות' : 'התחבר כדי לקבל עבודות'}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOnline(!isOnline)}
                className={`w-full sm:w-auto min-h-11 px-5 py-2 rounded-md font-semibold text-sm transition-colors ${isOnline ? 'bg-white text-slate-900 border border-slate-200 hover:bg-slate-50' : 'btn-accent'}`}
              >
                {isOnline ? 'צא ממצב מקוון' : 'התחבר עכשיו'}
              </button>
            </div>

            <div className="driver-map-card relative rounded-lg overflow-hidden h-64 lg:h-[360px] border border-slate-200 bg-slate-100">
                <DriverMap 
                    pickupLat={location?.lat || 32.0853} 
                    pickupLng={location?.lng || 34.7818} 
                    className="h-full opacity-60 grayscale transition-all duration-1000" 
                />
                <PredictiveHeatmap active={isOnline} points={pendingRides.map(r => ({ lat: r.pickupLat, lng: r.pickupLng }))} />
            </div>

            <div className="driver-home-actions space-y-3">
              <div className="flex items-center gap-2.5 px-1 py-1">
                <div className="p-1.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200"><Briefcase size={15} /></div>
                <span className="font-bold text-slate-900 text-sm tracking-wide">אפ בי ווב בע"מ</span>
                <button type="button" onClick={() => setActiveTab('profile')} className="mr-auto inline-flex min-h-11 items-center gap-1.5 px-2 text-xs text-blue-700 hover:text-blue-900 transition-colors font-semibold">
                  <Edit3 size={13} />
                  ערוך
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
                <DashboardTile icon={FileText} label={"הנפקת חשבונית"} onClick={() => {
                  setActiveTab('finance');
                  setToast({ message: 'עבור לטאב הכספים לצפייה בחשבוניות', type: 'success' });
                }} />
                <DashboardTile icon={Calendar} label={'דו"ח חודשי'} onClick={() => setActiveTab('finance')} />
                <DashboardTile icon={Calendar} label={'דו"ח יומי'} onClick={() => setActiveTab('finance')} />
                <DashboardTile icon={Download} label={"ייצוא קובץ CSV"} onClick={() => {
                  if (!recentRides || recentRides.length === 0) {
                    setToast({ message: 'אין נסיעות לייצוא', type: 'error' }); return;
                  }
                  const headers = ['מספר הזמנה', 'כתובת איסוף', 'יעד', 'מחיר', 'סטטוס', 'תאריך'];
                  const rows = recentRides.map(r => [
                    r.orderId, r.pickupAddress, r.destinationAddress,
                    r.price, r.status, r.createdAt || ''
                  ]);
                  const csv = [headers, ...rows].map(row => row.map(v => `"${String(v || '').replace(/"/g, '""')}"`).join(',')).join('\n');
                  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url; a.download = `rides_${driver.driverName}_${new Date().toISOString().slice(0, 10)}.csv`;
                  a.click(); URL.revokeObjectURL(url);
                  setToast({ message: 'הקובץ הורד בהצלחה ✅', type: 'success' });
                }} />
                <DashboardTile icon={Calendar} label={'דו"ח חודשי מפורט'} onClick={handleDownloadMonthlyReport} />
                <DashboardTile icon={Send} label={'שלח דו"ח יומי'} onClick={async () => {
                  setToast({ message: 'שולח דו"ח יומי... 📤', type: 'success' });
                  const res = await driverApi.getDailyReport();
                  setToast({ message: res.ok ? `דוח יומי נטען: ${res.data?.orders_count || 0} נסיעות` : (res.error || 'טעינת הדוח נכשלה'), type: res.ok ? 'success' : 'error' });
                }} />
              </div>
            </div>

            <div className="driver-home-actions space-y-3">
              <div className="flex items-center gap-2.5 px-1 py-1">
                <div className="p-1.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200"><UserCircle size={15} /></div>
                <span className="font-bold text-slate-900 text-sm tracking-wide">{driver.driverName}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <DashboardTile icon={Car} label="המונית שלי" onClick={() => setActiveTab('profile')} highlight />
                <DashboardTile icon={Edit3} label={"עדכון חשבונית"} onClick={() => setActiveTab('profile')} />
                <DashboardTile icon={Bell} label={"האפליקציות שלי"} onClick={() => setActiveTab('dashboard')} />
              </div>
            </div>
          </div>
        )}

        {activeTab === 'support' && (
          <div className="p-4 sm:p-6 lg:p-8 space-y-6 animate-in slide-in-from-left duration-300">
            <div className="flex items-center gap-3 px-2 mb-2">
              <div className="p-2.5 rounded-xl bg-blue-50 text-blue-700 border border-blue-100 shadow-xs"><Headset size={20} /></div>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">תמיכה</h2>
            </div>
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-card space-y-4">
              <a
                href="https://wa.me/972549946953"
                target="_blank"
                rel="noreferrer"
                className="driver-whatsapp-link w-full text-base flex items-center justify-center gap-3"
              >
                <Phone size={18} />
                צור קשר ב-WhatsApp
              </a>
              <a
                href="tel:0549946953"
                className="btn-outline w-full text-base flex items-center justify-center gap-3"
              >
                <Phone size={18} />
                התקשר לתמיכה
              </a>
              <p className="text-xs text-slate-500 font-medium leading-relaxed pt-2">
                צוות התמיכה שלנו זמין 24/7 למקרים דחופים, עזרה בנסיעות, עדכוני זמן אמת ופתרון בעיות.
              </p>
            </div>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <div className="p-4 sm:p-6 lg:p-8 space-y-6 animate-in slide-in-from-left duration-300">
            <div className="flex items-center gap-3 px-2">
              <div className="p-2 rounded-xl bg-blue-50 text-blue-700 border border-blue-100"><BarChart size={20} /></div>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">הביצועים שלי</h2>
            </div>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
              <StatCard icon={DollarSign} title="רווח מצטבר" value={`₪${(stats.totalEarnings || 0).toLocaleString()}`} highlight />
              <StatCard icon={List} title="נסיעות" value={stats.totalRides} />
              <StatCard icon={Check} title="אחוז אישור" value={`${stats.completionRate}%`} />
              <StatCard icon={Star} title="דירוג" value={(driver.averageRating || 0).toFixed(1)} />
            </div>
          </div>
        )}

        {activeTab === 'queue' && (
          <div className="p-4 sm:p-6 lg:p-8 min-h-full animate-in slide-in-from-left duration-300">
            <div className="flex items-center justify-between mb-6 px-2">
              <h2 className="text-2xl font-bold text-slate-900 flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-blue-50 text-blue-700 border border-blue-100 shadow-xs"><Bell size={22} /></div> נסיעות בתור
              </h2>
              <span className="text-xs font-bold text-blue-700 bg-blue-50 px-3.5 py-1.5 rounded-full border border-blue-200">
                {pendingRides.length} זמינות
              </span>
            </div>

            {pendingRides.length === 0 ? (
                <DriverStatePanel
                    icon={queueFetchFailed ? AlertCircle : Clock}
                    title={queueFetchFailed ? 'לא הצלחנו לטעון נסיעות' : 'אין נסיעות זמינות כרגע'}
                    tone={queueFetchFailed ? 'warning' : 'info'}
                    className="mt-4 border-dashed shadow-none"
                    description={<p>{queueFetchFailed
                      ? 'בדוק את החיבור לרשת. ננסה לטעון שוב בקרוב.'
                      : 'נסיעות חדשות יופיעו כאן אוטומטית כשיהיו זמינות באזור שלך.'}</p>}
                >
                    <div className="driver-state-callout driver-state-callout-info">
                        <Zap size={17} /> אפשר להישאר במצב מקוון; נעדכן את הרשימה כשיגיעו הצעות.
                    </div>
                </DriverStatePanel>
            ) : (
              <div className="grid grid-cols-1 gap-4">
                {pendingRides.map(ride => (
                  <div key={ride.orderId} className="driver-ride-card bg-white p-4 sm:p-5 rounded-lg border border-slate-200 transition-colors group relative overflow-hidden">
                    <div className="flex justify-between items-center mb-4">
                      <div className="text-xs text-slate-500 font-bold uppercase tracking-wider">הזמנה #{ride.orderId}</div>
                      <OrderBadge status={ride.status} />
                    </div>
                    <div className="mb-6 relative">
                      <div className="absolute top-2 right-1.5 bottom-2 w-0.5 bg-slate-200 border-l border-dashed border-slate-300"></div>
                      <div className="flex items-start gap-4 mb-3 relative z-10">
                        <div className="w-3.5 h-3.5 rounded-full bg-emerald-500 ring-4 ring-emerald-100 mt-1 shrink-0"></div>
                        <p className="font-bold text-slate-900 text-base leading-snug">{ride.pickupAddress}</p>
                      </div>
                      <div className="flex items-start gap-4 relative z-10">
                        <div className="w-3.5 h-3.5 rounded-full bg-blue-600 ring-4 ring-blue-100 mt-1 shrink-0"></div>
                        <p className="text-sm text-slate-600 font-medium">{ride.destinationAddress}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                      <div className="text-3xl font-bold text-slate-900 tracking-tight">₪{ride.price}</div>
                      <div className="w-full sm:w-52">
                        {acceptingId === ride.orderId ? (
                          <div className="h-12 bg-slate-100 rounded-md flex items-center justify-center border border-slate-200">
                            <Loader2 className="animate-spin text-blue-700" size={20} />
                          </div>
                        ) : (
                           <button
                             type="button"
                             onClick={() => handleAcceptRide(ride.orderId)}
                             className="w-full min-h-12 rounded-md bg-gold-500 px-4 py-2 text-sm font-semibold text-midnight-950 flex items-center justify-center gap-2 hover:bg-gold-400 transition-colors"
                           >
                             <Check size={18} />
                             אשר נסיעה
                           </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'rides' && (
          <div className="p-4 sm:p-6 lg:p-8 animate-in slide-in-from-left duration-300">
            <div className="flex items-center gap-3 px-2 mb-6 uppercase tracking-wider text-slate-500 font-semibold text-xs">
              <Clock size={16} />
              <h2 className="text-slate-800 text-sm font-bold">היסטוריית נסיעות</h2>
            </div>
            <div className="space-y-4">
              {recentRides.map(ride => (
                <div key={ride.orderId} role="button" tabIndex={0} onClick={() => navigate(`/complete-ride?orderId=${ride.orderId}&phone=${driver.phone}`)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/complete-ride?orderId=${ride.orderId}&phone=${driver.phone}`); } }} className="driver-ride-card bg-white p-4 sm:p-5 rounded-lg border border-slate-200 cursor-pointer transition-colors group">
                  <div className="flex justify-between items-center mb-3">
                    <span className="text-xs text-slate-500 font-bold uppercase tracking-wider">#{ride.orderId}</span>
                    <OrderBadge status={ride.status} />
                  </div>
                  <div className="flex justify-between items-end">
                    <div className="flex-1 pl-4">
                      <p className="font-bold text-slate-900 text-base truncate mb-0.5 group-hover:text-blue-700 transition-colors">{ride.pickupAddress}</p>
                      <p className="text-xs text-slate-500 truncate font-medium">
                        {canShowRideDestination(ride) ? ride.destinationAddress : 'הכתובת תוצג לאחר אישור תשלום ואישור מנהל'}
                      </p>
                    </div>
                    <span className="text-xl font-bold text-blue-700">₪{ride.price}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'finance' && (
          <div className="p-4 sm:p-6 lg:p-8 space-y-6 animate-in slide-in-from-left duration-300">
            <div className="flex items-center gap-3 px-2 mb-2 uppercase tracking-wider text-slate-500 font-semibold text-xs">
              <TrendingUp size={16} />
              <h2 className="text-slate-800 text-sm font-bold">סיכום כספים</h2>
            </div>
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-card">
              <div className="grid grid-cols-2 gap-6">
                <div className="text-center space-y-1">
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">רווח נהג מצטבר</p>
                  <p className="text-3xl font-bold text-blue-700 tracking-tight">₪{(stats.totalEarnings || 0).toLocaleString()}</p>
                </div>
                <div className="text-center space-y-1 border-r border-slate-200">
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">עמלות מצטברות ששולמו</p>
                  <p className="text-3xl font-bold text-slate-900 tracking-tight">₪{(stats.totalCommission || 0).toLocaleString()}</p>
                </div>
              </div>
              <div className="mt-5 pt-5 border-t border-slate-100 flex justify-between items-center text-sm">
                <span className="text-slate-500">מחזור נסיעות שהושלמו</span>
                <strong className="text-slate-900">₪{(stats.grossRevenue || 0).toLocaleString()}</strong>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'profile' && (
          <div className="p-4 sm:p-6 lg:p-8 animate-in slide-in-from-left duration-300">
            <div className="bg-slate-900 text-white p-6 rounded-2xl shadow-card mb-5">
              <h2 className="text-lg font-black mb-4">סיכום אישי מצטבר</h2>
              <div className="grid grid-cols-2 gap-4 text-center">
                <div className="p-3 rounded-xl bg-white/5">
                  <p className="text-xs text-white/75 mb-1">נסיעות שהושלמו</p>
                  <p className="text-xl font-black">{stats.totalRides}</p>
                </div>
                <div className="p-3 rounded-xl bg-white/5">
                  <p className="text-xs text-white/75 mb-1">רווח נהג מצטבר</p>
                  <p className="text-xl font-black">₪{(stats.totalEarnings || 0).toLocaleString()}</p>
                </div>
                <div className="p-3 rounded-xl bg-white/5">
                  <p className="text-xs text-white/75 mb-1">עמלות מאושרות ששולמו</p>
                  <p className="text-xl font-black">₪{(stats.totalCommission || 0).toLocaleString()}</p>
                </div>
                <div className="p-3 rounded-xl bg-white/5">
                  <p className="text-xs text-white/75 mb-1">מחזור נסיעות</p>
                  <p className="text-xl font-black">₪{(stats.grossRevenue || 0).toLocaleString()}</p>
                </div>
              </div>
            </div>
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-card">
              <div className="flex justify-between items-center mb-6">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-blue-50 flex items-center justify-center text-blue-700 border border-blue-100 shadow-xs">
                    <User size={24} />
                  </div>
                  <h2 className="text-xl font-bold text-slate-900 tracking-tight">פרופיל אישי</h2>
                </div>
                <button onClick={() => setIsEditing(!isEditing)} className="text-blue-700 text-xs font-bold uppercase tracking-wider bg-blue-50 px-3.5 py-1.5 rounded-lg border border-blue-200 hover:bg-blue-100 transition-all">{isEditing ? 'ביטול' : 'עריכה'}</button>
              </div>

              {isEditing ? (
                <div className="space-y-4">
                  <EditField label="שם מלא" value={editForm.driverName} onChange={v => setEditForm({ ...editForm, driverName: v })} />
                  <EditField label="אזור שירות" value={editForm.serviceArea} onChange={v => setEditForm({ ...editForm, serviceArea: v })} />
                  <label className="block text-xs font-semibold text-slate-700 mr-1">מספר מונית / לוחית
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      value={String(editForm.taxiPlateNumber || '')}
                      onChange={event => setEditForm({ ...editForm, taxiPlateNumber: normalizeVehiclePlate(event.target.value) })}
                      onBlur={() => { void vehicleLookup.check(String(editForm.taxiPlateNumber || '')); }}
                      className="mt-1 w-full rounded-xl border border-slate-300 p-3"
                    />
                  </label>
                  {vehicleLookup.state.status === 'loading' && <p className="text-sm text-slate-600">בודק מול מאגר משרד התחבורה…</p>}
                  {vehicleLookup.state.vehicle && (
                    <p className={`rounded-xl border p-3 text-sm ${vehicleLookup.state.vehicle.status === 'verified' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : vehicleLookup.state.vehicle.status === 'expired_test' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
                      {vehicleLookup.state.vehicle.status === 'verified'
                        ? `אומת כמונית פעילה: ${vehicleLookup.state.vehicle.manufacturer || '—'} ${vehicleLookup.state.vehicle.model || ''}, ${vehicleLookup.state.vehicle.year || '—'} · ${vehicleLookup.state.vehicle.seats ?? '—'} מקומות · ${TEST_EXPIRY_LABEL} ${formatVehicleDate(vehicleLookup.state.vehicle.testExpiry)}`
                        : vehicleLookup.state.vehicle.status === 'expired_test'
                          ? `${TEST_EXPIRY_LABEL} פג ב-${formatVehicleDate(vehicleLookup.state.vehicle.testExpiry)}`
                          : vehicleLookup.state.vehicle.status === 'cancelled'
                            ? 'הרכב רשום כמבוטל במאגר. התחנה תבדוק את הבקשה.'
                            : ['not_taxi', 'not_found', 'invalid_plate'].includes(vehicleLookup.state.vehicle.status)
                              ? 'המספר אינו רשום כמונית במאגר משרד התחבורה. התחנה תבדוק את הבקשה.'
                              : 'לא ניתן לאמת את הרכב כרגע. ניתן לשמור והתחנה תבדוק את הבקשה.'}
                    </p>
                  )}
                  {(vehicleLookup.state.status === 'unavailable' || vehicleLookup.state.status === 'rate_limited'
                    || ['unavailable', 'unavailable_expiry'].includes(vehicleLookup.state.vehicle?.status || '')) && (
                    <div className="text-sm text-slate-600">
                      לא ניתן לאמת כעת.
                      <button type="button" onClick={() => { void vehicleLookup.check(undefined, true); }} className="mr-2 font-bold text-blue-700 underline">בדוק שוב</button>
                    </div>
                  )}
                  <EditField label="מספר רישיון נהיגה" value={editForm.licenseNumber} onChange={v => setEditForm({ ...editForm, licenseNumber: v })} />
                  <label className="block text-sm font-semibold text-slate-700">טלפון (עדכן דורש אימות)
                    <input value={String(editForm.phone || '')} onChange={e => { setEditForm({ ...editForm, phone: e.target.value }); setPhoneOtpSent(false); }} type="tel" dir="ltr" className="mt-1 w-full rounded-xl border border-slate-300 p-3" />
                  </label>
                  {phoneOtpSent ? <div className="flex gap-2">
                    <input value={phoneOtp} onChange={e => setPhoneOtp(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" placeholder="קוד אימות" className="min-w-0 flex-1 rounded-xl border border-slate-300 p-3" />
                    <button onClick={handleVerifyPhoneOtp} disabled={isSaving || phoneOtp.length !== 6} className="rounded-xl bg-emerald-600 px-4 font-bold text-white disabled:opacity-50">אמת טלפון</button>
                  </div> : normalizePhone(String(editForm.phone || '')) !== normalizePhone(driver.phone) && <button onClick={handleRequestPhoneOtp} disabled={isSaving} className="w-full rounded-xl border border-blue-200 bg-blue-50 p-3 font-bold text-blue-800 disabled:opacity-50">שלח קוד למססר החדש</button>}
                  <button onClick={handleSaveProfile} disabled={isSaving} className="btn-primary w-full py-3.5 rounded-xl text-base shadow-sm disabled:opacity-50 mt-2">
                    {isSaving ? <Loader2 className="animate-spin mx-auto" /> : 'שמור שינויים'}
                  </button>
                </div>
              ) : (
                <div className="space-y-1">
                  <InfoRow label="שם נהג" value={driver.driverName} />
                  <InfoRow label="טלפון" value={driver.phone} />
                  {['cancelled', 'not_taxi'].includes(String(driver.vehicleCheckStatus || driver.vehicleStatus || '')) && (
                    <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-800">
                      הרכב אינו רשום כמונית פעילה במאגר. פנה לתחנה
                    </p>
                  )}
                  <section className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4" aria-labelledby="driver-vehicle-title">
                    <h3 id="driver-vehicle-title" className="mb-2 flex items-center gap-2 font-black text-slate-900"><Car size={18} /> הרכב שלי</h3>
                    <InfoRow label="לוחית" value={driver.taxiPlateNumber} />
                    <InfoRow label="סוג רכב" value={driver.vehicleType} />
                    <InfoRow label="יצרן" value={driver.vehicleManufacturer} />
                    <InfoRow label="דגם" value={driver.vehicleModel} />
                    <InfoRow label="שנה" value={driver.vehicleYear ?? undefined} />
                    <InfoRow label="מספר מקומות" value={driver.vehicleSeats ?? undefined} />
                    <InfoRow label={TEST_EXPIRY_LABEL} value={formatVehicleDate(driver.vehicleTestExpiry)} />
                    <InfoRow label="סטטוס אימות" value={vehicleStatusLabel(driver.vehicleStatus || driver.vehicleCheckStatus)} />
                  </section>
                  {(() => {
                    const daysLeft = daysUntilVehicleTest(driver.vehicleTestExpiry);
                    return daysLeft !== null && daysLeft < 30 ? (
                      <p role="status" className={`mt-3 rounded-xl border p-3 text-sm font-bold ${daysLeft < 0 ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
                        {daysLeft < 0 ? `${TEST_EXPIRY_LABEL} פג.` : `${TEST_EXPIRY_LABEL} יפוג בעוד ${daysLeft} ימים.`}
                      </p>
                    ) : null;
                  })()}
                  <div className="flex justify-between items-center p-4 bg-amber-50 rounded-xl mt-6 border border-amber-200/80 shadow-xs">
                    <div className="flex items-center gap-2.5 text-amber-800">
                      <Star size={20} fill="currentColor" className="text-amber-500" />
                      <span className="font-bold text-base">דירוג נהג</span>
                    </div>
                    <span className="text-2xl font-bold text-amber-800">{driver.averageRating?.toFixed(1) || '5.0'}</span>
                  </div>
                </div>
              )}
            </div>
            <button onClick={handleLogout} className="w-full mt-6 p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-700 font-semibold text-xs flex items-center justify-center gap-2 hover:bg-red-100 transition-all active:scale-[0.99]">
              <LogOut size={16} /> התנתקות מהמערכת
            </button>
            <div className="grid grid-cols-2 gap-3 mt-4">
              <button onClick={() => setActiveTab('rides')} className="min-h-11 flex items-center justify-center gap-2 rounded-md border border-slate-200 px-3 text-sm font-medium text-slate-700">
                <History size={18} /> היסטוריית נסיעות
              </button>
              <button onClick={() => setActiveTab('support')} className="min-h-11 flex items-center justify-center gap-2 rounded-md border border-slate-200 px-3 text-sm font-medium text-slate-700">
                <Headset size={18} /> תמיכה
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Driver navigation: rides, map, earnings, profile */}
      <nav aria-label="ניווט נהג" className="driver-bottom-nav fixed bottom-0 inset-x-0 mx-auto w-full max-w-2xl bg-midnight-900/95 backdrop-blur-xl border-t border-white/10 flex justify-around px-3 py-2 pb-safe z-50">
        <button onClick={() => setActiveTab('queue')} className={`flex flex-col items-center justify-center gap-1 transition-colors ${activeTab === 'queue' ? 'text-gold-300 font-semibold' : 'text-slate-400 hover:text-white'}`}>
          <div className="relative">
            <Bell size={24} strokeWidth={activeTab === 'queue' ? 2.5 : 2} />
            {pendingRides.length > 0 && <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-600 text-white text-[10px] font-bold rounded-full flex items-center justify-center shadow-xs">{pendingRides.length}</span>}
          </div>
          <span className="text-xs">נסיעות</span>
        </button>
        <button onClick={() => setActiveTab('home')} className={`flex flex-col items-center justify-center gap-1 transition-colors ${activeTab === 'home' ? 'text-gold-300 font-semibold' : 'text-slate-400 hover:text-white'}`}>
          <MapPin size={24} strokeWidth={activeTab === 'home' ? 2.5 : 2} />
          <span className="text-xs">מפה</span>
        </button>
        <button onClick={() => setActiveTab('finance')} className={`flex flex-col items-center justify-center gap-1 transition-colors ${activeTab === 'finance' ? 'text-gold-300 font-semibold' : 'text-slate-400 hover:text-white'}`}>
          <DollarSign size={24} strokeWidth={activeTab === 'finance' ? 2.5 : 2} />
          <span className="text-xs">הכנסות</span>
        </button>
        <button onClick={() => setActiveTab('profile')} className={`flex flex-col items-center justify-center gap-1 transition-colors ${activeTab === 'profile' ? 'text-gold-300 font-semibold' : 'text-slate-400 hover:text-white'}`}>
          <UserCircle size={24} strokeWidth={activeTab === 'profile' ? 2.5 : 2} />
          <span className="text-xs">פרופיל</span>
        </button>
      </nav>

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  );
};

// Redesigned Dashboard Tile
const DashboardTile: React.FC<{ icon: React.ElementType, label: string, onClick?: () => void, highlight?: boolean }> = ({ icon: Icon, label, onClick, highlight }) => (
  <button
    onClick={onClick}
    className={`driver-dashboard-tile flex flex-col items-center justify-center p-3 rounded-lg transition-colors active:scale-[0.99] text-center gap-2 h-24 sm:h-28 group relative overflow-hidden border ${highlight ? 'bg-gold-500 text-midnight-950 border-gold-600' : 'bg-white border-slate-200 hover:border-gold-500 text-slate-800'}`}
  >
    <div className={`${highlight ? 'text-midnight-950' : 'text-gold-600'} transition-colors`}>
      <Icon size={24} strokeWidth={highlight ? 2.3 : 2} />
    </div>
    <span className={`text-xs font-semibold leading-tight block px-1 ${highlight ? 'text-midnight-950' : 'text-slate-800'}`}>{label}</span>
  </button>
);

// Helper Components
const StatCard: React.FC<{ icon: React.ElementType, title: string, value: string | number, highlight?: boolean }> = ({ icon: Icon, title, value, highlight }) => (
  <div className={`driver-stat-card p-4 sm:p-5 rounded-lg flex flex-col items-center gap-2 text-center transition-colors bg-white border border-slate-200 ${highlight ? 'border-gold-500' : ''}`}>
    <div className={`p-3 rounded-lg ${highlight ? 'bg-gold-500 text-midnight-950' : 'bg-slate-100 text-gold-700 border border-slate-200'}`}><Icon size={22} /></div>
    <div>
      <p className="text-xs font-semibold text-slate-500 uppercase mb-1 tracking-wider leading-none">{title}</p>
      <p className={`text-2xl font-bold tracking-tight ${highlight ? 'text-gold-600' : 'text-slate-900'}`}>{value}</p>
    </div>
  </div>
);

const InfoRow: React.FC<{ label: string, value?: string | number }> = ({ label, value }) => (
  <div className="driver-info-row flex items-center justify-between py-3.5 border-b border-slate-100 last:border-0 px-2 group">
    <p className="text-xs font-semibold text-slate-500">{label}</p>
    <p className="text-sm font-bold text-slate-900">{value || '-'}</p>
  </div>
);

const EditField: React.FC<{ label: string, value?: string | number, onChange?: (val: string) => void, disabled?: boolean }> = ({ label, value, onChange, disabled }) => (
  <div className="driver-edit-field space-y-1.5">
    <label className="block text-xs font-semibold text-slate-700 mr-1">{label}</label>
    <input
      type="text"
      value={value || ''}
      disabled={disabled}
      onChange={e => onChange?.(e.target.value)}
      className="w-full p-3 rounded-xl bg-white border border-slate-300 text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-all font-medium text-sm shadow-xs"
    />
  </div>
);

const OrderBadge: React.FC<{ status: string }> = ({ status }) => {
  const normalizedStatus = (status || '').toLowerCase();

  const styles: Record<string, string> = {
    completed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    cancelled: 'bg-rose-50 text-rose-800 border-rose-200',
    active: 'bg-blue-50 text-blue-800 border-blue-200',
    on_route: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    assigned: 'bg-blue-50 text-blue-800 border-blue-200',
    confirmed: 'bg-blue-50 text-blue-800 border-blue-200',
    driver_en_route: 'bg-blue-50 text-blue-800 border-blue-200',
    passenger_picked_up: 'bg-blue-50 text-blue-800 border-blue-200',
    arrived: 'bg-teal-50 text-teal-800 border-teal-200',
    in_progress: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    pending: 'bg-amber-50 text-amber-800 border-amber-200',
    broadcasted: 'bg-amber-50 text-amber-800 border-amber-200',
    waiting_approval: 'bg-amber-50 text-amber-800 border-amber-200',
    paid: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    failed: 'bg-red-50 text-red-800 border-red-200',
    expired: 'bg-slate-100 text-slate-700 border-slate-200',
  };

  const labels: Record<string, string> = {
    completed: 'בוצעה',
    cancelled: 'בוטלה',
    active: 'לקריאה',
    on_route: 'בדרך',
    assigned: 'נקבע נהג',
    confirmed: 'אושרה',
    arrived: 'הגיע',
    in_progress: 'בביצוע',
    pending: 'ממתין',
    broadcasted: 'שודרה',
    waiting_approval: 'ממתין לאישור',
    paid: 'שולם',
    driver_en_route: 'הנהג בדרך',
    passenger_picked_up: 'הנוסע נאסף',
    failed: 'נכשלה',
    expired: 'פג תוקף',
  };

  return (
    <span className={`status-badge inline-flex items-center gap-2 px-2.5 py-1 text-xs font-medium rounded-full border ${styles[normalizedStatus] || 'bg-slate-100 text-slate-700 border-slate-200'}`}>
      <span className="status-badge-dot" aria-hidden="true" />
      {labels[normalizedStatus] || status.replace(/[_-]+/g, ' ')}
    </span>
  );
};
