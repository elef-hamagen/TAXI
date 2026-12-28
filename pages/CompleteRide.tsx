
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { driverApi, getSystemSettings } from '../services/driverApi';
import { DRIVER_ROUTES } from '../config/routes';
import { Check, CheckCircle, Loader2, XCircle, Clock, MapPin, DollarSign, Smartphone, CreditCard, ExternalLink, ShieldCheck, Info, Sparkles, Copy, Navigation, Phone, Mic, MicOff, Volume2 } from 'lucide-react';
import { Toast } from '../components/Toast';
import { DriverMap } from '../components/DriverMap';
import { DriverStatePanel } from '../components/DriverStatePanel';
import { FinanceSummary } from '../components/complete-ride/FinanceSummary';
import { PaymentMethodSelector } from '../components/complete-ride/PaymentMethodSelector';
import { BitInstructions } from '../components/complete-ride/BitInstructions';
import { InvoiceCard } from '../components/complete-ride/InvoiceCard';
import { closeWindowOrFallback } from '../utils/closeWindow';
import { getStatusConfig } from '../utils/statusConfig';

interface SpeechRecognitionResultLike {
    0: { transcript: string };
}

interface SpeechRecognitionEventLike {
    results: ArrayLike<SpeechRecognitionResultLike>;
}

