
import React, { useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { getOrderStatus, cancelOrder } from '../services/passengerApi';
import { OrderStatusResponse } from '../types'; // This matches RideDetailsData
import { LiveMap } from '../components/LiveMap';
import { Loader2, Car, User, Clock, CheckCircle, Search, MapPin, XCircle, Home, Phone, Shield, Share2 } from 'lucide-react';
import { motion } from 'framer-motion';
import { RadarScanner } from '../components/RadarScanner';
import { usePassengerI18n } from '../config/passengerI18n';
import { getStatusConfig } from '../config/statusConfig';

const RideTimeline = ({ status }: { status: string }) => {
    const { t, direction } = usePassengerI18n();
    const steps = [
        { id: 'pending', label: t('מחפש') },
        { id: 'assigned', label: t('בדרך אליך') },
        { id: 'arrived', label: t('הגיע') },
        { id: 'in_progress', label: t('בנסיעה') },
        { id: 'completed', label: t('הושלם') },
    ];

    // Normalize status terminology for the timeline
    const statusAliases: Record<string, string> = {
        broadcasted: 'pending',
        waiting_approval: 'pending',
        paid: 'pending',
        confirmed: 'assigned',
        driver_en_route: 'assigned',
        on_route: 'in_progress',
        passenger_picked_up: 'in_progress'
    };
    const normalized = String(status || '').trim().toLowerCase();
    const normalizedStatus = statusAliases[normalized] || normalized;

    // Ensure "cancelled" or other strange states don't break the UI
    let currentIndex = steps.findIndex(s => s.id === normalizedStatus);
    const activeIndex = currentIndex >= 0 ? currentIndex : 0;

    return (
        <div className="flex justify-between items-center relative w-full pt-2 pb-6 px-4" dir={direction}>
            {/* Background Line */}
            <div className="absolute top-[14px] left-6 right-6 h-1.5 bg-slate-100 rounded-full z-0"></div>
            {/* Active Progress Line */}
            <div
                className="absolute top-[14px] right-6 h-1.5 bg-success rounded-full z-0 transition-all duration-1000 ease-out shadow-[0_0_10px_rgba(16,185,129,0.3)]"
                style={{ width: `calc(${(activeIndex / (steps.length - 1)) * 100}% - ${activeIndex === 0 ? '0px' : '30px'})` }} // Adjust for padding
            ></div>

            {steps.map((step, idx) => {
                const isCompleted = idx < activeIndex;
                const isActive = idx === activeIndex;

                let stateClass = 'bg-white border-slate-200'; // Upcoming
                if (isCompleted) stateClass = 'bg-success border-success scale-110 shadow-lg shadow-success/20';
                if (isActive) stateClass = 'bg-white border-success ring-4 ring-success/20 shadow-[0_0_15px_rgba(16,185,129,0.3)] scale-125';
                if (normalized === 'cancelled') stateClass = 'bg-danger border-danger';

                return (
                    <div key={step.id} className="relative z-10 flex flex-col items-center">
                        <div className={`w-3.5 h-3.5 rounded-full border-[3px] transition-all duration-700 ${stateClass}`} />
                        <span className={`absolute -bottom-6 text-[10px] font-black whitespace-normal break-words text-center max-w-[5rem] transition-colors duration-500 tracking-tight ${isActive && normalized !== 'cancelled' ? 'text-success' : isCompleted ? 'text-slate-600' : 'text-slate-600'}`}>
                            {normalized === 'cancelled' && isActive ? t('בוטל') : step.label}
                        </span>
                    </div>
                )
            })}
        </div>
    );
};

const getPaymentMethodLabel = (method: unknown, t: (source: string) => string) => {
    switch (String(method || '').trim().toLowerCase()) {
        case 'cash':
            return t('מזומן לנהג');
        case 'bit':
        case 'paybox':
            return t('ביט / פייבוקס');
        case 'credit':
        case 'credit_card':
            return t('כרטיס אשראי');
        default:
            return t('אמצעי תשלום לא צוין');
    }
};

export const OrderStatus: React.FC = () => {
    const { t, direction } = usePassengerI18n();
    const [searchParams, setSearchParams] = useSearchParams();
    const urlOrderId = searchParams.get('orderId');
    const [orderId, setOrderId] = useState(urlOrderId || '');
    const [data, setData] = useState<any | null>(null); // Use any to merge OrderStatusResponse and Firebase Order
    const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
    const [errorMsg, setErrorMsg] = useState('');
    const [isCancelling, setIsCancelling] = useState(false);
    const trackingPhone = localStorage.getItem('taxi_passenger_phone') || '';

    // FE-08: Track mount state to prevent setState on unmounted component
    const isMountedRef = React.useRef(true);
    React.useEffect(() => {
        isMountedRef.current = true;
        return () => { isMountedRef.current = false; };
    }, []);

    // Fetch Initial Data
    const fetchStatus = async (id: string, phone = trackingPhone, silent = false) => {
        if (!id) return;
        if (!silent && isMountedRef.current) setStatus('loading');
        try {
            const res = await getOrderStatus(id, phone);
            if (!isMountedRef.current) return null;
            if (res.ok && res.data) {
                setData(res.data);
                setStatus('idle');
                return res.data;
            } else {
                if (!silent) {
                    setStatus('error');
                    setErrorMsg(res.error || t('הזמנה לא נמצאה'));
                }
            }
        } catch (e) {
            if (!isMountedRef.current) return null;
            if (!silent) {
                setStatus('error');
                setErrorMsg(t('שגיאת תקשורת'));
            }
        }
        return null;
    };

    useEffect(() => {
        if (urlOrderId) {
            setOrderId(urlOrderId);
            fetchStatus(urlOrderId, trackingPhone);
        }
    }, [urlOrderId]);

    // Poll the phone-verified backend endpoint; passenger Firebase claims do
    // not grant direct access to active_orders.
    const trackedOrderId = data?.orderId ? String(data.orderId) : '';
    useEffect(() => {
        if (!trackedOrderId || !trackingPhone) return;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            const updated = await fetchStatus(trackedOrderId, trackingPhone, true);
            const terminal = ['completed', 'cancelled'].includes(String(updated?.status || '').toLowerCase());
            if (!stopped && !terminal) timer = setTimeout(poll, 10000);
        };
        timer = setTimeout(poll, 10000);
        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
        };
    }, [trackedOrderId, trackingPhone]);

    const handleManualSearch = (e: React.FormEvent) => {
        e.preventDefault();
        const requestedOrderId = orderId.trim();
        if (!requestedOrderId) return;
        if (requestedOrderId === urlOrderId) {
            void fetchStatus(requestedOrderId, trackingPhone);
        } else {
            setSearchParams({ orderId: requestedOrderId });
        }
    };

    const handleCancelOrder = async () => {
        if (!data?.orderId) return;
        const confirmCancel = window.confirm(t('האם לבטל את ההזמנה?'));
        if (!confirmCancel) return;

        setIsCancelling(true);
        try {
            const res = await cancelOrder(data.orderId);
            if (res.ok) {
                setData((prev: any) => prev ? { ...prev, status: 'cancelled' } : prev);
                setStatus('idle');
            } else {
                setStatus('error');
                setErrorMsg(res.error || t('שגיאה בביטול'));
            }
        } catch (e) {
            setStatus('error');
            setErrorMsg(t('שגיאה בביטול ההזמנה'));
        } finally {
            setIsCancelling(false);
        }
    };

    const getStatusDisplay = (s: string) => {
        const normalized = String(s || '').trim().toLowerCase();
        const config = getStatusConfig(normalized);
        const toneColors = {
            warning: 'bg-orange-500 text-white',
            info: 'bg-primary text-white',
            success: 'bg-success text-white',
            danger: 'bg-danger text-white',
            neutral: 'bg-slate-500 text-white'
        };
        const display = { text: t(config.label), color: toneColors[config.tone], icon: Clock, animate: false, pulse: false };
        switch (normalized) {
            case 'pending': return { ...display, text: t('מחפש נהג...'), color: 'bg-accent text-slate-900', icon: Loader2, animate: true };
            case 'broadcasted': return { ...display, icon: Loader2, animate: true };
            case 'waiting_approval': return { ...display, icon: Clock, animate: true, pulse: true };
            case 'paid': return { ...display, icon: CheckCircle };
            case 'confirmed':
            case 'assigned':
            case 'driver_en_route': return { ...display, text: t('נהג בדרך'), icon: Car };
            case 'arrived': return { ...display, text: t('נהג ממתין'), icon: MapPin, animate: true, pulse: true };
            case 'on_route':
            case 'in_progress':
            case 'passenger_picked_up': return { ...display, text: t('בנסיעה'), icon: MapPin };
            case 'completed': return { ...display, text: t('הושלם'), icon: CheckCircle };
            case 'cancelled':
            case 'failed': return { ...display, icon: XCircle };
            case 'expired': return { ...display, icon: Clock };
            default: return display;
        }
    };

    // Prepare Map Props
    const mapProps = data ? {
        pickup: (data.pickupLat && data.pickupLng) ? { lat: Number(data.pickupLat), lng: Number(data.pickupLng), address: data.pickupAddress } : undefined,
        destination: (data.destinationLat && data.destinationLng) ? { lat: Number(data.destinationLat), lng: Number(data.destinationLng), address: data.destinationAddress } : undefined,
        driver: (data.driverLocation) ? { lat: data.driverLocation.lat, lng: data.driverLocation.lng, heading: data.driverLocation.heading } : undefined,
        status: data.status
    } : {};

    const st = data ? getStatusDisplay(data.status) : null;
    const isArrived = data?.status === 'arrived';
    const driverRating = Number(data?.driver?.averageRating);

    return (
        <div className="passenger-tracking-screen bg-customer h-screen flex flex-col overflow-hidden font-sans" dir={direction}>
            {/* Header / Search (only if no data) */}
            {!data && (
                <div className="flex-1 flex flex-col items-center justify-center p-6">
                    <div className="passenger-tracking-search-card w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl p-8">
                        <div className="w-16 h-16 bg-amber-100 rounded-2xl flex items-center justify-center text-amber-700 mb-6 mx-auto shadow-xl shadow-amber-200">
                            <Search size={32} />
                        </div>
                        <h1 className="text-2xl font-black text-center text-slate-800 mb-2">{t('מעקב הזמנה')}</h1>
                        <p className="text-center text-slate-500 mb-8">{t('הזן את מספר ההזמנה לצפייה בסטטוס')}</p>

                        <form onSubmit={handleManualSearch} className="space-y-4">
                            <input
                                className="w-full px-4 py-3.5 bg-slate-50 border border-slate-300 rounded-xl outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition font-bold text-center text-base text-slate-900"
                                placeholder={t('מספר הזמנה (לדוגמה 1020)')}
                                value={orderId}
                                onChange={e => setOrderId(e.target.value)}
                            />
                            <p className="text-center text-xs text-slate-600">
                                {t('החיפוש מאומת באמצעות מספר הטלפון שאומת בחשבון שלך.')}
                            </p>
                            <button type="submit" className="btn-primary w-full py-3.5 text-base font-semibold shadow-md">
                                {status === 'loading' ? <Loader2 className="animate-spin mx-auto" /> : t('חפש הזמנה')}
                            </button>
                        </form>
                        {status === 'error' && <p className="text-danger mt-4 text-center font-bold bg-danger/5 p-2 rounded-lg">{errorMsg}</p>}
                    </div>
                </div>
            )}

            {/* Premium Status View */}
            {data && (
                <>
                    {/* Top Section: Map */}
                    <div className="passenger-tracking-map relative h-[55%] bg-slate-200">
                        <LiveMap {...mapProps} className="h-full w-full" showTileErrorFallback />

                        {/* Floating Status Badge */}
                        <motion.div
                            initial={{ y: -20, opacity: 0 }}
                            animate={{
                                y: 0,
                                opacity: 1,
                                scale: isArrived ? [1, 1.05, 1] : 1
                            }}
                            transition={{
                                scale: isArrived ? { repeat: Infinity, duration: 2 } : { duration: 0.5 }
                            }}
                            className={`passenger-tracking-status absolute top-16 left-1/2 -translate-x-1/2 z-[500] flex items-center gap-3 px-5 py-2.5 rounded-full shadow-2xl ${st?.color} transition-all duration-500 ${isArrived ? 'ring-4 ring-orange-200/50' : ''}`}
                        >
                            {st && <st.icon className={`w-5 h-5 ${st.animate ? 'animate-spin' : ''} ${st.pulse ? 'animate-pulse' : ''}`} />}
                            <span className="font-black text-lg tracking-wide">{st?.text}</span>
                        </motion.div>

                        {/* Order ID Badge */}
                        <div className="absolute top-4 right-16 z-[500] bg-white/95 border border-slate-200 px-3 py-2 rounded-full text-xs font-black text-slate-950 shadow-md">
                            #{data.orderId}
                        </div>

                        <Link to="/" aria-label={t('חזרה לדף הבית')} className="absolute top-16 left-3 sm:left-6 z-[500] w-12 h-12 bg-white/95 backdrop-blur-md border border-slate-200 shadow-lg rounded-full flex items-center justify-center text-slate-700 hover:scale-110 active:scale-95 transition-all">
                            <Home size={22} />
                        </Link>
                    </div>

                    {/* Bottom Section: Details Card (Draggable look) */}
                    <motion.div
                        initial={{ y: 100, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        transition={{ type: "spring", damping: 20, stiffness: 100 }}
                        className="passenger-tracking-details flex-1 bg-white border-t border-x border-slate-200 shadow-2xl rounded-t-2xl -mt-6 relative z-10 flex flex-col"
                    >
                        <div className="w-12 h-1.5 bg-slate-200/50 rounded-full mx-auto mt-4 mb-2"></div>

                        <div className="flex-1 overflow-y-auto px-6 pb-6">
                            {/* Driver Card */}
                            {data.driver ? (
                                <div className="passenger-tracking-driver-card bg-slate-50 p-4 rounded-xl border border-slate-200 flex items-center gap-4 mb-5 shadow-sm">
                                    <div className="relative">
                                        <div className="w-14 h-14 bg-gradient-to-tr from-slate-900 to-slate-800 rounded-full flex items-center justify-center text-white shadow-lg overflow-hidden">
                                            {data.driver.photo ? <img src={data.driver.photo} alt={data.driver.name} className="w-full h-full object-cover" /> : <Car size={24} />}
                                        </div>
                                        <div className="absolute -bottom-1 -right-1 w-5 h-5 bg-success border-2 border-white rounded-full flex items-center justify-center">
                                            <CheckCircle size={10} className="text-white" />
                                        </div>
                                    </div>
                                    <div className="flex-1">
                                        <h3 className="font-black text-lg text-slate-900 leading-none mb-1">{data.driver.name}</h3>
                                        <p className="text-sm text-slate-500 font-bold">
                                            {data.driver.carModel} • {data.driver.plateNumber}
                                        </p>
                                        {Number.isFinite(driverRating) && driverRating > 0 && (
                                        <div className="flex items-center gap-1 mt-1.5" aria-label={`${t('דירוג הנהג')} ${driverRating.toFixed(1)} ${t('מתוך')} 5`}>
                                            <div className="flex gap-0.5">
                                                {[1, 2, 3, 4, 5].map(i => (
                                                        <span key={i} className={`${i <= Math.round(driverRating) ? 'text-accent' : 'text-slate-400'} text-[10px]`}>★</span>
                                                ))}
                                            </div>
                                                <span className="text-slate-700 text-[10px] font-black">({driverRating.toFixed(1)})</span>
                                        </div>
                                        )}
                                    </div>
                                    {data.driver.phone && (
                                        <a href={`tel:${data.driver.phone}`} aria-label={t('התקשר לנהג')} className="w-12 h-12 bg-success hover:bg-success/90 text-white rounded-2xl flex items-center justify-center shadow-lg shadow-success/20 transition-all active:scale-95">
                                            <Phone size={22} />
                                        </a>
                                    )}
                                </div>
                            ) : (
                                <div className="mb-6">
                                    <RadarScanner text={t('מאתר נהגים באזורך...')} className="p-4" />
                                </div>
                            )}

                            {/* Animated Timeline */}
                            <div className="mb-6 bg-slate-50 rounded-xl p-3 border border-slate-200">
                                <RideTimeline status={data.status} />
                            </div>

                            {/* Trip Route */}
                            <div className="passenger-tracking-route space-y-6 relative ps-3">
                                {/* Dotted Line */}
                                <div className="absolute top-2 right-[7px] bottom-10 w-0.5 bg-slate-200 border-l border-dashed border-slate-300 opacity-50"></div>

                                <div className="flex gap-4 relative">
                                    <div className="w-4 h-4 rounded-full bg-success border-[3px] border-white ring-4 ring-success/10 mt-1 relative z-10 shadow-sm shrink-0"></div>
                                    <div>
                                        <p className="text-[10px] text-slate-600 font-black uppercase tracking-widest mb-0.5">{t('איסוף')}</p>
                                        <p className="font-black text-slate-800 text-lg leading-tight">{data.pickupAddress}</p>
                                        <p className="text-slate-500 text-xs font-bold mt-0.5">{data.pickupDatetime}</p>
                                    </div>
                                </div>

                                <div className="flex gap-4 relative">
                                    <div className="w-4 h-4 rounded-full bg-danger border-[3px] border-white ring-4 ring-danger/10 mt-1 relative z-10 shadow-sm shrink-0"></div>
                                    <div>
                                        <p className="text-[10px] text-slate-600 font-black uppercase tracking-widest mb-0.5">{t('יעד')}</p>
                                        <p className="font-black text-slate-800 text-lg leading-tight">{data.destinationAddress}</p>
                                        {data.price && (
                                            <div className="inline-flex items-center px-3 py-1 bg-white/50 border border-white/30 rounded-full text-xs font-black text-slate-700 mt-2 shadow-sm">
                                                ₪{data.price} <span className="opacity-30 mx-2">|</span> {getPaymentMethodLabel(data.paymentMethod ?? data.payment_method, t)}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Viral Growth Loop: Share Trip */}
                            <div className="passenger-tracking-actions mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3 pb-4">
                                <button 
                                    type="button"
                                    onClick={() => {
                                        if (navigator.share) {
                                            navigator.share({
                                                title: t('המונית שלי בדרך!'),
                                                text: t('הזמנתי מונית ב-TAXIPRO, עקבו אחרי כאן:'),
                                                url: window.location.href
                                            });
                                        } else {
                                            // Fallback to clipboard
                                            navigator.clipboard.writeText(window.location.href);
                                            alert(t('הקישור הועתק ללוח!'));
                                        }
                                    }}
                                    className="btn-premium py-4 rounded-2xl text-slate-900 flex items-center justify-center gap-2 shadow-lg shadow-yellow-500/10"
                                >
                                    <Share2 size={18} /> {t('שתף נסיעה')}
                                </button>
                                <Link
                                    to="/faq"
                                    className="btn-outline py-4 rounded-2xl text-slate-700 flex items-center justify-center gap-2"
                                >
                                    <Shield size={16} /> {t('מרכז עזרה')}
                                </Link>
                            </div>
                            
                            {data.status === 'pending' && (
                                <div className="mt-2 text-center">
                                    <button
                                        type="button"
                                        onClick={handleCancelOrder}
                                        disabled={isCancelling}
                                        className="inline-flex min-h-11 items-center text-danger font-bold text-xs hover:text-danger/80 px-4 py-2 disabled:opacity-50"
                                    >
                                        {isCancelling ? t('מבטל...') : t('ביטול הזמנה')}
                                    </button>
                                </div>
                            )}
                        </div>
                    </motion.div>
                </>
            )}
        </div>
    );
};
