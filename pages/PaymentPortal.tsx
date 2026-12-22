
import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { driverApi } from '../services/driverApi';
import { DRIVER_ROUTES } from '../config/routes';
import { Toast } from '../components/Toast';
import { DriverStatePanel } from '../components/DriverStatePanel';
import { closeWindowOrFallback } from '../utils/closeWindow';
import {
    CheckCircle,
    Loader2,
    XCircle,
    Smartphone,
    CreditCard,
    ExternalLink,
    Info,
    Copy,
    ArrowLeft,
    ChevronRight,
    ShieldCheck,
    DollarSign,
    Clock
} from 'lucide-react';

const AlertTriangle: React.FC<{ size?: string | number, className?: string, strokeWidth?: string | number }> = ({ size = 20, className = "", strokeWidth = 2 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className}>
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
);

export const PaymentPortal: React.FC = () => {
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();

    // Params from URL
    const orderId = searchParams.get('orderId');
    const phone = searchParams.get('phone');

    // Robust phone helper
    const getActivePhone = () => {
        if (phone && phone !== 'null' && phone !== 'undefined') return phone;
        const stored = localStorage.getItem('driver_phone');
        if (stored && stored !== 'null' && stored !== 'undefined') return stored;
        return '';
    };
    const activePhone = getActivePhone();

    // Eagerly save phone to localStorage
    useEffect(() => {
        if (phone && phone !== 'null' && phone !== 'undefined') {
            localStorage.setItem('driver_phone', phone);
        }
    }, [phone]);

    interface PaymentInfoResponse {
        commission: number;
        paymentCompleted: boolean | string;
        paymentBypassed?: boolean;
        paymentExemption?: string;
        status?: string;
        paypalEmail?: string;
        paymentPhone?: string;
        createdAt?: string;
        serverTime?: number;
    }

    const [status, setStatus] = useState<'loading' | 'active' | 'submitting' | 'waiting_approval' | 'success' | 'error' | 'expired'>('loading');
    const [errorMessage, setErrorMessage] = useState('');
    const [paymentData, setPaymentData] = useState<PaymentInfoResponse | null>(null);
    const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
    const [timeLeft, setTimeLeft] = useState<number | null>(null);
    const [targetEndTimestamp, setTargetEndTimestamp] = useState<number | null>(null);
const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<'bit' | 'paybox' | 'credit' | null>(null);
const [loadAttempt, setLoadAttempt] = useState(0);
const statusRef = useRef(status);
const paymentInfoRequestRef = useRef<{
    key: string;
    request: ReturnType<typeof driverApi.getPaymentInfo>;
} | null>(null);

    useEffect(() => {
        statusRef.current = status;
    }, [status]);

    // Timer Interval (Drift-Proof)
    useEffect(() => {
        if (!targetEndTimestamp || status !== 'active') return;

        const updateTimer = () => {
            const now = Date.now();
            const remaining = Math.max(0, Math.floor((targetEndTimestamp - now) / 1000));
            setTimeLeft(remaining);
        };

        const timer = setInterval(updateTimer, 1000);
        updateTimer(); // Initial call

        return () => clearInterval(timer);
    }, [targetEndTimestamp, status]);

    // Handle Expiration
    useEffect(() => {
        if (timeLeft === 0 && status === 'active') {
            setStatus('expired');
        }
    }, [timeLeft, status]);

    useEffect(() => {
        const hasSession = !!localStorage.getItem('taxi_driver_token');
        if (orderId && !hasSession) {
            navigate(DRIVER_ROUTES.login, {
                replace: true,
                state: { from: { pathname: DRIVER_ROUTES.payment, search: `?orderId=${encodeURIComponent(orderId)}&phone=${encodeURIComponent(phone || '')}` } }
            });
            return;
        }
        if (!orderId || !activePhone) {
            setStatus('error');
            setErrorMessage('פרטי נסיעה או תשלום חסרים.');
            return;
        }
        // Check if returning from PayPal with success status
        const urlStatus = searchParams.get('status');
        if (urlStatus === 'success') {
            // Report the payment; only the station can approve it.
            setStatus('submitting');
            const reportPayment = async () => {
                try {
                    const res = await driverApi.markPaymentCompleted(orderId, activePhone);
                    if (res.ok) {
                        navigate(`/ride/${encodeURIComponent(orderId)}?phone=${encodeURIComponent(activePhone)}&paymentReported=true`, { replace: true });
                    } else {
                        setStatus('error');
                        setErrorMessage(res.error || 'שגיאה בדיווח על התשלום');
                    }
                } catch (e) {
                    setStatus('error');
                    setErrorMessage('שגיאת תקשורת בדיווח על התשלום');
                }
            };
            reportPayment();
            return;
        }

        let isActive = true;
        const fetchPaymentInfo = async () => {
            const requestKey = `${orderId}\u0000${activePhone}`;
            let pendingRequest = paymentInfoRequestRef.current;
            if (!pendingRequest || pendingRequest.key !== requestKey) {
                pendingRequest = {
                    key: requestKey,
                    request: driverApi.getPaymentInfo(orderId, activePhone)
                };
                paymentInfoRequestRef.current = pendingRequest;
            }
            const { request } = pendingRequest;
            try {
                // Fetch order details from Sheets (Source of Truth)
                const res = await request;
                if (!isActive) return;

                if (res.ok && res.data) {
                    setPaymentData(res.data);

                    if (res.data.paymentBypassed) {
                        const query = new URLSearchParams();
                        if (activePhone) query.set('phone', activePhone);
                        const queryString = query.toString();
                        navigate(`/ride/${encodeURIComponent(orderId)}${queryString ? `?${queryString}` : ''}`, { replace: true });
                        return;
                    }

                    // Check if already paid (Admin approved)
                    if (res.data.paymentCompleted === true || String(res.data.paymentCompleted).toLowerCase() === 'true') {
                        setStatus('success');
                        return; // Stop loading active state
                    }

                    const orderStatus = String(res.data.status || '').toLowerCase().replace(/[\s-]+/g, '_');
                    const paymentStatus = String(res.data.paymentCompleted || '').toLowerCase().replace(/[\s-]+/g, '_');
                    if (orderStatus === 'waiting_approval' || paymentStatus === 'waiting_approval') {
                        setStatus('waiting_approval');
                        return;
                    }

                    // Only set active state if we are not already waiting/success
                    if (statusRef.current === 'loading') {
                        if (res.data.createdAt && res.data.serverTime) {
                            // Calculate Absolute Target Time to prevent drift
                            const createdTime = new Date(res.data.createdAt).getTime();
                            const serverTime = res.data.serverTime;
                            const elapsed = serverTime - createdTime;
                            const duration = 10 * 60 * 1000; // Standardized to 10 Minutes

                            const remainingMs = Math.max(0, duration - elapsed);
                            const targetEndTime = Date.now() + remainingMs;
                            setTargetEndTimestamp(targetEndTime);

                            if (remainingMs > 0) {
                                setTimeLeft(Math.floor(remainingMs / 1000));
                                setStatus('active');
                            } else {
                                setStatus('expired');
                            }
                        } else {
                            // Fallback if no timestamps
                            console.warn('Missing timestamps for timer, using default 5m');
                            setTargetEndTimestamp(Date.now() + 300 * 1000);
                            setTimeLeft(300);
                            setStatus('active');
                        }
                    }
                } else {
                    if (statusRef.current === 'loading') {
                        setStatus('error');
                        setErrorMessage(res.error || 'לא ניתן לאחזר פרטי תשלום.');
                    }
                }
            } catch (e) {
                if (isActive && statusRef.current === 'loading') {
                    setStatus('error');
                    setErrorMessage('שגיאת תקשורת בטעינת הפרטים.');
                }
            } finally {
                if (paymentInfoRequestRef.current?.request === request) paymentInfoRequestRef.current = null;
            }
        };

        fetchPaymentInfo();

        // [POLLING FALLBACK] - Exponential Backoff
        // Starts at 5s, caps at 60s, stops at 10m
        let pollDelay = 5000;
        const maxDelay = 60000;
        const maxDuration = 10 * 60 * 1000; // 10 minutes
        const startTime = Date.now();
        let timeoutId: NodeJS.Timeout;

        const schedulePoll = () => {
            if (Date.now() - startTime > maxDuration && statusRef.current !== 'waiting_approval') return;

            timeoutId = setTimeout(() => {
                if (statusRef.current === 'waiting_approval' || statusRef.current === 'active') {
                    fetchPaymentInfo().finally(() => {
                        if (!isActive) return;
                        // Increase delay by 1.5x
                        pollDelay = Math.min(pollDelay * 1.5, maxDelay);
                        schedulePoll();
                    });
                }
            }, pollDelay);
        };

        schedulePoll();

        return () => {
            isActive = false;
            clearTimeout(timeoutId);
        };
    }, [orderId, phone, searchParams, activePhone, navigate, loadAttempt]);

    // Auto-redirect to complete-ride page after 2 seconds on success
    useEffect(() => {
        if (status === 'success' && orderId) {
            const timer = setTimeout(() => {
                navigate(`/ride/${orderId}?phone=${activePhone}&paymentReported=true`);
            }, 2000);
            return () => clearTimeout(timer);
        }
    }, [status, orderId, activePhone, navigate]);

    const getPaypalLink = () => {
        if (!paymentData) return '#';
        const amount = Math.round(paymentData.commission);
        const email = paymentData.paypalEmail;
        if (!email) return '#';
        // Improved PayPal link with proper formatting
        return `https://www.paypal.com/cgi-bin/webscr?cmd=_xclick&business=${encodeURIComponent(email)}&currency_code=ILS&amount=${amount}&item_name=${encodeURIComponent(`עמלת תחנה - הזמנה ${orderId}`)}&return=${encodeURIComponent(window.location.origin + '/#/payment?orderId=' + orderId + '&phone=' + phone + '&status=success')}`;
    };

    const handleCopyPhone = (e: React.MouseEvent) => {
        e.stopPropagation(); // Avoid flipping when clicking copy
        if (paymentData?.paymentPhone) {
            navigator.clipboard.writeText(paymentData.paymentPhone);
            setToast({ message: 'מספר הטלפון הועתק!', type: 'success' });
        }
    };

    // Robust App Opening Logic
    const handleOpenApp = (app: 'bit' | 'paybox') => {
        const userAgent = navigator.userAgent || navigator.vendor || (window as any).opera;
        const isAndroid = /android/i.test(userAgent);
        const isIOS = /iPad|iPhone|iPod/.test(userAgent) && !(window as any).MSStream;

        const config = {
            bit: {
                scheme: 'bit://',
                androidPkg: 'com.bnhp.bit',
                iosId: '1135050012',
                web: 'https://www.bitpay.co.il',
                storeWebAndroid: 'https://play.google.com/store/apps/details?id=com.bnhp.payments.paymentsapp&hl=en',
                storeWebIOS: 'https://apps.apple.com/il/app/bit-%D7%91%D7%99%D7%98/id1182007739'
            },
            paybox: {
                scheme: 'payboxapp://',
                androidPkg: 'com.payboxapp',
                iosId: '925640366',
                web: 'https://www.payboxapp.com/',
                storeWebAndroid: 'https://play.google.com/store/apps/details?id=com.payboxapp',
                storeWebIOS: 'https://apps.apple.com/il/app/paybox-%D7%AA%D7%A9%D7%9C%D7%95%D7%9E%D7%99%D7%9D-%D7%95%D7%94%D7%A2%D7%91%D7%A8%D7%AA-%D7%9B%D7%A1%D7%A3/id895491053'
            }
        }[app];

        if (isAndroid || isIOS) {
            const now = Date.now();
            const storeLink = isAndroid ? config.storeWebAndroid : config.storeWebIOS;

            setTimeout(() => {
                if (Date.now() - now < 2500) {
                    window.location.href = storeLink;
                }
            }, 1000);

            window.location.href = config.scheme;
        } else {
            window.open(config.web, '_blank');
        }
    };

    const handlePaymentMethodSelect = (method: 'bit' | 'paybox' | 'credit') => {
        setSelectedPaymentMethod(method);
    };

    if (status === 'loading') {
        return (
            <div className="driver-state-page" dir="rtl">
                <DriverStatePanel
                    icon={ShieldCheck}
                    title="מכינים את התשלום המאובטח"
                    tone="loading"
                    description={<p>בודקים את פרטי הנסיעה ומכינים אפשרויות תשלום מאובטחות. אם הבדיקה תתעכב, יוצג הסבר ואפשרות לנסות שוב.</p>}
                >
                    <div className="driver-state-progress"><Loader2 size={18} className="animate-spin" /> נא להמתין רגע</div>
                </DriverStatePanel>
            </div>
        );
    }

    if (status === 'expired') {
        return (
            <div className="driver-state-page" dir="rtl">
                <DriverStatePanel
                    icon={XCircle}
                    title="חלון התשלום הסתיים"
                    tone="warning"
                    className="max-w-md"
                    description={<p>הזמן להסדרת העמלה עבר. ההזמנה בוטלה וחזרה למאגר; אפשר לחזור לפורטל ולבחור נסיעה זמינה אחרת.</p>}
                >
                <button
                    onClick={() => closeWindowOrFallback(() => navigate(DRIVER_ROUTES.portal))}
                    className="driver-state-primary-button"
                >
                    חזרה לפורטל הנהג
                </button>
                </DriverStatePanel>
            </div>
        );
    }

    if (status === 'error') {
        return (
            <div className="driver-state-page" dir="rtl">
                <DriverStatePanel
                    icon={AlertTriangle}
                    title="לא הצלחנו לטעון את התשלום"
                    tone="danger"
                    className="max-w-md"
                    description={<p>{errorMessage || 'אירעה שגיאה זמנית. אפשר לחזור לפורטל ולנסות שוב.'}</p>}
                >
                <button
                    onClick={() => {
                        setErrorMessage('');
                        setStatus('loading');
                        setLoadAttempt(attempt => attempt + 1);
                    }}
                    className="driver-state-primary-button"
                >
                    <Loader2 size={18} /> ניסיון נוסף
                </button>
                <button
                    onClick={() => navigate(DRIVER_ROUTES.portal)}
                    className="driver-state-primary-button"
                >
                    <ArrowLeft size={18} /> חזרה לפורטל הנהג
                </button>
                </DriverStatePanel>
            </div>
        );
    }

    if (status === 'waiting_approval') {
        return (
            <div className="driver-state-page" dir="rtl">
                <DriverStatePanel
                    icon={Clock}
                    title="התשלום נשלח לאישור"
                    tone="warning"
                    className="max-w-md"
                    description={<p>דיווח התשלום התקבל. התחנה בודקת אותו, והמסך יתעדכן אוטומטית מיד כשהתשלום יאושר.</p>}
                >
                    <div className="driver-state-callout driver-state-callout-warning">
                        <Loader2 size={18} className="animate-spin" /> בודקים את הסטטוס מול השרת באופן אוטומטי
                    </div>
                    {paymentData?.paymentPhone && (
                        <a
                            href={`https://wa.me/${paymentData.paymentPhone.replace(/\D/g, '')}?text=${encodeURIComponent('היי, שילמתי על הזמנה ' + orderId + ' ומחכה לאישור')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="driver-state-secondary-button driver-whatsapp-link"
                        >
                            שליחת הודעה לסדרן
                        </a>
                    )}
                </DriverStatePanel>
            </div>
        );
    }

    if (status === 'success') {
        return (
            <div className="driver-state-page" dir="rtl">
                <DriverStatePanel
                    icon={CheckCircle}
                    title="התשלום אושר"
                    tone="success"
                    className="max-w-md"
                    description={<p>האישור התקבל. מעבירים אותך למסך סיום הנסיעה.</p>}
                >
                    <div className="driver-state-progress"><Loader2 size={18} className="animate-spin" /> המעבר מתבצע אוטומטית</div>
                </DriverStatePanel>
            </div>
        );
    }

    return (
        <div className="driver-payment-shell min-h-screen bg-[#07111f] py-5 px-3 sm:py-10 sm:px-5 font-sans flex flex-col justify-center text-white" dir="rtl">
             <div className="max-w-3xl mx-auto w-full rounded-[2rem] sm:rounded-[2.5rem] border border-white/10 bg-gradient-to-br from-slate-800 via-slate-900 to-[#0c1b2e] p-5 sm:p-8 shadow-2xl">
                 <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                     <h1 className="text-3xl font-black text-white mb-2">תשלום עמלה</h1>
                     <p className="text-slate-400 font-bold">הזמנה <span className="driver-payment-order-id font-mono bg-slate-800 px-2 py-0.5 rounded-md border border-slate-600">#{orderId}</span></p>
                 </div>

                 {/* Header with order number and circular timer */}
                 <div className="relative h-20 w-20 mx-auto mb-6 rounded-full">
                     <svg className="w-full h-full" viewBox="0 0 36 36">
                         <circle className="stroke-slate-700/20 fill-none stroke-2" cx="18" cy="18" r="15.5" />
                         <circle
                             className={`transition-all duration-200 ease-out ${timeLeft !== null && timeLeft < 60 ? 'stroke-amber-500' : 'stroke-emerald-500'}`}
                             fill="none"
                             strokeWidth="2.5"
                             cx="18"
                             cy="18"
                             r="15.5"
                             strokeDasharray={`${((timeLeft || 0) / 600) * 2 * Math.PI * 15.5} 999`}
                             strokeDashoffset="0"
                             transform="rotate(-90 18 18)"
                         />
                     </svg>
                     <div className="absolute inset-0 flex items-center justify-center">
                         <p className="text-sm font-medium text-white">{Math.floor((timeLeft || 0) / 60)}:{String((timeLeft || 0) % 60).padStart(2, '0')}</p>
                     </div>
                 </div>

                 {/* Amount Display */}
                 <div className="text-center mb-6 rounded-3xl border border-amber-300/20 bg-gradient-to-br from-amber-300 to-orange-500 px-5 py-6 text-slate-950 shadow-xl shadow-amber-950/20">
                     <p className="driver-payment-amount-label text-xs font-black tracking-widest uppercase mb-2">סכום לתשלום</p>
                     <p className="text-5xl font-black text-slate-950">₪{Math.round(paymentData?.commission ?? 0)}</p>
                 </div>

                 {/* Phone Copy Button */}
                 <div className="mb-6">
                     <button
                         type="button"
                         onClick={handleCopyPhone}
                         className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-slate-50 text-slate-900 border border-slate-200 rounded-md hover:bg-slate-100 transition"
                     >
                         <Copy size={20} /> העתק מספר לתשלום
                     </button>
                 </div>

                 {/* Payment Method Cards */}
                  <div className="grid gap-3 mb-6 sm:grid-cols-3">
                     {/* BIT Card */}
                     <label
                         onClick={() => handlePaymentMethodSelect('bit')}
                          className={`relative cursor-pointer group rounded-2xl border p-4 text-right focus-within:ring-2 focus-within:ring-amber-300 ${selectedPaymentMethod === 'bit' ? 'border-amber-300 bg-amber-300/10 ring-2 ring-amber-300/30' : 'border-white/10 bg-white/[0.04] hover:border-white/25 hover:bg-white/[0.08]'} transition-all duration-200`}
                     >
                         <input type="radio" name="paymentMethod" value="bit" checked={selectedPaymentMethod === 'bit'} onChange={() => setSelectedPaymentMethod('bit')} className="absolute inset-0 w-0 h-0 pointer-events-none" aria-label="BIT" />
                         <div className="flex flex-col items-center gap-3">
                             <div className="w-12 h-12 bg-amber-50 rounded-full flex items-center justify-center">
                                 <Smartphone size={24} className="text-amber-500" />
                             </div>
                             <div className="text-center">
                                  <p className="font-black text-white">BIT</p>
                                 <p className="text-sm text-slate-500">תשלום מהיר בטלפון</p>
                             </div>
                         </div>
                     </label>

                     {/* PayBox Card */}
                     <label
                         onClick={() => handlePaymentMethodSelect('paybox')}
                          className={`relative cursor-pointer group rounded-2xl border p-4 text-right focus-within:ring-2 focus-within:ring-amber-300 ${selectedPaymentMethod === 'paybox' ? 'border-amber-300 bg-amber-300/10 ring-2 ring-amber-300/30' : 'border-white/10 bg-white/[0.04] hover:border-white/25 hover:bg-white/[0.08]'} transition-all duration-200`}
                     >
                         <input type="radio" name="paymentMethod" value="paybox" checked={selectedPaymentMethod === 'paybox'} onChange={() => setSelectedPaymentMethod('paybox')} className="absolute inset-0 w-0 h-0 pointer-events-none" aria-label="PayBox" />
                         <div className="flex flex-col items-center gap-3">
                             <div className="w-12 h-12 bg-amber-50 rounded-full flex items-center justify-center">
                                 <CreditCard size={24} className="text-amber-500" />
                             </div>
                             <div className="text-center">
                                  <p className="font-black text-white">PayBox</p>
                                 <p className="text-sm text-slate-500">תשלום דרך כרטיס או ארנק דיגיטלי</p>
                             </div>
                         </div>
                     </label>

                     {/* Credit Card Card */}
                     <label
                         onClick={() => handlePaymentMethodSelect('credit')}
                          className={`relative cursor-pointer group rounded-2xl border p-4 text-right focus-within:ring-2 focus-within:ring-amber-300 ${selectedPaymentMethod === 'credit' ? 'border-amber-300 bg-amber-300/10 ring-2 ring-amber-300/30' : 'border-white/10 bg-white/[0.04] hover:border-white/25 hover:bg-white/[0.08]'} transition-all duration-200`}
                     >
                         <input type="radio" name="paymentMethod" value="credit" checked={selectedPaymentMethod === 'credit'} onChange={() => setSelectedPaymentMethod('credit')} className="absolute inset-0 w-0 h-0 pointer-events-none" aria-label="Credit Card" />
                         <div className="flex flex-col items-center gap-3">
                             <div className="w-12 h-12 bg-amber-50 rounded-full flex items-center justify-center">
                                 <ExternalLink size={24} className="text-amber-500" />
                             </div>
                             <div className="text-center">
                                 <p className="font-black text-white">אשראי</p>
                                 <p className="text-sm text-slate-500">תשלום באשראי בינלאומי</p>
                             </div>
                         </div>
                     </label>
                 </div>

                  {selectedPaymentMethod && (
                      <div className="mb-5 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                              <p className="text-sm font-bold text-slate-700">
                                  {selectedPaymentMethod === 'credit'
                                      ? 'לאחר ביצוע התשלום אפשר לדווח כאן.'
                                      : `לאחר התשלום ב־${selectedPaymentMethod === 'bit' ? 'BIT' : 'PayBox'}, חזור לכאן לדיווח.`}
                              </p>
                              {selectedPaymentMethod !== 'credit' && (
                                  <button type="button" onClick={() => handleOpenApp(selectedPaymentMethod)} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-black text-slate-900 transition hover:bg-amber-100">
                                      <ExternalLink size={16} /> פתח {selectedPaymentMethod === 'bit' ? 'BIT' : 'PayBox'}
                                  </button>
                              )}
                          </div>
                      </div>
                  )}

                  {/* Action Button */}
                 <button
                      type="button"
                      disabled={!selectedPaymentMethod || isSubmittingPayment}
                     onClick={async () => {
                         setIsSubmittingPayment(true);
                         setStatus('submitting');
                         try {
                             const res = await driverApi.markPaymentCompleted(orderId!, activePhone);
                             if (res.ok) {
                                 navigate(`/ride/${orderId}?phone=${activePhone}&paymentReported=true`);
                             } else {
                                 setIsSubmittingPayment(false);
                                 setStatus('error');
                                 setErrorMessage(res.error || 'הנסיעה בוטלה מהחשבון שלך.');
                             }
                         } catch (e) {
                             setIsSubmittingPayment(false);
                             setStatus('error');
                             setErrorMessage('שגיאת תקשורת במערכת.');
                         }
                     }}
                      className="w-full min-h-14 py-3 bg-amber-300 text-slate-950 rounded-2xl font-black hover:bg-amber-200 transition disabled:cursor-not-allowed disabled:opacity-40"
                 >
                     {isSubmittingPayment ? <><Loader2 size={18} className="inline animate-spin ml-2" /> מעדכנים את התחנה...</> : 'דיווחתי על התשלום'}
                 </button>

                 {/* PayPal Link (optional) */}
                 {paymentData?.paypalEmail && (
                     <a
                         href={getPaypalLink()}
                         target="_blank"
                         rel="noopener noreferrer"
                         className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 py-2.5 bg-blue-50 text-blue-700 rounded-xl font-medium hover:bg-blue-600 hover:text-white transition"
                     >
                         <CreditCard size={20} /> שלם באשראי או ב-PayPal
                     </a>
                 )}
             </div>

            {/* Toast Notification */}
            {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
        </div>
    );
};
