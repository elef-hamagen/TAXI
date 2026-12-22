import React from 'react';
import { Loader2, ShieldCheck, Phone, Car, Ban, Unlock, RefreshCw, HandCoins, CheckCircle, X } from 'lucide-react';
import { Driver } from '../types';
import { TableSkeleton, CardSkeleton } from './Skeleton';
import { updateDriverStatus, clearDriverDebt } from '../services/adminApi';
import { useNavigate } from 'react-router-dom';
import { ConfirmationModal } from './ConfirmationModal';
import { normalizePhone } from '../utils/phone';
import { formatVehicleDate, hasVehicleFlag, TEST_EXPIRY_LABEL, vehicleStatusLabel } from '../utils/vehicle';

interface ConfirmationState {
  mode: 'toggle' | 'approve' | 'debt';
  driver: Driver | null;
}

interface DriversTableProps {
    drivers: Driver[];
    onDownloadReport: (driverId: string) => void;
    isGeneratingReport: string | null;
    isLoading?: boolean;
    onRefresh?: () => void;
    onActionToast?: (toast: { message: string; type: 'success' | 'error' | 'info' | 'warning' }) => void;
}

export const DriversTable: React.FC<DriversTableProps> = ({ drivers, onDownloadReport, isGeneratingReport, isLoading = false, onRefresh, onActionToast }) => {
    const navigate = useNavigate();
    const [actionLoading, setActionLoading] = React.useState<string | null>(null);
    const [driversState, setDriversState] = React.useState<Driver[]>(drivers);
    const [confirmation, setConfirmation] = React.useState<ConfirmationState>({ mode: 'toggle', driver: null });
    const [search, setSearch] = React.useState('');
    const [driverFilter, setDriverFilter] = React.useState<'all' | 'approval' | 'active' | 'blocked' | 'attention' | 'auto_approved'>('all');

    const needsAttention = (driver: Driver) => {
        const documentDates = [driver.insuranceExpiry, driver.licenseExpiry, driver.carDocExpiry].filter(Boolean);
        const hasExpiringDocument = documentDates.some(value => {
            const days = Math.ceil((new Date(value as string).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
            return !Number.isFinite(days) || days <= 30;
        });
        return hasExpiringDocument || (driver.debt ?? 0) > 0;
    };
    const vehicleStatusStyle = (status?: string) => status === 'verified'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
        : status === 'expired_test'
            ? 'border-amber-200 bg-amber-50 text-amber-900'
            : ['not_found', 'not_taxi', 'cancelled', 'invalid_plate'].includes(status || '')
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-slate-200 bg-slate-100 text-slate-700';
    const hasTaxiRegistryWarning = (driver: Driver) =>
        hasVehicleFlag(driver.vehicleFlags, 'vehicle_cancelled') ||
        hasVehicleFlag(driver.vehicleFlags, 'vehicle_not_taxi');

    const visibleDrivers = React.useMemo(() => {
        const query = search.trim().toLocaleLowerCase('he');
        const phoneQuery = /\d/.test(search) ? normalizePhone(search) : '';
        const statusPriority: Record<string, number> = {
            pending_approval: 0, pending: 0, unverified: 0, blocked: 1, active: 2, deleted: 3
        };
        return driversState
            .filter(driver => {
                if (driverFilter === 'approval' && !['pending_approval', 'pending', 'unverified'].includes(driver.status)) return false;
                if (driverFilter === 'auto_approved' && driver.approvalSource !== 'auto_vehicle') return false;
                if (!['all', 'attention', 'auto_approved', 'approval'].includes(driverFilter) && driverFilter !== driver.status
                    && !(driverFilter === 'active' && driver.status === 'active')
                    && !(driverFilter === 'blocked' && driver.status === 'blocked')) return false;
                if (driverFilter === 'attention' && !needsAttention(driver)) return false;
                if (query && ![driver.driverName, driver.phone, driver.driverId, driver.serviceArea, driver.taxiPlateNumber]
                    .filter(Boolean).join(' ').toLocaleLowerCase('he').includes(query)
                    && !(phoneQuery && normalizePhone(driver.phone || '').includes(phoneQuery))) return false;
                return true;
            })
            .sort((a, b) => (statusPriority[a.status] ?? 4) - (statusPriority[b.status] ?? 4));
    }, [driversState, driverFilter, search]);

    const filterPanel = (
        <section className="grid gap-3 border-b border-slate-200 bg-slate-50/80 p-4 sm:grid-cols-[minmax(220px,1fr)_minmax(180px,auto)]" aria-label="חיפוש וסינון נהגים">
            <label>
                <span className="sr-only">חיפוש נהג</span>
                <input
                    type="search"
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                    placeholder="חיפוש לפי שם, טלפון, מזהה, אזור או מספר רכב"
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
                />
            </label>
            <label>
                <span className="sr-only">סינון נהגים</span>
                <select value={driverFilter} onChange={event => setDriverFilter(event.target.value as typeof driverFilter)} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600">
                    <option value="all">כל הנהגים</option>
                    <option value="approval">ממתינים לאישור</option>
                    <option value="active">מאושרים</option>
                    <option value="blocked">חסומים</option>
                    <option value="attention">חוב או מסמך לטיפול</option>
                    <option value="auto_approved">אושרו אוטומטית</option>
                </select>
            </label>
            <p className="text-xs text-slate-600 sm:col-span-2" aria-live="polite">
                מוצגים {visibleDrivers.length} מתוך {driversState.length} נהגים · נהגים הממתינים לאישור מופיעים בראש הרשימה
            </p>
        </section>
    );

    const requestConfirm = (mode: ConfirmationState['mode'], driver: Driver) => {
        setConfirmation({ mode, driver });
    };

    const handleConfirmAction = async () => {
        if (!confirmation.driver) return;
        const d = confirmation.driver;

        if (confirmation.mode === 'toggle') {
            const isCurrentlyBlocked = d.status === 'blocked';
            setActionLoading(d.driverId + '-status');
            setDriversState(prev => prev.map(driver => driver.driverId === d.driverId ? { ...driver, status: isCurrentlyBlocked ? 'active' : 'blocked' } : driver));
            const res = await updateDriverStatus(d.driverId, isCurrentlyBlocked ? 'active' : 'blocked');
            if (res.ok) {
                onActionToast?.({ message: `סטטוס הנהג עודכן בהצלחה ל-${isCurrentlyBlocked ? 'פעיל' : 'חסום'}`, type: 'success' });
                if (onRefresh) onRefresh();
            } else {
                setDriversState(prev => prev.map(driver => driver.driverId === d.driverId ? { ...driver, status: d.status } : driver));
                onActionToast?.({ message: "שגיאה בעדכון הסטטוס: " + (res.error || 'נסה שוב'), type: 'error' });
            }
            setActionLoading(null);
        } else if (confirmation.mode === 'approve') {
            setActionLoading(d.driverId + '-approve');
            setDriversState(prev => prev.map(driver => driver.driverId === d.driverId ? { ...driver, status: 'active' } : driver));
            const res = await updateDriverStatus(d.driverId, 'active');
            if (res.ok) {
                onActionToast?.({ message: 'הנהג אושר בהצלחה ✓', type: 'success' });
                if (onRefresh) setTimeout(() => onRefresh(), 1500);
            } else {
                setDriversState(prev => prev.map(driver => driver.driverId === d.driverId ? { ...driver, status: d.status } : driver));
                onActionToast?.({ message: 'שגיאה בהאשרה: ' + (res.error || 'נסה שוב'), type: 'error' });
            }
            setActionLoading(null);
        } else if (confirmation.mode === 'debt') {
            setActionLoading(d.driverId + '-debt');
            const res = await clearDriverDebt(d.driverId);
            if (res.ok) {
                onActionToast?.({ message: 'החוב אופס בהצלחה! 💸', type: 'success' });
                if (onRefresh) onRefresh();
            } else {
                onActionToast?.({ message: "שגיאה באיפוס: " + (res.error || 'נסה שוב'), type: 'error' });
            }
            setActionLoading(null);
        }
        setConfirmation({ mode: 'toggle', driver: null });
    };

    const getConfirmationMessage = () => {
        if (!confirmation.driver) return '';
        const d = confirmation.driver;
        switch (confirmation.mode) {
            case 'toggle':
                return `האם אתה בטוח שברצונך ${d.status === 'blocked' ? 'לשחרר' : 'לחסום'} את הנהג ${d.driverName}?`;
            case 'approve':
                return `האם אתה בטוח שברצונך לאשר את הנהג ${d.driverName}?`;
            case 'debt':
                return `האם לאפס את חוב העמלות של ${d.driverName}?`;
        }
    };

    React.useEffect(() => {
        setDriversState(drivers);
    }, [drivers]);
    if (isLoading) {
        return (
            <>
                <div className="hidden xl:block table-container p-4">
                    <TableSkeleton rows={5} cols={6} />
                </div>
                <div className="xl:hidden">
                    <CardSkeleton count={3} />
                </div>
            </>
        );
    }

    if (driversState.length === 0) {
        return (
            <div className="surface-card p-12 text-center">
                <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
                    <Car className="text-slate-700" size={32} />
                </div>
                <h3 className="text-lg font-bold text-slate-900 mb-2">אין נהגים פעילים</h3>
                <p className="text-slate-500 text-sm">הוסף נהגים חדשים כדי להתחיל</p>
            </div>
        );
    }

    if (visibleDrivers.length === 0) {
        return (
            <>
                {filterPanel}
                <div className="surface-card p-10 text-center" role="status">
                    <h3 className="font-bold text-slate-900">לא נמצאו נהגים לפי החיפוש או הסינון</h3>
                    <button type="button" onClick={() => { setSearch(''); setDriverFilter('all'); }} className="admin-button-secondary mt-3 min-h-11 px-4">נקה חיפוש וסינון</button>
                </div>
            </>
        );
    }

    return (
        <>
            {filterPanel}
            <div className="hidden xl:block overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="admin-drivers-table w-full min-w-[1120px] text-sm text-right border-collapse">
                        <thead>
                            <tr className="bg-transparent border-b border-slate-100">
                                <th className="px-6 py-6 text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">שם הנהג</th>
                                <th className="px-6 py-6 text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">טלפון</th>
                                <th className="px-6 py-6 text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">סטטוס</th>
                                <th className="px-6 py-6 text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">רכב / אישור</th>
                                <th className="px-6 py-6 text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">היום</th>
                                <th className="px-6 py-6 text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">סה"כ</th>
                                <th className="px-6 py-6 text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">הכנסה נטו</th>
                                <th className="px-6 py-6 text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">חוב למערכת</th>
                                <th className="px-6 py-6 text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">מסמכים</th>
                                <th className="px-6 py-6 text-[10px] font-black text-slate-500 uppercase tracking-[0.2em] text-center">פעולות</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {visibleDrivers.map(d => (
                                <tr key={d.driverId} className={`transition-all hover:surface-card ${needsAttention(d) ? 'bg-amber-50/50' : ''}`}>
                                    <td className="px-6 py-6">
                                        <div 
                                            className="flex items-center gap-4 cursor-pointer group/name"
                                            onClick={() => navigate(`/driver/${d.driverId}`)}
                                        >
                                            <div className="w-12 h-12 rounded-[1.25rem] bg-slate-50 border border-slate-100 flex items-center justify-center text-slate-700 font-black text-xl shadow-sm group-hover/name:border-indigo-200 group-hover/name:text-indigo-600 transition-all">
                                                {d.driverName?.[0]}
                                            </div>
                                            <div className="flex flex-col">
                                                <span className="font-black text-slate-900 text-base group-hover/name:text-indigo-600 transition-colors">{d.driverName}</span>
                                                <span className="text-[10px] text-slate-500 font-black uppercase tracking-widest">{d.carType || 'מונית'}</span>
                                                {needsAttention(d) && <span className="text-[10px] font-bold text-amber-800">חוב או מסמך לבדיקה</span>}
                                            </div>
                                        </div>
                                    </td>
                                    <td className="px-6 py-4 font-mono text-slate-600 font-medium text-xs" dir="ltr">{d.phone}</td>
                                    <td className="px-6 py-4">
                                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                                            d.status === 'active' 
                                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200' 
                                                : d.status === 'blocked' 
                                                ? 'bg-rose-50 text-rose-800 border-rose-200' 
                                                : 'bg-amber-50 text-amber-800 border-amber-200'
                                        }`}>
                                            <span className={`w-1.5 h-1.5 rounded-full ${
                                                d.status === 'active' ? 'bg-emerald-500' : d.status === 'blocked' ? 'bg-rose-500' : 'bg-amber-500'
                                            }`}></span>
                                            {d.status === 'active' ? 'מאושר' : d.status === 'blocked' ? 'חסום' : 'בהמתנה'}
                                        </span>
                                    </td>
                                    <td className="px-6 py-4">
                                        {d.vehicleCheckStatus && (
                                            <span className={`inline-flex rounded-lg border px-2 py-1 text-xs font-bold ${vehicleStatusStyle(d.vehicleCheckStatus)}`}>
                                                {vehicleStatusLabel(d.vehicleCheckStatus)}
                                            </span>
                                        )}
                                        {d.approvalSource === 'auto_vehicle' && <span className="mr-1 rounded-lg bg-blue-50 px-2 py-1 text-xs font-bold text-blue-800">אושר אוטומטית</span>}
                                        {hasTaxiRegistryWarning(d) && <span className="mr-1 rounded-lg bg-red-100 px-2 py-1 text-xs font-black text-red-800">רכב מבוטל / לא מונית</span>}
                                        {d.vehicleTestExpiry && <p className="mt-1 text-xs text-slate-600">{TEST_EXPIRY_LABEL} {formatVehicleDate(d.vehicleTestExpiry)}</p>}
                                    </td>
                                    <td className="px-6 py-4 text-slate-800 font-bold text-sm">{d.todayRides || 0}</td>
                                    <td className="px-6 py-4 text-slate-800 font-bold text-sm">{d.totalRides || 0}</td>
                                    <td className="px-6 py-4 font-bold text-emerald-700 text-base">₪{(d.totalRevenue || 0).toLocaleString()}</td>
                                    {/* Simulated Debt: 15% of total revenue if undefined */}
                                    <td className="px-6 py-4 font-bold text-rose-700 text-base">₪{d.debt !== undefined ? d.debt.toLocaleString() : Math.round((d.totalRevenue || 0) * 0.15).toLocaleString()}</td>
                                    <td className="px-6 py-4">
                                        <div className="flex items-center gap-1.5">
                                            {[
                                                { label: 'ביטוח', expiry: d.insuranceExpiry },
                                                { label: 'רישיון', expiry: d.licenseExpiry },
                                                { label: 'רכב', expiry: d.carDocExpiry }
                                            ].map((doc, idx) => {
                                                const status = (() => {
                                                    if (!doc.expiry) return 'bg-slate-100 text-slate-600 border border-slate-200';
                                                    const days = Math.ceil((new Date(doc.expiry).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
                                                    if (days <= 0) return 'bg-rose-50 text-rose-700 border border-rose-200';
                                                    if (days <= 30) return 'bg-amber-50 text-amber-800 border border-amber-200';
                                                    return 'bg-emerald-50 text-emerald-800 border border-emerald-200';
                                                })();
                                                return (
                                                    <div key={idx} className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${status}`} title={`${doc.label}: ${doc.expiry || 'חסר'}`}>
                                                        {doc.label}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </td>
                                    <td className="px-6 py-6">
                                        <div className="flex items-center justify-center gap-2">
                                            {/* TASK 5: Approval button for pending/blocked drivers */}
                                             {(d.status === 'pending_approval' || d.status === 'pending' || d.status === 'unverified' || d.status === 'blocked') && (
                                                 <button
                                                     type="button"
                                                     onClick={() => requestConfirm('approve', d)}
                                                     disabled={actionLoading === d.driverId + '-approve'}
                                                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold text-xs transition-colors disabled:opacity-50 shadow-sm"
                                                    title="אשר נהג"
                                                >
                                                    {actionLoading === d.driverId + '-approve' ? <Loader2 size={16} className="animate-spin" /> : 'אשר ✓'}
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => requestConfirm('toggle', d)}
                                                disabled={actionLoading === d.driverId + '-status'}
                                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50 text-xs font-semibold shadow-sm ${d.status === 'blocked' ? 'bg-amber-500 hover:bg-amber-600 text-white' : 'bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-700 border border-slate-200'}`}
                                            >
                                                {actionLoading === d.driverId + '-status' ? <Loader2 size={16} className="animate-spin" /> : (d.status === 'blocked' ? <Unlock size={16} /> : <Ban size={16} />)}
                                                <span>{d.status === 'blocked' ? 'שחרר' : 'חסום'}</span>
                                            </button>
                                <button
                                    type="button"
                                    onClick={() => requestConfirm('debt', d)}
                                    disabled={actionLoading === d.driverId + '-debt'}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-amber-50 hover:text-amber-800 text-slate-700 border border-slate-200 rounded-lg transition-colors disabled:opacity-50 text-xs font-semibold"
                                            >
                                                {actionLoading === d.driverId + '-debt' ? <Loader2 size={16} className="animate-spin" /> : <HandCoins size={16} />}
                                                אפס חוב
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => onDownloadReport(d.driverId)}
                                                disabled={isGeneratingReport === d.driverId}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors disabled:opacity-50 text-xs font-semibold shadow-sm"
                                            >
                                                {isGeneratingReport === d.driverId ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
                                                דוח חודשי
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="xl:hidden space-y-3 px-3 pb-6">
                {visibleDrivers.map(d => (
                    <div key={d.driverId} className={`surface-card rounded-2xl p-4 shadow-sm border relative overflow-hidden group ${needsAttention(d) ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200'}`}>
                        <div className="flex items-center justify-between mb-4 relative z-10">
                            <div 
                                className="flex items-center gap-3 cursor-pointer group/mobile-name"
                                onClick={() => navigate(`/driver/${d.driverId}`)}
                            >
                                <div className="w-12 h-12 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center text-slate-700 font-black text-xl shadow-sm group-hover/mobile-name:border-indigo-200 group-hover/mobile-name:text-indigo-600 transition-all">
                                    {d.driverName?.[0]}
                                </div>
                                <div>
                                    <h3 className="font-black text-slate-900 text-lg tracking-tight group-hover/mobile-name:text-indigo-600 transition-colors">{d.driverName}</h3>
                                    <div className="flex items-center gap-2 mt-1">
                                        <span className={`w-2 h-2 rounded-full ${d.status === 'active' ? 'bg-emerald-500 shadow-[0_0_8px_#10b981]' : 'bg-slate-400'}`}></span>
                                        <span className="text-[10px] text-slate-600 font-black uppercase tracking-widest">
                                            {d.status === 'active' ? 'Online' : 'Offline'}
                                        </span>
                                    </div>
                                    {needsAttention(d) && <span className="mt-1 block text-xs font-bold text-amber-800">חוב או מסמך לבדיקה</span>}
                                    {d.vehicleCheckStatus && <span className={`mt-1 inline-flex rounded-lg border px-2 py-1 text-xs font-bold ${vehicleStatusStyle(d.vehicleCheckStatus)}`}>{vehicleStatusLabel(d.vehicleCheckStatus)}</span>}
                                    {d.approvalSource === 'auto_vehicle' && <span className="mr-1 mt-1 inline-flex rounded-lg bg-blue-50 px-2 py-1 text-xs font-bold text-blue-800">אושר אוטומטית</span>}
                                    {hasTaxiRegistryWarning(d) && <span className="mr-1 mt-1 inline-flex rounded-lg bg-red-100 px-2 py-1 text-xs font-black text-red-800">רכב מבוטל / לא מונית</span>}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => onDownloadReport(d.driverId)}
                                disabled={isGeneratingReport === d.driverId}
                                className="inline-flex items-center gap-2 px-4 py-3 bg-gradient-to-r from-indigo-500 to-indigo-600 text-white rounded-2xl transition-all disabled:opacity-50 shadow-lg shadow-indigo-500/25 hover:shadow-xl font-black"
                            >
                                {isGeneratingReport === d.driverId ? <Loader2 size={24} className="animate-spin" /> : <ShieldCheck size={24} />}
                                דוח חודשי
                            </button>
                        </div>

                        <div className="surface p-5 rounded-[1.5rem] border border-slate-100 col-span-2 flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <Phone size={18} className="text-slate-500" />
                                <span className="text-slate-800 font-medium" dir="ltr">{d.phone}</span>
                            </div>
                            <a href={`tel:${d.phone}`} className="text-indigo-400 font-black text-xs uppercase tracking-widest">חייג</a>
                        </div>

                        <div className="surface p-5 rounded-[1.5rem] border border-slate-100 text-center transition-all hover:surface-card">
                            <p className="text-[9px] text-slate-500 font-black uppercase tracking-widest mb-1">פעילות היום</p>
                            <p className="text-2xl font-black text-slate-900">{d.todayRides || 0}</p>
                        </div>
                        <div className="surface p-5 rounded-[1.5rem] border border-slate-100 text-center transition-all hover:surface-card">
                            <p className="text-[9px] text-slate-500 font-black uppercase tracking-widest mb-1">סה"כ הכנסה</p>
                            <p className="text-xl font-bold text-emerald-700">₪{(d.totalRevenue || 0).toLocaleString()}</p>
                        </div>
                        <div className="surface p-5 rounded-[1.5rem] border border-slate-100 text-center flex flex-col items-center justify-center min-h-[80px]">
                            <p className="text-[9px] text-slate-500 font-black uppercase tracking-widest mb-1">חוב עמלות</p>
                            <div className="flex items-center gap-2">
                                <p className="text-xl font-bold text-rose-700">₪{d.debt !== undefined ? d.debt.toLocaleString() : Math.round((d.totalRevenue || 0) * 0.15).toLocaleString()}</p>
                                <button type="button" onClick={() => requestConfirm('debt', d)} disabled={actionLoading === d.driverId + '-debt'} className="inline-flex items-center gap-2 px-3 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl disabled:opacity-50 shadow-md shadow-amber-500/25 font-black">
                                    <HandCoins size={14} />
                                    אפס חוב
                                </button>
                            </div>
                        </div>
                        <div className="surface p-5 rounded-[1.5rem] border border-slate-100 text-center flex flex-col justify-center items-center min-h-[80px]">
                            <p className="text-[9px] text-slate-500 font-black uppercase tracking-widest mb-2">פעולות נהג</p>
                            <div className="flex items-center gap-3">
                                <button
                                    onClick={() => requestConfirm('toggle', d)}
                                    disabled={actionLoading === d.driverId + '-status'}
                                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl transition-all disabled:opacity-50 font-black text-white ${d.status === 'blocked' ? 'bg-amber-500 hover:bg-amber-600 shadow-md shadow-amber-500/25' : 'bg-gradient-to-r from-primary-500 to-primary-600 shadow-lg shadow-primary-500/25 hover:shadow-xl'}`}
                                >
                                    {actionLoading === d.driverId + '-status' ? <Loader2 size={16} className="animate-spin" /> : (d.status === 'blocked' ? <Unlock size={16} /> : <Ban size={16} />)}
                                    <span>{d.status === 'blocked' ? 'שחרר' : 'חסום'}</span>
                                </button>
                                <button
                                    onClick={() => onDownloadReport(d.driverId)}
                                    disabled={isGeneratingReport === d.driverId}
                                    className="inline-flex items-center gap-2 px-3 py-2 bg-gradient-to-r from-indigo-500 to-indigo-600 text-white rounded-xl transition-all disabled:opacity-50 shadow-md shadow-indigo-500/25 hover:shadow-lg font-black"
                                >
                                    {isGeneratingReport === d.driverId ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
                                    דוח חודשי
                                </button>
                            </div>
                        </div>
                        <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-500/5 blur-3xl -z-0"></div>
                    </div>
                ))}
            </div>

            <ConfirmationModal
                isOpen={!!confirmation.driver}
                title={
                    confirmation.mode === 'toggle'
                        ? confirmation.driver?.status === 'blocked'
                            ? 'שחרור נהג'
                            : 'חסימת נהג'
                        : confirmation.mode === 'approve'
                        ? 'אישור נהג'
                        : 'איפוס חוב'
                }
                message={getConfirmationMessage()}
                onConfirm={handleConfirmAction}
                onCancel={() => setConfirmation({ mode: 'toggle', driver: null })}
                type={confirmation.mode === 'toggle' && confirmation.driver?.status === 'blocked' ? 'success' : 'danger'}
            />
        </>
    );
};
