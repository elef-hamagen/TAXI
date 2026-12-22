import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { clearPassengerSession, sendToBackend } from '../services/passengerApi';
import { Order } from '../types';
import { PASSENGER_ROUTES } from '../config/routes';
import { getStatusConfig } from '../config/statusConfig';
import {
    User, Phone, MapPin, Car, Star,
    History, Settings, LogOut, Calendar,
    Bell, Shield, Info, Loader2, CheckCircle, XCircle, Home,
    ChevronRight, Edit3
} from 'lucide-react';
import { usePassengerI18n } from '../config/passengerI18n';

interface PassengerData {
    name: string;
    phone: string;
    email?: string;
    totalRides: number;
    memberSince?: string;
}

type TabType = 'overview' | 'history' | 'notifications' | 'settings' | 'about';

export const PassengerProfile: React.FC = () => {
    const navigate = useNavigate();
    const { t, direction, locale } = usePassengerI18n();
    const [activeTab, setActiveTab] = useState<TabType>('overview');
    const [passenger, setPassenger] = useState<PassengerData | null>(null);
    const [rides, setRides] = useState<Order[]>([]);
    const [rideStats, setRideStats] = useState({ completedRides: 0, totalSpent: 0 });
    const [notifications, setNotifications] = useState<any[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [editMode, setEditMode] = useState(false);
    const [editName, setEditName] = useState('');
    const [editEmail, setEditEmail] = useState('');
    const [error, setError] = useState('');
    const passengerPhone = localStorage.getItem('taxi_passenger_phone') || passenger?.phone || '';

    // FE-14: Dep array is intentionally empty — this callback is passed to a third-party
    // Google script on mount and must not change identity, as re-registration is not possible.
    // All values read inside (localStorage, t) are accessed at call-time, not captured.
    const handleGoogleCallback = useCallback(async (response: any) => {
        setIsLoading(true);
        setError('');
        try {
            const res = await sendToBackend<any>('loginWithGoogle', {
                type: 'passenger',
                idToken: response.credential,
                phone: localStorage.getItem('taxi_passenger_phone') || ''
            });

            if (res.ok && res.data) {
                const data = res.data;
                const newPassenger = {
                    name: data.name || '',
                    phone: data.phone || '',
                    email: data.email || '',
                    totalRides: Number(data.totalRides || 0),
                    memberSince: data.memberSince || ''
                };
                localStorage.setItem('taxi_passenger_profile', JSON.stringify(newPassenger));
                localStorage.setItem('taxi_passenger_phone', data.phone || '');
                localStorage.setItem('taxi_passenger_token', data.token || '');
                setPassenger(newPassenger);
                setEditName(newPassenger.name);
                setEditEmail(newPassenger.email || '');
            } else {
                setError(res.error || t('שגיאה בהתחברות עם גוגל'));
            }
        } catch (err) {
            console.error(err);
            setError(t('תקלה באימות גוגל'));
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        const stored = localStorage.getItem('taxi_passenger_profile');
        if (stored) {
            try {
                const data = JSON.parse(stored);
                setPassenger(data);
                setEditName(data.name || '');
                setEditEmail(data.email || '');
            } catch { }
        }

        if (!stored) {
            const initializeGoogle = () => {
                if ((window as any).google) {
                    (window as any).google.accounts.id.initialize({
                        client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID,
                        callback: handleGoogleCallback
                    });
                    const btnContainer = document.getElementById('googleBtnPassenger');
                    if (btnContainer) {
                        (window as any).google.accounts.id.renderButton(btnContainer, {
                            theme: 'outline', size: 'large', width: '100%', text: 'signup_with'
                        });
                    }
                }
            };
            const interval = setInterval(() => {
                if ((window as any).google) {
                    initializeGoogle();
                    clearInterval(interval);
                }
            }, 500);
            return () => clearInterval(interval);
        }
    }, [handleGoogleCallback]);

    useEffect(() => {
        let cancelled = false;
        const loadHistory = async () => {
            setIsLoading(true);
            const token = localStorage.getItem('taxi_passenger_token') || '';
            try {
                if (passengerPhone && token) {
                    const res = await sendToBackend<{ items: Order[]; completedRides: number; totalSpent: number }>(
                        'getPassengerHistory', { phone: passengerPhone, page: 1, limit: 50 }, { token }
                    );
                    if (!cancelled && res.ok && res.data) {
                        setRides(res.data.items || []);
                        setRideStats({
                            completedRides: Number(res.data.completedRides || 0),
                            totalSpent: Number(res.data.totalSpent || 0)
                        });
                    }
                }
                const notifStr = localStorage.getItem('taxi_passenger_notifications');
                if (notifStr) {
                    try {
                        const parsedNotifications = JSON.parse(notifStr);
                        if (!cancelled && Array.isArray(parsedNotifications)) setNotifications(parsedNotifications);
                    } catch (parseError) {
                        console.warn('[PassengerProfile] Notifications could not be loaded from local storage.', parseError);
                    }
                }
            } catch (loadError) {
                console.error('[PassengerProfile] Ride history load failed', loadError);
                if (!cancelled) setError(t('לא ניתן לטעון את היסטוריית הנסיעות כרגע.'));
            } finally {
                if (!cancelled) setIsLoading(false);
            }
        };

        void loadHistory();
        return () => { cancelled = true; };
    }, [passengerPhone]);

    useEffect(() => {
        const token = localStorage.getItem('taxi_passenger_token');
        if (!passengerPhone || !token) return;
        let cancelled = false;
        sendToBackend<PassengerData>('getPassengerProfile', { phone: passengerPhone }, { token }).then(res => {
            if (!res.ok || !res.data) return;
            const nextPassenger: PassengerData = {
                name: res.data.name || '',
                phone: res.data.phone || passengerPhone,
                email: res.data.email || '',
                totalRides: Number(res.data.totalRides || 0),
                memberSince: res.data.memberSince || ''
            };
            if (cancelled) return;
            let profileUnchanged = false;
            const storedProfile = localStorage.getItem('taxi_passenger_profile');
            if (storedProfile) {
                try {
                    const currentProfile = JSON.parse(storedProfile) as PassengerData;
                    profileUnchanged = currentProfile.name === nextPassenger.name
                        && currentProfile.phone === nextPassenger.phone
                        && currentProfile.email === nextPassenger.email
                        && currentProfile.totalRides === nextPassenger.totalRides
                        && currentProfile.memberSince === nextPassenger.memberSince;
                } catch (parseError) {
                    console.warn('[PassengerProfile] Stored profile could not be compared.', parseError);
                }
            }
            if (!profileUnchanged) {
                setPassenger(nextPassenger);
                localStorage.setItem('taxi_passenger_profile', JSON.stringify(nextPassenger));
            }
            setEditName(nextPassenger.name);
            setEditEmail(nextPassenger.email || '');
        }).catch(err => console.error('[PassengerProfile] Profile load failed', err));
        return () => { cancelled = true; };
    }, [passengerPhone]);

    const handleSaveProfile = useCallback(async () => {
        const phone = localStorage.getItem('taxi_passenger_phone') || '';
        const token = localStorage.getItem('taxi_passenger_token') || '';
        const res = await sendToBackend<PassengerData>('updatePassengerProfile', { phone, name: editName, email: editEmail }, { token });
        if (!res.ok || !res.data) {
            setError(res.error || t('שמירת הפרופיל נכשלה'));
            return;
        }
        localStorage.setItem('taxi_passenger_profile', JSON.stringify(res.data));
        setPassenger(res.data);
        setEditMode(false);
    }, [passenger, editName, editEmail]);

    const handleLogout = () => {
        clearPassengerSession();
        setPassenger(null);
        navigate(PASSENGER_ROUTES.home);
    };

    const getStatusBadge = (status: string) => {
        const statusConfig = getStatusConfig(status);
        return (
            <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wide ${statusConfig.bgColor} ${statusConfig.color}`}>
                {t(statusConfig.label)}
            </span>
        );
    };

    const tabs: { id: TabType; label: string; icon: React.ElementType }[] = [
        { id: 'overview', label: 'סקירה', icon: User },
        { id: 'history', label: 'נסיעות', icon: History },
        { id: 'notifications', label: 'התראות', icon: Bell },
        { id: 'settings', label: 'הגדרות', icon: Settings },
        { id: 'about', label: 'אודות', icon: Info },
    ];

    return (
        <div className="passenger-profile min-h-screen bg-slate-50 font-sans" dir={direction}>
            {/* Premium Header */}
            <div className="sticky top-0 z-40 bg-white/90 backdrop-blur-2xl border-b border-slate-100/80 shadow-sm">
                <div className="max-w-5xl mx-auto px-4 py-4 flex items-center justify-between">
                    <Link to="/" className="p-2 rounded-xl hover:bg-slate-100 transition text-slate-600">
                        <Home size={22} />
                    </Link>
                    <h1 className="text-lg font-black tracking-tight text-slate-900">{t('הפרופיל שלי')}</h1>
                    {passenger && (
                        <button type="button" onClick={handleLogout} className="inline-flex min-h-11 items-center gap-2 px-3 py-2 text-red-600 hover:text-red-700 hover:bg-red-50 rounded-xl transition font-black" title={t('התנתק')}>
                            <LogOut size={20} />
                            {t('התנתק')}
                        </button>
                    )}
                    {!passenger && <div className="w-9" />}
                </div>
            </div>

            <div className="max-w-5xl mx-auto px-4 pb-32">
                {/* Hero Avatar Section */}
                <div className="relative text-center py-10">
                    {/* Gradient blob behind avatar */}
                    <div className="absolute top-6 left-1/2 -translate-x-1/2 w-40 h-40 bg-amber-300/20 rounded-full blur-3xl pointer-events-none" />
                    <div className="relative inline-flex flex-col items-center">
                        <div className="w-28 h-28 rounded-[2rem] bg-gradient-to-br from-amber-300 to-amber-500 flex items-center justify-center mx-auto mb-4 shadow-2xl shadow-amber-200 overflow-hidden ring-4 ring-white">
                            {passenger?.email ? (
                                <span aria-hidden="true">{passenger.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('')}</span>
                            ) : (
                                <User size={44} className="text-white" strokeWidth={2.5} />
                            )}
                        </div>
                        <h2 className="text-2xl font-black text-slate-900 tracking-tight">{passenger?.name || t('שלום, אורח')}</h2>
                        {passenger && (
                            <div className="flex items-center gap-4 mt-3">
                                <div className="flex items-center gap-1.5 text-sm font-bold text-slate-500">
                                    <Car size={14} className="text-amber-500" />
                                    <span>{passenger.totalRides || 0} {t('נסיעות')}</span>
                                </div>
                                {passenger.phone && (
                                    <>
                                        <span className="text-slate-200">•</span>
                                        <span className="text-sm font-bold text-slate-500 dir-ltr">{passenger.phone}</span>
                                    </>
                                )}
                            </div>
                        )}
                        {!passenger && (
                            <div className="mt-6 space-y-4 w-full max-w-sm">
                                <p className="text-sm text-slate-500 font-medium">{t('התחבר כדי לשמור נסיעות ולצבור הטבות')}</p>
                                <div id="googleBtnPassenger" className="w-full flex justify-center" />
                                {error && <p className="text-red-500 text-xs font-bold bg-red-50 p-2 rounded-xl">{error}</p>}
                            </div>
                        )}
                    </div>
                </div>

                {/* Tab Navigation */}
                <div className="passenger-profile-tabs flex flex-wrap gap-2 p-1.5 bg-slate-100/80 rounded-2xl mb-8 shadow-inner">
                    {tabs.map(tab => (
                        <button
                            key={tab.id}
                            onClick={() => setActiveTab(tab.id)}
                            className={`passenger-profile-tab flex-1 flex flex-col items-center gap-1.5 py-2.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all duration-300 ${activeTab === tab.id
                                ? 'bg-white text-amber-700 shadow-md scale-105'
                                : 'text-slate-600 hover:text-slate-700'
                                }`}
                        >
                            <tab.icon size={17} />
                            {tab.label}
                        </button>
                    ))}
                </div>

                {isLoading ? (
                    <div className="flex flex-col items-center justify-center py-24 gap-4">
                        <div className="relative">
                            <div className="w-16 h-16 rounded-2xl bg-amber-100 flex items-center justify-center">
                                <Loader2 className="animate-spin text-amber-500" size={32} />
                            </div>
                        </div>
                        <p className="text-sm font-bold text-slate-600">{t('טוען נתונים...')}</p>
                    </div>
                ) : (
                    <>
                        {/* Overview Tab */}
                        {activeTab === 'overview' && (
                            <div className="space-y-6 animate-in fade-in duration-300">
                                {/* Quick Actions */}
                                <div className="grid grid-cols-1 gap-4">
                                    <Link
                                        to={PASSENGER_ROUTES.order}
                                        className="group p-6 rounded-3xl bg-gradient-to-br from-amber-400 to-amber-500 text-slate-900 text-center shadow-xl shadow-amber-200 hover:shadow-amber-300 hover:-translate-y-1 transition-all duration-300"
                                    >
                                        <Car size={30} className="mx-auto mb-3 drop-shadow-lg" strokeWidth={2.5} />
                                        <p className="font-black text-sm leading-tight">{t('הזמן מונית')}</p>
                                    </Link>
                                </div>

                                <div className="grid grid-cols-2 gap-3">
                                    <div className="p-5 rounded-2xl bg-white border border-slate-100 shadow-sm">
                                        <p className="text-xs font-bold text-slate-500">{t('נסיעות שהושלמו')}</p>
                                        <p className="mt-2 text-2xl font-black text-slate-900">{rideStats.completedRides}</p>
                                    </div>
                                    <div className="p-5 rounded-2xl bg-white border border-slate-100 shadow-sm">
                                        <p className="text-xs font-bold text-slate-500">{t('הוצאות בנסיעות שהושלמו')}</p>
                                        <p className="mt-2 text-2xl font-black text-slate-900">₪{rideStats.totalSpent.toLocaleString(locale)}</p>
                                    </div>
                                </div>

                                {/* Recent Rides */}
                                <div>
                                    <div className="flex items-center justify-between mb-4 px-1">
                                        <h3 className="font-black text-slate-900 text-base">{t('נסיעות אחרונות')}</h3>
                                        {rides.length > 0 && (
                                            <button onClick={() => setActiveTab('history')} className="text-xs font-black text-amber-700 hover:underline">
                                                {t('הכל')} ({rides.length})
                                            </button>
                                        )}
                                    </div>
                                    {rides.length === 0 ? (
                                        <div className="p-10 rounded-3xl border-2 border-dashed border-slate-200 text-center">
                                            <Car size={36} className="mx-auto mb-3 text-slate-500" />
                                            <p className="text-sm text-slate-600 font-bold">{t('אין נסיעות עדיין')}</p>
                                            <Link to={PASSENGER_ROUTES.order} className="text-amber-700 text-sm font-black mt-3 inline-block hover:underline">
                                                {t('הזמן את הנסיעה הראשונה שלך ←')}
                                            </Link>
                                        </div>
                                    ) : (
                                        <div className="space-y-3">
                                            {rides.slice(0, 3).map((ride, i) => (
                                                <Link
                                                    key={ride.orderId || i}
                                                    to={PASSENGER_ROUTES.rideDetails.replace(':orderId', String(ride.orderId))}
                                                    className="passenger-profile-ride-card block p-5 rounded-2xl bg-white border border-slate-100 hover:border-amber-200 hover:shadow-lg transition-all group"
                                                >
                                                    <div className="flex items-center justify-between mb-3">
                                                        <span className="text-[10px] font-mono text-slate-600 bg-slate-50 px-2 py-0.5 rounded-lg">#{ride.orderId}</span>
                                                        {getStatusBadge(ride.status)}
                                                    </div>
                                                    <div className="flex items-start gap-3">
                                                        <div className="flex flex-col items-center gap-1 mt-1.5 shrink-0">
                                                            <div className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                                                            <div className="w-px h-5 bg-slate-200" />
                                                            <div className="w-2.5 h-2.5 rounded-full bg-blue-400" />
                                                        </div>
                                                        <div className="flex-1 min-w-0">
                                                            <p className="text-sm font-bold text-slate-800 truncate group-hover:text-amber-700 transition-colors">{ride.pickupAddress}</p>
                                                            <p className="text-xs text-slate-600 truncate mt-2">{ride.destinationAddress}</p>
                                                        </div>
                                                        <p className="font-black text-lg text-slate-900 shrink-0">₪{ride.price}</p>
                                                    </div>
                                                </Link>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* History Tab */}
                        {activeTab === 'history' && (
                            <div className="space-y-3 animate-in fade-in duration-300">
                                <h3 className="font-black text-slate-900 text-base mb-5 flex items-center gap-2.5">
                                    <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center">
                                        <History size={16} />
                                    </div>
                                    {t('היסטוריית נסיעות')}
                                </h3>
                                {rides.length === 0 ? (
                                    <div className="p-14 rounded-3xl border-2 border-dashed border-slate-200 text-center">
                                        <History size={40} className="mx-auto mb-4 text-slate-500" />
                                        <p className="font-bold text-slate-600">{t('אין היסטוריית נסיעות')}</p>
                                    </div>
                                ) : (
                                    rides.map((ride, i) => (
                                        <Link
                                            key={ride.orderId || i}
                                            to={PASSENGER_ROUTES.rideDetails.replace(':orderId', String(ride.orderId))}
                                            className="passenger-profile-ride-card block p-5 rounded-2xl bg-white border border-slate-100 hover:border-amber-200 hover:shadow-md transition-all"
                                        >
                                            <div className="flex items-center justify-between mb-3">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-[10px] font-mono text-slate-600 bg-slate-50 px-2 py-0.5 rounded-lg">#{ride.orderId}</span>
                                                    {getStatusBadge(ride.status)}
                                                </div>
                                                <span className="text-[10px] text-slate-600 font-bold">{ride.pickupDatetime?.split('T')[0] || ''}</span>
                                            </div>
                                            <div className="flex items-start gap-3">
                                                <div className="flex flex-col items-center gap-1 mt-1.5 shrink-0">
                                                    <div className="w-2 h-2 rounded-full bg-emerald-400" />
                                                    <div className="w-px h-5 bg-slate-200" />
                                                    <div className="w-2 h-2 rounded-full bg-blue-400" />
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <p className="text-sm font-bold text-slate-800 truncate">{ride.pickupAddress}</p>
                                                    <p className="text-xs text-slate-600 truncate mt-1.5">{ride.destinationAddress}</p>
                                                </div>
                                                <p className="font-black text-lg text-slate-900 shrink-0">₪{ride.price}</p>
                                            </div>
                                            {ride.driverName && (
                                                <div className="mt-3 pt-3 border-t border-slate-50 flex items-center gap-2">
                                                    <Car size={13} className="text-slate-600" />
                                                    <span className="text-xs font-bold text-slate-600">{t('נהג:')} {ride.driverName}</span>
                                                </div>
                                            )}
                                        </Link>
                                    ))
                                )}
                            </div>
                        )}

                        {/* Notifications Tab */}
                        {activeTab === 'notifications' && (
                            <div className="space-y-3 animate-in fade-in duration-300">
                                <h3 className="font-black text-slate-900 text-base mb-5 flex items-center gap-2.5">
                                    <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center">
                                        <Bell size={16} />
                                    </div>
                                    {t('התראות')}
                                </h3>
                                {notifications.length === 0 ? (
                                    <div className="p-14 rounded-3xl border-2 border-dashed border-slate-200 text-center">
                                        <Bell size={40} className="mx-auto mb-4 text-slate-500" />
                                        <p className="font-bold text-slate-600">{t('אין התראות חדשות')}</p>
                                        <p className="text-xs text-slate-500 mt-2">{t('כל עדכוני הנסיעות יופיעו כאן')}</p>
                                    </div>
                                ) : (
                                    notifications.map((notif, i) => (
                                        <div key={i} className="p-4 rounded-2xl bg-white border border-slate-100 flex items-start gap-3">
                                            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${notif.type === 'success' ? 'bg-emerald-100 text-emerald-600' :
                                                notif.type === 'error' ? 'bg-red-100 text-red-600' :
                                                    'bg-blue-100 text-blue-600'
                                                }`}>
                                                {notif.type === 'success' ? <CheckCircle size={18} /> : notif.type === 'error' ? <XCircle size={18} /> : <Bell size={18} />}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <p className="text-sm font-bold text-slate-800">{notif.title}</p>
                                                <p className="text-xs text-slate-600 mt-1">{notif.message}</p>
                                                <p className="text-[10px] text-slate-500 mt-2">{notif.time}</p>
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        )}

                        {/* Settings Tab */}
                        {activeTab === 'settings' && (
                            <div className="space-y-5 animate-in fade-in duration-300">
                                <h3 className="font-black text-slate-900 text-base mb-5 flex items-center gap-2.5">
                                    <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center">
                                        <Settings size={16} />
                                    </div>
                                    {t('הגדרות')}
                                </h3>

                                {/* Profile Edit */}
                                <div className="bg-white rounded-3xl border border-slate-100 overflow-hidden shadow-sm">
                                    <div className="p-5 border-b border-slate-50 flex items-center justify-between">
                                        <h4 className="font-black text-sm text-slate-800">{t('פרטים אישיים')}</h4>
                                        {!editMode && (
                                            <button type="button" onClick={() => setEditMode(true)} className="flex min-h-11 items-center gap-1.5 text-xs font-black text-amber-800 bg-amber-50 px-3 py-1.5 rounded-xl hover:bg-amber-100 transition-colors">
                                                <Edit3 size={12} /> {t('ערוך')}
                                            </button>
                                        )}
                                    </div>
                                    <div className="p-5 space-y-4">
                                        <div>
                                            <label className="block text-[10px] font-black text-slate-600 mb-2 uppercase tracking-widest">{t('שם מלא')}</label>
                                            <input
                                                value={editName}
                                                onChange={e => setEditName(e.target.value)}
                                                disabled={!editMode}
                                                className="w-full p-3.5 rounded-xl border border-slate-200 bg-slate-50 font-bold text-sm text-slate-800 outline-none focus:ring-2 focus:ring-amber-400/40 disabled:opacity-60 transition"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-black text-slate-600 mb-2 uppercase tracking-widest">{t('אימייל')}</label>
                                            <input
                                                value={editEmail}
                                                onChange={e => setEditEmail(e.target.value)}
                                                disabled={!editMode}
                                                type="email"
                                                className="w-full p-3.5 rounded-xl border border-slate-200 bg-slate-50 font-bold text-sm text-slate-800 outline-none focus:ring-2 focus:ring-amber-400/40 disabled:opacity-60 transition"
                                            />
                                        </div>
                                        {editMode && (
                                            <div className="flex flex-col sm:flex-row gap-3 pt-1">
                                                <button type="button" onClick={handleSaveProfile} className="w-full sm:flex-1 min-h-11 py-3 bg-amber-400 text-slate-900 rounded-xl font-black text-sm hover:bg-amber-500 transition shadow-md shadow-amber-100">
                                                    {t('שמור שינויים')}
                                                </button>
                                                <button type="button" onClick={() => setEditMode(false)} className="w-full sm:w-auto min-h-11 px-5 py-3 bg-slate-100 rounded-xl font-bold text-sm text-slate-700 hover:bg-slate-200 transition">
                                                    {t('ביטול')}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Logout */}
                                <button
                                    onClick={handleLogout}
                                    className="w-full py-4 bg-red-50 text-red-500 rounded-2xl font-black text-sm hover:bg-red-100 transition flex items-center justify-center gap-2 border border-red-100"
                                >
                                    <LogOut size={18} /> {t('התנתק מהחשבון')}
                                </button>
                            </div>
                        )}

                        {/* About Tab */}
                        {activeTab === 'about' && (
                            <div className="space-y-5 animate-in fade-in duration-300">
                                {/* Brand Card */}
                                <div className="p-8 rounded-3xl bg-gradient-to-br from-amber-400 to-amber-500 text-slate-900 text-center shadow-xl shadow-amber-200">
                                    <div className="w-16 h-16 bg-slate-900 rounded-2xl flex items-center justify-center text-amber-400 font-black text-2xl mx-auto mb-4 shadow-2xl">TX</div>
                                    <h3 className="text-2xl font-black tracking-tight">1515<span className="text-slate-900/60 font-black"> {t('מונית')}</span></h3>
                                    <p className="text-xs text-slate-800/60 mt-1 font-mono">{t('גרסה')} 1.0.0</p>
                                </div>

                                {/* Company info */}
                                <div className="bg-white p-6 rounded-3xl border border-slate-100 space-y-4 shadow-sm">
                                    <h4 className="font-black text-slate-900">{t('אודות החברה')}</h4>
                                    <p className="text-sm leading-relaxed text-slate-700">
                                        {t('TAXIPRO מרכזת את פרטי הזמנת הנסיעה, המידע על המסלול והעדכונים הזמינים בחשבון הנוסע.')}
                                    </p>
                                    <div className="space-y-3 pt-1">
                                        <div className="flex items-center gap-3 py-2">
                                            <div className="w-8 h-8 bg-amber-100 text-amber-600 rounded-xl flex items-center justify-center shrink-0">
                                                <Phone size={14} />
                                            </div>
                                            <span className="text-sm font-bold text-slate-700">{t('מוקד שירות:')} *1515</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Links */}
                                <div className="grid grid-cols-2 gap-3">
                                    <Link to={PASSENGER_ROUTES.about} className="p-5 rounded-2xl bg-white border border-slate-100 text-center text-sm font-bold text-slate-700 hover:border-amber-300 hover:shadow-md transition-all">
                                        <Info size={22} className="mx-auto mb-2 text-slate-700" />
                                        {t('אודות TAXIPRO')}
                                    </Link>
                                    <Link to="/privacy-policy" className="p-5 rounded-2xl bg-white border border-slate-100 text-center text-sm font-bold text-slate-600 hover:border-amber-200 hover:shadow-md transition-all">
                                        <Shield size={22} className="mx-auto mb-2 text-slate-600" />
                                        {t('מדיניות פרטיות')}
                                    </Link>
                                    <Link to={PASSENGER_ROUTES.services} className="p-5 rounded-2xl bg-white border border-slate-100 text-center text-sm font-bold text-slate-700 hover:border-amber-300 hover:shadow-md transition-all">
                                        <Star size={22} className="mx-auto mb-2 text-slate-600" />
                                        {t('השירותים שלנו')}
                                    </Link>
                                </div>
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Bottom Navigation Bar */}
            <div className="fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-2xl border-t border-slate-100 pb-safe shadow-[0_-10px_30px_rgba(0,0,0,0.06)]">
                <div className="max-w-4xl mx-auto flex flex-wrap justify-around gap-2 py-2 px-2">
                    <Link to="/" className="flex flex-col items-center gap-1 py-2 px-4 text-slate-600 hover:text-amber-700 transition-colors">
                        <Car size={22} />
                        <span className="text-[9px] font-black uppercase tracking-widest">{t('ראשי')}</span>
                    </Link>
                    <Link to={PASSENGER_ROUTES.orderLegacy} className="flex flex-col items-center gap-1 py-2 px-4 text-slate-600 hover:text-amber-700 transition-colors">
                        <MapPin size={22} />
                        <span className="text-[9px] font-black uppercase tracking-widest">{t('הזמנה')}</span>
                    </Link>
                    <button onClick={() => setActiveTab('history')} className={`flex flex-col items-center gap-1 py-2 px-4 transition-colors ${activeTab === 'history' ? 'text-amber-700' : 'text-slate-600 hover:text-amber-700'}`}>
                        <History size={22} />
                        <span className="text-[9px] font-black uppercase tracking-widest">{t('היסטוריה')}</span>
                    </button>
                    <button onClick={() => setActiveTab('overview')} className={`flex flex-col items-center gap-1 py-2 px-4 transition-colors ${activeTab === 'overview' ? 'text-amber-700' : 'text-slate-600 hover:text-amber-700'}`}>
                        <User size={22} />
                        <span className="text-[9px] font-black uppercase tracking-widest">{t('פרופיל')}</span>
                    </button>
                </div>
            </div>
        </div>
    );
};