interface BrowserSpeechRecognition {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    onstart: (() => void) | null;
    onresult: ((event: SpeechRecognitionEventLike) => void) | null;
    onerror: ((event: { error: string }) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;
type SpeechRecognitionWindow = Window & {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

const isApprovalConfirmed = (value: unknown) =>
    value === true || ['true', '1', 'yes', 'approved'].includes(String(value ?? '').trim().toLowerCase());

const speakHebrew = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return false;
    try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'he-IL';
        window.speechSynthesis.speak(utterance);
        return true;
    } catch (error) {
        console.warn('[CompleteRide] Hebrew speech synthesis failed:', error);
        return false;
    }
};

const getGreeting = () => {
    const hour = new Date().getHours();
    const day = new Date().getDay(); // 0 = Sunday, 5 = Friday, 6 = Saturday

    if (day === 5 && hour >= 16) return 'שבת שלום ומבורכת!';
    if (day === 6 && hour <= 20) return 'שבת שלום!';
    if (day === 6 && hour > 20) return 'שבוע טוב ומבורך!';

    if (hour >= 5 && hour < 12) return 'בוקר אור ויום מוצלח!';
    if (hour >= 12 && hour < 17) return 'צהריים טובים והמשך יום פורה!';
    if (hour >= 17 && hour < 21) return 'ערב טוב וסע בזהירות!';
    return 'לילה טוב ומשמרת בטוחה!';
};

const getCompletionFinance = (data: any) => {
    const fullPrice = Number(data?.fullPrice ?? data?.price ?? 0);
    const reportedCommission = Number(data?.commission ?? 0);
    const paymentExemption = String(data?.paymentExemption ?? data?.payment_exemption ?? '').trim().toUpperCase();
    const paymentBypassed = isApprovalConfirmed(data?.paymentBypassed ?? data?.payment_bypassed) ||
        ['GLOBAL_PAUSE', 'FREE_RIDE'].includes(paymentExemption);
    const reportedCommissionPaid = data?.commissionPaid ?? data?.commission_paid;
    const commissionPaid = !paymentBypassed && (
        reportedCommissionPaid !== undefined
            ? isApprovalConfirmed(reportedCommissionPaid)
            : isApprovalConfirmed(data?.paymentCompleted ?? data?.payment_completed) && reportedCommission > 0
    );
    const commission = paymentBypassed ? 0 : reportedCommission;

    return {
        fullPrice,
        commission,
        commissionPaid,
        paymentBypassed,
        driverProfit: commissionPaid ? fullPrice - commission : fullPrice,
        totalRides: Number(data?.totalRides ?? data?.total_rides ?? 0),
        totalRevenue: Number(data?.totalRevenue ?? data?.total_revenue ?? data?.totalEarnings ?? 0),
        totalCommission: Number(data?.totalCommission ?? data?.total_commission ?? 0),
        grossRevenue: Number(data?.grossRevenue ?? data?.gross_revenue ?? 0),
    };
};

const normalizeRideStatus = (status: unknown) => {
    const normalized = String(status || '').trim().toLowerCase();
    if (normalized === 'confirmed') return 'assigned';
    if (['on_route', 'driver_en_route', 'passenger_picked_up'].includes(normalized)) return 'in_progress';
    return normalized;
};

export const CompleteRide: React.FC = () => {
    const [searchParams] = useSearchParams();
    const { orderId: routeOrderId } = useParams<{ orderId: string }>();
    const navigate = useNavigate();
    const orderId = searchParams.get('orderId') || routeOrderId;
    // FE-16: Sanitize phone from URL — normalize and fall back to stored driver phone
    const rawPhone = searchParams.get('phone') || localStorage.getItem('driver_phone') || '';
    const phone = rawPhone ? rawPhone.replace(/[^0-9+]/g, '').slice(0, 15) : '';

    const [status, setStatus] = useState<'confirming' | 'submitting' | 'success' | 'payment_required' | 'error' | 'waiting_approval'>('confirming');
    const [submittingFrom, setSubmittingFrom] = useState<'confirming' | 'payment_required'>('confirming');
    const [errorMessage, setErrorMessage] = useState('');
    const [financeData, setFinanceData] = useState<any>(null);
    const [completionData, setCompletionData] = useState<any>(null);
    const [rideDetails, setRideDetails] = useState<any>(null);
    const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
    const [paymentMethod, setPaymentMethod] = useState<'bit' | 'paybox' | 'paypal' | null>(null);
    const [systemSettings, setSystemSettings] = useState<any>(null);

    const [orderStatus, setOrderStatus] = useState<string>('');
    const [isLoadingStatus, setIsLoadingStatus] = useState(true);
    const [statusLoadAttempt, setStatusLoadAttempt] = useState(0);
    const [statusLoadError, setStatusLoadError] = useState(false);
    const [voiceEnabled, setVoiceEnabled] = useState(false);
    const [isVoiceListening, setIsVoiceListening] = useState(false);
    const [voiceMessage, setVoiceMessage] = useState('');
    const isSubmitting = status === 'submitting';
    const statusRef = useRef(status);
    const orderStatusRef = useRef(orderStatus);
    const voiceEnabledRef = useRef(false);
    const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
    const voiceRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const voiceCommandHandlerRef = useRef<(transcript: string) => void>(() => undefined);
    const voiceActionPendingRef = useRef(false);
    const autoSpokenOrderIdRef = useRef<string | null>(null);
    const speechRecognitionConstructor = typeof window === 'undefined'
        ? undefined
        : (window as SpeechRecognitionWindow).SpeechRecognition || (window as SpeechRecognitionWindow).webkitSpeechRecognition;
    const paymentApproved = isApprovalConfirmed(rideDetails?.paymentApproved ?? rideDetails?.payment_approved);
    const managerApproved = isApprovalConfirmed(rideDetails?.managerApproved ?? rideDetails?.manager_approved);
    const canRevealDestination = paymentApproved && managerApproved;
    const destinationAddress = rideDetails?.destinationExactAddress || rideDetails?.destinationAddress || rideDetails?.destination_address || '';

    // Helper functions for status pill
    const getStatusPillClass = (status: string) => {
        switch (status.toLowerCase()) {
            case 'assigned':
            case 'confirmed':
                return 'driver-status-pill driver-status-assigned';
            case 'arrived':
                return 'driver-status-pill driver-status-arrived';
            case 'in_progress':
            case 'driver_en_route':
            case 'passenger_picked_up':
                return 'driver-status-pill driver-status-progress';
            case 'completed':
                return 'driver-status-pill driver-status-completed';
            case 'cancelled':
                return 'driver-status-pill driver-status-cancelled';
            case 'waiting_approval':
            case 'pending':
            case 'broadcasted':
                return 'driver-status-pill driver-status-pending';
            default:
                return 'driver-status-pill driver-status-default';
        }
    };

    const getStatusLabel = (status: string) => {
        return getStatusConfig(status).label;
    };

    // Helper functions for action bar
    const getPrimaryActionHandler = () => {
        switch (orderStatus.toLowerCase()) {
            case 'assigned':
                return () => navigate(`/payment?orderId=${encodeURIComponent(orderId || '')}&phone=${encodeURIComponent(phone || '')}`);
            case 'paid':
                return handleArrived;
            case 'arrived':
                return handleStartRide;
            case 'in_progress':
                return handleComplete;
            default:
                return () => {}; // No action
        }
    };

    const getPrimaryActionLabel = () => {
        switch (orderStatus.toLowerCase()) {
            case 'assigned':
                return 'מעבר לתשלום';
            case 'paid':
                return 'הגעתי לאיסוף';
            case 'arrived':
                return 'התחל נסיעה';
            case 'in_progress':
                return 'סיימתי נסיעה';
            default:
                return 'פעולה';
        }
    };

    const getSecondaryAction = () => {
        // Show secondary button (back/cancel) for all statuses except maybe when no action?
        return ['assigned', 'paid', 'arrived', 'in_progress'].includes(orderStatus.toLowerCase());
    };

    const getSecondaryActionHandler = () => {
        return () => navigate(DRIVER_ROUTES.portal);
    };

    const getSecondaryActionLabel = () => {
        return 'חזרה לפורטל';
    };

    const speakDestination = () => {
        const didSpeak = speakHebrew(canRevealDestination && destinationAddress
            ? destinationAddress
            : 'הכתובת חסומה, יש להמתין לאישור תשלום ומנהל');
        if (!didSpeak) setVoiceMessage('הדפדפן אינו תומך בהקראה קולית או ששירות ההקראה אינו זמין.');
    };

    const handleVoiceCommand = (transcript: string) => {
        const command = transcript.replace(/[.,!?؟]/g, '').trim().toLowerCase();
        if (['תקריא', 'תקריא כתובת'].includes(command)) {
            speakDestination();
            return;
        }
        if (['הגעתי', 'הגעתי ליעד'].includes(command)) {
            if (!voiceActionPendingRef.current && orderStatusRef.current === 'paid' && statusRef.current === 'confirming') {
                voiceActionPendingRef.current = true;
                void handleArrived();
            }
            return;
        }
        if (['התחלתי', 'התחל נסיעה'].includes(command)) {
            if (!voiceActionPendingRef.current && orderStatusRef.current === 'arrived' && statusRef.current === 'confirming') {
                voiceActionPendingRef.current = true;
                void handleStartRide();
            }
            return;
        }
        if (['סיימתי', 'סיימתי נסיעה'].includes(command)) {
            if (!voiceActionPendingRef.current && orderStatusRef.current === 'in_progress' && statusRef.current === 'confirming') {
                voiceActionPendingRef.current = true;
                void handleComplete();
            }
            return;
        }
        if (
            !voiceActionPendingRef.current
            && ['שילמתי', 'בוצע תשלום'].includes(command)
            && statusRef.current === 'payment_required'
        ) {
            voiceActionPendingRef.current = true;
            void handlePaymentReport();
        }
    };
    voiceCommandHandlerRef.current = handleVoiceCommand;

    const stopVoiceRecognition = () => {
        voiceEnabledRef.current = false;
        setVoiceEnabled(false);
        setIsVoiceListening(false);
        setVoiceMessage('');
        if (voiceRestartTimerRef.current) clearTimeout(voiceRestartTimerRef.current);
        voiceRestartTimerRef.current = null;
        const recognition = recognitionRef.current;
        recognitionRef.current = null;
        if (recognition) {
            try {
                recognition.stop();
            } catch (error) {
                console.warn('[CompleteRide] Could not stop speech recognition:', error);
            }
        }
    };

    const startVoiceRecognition = () => {
        if (!speechRecognitionConstructor) {
            setVoiceMessage('הדפדפן אינו תומך בזיהוי דיבור. מומלץ לפתוח את הקישור בגרסה עדכנית של Chrome או Edge.');
            return;
        }

        const recognition = new speechRecognitionConstructor();
        recognition.lang = 'he-IL';
        recognition.continuous = true;
        recognition.interimResults = false;
        recognition.onstart = () => {
            setIsVoiceListening(true);
            setVoiceMessage('');
        };
        recognition.onresult = event => {
            const lastResult = event.results[event.results.length - 1];
            if (lastResult?.[0]?.transcript) {
                voiceCommandHandlerRef.current(lastResult[0].transcript.trim().toLowerCase());
            }
        };
        recognition.onerror = event => {
            setIsVoiceListening(false);
            if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
                voiceEnabledRef.current = false;
                setVoiceEnabled(false);
                setVoiceMessage('הגישה למיקרופון נדחתה. לשינוי ההרשאה, לחצו על סמל המנעול בשורת הכתובת ואפשרו שימוש במיקרופון.');
            } else if (event.error === 'audio-capture') {
                voiceEnabledRef.current = false;
                setVoiceEnabled(false);
                setVoiceMessage('לא נמצא מיקרופון זמין. בדקו את חיבור המיקרופון והרשאות הדפדפן.');
            } else {
                setVoiceMessage('זיהוי הדיבור נתקל בשגיאה. המערכת תנסה להתחבר מחדש.');
            }
        };
        recognition.onend = () => {
            setIsVoiceListening(false);
            if (!voiceEnabledRef.current || recognitionRef.current !== recognition) return;
            voiceRestartTimerRef.current = setTimeout(() => {
                if (!voiceEnabledRef.current || recognitionRef.current !== recognition) return;
                try {
                    recognition.start();
                } catch (error) {
                    voiceEnabledRef.current = false;
                    recognitionRef.current = null;
                    setVoiceEnabled(false);
                    setVoiceMessage('לא ניתן להפעיל מחדש את המיקרופון. לחצו על הפעלת מצב קולי ונסו שוב.');
                    console.warn('[CompleteRide] Speech recognition restart failed:', error);
                }
            }, 500);
        };

        recognitionRef.current = recognition;
        voiceEnabledRef.current = true;
        setVoiceEnabled(true);
        setVoiceMessage('');
        try {
            recognition.start();
        } catch (error) {
            voiceEnabledRef.current = false;
            recognitionRef.current = null;
            setVoiceEnabled(false);
            setVoiceMessage('לא ניתן להפעיל את המיקרופון. בדקו את הרשאות הדפדפן ונסו שוב.');
            console.warn('[CompleteRide] Speech recognition start failed:', error);
        }
    };

