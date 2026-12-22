import React, { useState, useEffect, useCallback, useRef } from 'react';
import { CheckCircle, XCircle, User, Phone, Car, RefreshCw, AlertCircle, Clock } from 'lucide-react';
import { getPendingDrivers, approveDriver, rejectDriver } from '../services/adminApi';
import { formatVehicleDate, hasVehicleFlag, vehicleStatusLabel } from '../utils/vehicle';

interface PendingDriver {
    driverId: string;
    driverName: string;
    phone: string;
    carModel?: string;
    taxiPlateNumber?: string;
    vehicleCheckStatus?: 'verified' | 'expired_test' | 'not_found' | 'not_taxi' | 'cancelled' | 'unavailable' | 'unavailable_expiry' | 'invalid_plate' | 'skipped';
    vehicleType?: string;
    vehicleManufacturer?: string;
    vehicleModel?: string;
    vehicleYear?: number | null;
    vehicleTestExpiry?: string;
    vehicleFlags?: string[] | string;
    createdAt?: string;
}

interface PendingDriversPanelProps {
    /** Auth token for admin actions */
    authToken: string;
    onChanged?: () => void | Promise<unknown>;
    onNotify?: (notice: { message: string; type: 'success' | 'error' | 'info' | 'warning' }) => void;
}

/**
 * MISSING-006 FIX: Admin panel section for approving/rejecting pending driver registrations.
 * Displayed inside the Admin Dashboard drivers section.
 */