    const formatAddress = (addr: string | undefined) => addr || 'כתובת לא זמינה';
    const toCoordinate = (value: unknown): number | string | undefined => {
        if (value === null || value === undefined || value === '') return undefined;
        return typeof value === 'number' || typeof value === 'string' ? value : undefined;
    };

    useEffect(() => {
        statusRef.current = status;
    }, [status]);

    useEffect(() => {
        orderStatusRef.current = orderStatus;
    }, [orderStatus]);

    useEffect(() => {
        if (status !== 'submitting') voiceActionPendingRef.current = false;
    }, [status]);

    useEffect(() => () => {
        voiceEnabledRef.current = false;
        if (voiceRestartTimerRef.current) clearTimeout(voiceRestartTimerRef.current);
        try {
            recognitionRef.current?.stop();
        } catch (error) {
            console.warn('[CompleteRide] Could not stop speech recognition on unmount:', error);
        }
        recognitionRef.current = null;
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    }, []);

    useEffect(() => {
        if (!canRevealDestination || !destinationAddress || !orderId || autoSpokenOrderIdRef.current === orderId) return;
        autoSpokenOrderIdRef.current = orderId;
        if (!speakHebrew(destinationAddress)) {
            setVoiceMessage('הדפדפן אינו תומך בהקראה קולית או ששירות ההקראה אינו זמין.');
        }
    }, [canRevealDestination, destinationAddress, orderId]);

    useEffect(() => {
        if (
            status !== 'confirming'
            || !orderId
            || !phone
            || !['assigned', 'paid', 'arrived', 'in_progress'].includes(orderStatus)
            || canRevealDestination
        ) return;

        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const pollApprovals = async () => {
            try {
                const response = await driverApi.getOrderDetails(orderId, phone);
                if (!stopped && response.ok && response.data) {
                    setRideDetails(response.data);
                    const latestStatus = normalizeRideStatus(response.data.status);
                    if (latestStatus) setOrderStatus(latestStatus);
                }
            } catch (error) {
                console.warn('[CompleteRide] Approval status check failed; realtime updates remain active:', error);
            }
            if (!stopped) timer = setTimeout(pollApprovals, 10000);
        };

        timer = setTimeout(pollApprovals, 10000);
        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
        };
    }, [status, orderId, phone, orderStatus, canRevealDestination]);

    useEffect(() => {
        const hasSession = !!(localStorage.getItem('taxi_driver_token') || localStorage.getItem('taxi_auth_token'));
        if (orderId && !hasSession) {
            navigate(DRIVER_ROUTES.login, {
                replace: true,
                state: { from: { pathname: `/ride/${orderId}`, search: `?phone=${encodeURIComponent(phone || '')}` } }
            });
            return;
        }
        if (!orderId || !phone) {
            setStatus('error');
            setErrorMessage('פרטי נסיעה חסרים. אנא ודא שהגעת מהקישור שקיבלת בוואטסאפ.');
            return;
        }

        let isMounted = true;
        setIsLoadingStatus(true);
        setStatusLoadError(false);

        // Fetch Order Status on Mount
        const fetchStatus = async () => {
            try {
                // Fetch Settings parallel with Status
                getSystemSettings().then(res => {
                    if (isMounted && res.ok && res.data) setSystemSettings(res.data);
                }).catch(e => {
                    console.warn('[CompleteRide] Failed to fetch system settings:', e);
                });

                const res = await driverApi.getOrderDetails(orderId, phone);
                if (!isMounted) return;
                if (res.ok && res.data) {
                    setRideDetails(res.data);
                    const currentRideStatus = normalizeRideStatus(res.data.status);
                    setOrderStatus(currentRideStatus);
                    if (currentRideStatus === 'waiting_approval') setStatus('waiting_approval');

                    // Logic: If completed -> show finance. If on_route/confirmed -> show actions.
                    if (currentRideStatus === 'completed') {
                        setCompletionData(res.data);
                        setFinanceData(getCompletionFinance(res.data));
                        setStatus('success');
                    }
                } else {
                    setStatusLoadError(true);
                    setErrorMessage(res.error || 'לא הצלחנו לטעון את פרטי הנסיעה. אפשר לנסות שוב.');
                    setStatus('error');
                }
            } catch (e) {
                if (isMounted) {
                    setStatusLoadError(true);
                    setErrorMessage('השרת מתעכב בתגובה. בדוק את החיבור ונסה לטעון את פרטי הנסיעה שוב.');
                    setStatus('error');
                }
            } finally {
                if (isMounted) setIsLoadingStatus(false);
            }
        };
        void fetchStatus();
        return () => { isMounted = false; };
    }, [orderId, phone, navigate, statusLoadAttempt]);

    const handleStartRide = async () => {
        if (!orderId || !phone) return;
        setSubmittingFrom('confirming');
        setStatus('submitting');
        try {
            const res = await driverApi.updateOrder({
                orderId,
                phone,
                updates: { status: 'in_progress' }
            });
            if (res.ok) {
                setOrderStatus('in_progress');
                setStatus('confirming'); // Go back to main screen but now status is on_route
                void refreshRideDetails();
            } else {
                setErrorMessage(res.error || 'שגיאה בעדכון סטטוס יציאה');
                setStatus('error');
            }
        } catch (e) {
            setErrorMessage('שגיאת תקשורת');
            setStatus('error');
        }
    };

    const handleArrived = async () => {
        if (!orderId || !phone) return;
        setSubmittingFrom('confirming');
        setStatus('submitting');
        try {
            const res = await driverApi.updateOrder({ orderId, phone, updates: { status: 'arrived' } });
            if (res.ok) {
                setOrderStatus('arrived');
                setStatus('confirming');
                void refreshRideDetails();
            } else {
                setErrorMessage(res.error || 'עדכון הגעה נכשל');
                setStatus('error');
            }
        } catch {
            setErrorMessage('שגיאת תקשורת בעדכון ההגעה');
            setStatus('error');
        }
    };

    const refreshRideDetails = async () => {
        if (!orderId || !phone) return;
        try {
            const latest = await driverApi.getOrderDetails(orderId, phone);
            if (latest.ok && latest.data) {
                setRideDetails(latest.data);
                setOrderStatus(normalizeRideStatus(latest.data.status));
            }
        } catch (error) {
            console.warn('[CompleteRide] Updated status, but detail refresh failed:', error);
        }
    };

    const handleComplete = async () => {
        if (!orderId || !phone) return;

        setSubmittingFrom('confirming');
        setStatus('submitting');
        const recoverCompletedRide = async () => {
            for (let attempt = 0; attempt < 2; attempt += 1) {
                if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 800 * attempt));
                const latest = await driverApi.getOrderDetails(orderId, phone);
                if (latest.ok && String(latest.data?.status || '').toLowerCase() === 'completed') {
                    setCompletionData(latest.data);
                    setFinanceData(getCompletionFinance(latest.data));
                    setStatus('success');
                    return true;
                }
            }
            return false;
        };
        try {
            const res = await driverApi.completeRide(orderId, phone);

            if (res.ok) {
                setCompletionData(res.data || null);
                setFinanceData(getCompletionFinance(res.data));
                setStatus('success');
            } else {
                // GAS may commit the ride before its redirected response fails.
                if (await recoverCompletedRide()) return;
                if (res.error?.includes('ממתין')) {
                    setStatus('confirming');
                    setErrorMessage('התשלום שלך נקלט וממתין לאישור. אנא נסה שוב בעוד דקה.');
                } else if (res.error?.includes('תשלום') || res.error?.includes('commission')) {
                    setStatus('payment_required');
                    if (res.data) setFinanceData(res.data);
                } else {
                    setErrorMessage(res.error || 'אירעה שגיאה. נסה שנית.');
                    setStatus('error');
                }
            }
        } catch (e) {
            try {
                if (await recoverCompletedRide()) return;
            } catch (recoveryError) {
                console.warn('[CompleteRide] Could not confirm completion after response failure:', recoveryError);
            }
            setErrorMessage('שגיאת תקשורת: ' + (e as Error).message);
            setStatus('error');
        }
    };

    // REALTIME: Listen for Order Updates (replaces polling)
    useEffect(() => {
        if (!orderId) return;

        let unsubscribe: (() => void) | undefined;
        let isMounted = true;

        const startRealtimeListener = async () => {
            try {
                const { initializeFirebaseSession } = await import('../services/firebaseSession');
                const firebaseReady = await initializeFirebaseSession(localStorage.getItem('taxi_driver_token') || undefined);
                if (!isMounted || !firebaseReady) return;

                const { listenToOrder } = await import('../services/firebase');
                if (!isMounted) return;

                unsubscribe = listenToOrder(orderId, (updatedOrder) => {
                if (!updatedOrder) return;
                setRideDetails((previous: any) => previous ? { ...previous, ...updatedOrder } : updatedOrder);

                // Sync Status
                if (updatedOrder.status) {
                    setOrderStatus(normalizeRideStatus(updatedOrder.status));
                }

                // Auto-advance if payment completed
                if (statusRef.current === 'waiting_approval') {
                    // Check if status changed to 'paid' or 'completed'
                    if (normalizeRideStatus(updatedOrder.status) === 'completed') {
                        setStatus('success');
                        setCompletionData(updatedOrder);
                        setFinanceData(getCompletionFinance(updatedOrder));
                    } else if (updatedOrder.paymentCompleted || normalizeRideStatus(updatedOrder.status) === 'paid') {
                        setOrderStatus('paid');
                        setStatus('confirming');
                        if (phone) {
                            void driverApi.getOrderDetails(orderId, phone).then(details => {
                                if (details.ok && details.data) setRideDetails(details.data);
                            });
                        }
                    }
                }
                });
            } catch (error) {
                console.warn('[CompleteRide] Realtime listener unavailable; GAS status polling remains active while awaiting payment.', error);
            }
        };
        void startRealtimeListener();

        return () => {
            isMounted = false;
            if (unsubscribe) unsubscribe();
        };
    }, [orderId]);

    // Sheets/GAS is the source of truth for payment approval. Keep polling it
    // while awaiting approval so a failed or delayed Firebase projection cannot
    // strand the driver on this screen.
    useEffect(() => {
        if (status !== 'waiting_approval' || !orderId || !phone) return;

        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = setTimeout(() => {
            if (!stopped) {
                setErrorMessage('דיווח התשלום התקבל, אך אישור התחנה מתעכב. אפשר לבדוק שוב בלי לדווח מחדש.');
                setStatusLoadError(true);
                setStatus('error');
            }
        }, 120000);
        const checkCanonicalStatus = async () => {
            try {
                const response = await driverApi.getOrderDetails(orderId, phone);
                if (!stopped && response.ok && response.data) {
                    const latest = response.data;
                    setRideDetails(latest);
                    const latestStatus = normalizeRideStatus(latest.status);
                    if (latestStatus === 'completed') {
                        setCompletionData(latest);
                        setFinanceData({
                            ...getCompletionFinance(latest),
                            totalRides: latest.totalRides ?? completionData?.totalRides,
                            totalRevenue: latest.totalRevenue ?? completionData?.totalRevenue
                        });
                        setStatus('success');
                        return;
                    }
                    if (latest.paymentCompleted === true || latestStatus === 'paid') {
                        setOrderStatus('paid');
                        setStatus('confirming');
                        return;
                    }
                }
            } catch (error) {
                console.warn('[CompleteRide] GAS payment status check failed; retrying:', error);
            }

            if (!stopped) timer = setTimeout(checkCanonicalStatus, 7000);
        };

        timer = setTimeout(checkCanonicalStatus, 3000);
        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
            clearTimeout(timeout);
        };
    }, [status, orderId, phone]);

    const handleCopyPhone = () => {
        if (financeData?.paymentPhone) {
            navigator.clipboard.writeText(financeData.paymentPhone);
            setToast({ message: 'מספר הטלפון הועתק! מומלץ להוסיף לאנשי הקשר לפני שליחת התשלום.', type: 'success' });
        }
    };

    const getWazeLink = () => {
        const destination = orderStatus === 'in_progress';
        const lat = destination
            ? (rideDetails?.destinationLat ?? rideDetails?.destination_lat)
            : (rideDetails?.pickupLat ?? rideDetails?.pickup_lat);
        const lng = destination
            ? (rideDetails?.destinationLng ?? rideDetails?.destination_lng)
            : (rideDetails?.pickupLng ?? rideDetails?.pickup_lng);
        const address = destination
            ? (rideDetails?.destinationExactAddress || rideDetails?.destinationAddress || rideDetails?.destination_address)
            : (rideDetails?.pickupExactAddress || rideDetails?.pickupAddress || rideDetails?.pickup_address);
        if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && Number(lat) !== 0 && Number(lng) !== 0) {
            return `https://waze.com/ul?ll=${encodeURIComponent(`${lat},${lng}`)}&navigate=yes`;
        }
        return address ? `https://waze.com/ul?q=${encodeURIComponent(address)}&navigate=yes` : '';
    };

    const getPaypalLink = () => {
        if (!financeData) return '#';
        const amount = Math.round(financeData.commission);
        const email = financeData.paypalEmail;
        return `https://www.paypal.com/cgi-bin/webscr?cmd=_xclick&business=${encodeURIComponent(email)}&currency_code=ILS&amount=${amount}&item_name=Ride_Commission_${orderId}`;
    };

    const handlePaymentReport = async () => {
        setSubmittingFrom('payment_required');
        setStatus('submitting');
        try {
            const resolvedOrderId = orderId || '';
            const resolvedPhone = phone || '';
            if (!resolvedOrderId || !resolvedPhone) {
                setErrorMessage('פרטי נסיעה חסרים');
                setStatus('error');
                return;
            }
            const res = await driverApi.markPaymentCompleted(resolvedOrderId, resolvedPhone);

            if (res.ok) {
                setStatus('waiting_approval');
                setErrorMessage('');
            } else {
                if (res.error?.includes('ממתין') || res.error?.includes('waiting')) {
                    setStatus('waiting_approval');
                } else {
                    setErrorMessage(res.error || 'שגיאה בדיווח תשלום');
                    setStatus('error');
                }
            }
        } catch (e) {
            setErrorMessage('שגיאת תקשורת');
            setStatus('error');
        }
    };



    if (isLoadingStatus) {
        return (
            <div className="driver-state-page" dir="rtl">
                <DriverStatePanel
                    icon={Loader2}
                    title={isLoadingStatus ? 'טוענים את פרטי הנסיעה' : 'מעדכנים את סטטוס הנסיעה'}
                    tone="loading"
                    description={<p>המערכת מסנכרנת את העדכון מול התחנה. המסך יתעדכן מיד עם קבלת תשובה.</p>}
                />
            </div>
        );
    }

    return (
        <div className="driver-complete-shell min-h-screen bg-surface flex items-center justify-center p-4 font-sans" dir="rtl">
            <div className="driver-complete-card dashboard-panel p-4 sm:p-8 rounded-[2.5rem] w-full max-w-3xl shadow-2xl relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-amber-400 via-orange-500 to-red-500"></div>
                <section className="driver-voice-control" aria-label="מצב קולי">
                    <button
                        type="button"
                        onClick={voiceEnabled ? stopVoiceRecognition : startVoiceRecognition}
                        disabled={!voiceEnabled && !speechRecognitionConstructor}
                        aria-pressed={voiceEnabled}
                        className={`driver-voice-toggle ${isVoiceListening ? 'is-listening' : ''}`}
                    >
                        {isVoiceListening ? <Mic size={20} aria-hidden="true" /> : <MicOff size={20} aria-hidden="true" />}
                        {voiceEnabled ? 'כבה מצב קולי' : 'הפעל מצב קולי'}
                    </button>
                    <span className={`driver-voice-status ${isVoiceListening ? 'is-listening' : ''}`} role="status" aria-live="polite">
                        {isVoiceListening ? 'המיקרופון פעיל ומאזין' : voiceEnabled ? 'מתחברים למיקרופון...' : 'המיקרופון אינו פעיל'}
                    </span>
                    {voiceMessage && <p className="driver-voice-message" role="alert">{voiceMessage}</p>}
                    {!speechRecognitionConstructor && (
                        <p className="driver-voice-message" role="status">הדפדפן אינו תומך בזיהוי דיבור. מומלץ לפתוח את הקישור בגרסה עדכנית של Chrome או Edge.</p>
                    )}
                </section>

                 {(status === 'confirming' || (status === 'submitting' && submittingFrom === 'confirming')) && (
                     <div className="space-y-6">
                         {isSubmitting && (
                             <div className="driver-state-callout driver-state-callout-info" role="status" aria-live="polite">
                                 <Loader2 size={18} className="animate-spin" /> מעדכנים את סטטוס הנסיעה...
                             </div>
                         )}
                         {/* Unified Ride Card */}
                         <div className="driver-ride-details-card bg-slate-50 rounded-2xl border border-slate-200 p-4">
                             {/* Order Number Badge (top-right) */}
                             <div className="flex justify-between items-start">
                                 <div>
                                     {/* Status Pill */}
                                     <div className="flex items-center gap-2">
                                         <div className={getStatusPillClass(orderStatus)} role="status">
                                             <span>{getStatusLabel(orderStatus)}</span>
                                         </div>
                                     </div>
                                 </div>
                                 <div className="driver-ride-order-id">הזמנה <bdi dir="ltr">#{orderId}</bdi></div>
                             </div>
                             {/* Map Thumbnail */}
                             {rideDetails && canRevealDestination ? (
                                 <div className="driver-ride-map mt-4 rounded-xl overflow-hidden">
                                     <DriverMap
                                         apiKey={rideDetails.google_maps_api_key || import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''}
                                         pickupLat={toCoordinate(rideDetails.pickupLat ?? rideDetails.pickup_lat)}
                                         pickupLng={toCoordinate(rideDetails.pickupLng ?? rideDetails.pickup_lng)}
                                         destLat={toCoordinate(rideDetails.destinationLat ?? rideDetails.destination_lat ?? rideDetails.destLat)}
                                         destLng={toCoordinate(rideDetails.destinationLng ?? rideDetails.destination_lng ?? rideDetails.destLng)}
                                         showUserLocation={false}
                                         className="h-full w-full"
                                     />
                                 </div>
                             ) : (
                                 <div className="driver-ride-map mt-4 rounded-xl" role="status">
                                     {rideDetails ? 'המפה תוצג לאחר אישור תשלום ואישור מנהל' : 'טוענים מפה'}
                                 </div>
                             )}
                             {/* Address Pair */}
                             <div className="driver-ride-addresses mt-4">
                                 <div className="driver-ride-address-grid">
                                     <section className="driver-ride-address driver-ride-address-pickup" aria-label="כתובת איסוף">
                                         <div className="driver-ride-address-label"><MapPin aria-hidden="true" /> איסוף</div>
                                         <p>{formatAddress(rideDetails?.pickupExactAddress || rideDetails?.pickupAddress || rideDetails?.pickup_address)}</p>
                                     </section>
                                     <section className="driver-ride-address driver-ride-address-destination" aria-label="כתובת יעד">
                                         <div className="driver-ride-address-label"><MapPin aria-hidden="true" /> יעד</div>
                                         <p>{canRevealDestination ? formatAddress(destinationAddress) : 'הכתובת תוצג לאחר אישור תשלום ואישור מנהל'}</p>
                                         <button type="button" className="driver-read-address" onClick={speakDestination}>
                                             <Volume2 size={16} aria-hidden="true" /> הקרא כתובת
                                         </button>
                                     </section>
                                 </div>
                              {rideDetails?.paymentCompleted && (
                                  <div className="driver-ride-passenger rounded-xl bg-emerald-50 p-3 text-sm text-emerald-950">
                                      <p className="font-bold">נוסע: {rideDetails.customerName || rideDetails.customer_name || 'נוסע'}</p>
                                      {(rideDetails.customerPhone || rideDetails.customer_phone) && (
                                          <a
                                              className="mt-2 inline-flex min-h-11 items-center gap-2 font-bold text-emerald-800 underline"
                                              href={`tel:${rideDetails.customerPhone || rideDetails.customer_phone}`}
                                              dir="ltr"
                                          >
                                              <Phone size={16} /> התקשר לנוסע
                                          </a>
                                      )}
                                      {(rideDetails.pickupNotes || rideDetails.pickup_notes) && <p className="mt-2">הערות איסוף: {rideDetails.pickupNotes || rideDetails.pickup_notes}</p>}
                                      {canRevealDestination && (rideDetails.destinationNotes || rideDetails.destination_notes) && (
                                          <p className="mt-1">הערות יעד: {rideDetails.destinationNotes || rideDetails.destination_notes}</p>
                                      )}
                                  </div>
                              )}
                              {(orderStatus !== 'in_progress' || canRevealDestination) && getWazeLink() && (
                                  <a
                                      href={getWazeLink()}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 font-black text-white hover:bg-blue-800"
                                  >
                                      <Navigation size={18} /> ניווט ל{orderStatus === 'in_progress' ? 'יעד' : 'איסוף'} ב־Waze
                                  </a>
                              )}
                             </div>
                             {/* Estimated Fare */}
                             <div className="driver-ride-fare mt-4 flex items-center justify-between">
                                 <span className="text-sm font-medium text-slate-500">הערכת תשלום</span>
                                 <span className="text-2xl font-bold text-gold-500">₪{rideDetails?.price ?? 0}</span>
                             </div>
                         </div>

                         {/* Action Bar */}
                         <div className="driver-ride-actions mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                             {/* Primary Action Button */}
                             <button
                                 onClick={getPrimaryActionHandler()}
                                 disabled={isSubmitting}
                                 className={`driver-action-cta flex min-h-[68px] items-center justify-center gap-2 rounded-xl px-3 text-center text-sm font-bold leading-tight transition disabled:opacity-50 sm:min-h-[76px] sm:text-lg ${
                                     orderStatus.toLowerCase() === 'paid'
                                         ? 'driver-action-arrived'
                                         : orderStatus.toLowerCase() === 'arrived'
                                             ? 'driver-action-started'
                                             : orderStatus.toLowerCase() === 'in_progress'
                                                 ? 'driver-action-completed'
                                                 : 'bg-gold-500 text-midnight-950 hover:bg-gold-400'
                                 }`}
                             >
                                 {isSubmitting ? (
                                     <><Loader2 size={20} className="animate-spin" /> מעדכנים...</>
                                 ) : (
                                     <>
                                         {orderStatus.toLowerCase() === 'assigned' && <DollarSign size={20} />}
                                         {orderStatus.toLowerCase() === 'paid' && <MapPin size={20} />}
                                         {orderStatus.toLowerCase() === 'arrived' && <Navigation size={20} />}
                                         {orderStatus.toLowerCase() === 'in_progress' && <CheckCircle size={20} />}
                                         <span>{getPrimaryActionLabel()}</span>
                                     </>
                                 )}
                             </button>
                             {/* Secondary Action Button (if applicable) */}
                             {getSecondaryAction() && (
                                 <button
                                     onClick={getSecondaryActionHandler()}
                                     disabled={isSubmitting}
                                     className="driver-action-cta flex min-h-[68px] items-center justify-center rounded-xl border border-slate-300 bg-slate-100 px-3 text-center text-sm font-bold leading-tight text-slate-900 transition hover:bg-slate-200 disabled:opacity-50 sm:min-h-[76px] sm:text-lg"
                                 >
                                     {getSecondaryActionLabel()}
                                 </button>
                             )}
                         </div>
                     </div>
                 )}

                {/* ... Rest of existing render (payment_required, success, error) ... */}
                {(status === 'payment_required' || (status === 'submitting' && submittingFrom === 'payment_required')) && (
                    <div className="animate-in fade-in slide-in-from-left-4 duration-500">
                         <div className="relative mb-8 overflow-hidden rounded-[2rem] bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 p-6 text-right text-white shadow-xl sm:p-8">
                             <div className="flex items-start gap-4">
                             <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-950/30">
                                 <CheckCircle className="text-slate-950" size={32} />
                            </div>
                             <div>
                                 <p className="mb-1 text-xs font-black uppercase tracking-[0.16em] text-emerald-300">הנסיעה אושרה</p>
                                 <h2 className="text-2xl font-black text-white">הנסיעה שוריינה בהצלחה!</h2>
                                 <p className="mt-2 text-sm font-medium leading-6 text-white/75">נשאר רק להסדיר את עמלת התחנה כדי לסיים את הנסיעה.</p>
                             </div>
                             </div>
                        </div>

                        {/* Finance Summary Card */}
                        <FinanceSummary financeData={financeData} />

                        {/* Payment Methods */}
                        <PaymentMethodSelector paymentMethod={paymentMethod} setPaymentMethod={setPaymentMethod} />

                        {/* Bit/Paybox Instructions Block */}
                        {paymentMethod === 'bit' && (
                            <BitInstructions
                                financeData={financeData}
                                isSubmitting={isSubmitting}
                                onCopyPhone={handleCopyPhone}
                                onSubmit={handlePaymentReport}
                            />
                        )}

                        {/* Paypal Block */}
                        {paymentMethod === 'paypal' && (
                            <div className="mt-6 p-6 bg-blue-50 rounded-3xl border border-blue-100 animate-in slide-in-from-top-4">
                                <p className="text-sm text-blue-800 font-bold mb-4 text-center">המשך ל-PayPal להעברת העמלה. דיווח ואישור התשלום מתבצעים במערכת.</p>
                                <a
                                    href={getPaypalLink()}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="w-full py-4 bg-blue-600 text-white rounded-xl font-bold flex items-center justify-center gap-3 shadow-lg shadow-blue-200 hover:bg-blue-700 transition"
                                >
                                    <ExternalLink size={18} />
                                    שלם ₪{Math.round(financeData?.commission || 0)} כעת
                                </a>
                            </div>
                        )}

                         <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-4">
                            {/* Debt Flow Button - Controlled by Settings */}
                            {systemSettings?.ENABLE_DEBT_FLOW ? (
                                <button
                                    onClick={() => setStatus('success')}
                                    className="w-full py-4 text-slate-700 font-bold hover:text-slate-900 transition text-sm underline"
                                >
                                    המשך ללא תשלום כעת (העמלה תירשם בחוב)
                                </button>
                            ) : (
                                <div className="text-center p-4 bg-gray-50 rounded-xl border border-gray-100 mt-4">
                                    <p className="text-xs text-gray-500 flex items-center justify-center gap-2">
                                        <ShieldCheck size={12} />
                                        חובה להסדיר תשלום כדי לסיים את הנסיעה
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {status === 'waiting_approval' && (
                    <DriverStatePanel
                        icon={Clock}
                        title="ממתינים לאישור התחנה"
                        tone="warning"
                        description={<p>דיווח התשלום התקבל ונבדק מול המוקד. בדרך כלל האישור מתקבל בתוך כדקה.</p>}
                    >
                        <div className="driver-state-callout driver-state-callout-warning">
                            <Loader2 size={18} className="animate-spin" /> המסך מתעדכן אוטומטית בזמן אמת
                        </div>
                    </DriverStatePanel>
                )}

                {status === 'success' && (
                    <InvoiceCard
                        orderId={orderId || null}
                        paymentMethod={paymentMethod}
                        financeData={financeData}
                        onProfile={() => navigate(DRIVER_ROUTES.portal)}
                         onClose={() => closeWindowOrFallback(() => navigate(DRIVER_ROUTES.portal))}
                    />
                )}

                {status === 'error' && (
                    <DriverStatePanel
                        icon={XCircle}
                        title={(errorMessage.includes('תשלום') || errorMessage.includes('עמלת')) ? 'נדרש להסדיר תשלום' : 'לא הצלחנו לעדכן את הנסיעה'}
                        tone="danger"
                        description={<p>{errorMessage || 'אירעה שגיאה זמנית בעדכון הנסיעה.'}</p>}
                    >
                        {statusLoadError && (
                            <button
                                onClick={() => {
                                    setErrorMessage('');
                                    setStatusLoadError(false);
                                    setIsLoadingStatus(true);
                                    setStatus('confirming');
                                    setStatusLoadAttempt(attempt => attempt + 1);
                                }}
                                className="driver-state-primary-button"
                            >
                                <Loader2 size={18} /> בדיקה מחדש
                            </button>
                        )}
                        {(errorMessage.includes('תשלום') || errorMessage.includes('עמלת')) && (
                            <button
                                onClick={() => navigate(`/payment?orderId=${orderId}&phone=${phone}`)}
                                className="driver-state-primary-button"
                            >
                                <DollarSign size={20} />
                                מעבר לתשלום עמלה
                            </button>
                        )}

                        <button
                             onClick={() => closeWindowOrFallback(() => navigate(DRIVER_ROUTES.portal))}
                            className="driver-state-secondary-button"
                        >
                            חזרה לאזור הנהג
                        </button>
                    </DriverStatePanel>
                )}


            </div>

            {/* Toast Notification */}
            {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
        </div >
    );
};