export const PendingDriversPanel: React.FC<PendingDriversPanelProps> = ({ authToken, onChanged, onNotify }) => {
    const [drivers, setDrivers] = useState<PendingDriver[]>([]);
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
    const fetchInFlight = useRef(false);
    const exceptionCount = drivers.filter(driver => driver.vehicleCheckStatus !== 'verified').length;
    const vehicleStatusStyle = (status?: PendingDriver['vehicleCheckStatus']) => {
        if (status === 'verified') return 'border-emerald-200 bg-emerald-50 text-emerald-800';
        if (status === 'expired_test') return 'border-amber-200 bg-amber-50 text-amber-900';
        if (['not_found', 'not_taxi', 'cancelled', 'invalid_plate'].includes(status || '')) return 'border-red-200 bg-red-50 text-red-800';
        return 'border-slate-200 bg-slate-100 text-slate-700';
    };

    const getCurrentAuthToken = () =>
        localStorage.getItem('taxi_auth_token') || localStorage.getItem('taxi_admin_token') || authToken;

    const fetchPending = useCallback(async (silent = false) => {
        if (fetchInFlight.current) return;
        fetchInFlight.current = true;
        if (!silent) setLoading(true);
        setError('');
        try {
            const res = await getPendingDrivers({}, getCurrentAuthToken());
            if (res?.ok && res.data) {
                setDrivers(res.data.items || res.data || []);
                setLastRefresh(new Date());
            } else {
                setError(res?.error || 'שגיאה בטעינת נהגים ממתינים');
            }
        } catch (e: any) {
            console.error(e);
            setError('שגיאת תקשורת');
        } finally {
            fetchInFlight.current = false;
            if (!silent) setLoading(false);
        }
    }, [authToken]);

    useEffect(() => {
        void fetchPending();
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'visible') void fetchPending(true);
        }, 15000);
        return () => window.clearInterval(timer);
    }, [fetchPending]);

    const notifyChanged = async (message: string) => {
        try {
            const refreshed = await onChanged?.();
            if (refreshed === false) {
                onNotify?.({ message: `${message} נתוני הדשבורד לא התרעננו; יש לרענן ידנית.`, type: 'warning' });
                return;
            }
        } catch (refreshError) {
            console.error('[PendingDriversPanel] Dashboard refresh failed after driver action:', refreshError);
            onNotify?.({ message: `${message} נתוני הדשבורד לא התרעננו; יש לרענן ידנית.`, type: 'warning' });
            return;
        }
        onNotify?.({ message, type: 'success' });
    };

    const handleApprove = async (driverId: string) => {
        setActionLoading(driverId + '_approve');
        try {
            const res = await approveDriver({ driver_id: driverId }, getCurrentAuthToken());
            if (res?.ok) {
                setDrivers(prev => prev.filter(d => d.driverId !== driverId));
                await notifyChanged('הנהג אושר בהצלחה.');
            } else {
                setError(res?.error || 'שגיאה באישור נהג');
                onNotify?.({ message: res?.error || 'שגיאה באישור נהג', type: 'error' });
            }
        } catch (e: any) {
            setError('שגיאת תקשורת');
            onNotify?.({ message: 'שגיאת תקשורת באישור הנהג.', type: 'error' });
        } finally {
            setActionLoading(null);
        }
    };

    const handleReject = async (driverId: string) => {
        if (!window.confirm('האם לדחות ומחוק בקשה זו לצמיתות?')) return;
        setActionLoading(driverId + '_reject');
        try {
            const res = await rejectDriver({ driver_id: driverId, reason: 'Rejected by admin' }, getCurrentAuthToken());
            if (res?.ok) {
                setDrivers(prev => prev.filter(d => d.driverId !== driverId));
                await notifyChanged('בקשת הנהג נדחתה.');
            } else {
                setError(res?.error || 'שגיאה בדחיית נהג');
                onNotify?.({ message: res?.error || 'שגיאה בדחיית נהג', type: 'error' });
            }
        } catch (e: any) {
            setError('שגיאת תקשורת');
            onNotify?.({ message: 'שגיאת תקשורת בדחיית הנהג.', type: 'error' });
        } finally {
            setActionLoading(null);
        }
    };

    if (loading) {
        return (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 flex items-center gap-3">
                <RefreshCw className="animate-spin text-amber-500" size={20} />
                <span className="text-amber-700 font-medium">טוען נהגים ממתינים לאישור...</span>
            </div>
        );
    }

    if (drivers.length === 0) {
        if (error) {
            return (
                <div className="bg-red-50 border border-red-200 rounded-2xl p-6 flex items-center gap-3" dir="rtl">
                    <AlertCircle className="text-red-500" size={20} />
                    <span className="text-red-700 font-medium">{error}</span>
                    <button type="button" onClick={() => void fetchPending()} className="mr-auto text-xs text-red-600 hover:text-red-800 flex items-center gap-1 transition">
                        <RefreshCw size={12} /> נסה שוב
                    </button>
                </div>
            );
        }
        return (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-6 flex items-center gap-3">
                <CheckCircle className="text-emerald-500" size={20} />
                <span className="text-emerald-700 font-medium">אין נהגים ממתינים לאישור</span>
                <button type="button" onClick={() => void fetchPending()} className="mr-auto text-xs text-emerald-600 hover:text-emerald-800 flex items-center gap-1 transition">
                    <RefreshCw size={12} /> רענן
                </button>
            </div>
        );
    }

    return (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 overflow-hidden" dir="rtl">
            {/* Header */}
            <div className="bg-amber-500 text-white px-5 py-4 flex items-center gap-3">
                <Clock size={20} />
                <h3 className="font-black text-lg">נהגים ממתינים לאישור</h3>
                <span className="text-xs font-bold text-white/90">חריגים: {exceptionCount}</span>
                <span className="mr-auto bg-white/20 text-white text-sm font-black px-2.5 py-0.5 rounded-full">
                    {drivers.length}
                </span>
                <button
                    type="button"
                    onClick={() => void fetchPending()}
                    className="inline-flex items-center gap-2 px-3 py-2 bg-white/10 hover:bg-white/20 rounded-2xl text-white text-xs font-black transition"
                >
                    <RefreshCw size={15} />
                    רענן
                </button>
            </div>

            {error && (
                <div className="mx-4 mt-4 bg-red-50 border border-red-200 rounded-xl p-3 flex items-center gap-2 text-red-600 text-sm">
                    <AlertCircle size={16} /> {error}
                </div>
            )}

            {/* Driver List */}
            <div className="divide-y divide-amber-200/60">
                {drivers.map(driver => (
                    <div key={driver.driverId} className="p-4 flex flex-col sm:flex-row sm:items-center gap-4 bg-white hover:bg-amber-50/50 transition">
                        {/* Avatar */}
                        <div className="w-12 h-12 bg-amber-100 rounded-2xl flex items-center justify-center flex-shrink-0">
                            <User size={22} className="text-amber-600" />
                        </div>

                        {/* Details */}
                        <div className="flex-1 min-w-0">
                            <p className="font-black text-slate-800 text-base truncate">{driver.driverName || 'שם לא ידוע'}</p>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1">
                                <span className="text-sm text-slate-500 flex items-center gap-1">
                                    <Phone size={12} /> {driver.phone || '—'}
                                </span>
                                {(driver.carModel || driver.taxiPlateNumber) && (
                                    <span className="text-sm text-slate-500 flex items-center gap-1">
                                        <Car size={12} /> {driver.carModel || 'מונית'}
                                        {driver.taxiPlateNumber ? ` (${driver.taxiPlateNumber})` : ''}
                                    </span>
                                )}
                                <span className={`rounded-full border px-2 py-0.5 text-xs font-bold ${vehicleStatusStyle(driver.vehicleCheckStatus)}`}>
                                    {vehicleStatusLabel(driver.vehicleCheckStatus)}
                                </span>
                                {(driver.vehicleType || driver.vehicleManufacturer || driver.vehicleModel || driver.vehicleYear || driver.vehicleTestExpiry) && (
                                    <span className="text-sm text-slate-600">
                                        {[driver.vehicleType, driver.vehicleManufacturer, driver.vehicleModel, driver.vehicleYear].filter(Boolean).join(' ')}
                                        {driver.vehicleTestExpiry ? ` · טסט עד ${formatVehicleDate(driver.vehicleTestExpiry)}` : ''}
                                    </span>
                                )}
                                {hasVehicleFlag(driver.vehicleFlags, 'duplicate_plate') && (
                                    <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-bold text-red-800">לוחית כפולה</span>
                                )}
                                {driver.createdAt && (
                                    <span className="text-xs text-slate-400">
                                        נרשם: {new Date(driver.createdAt).toLocaleDateString('he-IL')}
                                    </span>
                                )}
                            </div>
                        </div>

                        {/* Actions */}
                        <div className="flex gap-2 flex-shrink-0">
                            <button
                                type="button"
                                onClick={() => handleApprove(driver.driverId)}
                                disabled={actionLoading !== null}
                                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-black rounded-xl transition disabled:opacity-50"
                            >
                                {actionLoading === driver.driverId + '_approve'
                                    ? <RefreshCw size={14} className="animate-spin" />
                                    : <CheckCircle size={14} />}
                                אשר
                            </button>
                            <button
                                onClick={() => handleReject(driver.driverId)}
                                disabled={actionLoading !== null}
                                className="flex items-center gap-1.5 px-4 py-2 bg-red-100 hover:bg-red-200 text-red-700 text-sm font-black rounded-xl transition disabled:opacity-50"
                            >
                                {actionLoading === driver.driverId + '_reject'
                                    ? <RefreshCw size={14} className="animate-spin" />
                                    : <XCircle size={14} />}
                                דחה
                            </button>
                        </div>
                    </div>
                ))}
            </div>

            {lastRefresh && (
                <p className="text-center text-xs text-amber-600/60 py-2">
                    עודכן: {lastRefresh.toLocaleTimeString('he-IL')}
                </p>
            )}
        </div>
    );
};
