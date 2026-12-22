import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { sendToBackend, calculatePrice, getSystemSettings, getOrderStatus } from '../services/passengerApi';
import { normalizePhone } from '../utils/phone';
import { CalculatePricePayload, CreateOrderPayload, SystemSettings } from '../types';
import { User, Phone, Calendar, Clock, ArrowRight, CheckCircle, XCircle, Car, Search, Loader2, DollarSign, Users, Briefcase, Plane, CreditCard, MapPin } from 'lucide-react';
import { CityAutocomplete } from '../components/CityAutocomplete';
import { GooglePlacesAutocomplete } from '../components/GooglePlacesAutocomplete';
import { ShakeInput } from '../components/ShakeInput';
import { BiddingSlider } from '../components/BiddingSlider';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { usePassengerI18n } from '../config/passengerI18n';
import { ISRAEL_CITIES } from '../locations';
import { PassengerVoiceButton } from '../components/PassengerVoiceButton';
import { BUILDING_NUMBER_PATTERN, formatAddressWithBuildingNumber } from '../utils/address';

const createCustomerOrderSchema = (t: (source: string) => string) => z.object({
    customerName: z.string().min(2, t('שם מלא חייב להכיל לפחות 2 תווים')),
    customerPhone: z.string().min(10, t('מספר טלפון לא תקין')).regex(/^05\d-?\d{7}$/, t('מספר חייב להתחיל ב-05')),
    pickupAddress: z.string().min(1, t('נא לבחור עיר איסוף')),
    pickupExactAddress: z.string().default(''),
    pickupBuildingNumber: z.string().trim().max(12, t('מספר הבניין ארוך מדי')).regex(BUILDING_NUMBER_PATTERN, t('מספר בניין לא תקין')).default(''),
    pickupNotes: z.string().default(''),
    destinationAddress: z.string().min(1, t('נא לבחור עיר יעד')),
    destinationExactAddress: z.string().default(''),
    destinationBuildingNumber: z.string().trim().max(12, t('מספר הבניין ארוך מדי')).regex(BUILDING_NUMBER_PATTERN, t('מספר בניין לא תקין')).default(''),
    destinationNotes: z.string().default(''),
    pickupDate: z.string(),
    pickupTime: z.string(),
    pickupLat: z.number().optional(),
    pickupLng: z.number().optional(),
    destLat: z.number().optional(),
    destLng: z.number().optional(),
    passengers: z.string().default('1'),
    luggage: z.string().default('0'),
    flightNumber: z.string().optional(),
    paymentMethod: z.enum(['cash', 'credit', 'bit']).default('cash')
});

type CustomerOrderForm = z.infer<ReturnType<typeof createCustomerOrderSchema>>;

const createPricePayload = (values: CustomerOrderForm): CalculatePricePayload => ({
    pickupAddress: values.pickupAddress,
    pickupExactAddress: formatAddressWithBuildingNumber(values.pickupExactAddress, values.pickupBuildingNumber),
    destinationAddress: values.destinationAddress,
    destinationExactAddress: formatAddressWithBuildingNumber(values.destinationExactAddress, values.destinationBuildingNumber),
    pickupDate: values.pickupDate,
    pickupTime: values.pickupTime,
    pickupLat: values.pickupLat,
    pickupLng: values.pickupLng,
    destLat: values.destLat,
    destLng: values.destLng
});

const getPriceFingerprint = (values: CustomerOrderForm): string =>
    JSON.stringify(createPricePayload(values));

const hasCompletePriceInputs = (values: CustomerOrderForm): boolean => {
    const hasCoordinates = [values.pickupLat, values.pickupLng, values.destLat, values.destLng]
        .every(value => typeof value === 'number');
    const hasExactAddresses = Boolean(values.pickupExactAddress.trim() && values.destinationExactAddress.trim());

    return values.customerName.trim().length >= 2 &&
        /^05\d-?\d{7}$/.test(values.customerPhone) &&
        Boolean(values.pickupAddress.trim() && values.destinationAddress.trim()) &&
        Boolean(values.pickupDate && values.pickupTime) &&
        (hasCoordinates || hasExactAddresses);
};

const normalizeSpokenAddress = (text: string) => text.trim().toLocaleLowerCase('he-IL').replace(/[\s\u05BE-]+/g, '');

const findCityInSpokenAddress = (text: string) => {
    const normalizedText = normalizeSpokenAddress(text);
    const candidates = ISRAEL_CITIES.flatMap(city => [
        { city, name: city.hebrew },
        ...(city.hebrew.endsWith('-יפו') ? [{ city, name: city.hebrew.slice(0, -4) }] : [])
    ]).sort((a, b) => b.name.length - a.name.length);
    return candidates.find(candidate => normalizedText.includes(normalizeSpokenAddress(candidate.name)))?.city;
};

const getSavedPassengerIdentity = () => {
    let customerName = '';
    const storedProfile = localStorage.getItem('taxi_passenger_profile');
    if (storedProfile) {
        try {
            const profile: unknown = JSON.parse(storedProfile);
            if (profile && typeof profile === 'object' && 'name' in profile && typeof profile.name === 'string') {
                customerName = profile.name;
            }
        } catch (error) {
            console.warn('[CustomerOrder] Saved passenger profile could not be read.', error);
        }
    }

    const storedPhone = localStorage.getItem('taxi_passenger_phone') || '';
    const customerPhone = /^05\d-?\d{7}$/.test(storedPhone) ? storedPhone : '';
    return { customerName, customerPhone };
};

export const CustomerOrder: React.FC = () => {
    const navigate = useNavigate();
    const { t, direction } = usePassengerI18n();
    const customerOrderSchema = createCustomerOrderSchema(t);
    const debounceTimer = useRef<number | null>(null);
    const shouldReduceMotion = useReducedMotion();

    const [isLoading, setIsLoading] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle');
    const [orderId, setOrderId] = useState('');
    const [errorMessage, setErrorMessage] = useState<string>('');
    const [priceError, setPriceError] = useState<string>('');
    const [googleMapsApiKey, setGoogleMapsApiKey] = useState<string>('');
    const [orderStatus, setOrderStatus] = useState<string>('');

    // Wizard Step State
    const [step, setStep] = useState(1);

    // Price State
    const [price, setPrice] = useState<number>(0);
    const [tipAmount, setTipAmount] = useState<number>(0);
    const [distanceText, setDistanceText] = useState<string>('');
    const [durationText, setDurationText] = useState<string>('');
    const [isCalculating, setIsCalculating] = useState(false);
    const [pricedFingerprint, setPricedFingerprint] = useState('');
    const priceRequestId = useRef(0);
    // FE-02: Track mount state to prevent setState in async geolocation callback after unmount
    const isGeoMountedRef = useRef(true);
    useEffect(() => {
        isGeoMountedRef.current = true;
        return () => { isGeoMountedRef.current = false; };
    }, []);

    // [QA FIX] Helper to get current Israel time + offset in minutes
    const getIsraelTimeDefaults = (offsetMinutes = 2) => {
        const now = new Date();
        const future = new Date(now.getTime() + (offsetMinutes * 60 * 1000));

        const dateStr = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Jerusalem',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(future);

        const timeStr = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Jerusalem',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).format(future);

        return { date: dateStr, time: timeStr };
    };

    const timeDefaults = getIsraelTimeDefaults(2);
    const passengerIdentity = getSavedPassengerIdentity();

    const { register, control, handleSubmit, watch, setValue, getValues, trigger, formState: { errors } } = useForm<CustomerOrderForm>({
        resolver: zodResolver(customerOrderSchema) as any,
        defaultValues: {
            customerName: passengerIdentity.customerName,
            customerPhone: passengerIdentity.customerPhone,
            pickupAddress: '',
            pickupExactAddress: '',
            pickupBuildingNumber: '',
            pickupNotes: '',
            destinationAddress: '',
            destinationExactAddress: '',
            destinationBuildingNumber: '',
            destinationNotes: '',
            pickupDate: timeDefaults.date,
            pickupTime: timeDefaults.time,
            passengers: '1',
            luggage: '0',
            flightNumber: '',
            paymentMethod: 'cash'
        }
    });

    useEffect(() => {
        getSystemSettings().then(res => {
            if (res.ok && res.data) {
                const settingsData = res.data as SystemSettings;
                setGoogleMapsApiKey(
                    import.meta.env.VITE_GOOGLE_MAPS_API_KEY ||
                    settingsData.GOOGLE_MAPS_API_KEY ||
                    settingsData.GOOGLEMAPSAPIKEY ||
                    ''
                );
            }
        });
    }, []);

    // Passenger order access is phone-verified by GAS. Do not subscribe to
    // active_orders directly because passenger Firebase claims cannot read it.
    useEffect(() => {
        if (!orderId || status !== 'success') return;

        let stopped = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            let terminal = false;
            try {
                const response = await getOrderStatus(orderId);
                if (!stopped && response.ok && response.data?.status) {
                    setOrderStatus(String(response.data.status));
                    terminal = ['completed', 'cancelled'].includes(String(response.data.status).toLowerCase());
                }
            } catch {
                // Keep the last known order state and retry on the next tick.
            } finally {
                if (!stopped && !terminal) timer = setTimeout(poll, 10000);
            }
        };
        void poll();

        return () => {
            stopped = true;
            if (timer) clearTimeout(timer);
        };
    }, [orderId, status]);

    const watchedFields = watch();
    const watchedPriceFingerprint = getPriceFingerprint(watchedFields);
    const hasCompleteOrderForPricing = hasCompletePriceInputs(watchedFields);
    const hasFreshPrice = price > 0 && pricedFingerprint === watchedPriceFingerprint;
    const handleManualComputeRef = useRef<((isAuto?: boolean) => Promise<void>) | null>(null);
    const voiceConfirmationPendingRef = useRef(false);

    useEffect(() => {
        priceRequestId.current += 1;
        setPrice(0);
        setPricedFingerprint('');
        setDistanceText('');
        setDurationText('');
        setPriceError('');
        setIsCalculating(false);
        if (debounceTimer.current) window.clearTimeout(debounceTimer.current);
        if (step !== 3 || !hasCompleteOrderForPricing) return;

        debounceTimer.current = window.setTimeout(() => {
            if (handleManualComputeRef.current) {
                handleManualComputeRef.current(true);
            }
        }, 1500);
        return () => {
            if (debounceTimer.current) window.clearTimeout(debounceTimer.current);
        };
    }, [watchedPriceFingerprint, hasCompleteOrderForPricing, step]);

    const handleManualCompute = useCallback(async (isAuto = false) => {
        const currentValues = getValues();
        if (!hasCompletePriceInputs(currentValues)) {
            if (!isAuto) setErrorMessage(t('יש להשלים את פרטי החובה לפני חישוב המחיר.'));
            return;
        }

        const requestId = ++priceRequestId.current;
        const requestFingerprint = getPriceFingerprint(currentValues);
        setErrorMessage('');
        if (!isAuto) setIsLoading(true);
        setIsCalculating(true);

        try {
            const res = await calculatePrice(createPricePayload(currentValues));
            if (requestId !== priceRequestId.current || requestFingerprint !== getPriceFingerprint(getValues())) return;
            if (res.ok && res.data) {
                const calculatedPrice = Number(res.data.price);
                if (Number.isFinite(calculatedPrice) && calculatedPrice > 0) {
                    setPrice(calculatedPrice);
                    setPricedFingerprint(requestFingerprint);
                    setDistanceText(res.data.distanceKm ? `${res.data.distanceKm} ק״מ` : '');
                    setDurationText(res.data.duration || '');
                    setPriceError(res.data.fallbackWarning || '');
                } else {
                    setPrice(0);
                    setPricedFingerprint('');
                    setPriceError('');
                    if (!isAuto) setErrorMessage(t('שגיאה בחישוב מחיר'));
                }
            } else {
                setPrice(0);
                setPricedFingerprint('');
                setPriceError('');
                if (!isAuto) setErrorMessage(res.error || t('שגיאה בחישוב מחיר'));
            }
        } catch (e) {
            if (requestId === priceRequestId.current) {
                setPrice(0);
                setPricedFingerprint('');
                if (!isAuto) setErrorMessage(t('שגיאת תקשורת בחישוב מחיר'));
            }
        } finally {
            if (requestId === priceRequestId.current) {
                if (!isAuto) setIsLoading(false);
                setIsCalculating(false);
            }
        }
    }, [getValues, t]);

    // Keep the ref in sync so the debounce timer always calls the latest function
    handleManualComputeRef.current = handleManualCompute;

    const onSubmit = async (data: CustomerOrderForm) => {
        if (isSubmitting) return; // Idempotency guard
        setIsSubmitting(true);
        setIsLoading(true);
        setStatus('idle');
        setErrorMessage('');

        try {
            const submissionFingerprint = getPriceFingerprint(data);
            let basePrice = price;
            if (pricedFingerprint !== submissionFingerprint || basePrice <= 0) {
                priceRequestId.current += 1;
                setIsCalculating(true);
                const priceResponse = await calculatePrice(createPricePayload(data));
                const calculatedPrice = Number(priceResponse.data?.price);
                if (!priceResponse.ok || !Number.isFinite(calculatedPrice) || calculatedPrice <= 0) {
                    setPrice(0);
                    setPricedFingerprint('');
                    setStatus('error');
                    setErrorMessage(priceResponse.error || t('יש לחשב מחיר לפני שליחת ההזמנה.'));
                    return;
                }
                basePrice = calculatedPrice;
                if (submissionFingerprint === getPriceFingerprint(getValues())) {
                    setPrice(calculatedPrice);
                    setPricedFingerprint(submissionFingerprint);
                    setDistanceText(priceResponse.data?.distanceKm ? `${priceResponse.data.distanceKm} ק״מ` : '');
                    setDurationText(priceResponse.data?.duration || '');
                    setPriceError(priceResponse.data?.fallbackWarning || '');
                }
                setIsCalculating(false);
            }

            const idempotencyKey = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
            const finalPrice = basePrice + tipAmount;
            const normalizedPhone = normalizePhone(data.customerPhone);
            const {
                pickupBuildingNumber,
                destinationBuildingNumber,
                ...orderData
            } = data;
            const payload = {
              ...orderData,
              pickupExactAddress: formatAddressWithBuildingNumber(data.pickupExactAddress, pickupBuildingNumber),
              destinationExactAddress: formatAddressWithBuildingNumber(data.destinationExactAddress, destinationBuildingNumber),
              idempotencyKey,
              price: finalPrice,
              tipAmount,
              customerPhone: normalizedPhone,
            };
            localStorage.setItem('taxi_passenger_phone', normalizedPhone);
            const res = await sendToBackend<{ orderId: string; price?: number }>('createOrder', payload);
            if (res.ok && res.data) {
                const serverPrice = Number(res.data.price);
                if (Number.isFinite(serverPrice) && serverPrice >= tipAmount) {
                    setPrice(serverPrice - tipAmount);
                    setPricedFingerprint(getPriceFingerprint(data));
                }
                setStatus('success');
                setOrderId(res.data.orderId || 'חדשה');
            } else {
                setStatus('error');
                setErrorMessage(res.error || t('אירעה שגיאה בשליחת ההזמנה, אנא נסו שוב.'));
            }
        } catch (e) {
            setStatus('error');
            setErrorMessage(t('שגיאת תקשורת, אנא נסו שוב מאוחר יותר.'));
        } finally {
            setIsLoading(false);
            setIsCalculating(false);
            setIsSubmitting(false);
        }
    };

    const handleVoiceAddress = (field: 'pickup' | 'destination', transcript: string) => {
        const address = transcript.trim().replace(/\s+/g, ' ');
        if (!address) return;

        const city = findCityInSpokenAddress(address);
        if (field === 'pickup') {
            setValue('pickupExactAddress', address, { shouldDirty: true, shouldValidate: true });
            setValue('pickupBuildingNumber', '');
            if (city) setValue('pickupAddress', city.hebrew, { shouldDirty: true, shouldValidate: true });
            setValue('pickupLat', undefined, { shouldDirty: true });
            setValue('pickupLng', undefined, { shouldDirty: true });
        } else {
            setValue('destinationExactAddress', address, { shouldDirty: true, shouldValidate: true });
            setValue('destinationBuildingNumber', '');
            if (city) setValue('destinationAddress', city.hebrew, { shouldDirty: true, shouldValidate: true });
            setValue('destLat', undefined, { shouldDirty: true });
            setValue('destLng', undefined, { shouldDirty: true });
        }
    };

    const handleVoiceOrderConfirmation = (transcript: string) => {
        const command = transcript
            .replace(/[.,!?؟]/g, '')
            .trim()
            .toLocaleLowerCase('he-IL');
        if (!['אשר הזמנה', 'אישור הזמנה', 'אשר את ההזמנה'].includes(command)) {
            setErrorMessage(t('לא זוהתה פקודת אישור. אמרו „אשר הזמנה” כדי לשלוח את ההזמנה.'));
            setStatus('error');
            return;
        }
        if (isSubmitting || voiceConfirmationPendingRef.current) return;

        voiceConfirmationPendingRef.current = true;
        void (async () => {
            try {
                const isValid = await trigger();
                if (!isValid) {
                    setErrorMessage(t('חסרים פרטים בהזמנה. בדקו את השדות המסומנים לפני האישור.'));
                    setStatus('error');
                    return;
                }
                if (!hasFreshPrice) {
                    setErrorMessage(t('יש לחשב מחיר לפני שליחת ההזמנה.'));
                    setStatus('error');
                    return;
                }
                await handleSubmit(onSubmit)();
            } finally {
                voiceConfirmationPendingRef.current = false;
            }
        })();
    };

    if (status === 'success') {
        return (
            <div className="passenger-order-success bg-customer flex items-center justify-center p-6" dir={direction}>
                <div className="passenger-order-success-card bg-white border border-slate-200 p-8 sm:p-10 rounded-2xl shadow-2xl max-w-md w-full text-center animate-in zoom-in duration-500">
                    <div className="w-28 h-28 bg-accent-500/20 rounded-full flex items-center justify-center mx-auto mb-8 ring-8 ring-accent-500/10 animate-pulse">
                        <CheckCircle className="text-slate-900 w-14 h-14" />
                    </div>
                    <h2 className="text-3xl font-black text-slate-900 mb-3 tracking-tight">{t('הזמנתך הושלמה!')}</h2>
                    <p className="text-slate-500 mb-8 font-medium leading-relaxed">
                        {t('מספר הזמנה:')} <span className="font-mono font-black text-slate-900 bg-slate-100 px-3 py-1 rounded-lg">{orderId}</span><br />
                        <span className={orderStatus === 'waiting_approval' ? 'text-amber-700 font-bold' : ''}>
                            {orderStatus === 'waiting_approval'
                                ? t('🕐 ההזמנה ממתינה לאישור תשלום מהתחנה. נעדכן אותך לאחר האישור.')
                                : t('נסיעה בדרך למציאת נהג. נשלח לך עדכון כשהיא שובצה.')}
                        </span>
                    </p>
                    <div className="flex flex-col gap-4">
                        <Link to="/profile" className="passenger-success-action btn-premium w-full text-lg shadow-xl">
                            <User size={20} /> {t('לפרופיל ולהיסטוריית הנסיעות')}
                        </Link>
                        <button onClick={() => window.location.reload()} className="passenger-success-action btn-premium-accent w-full text-lg shadow-xl">
                            {t('הזמינו נסיעה נוספת')}
                        </button>
                        <Link to="/" className="w-full py-4 text-slate-600 font-bold hover:text-slate-900 transition text-center block">
                            {t('חזרה לדף הבית')}
                        </Link>
                    </div>
                </div>
            </div>
        );
    }

    const nextStep = async () => {
        if (step === 1) {
            const isValid = await trigger(['pickupAddress', 'destinationAddress']);
            if (isValid) setStep(2);
        } else if (step === 2) {
            const isValid = await trigger(['pickupDate', 'pickupTime']);
            if (isValid) setStep(3);
        }
    };

    const prevStep = () => {
        if (step > 1) setStep(step - 1);
    };

    return (
        <div className="passenger-order-form bg-customer pt-6 sm:pt-8 pb-20 sm:pb-24 px-4 font-sans" dir={direction}>
            <div className={`passenger-order-card mx-auto bg-white border border-slate-200 shadow-xl rounded-xl overflow-hidden transition-[max-width] duration-200 ${step === 3 ? 'max-w-5xl' : 'max-w-xl'}`}>
                {/* Header & Progress Bar */}
                <div className="pt-7 pb-8 px-5 sm:pt-8 sm:pb-8 sm:px-8 text-slate-900 relative">
                    <Link to="/" className="absolute start-5 top-5 sm:start-6 sm:top-6 text-slate-600 hover:text-slate-900 transition bg-slate-50 p-2.5 rounded-full">
                        <ArrowRight size={22} />
                    </Link>
                    <div className="text-center mt-4 mb-7">
                        <h1 className="text-2xl sm:text-3xl font-bold mb-2 tracking-tight">{t('הזמנת מונית')}</h1>
                        <p className="text-slate-500 text-sm font-medium">{t('נסיעה בטוחה ומהירה מחכה לך')}</p>
                    </div>

                    {/* Progress Steps - Premium Style */}
                    <div className={`passenger-order-progress passenger-order-progress-step-${step} flex justify-between items-center relative z-10 px-4`}>
                        {/* Step 1 */}
                        <div className="flex flex-col items-center gap-3 z-10 relative">
                            <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm transition-all duration-300 ${step >= 1 ? 'bg-amber-500 text-slate-950 shadow-md ring-2 ring-amber-400/30' : 'bg-slate-100 text-slate-600'}`}>1</div>
                            <span className={`text-[11px] font-black uppercase tracking-widest ${step >= 1 ? 'text-slate-900' : 'text-slate-600'}`}>{t('איפה?')}</span>
                        </div>
                        {/* Line 1 */}
                        <div className="flex-1 px-4">
                            <div className={`h-1 rounded-full transition-all duration-500 ${step >= 2 ? 'bg-accent-500' : 'bg-slate-100'}`}></div>
                        </div>
                        {/* Step 2 */}
                        <div className="flex flex-col items-center gap-3 z-10 relative">
                            <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm transition-all duration-300 ${step >= 2 ? 'bg-amber-500 text-slate-950 shadow-md ring-2 ring-amber-400/30' : 'bg-slate-100 text-slate-600'}`}>2</div>
                            <span className={`text-[11px] font-black uppercase tracking-widest ${step >= 2 ? 'text-slate-900' : 'text-slate-600'}`}>{t('מתי?')}</span>
                        </div>
                        {/* Line 2 */}
                        <div className="flex-1 px-4">
                            <div className={`h-1 rounded-full transition-all duration-500 ${step >= 3 ? 'bg-accent-500' : 'bg-slate-100'}`}></div>
                        </div>
                        {/* Step 3 */}
                        <div className="flex flex-col items-center gap-3 z-10 relative">
                            <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm transition-all duration-300 ${step >= 3 ? 'bg-amber-500 text-slate-950 shadow-md ring-2 ring-amber-400/30' : 'bg-slate-100 text-slate-600'}`}>3</div>
                            <span className={`text-[11px] font-black uppercase tracking-widest ${step >= 3 ? 'text-slate-900' : 'text-slate-600'}`}>{t('פרטים')}</span>
                        </div>
                    </div>
                </div>

                <form onSubmit={handleSubmit(onSubmit)} className="p-4 sm:p-8 relative min-h-[450px] flex flex-col overflow-hidden">
                    <AnimatePresence mode="wait">
                        {/* STEP 1: WHERE */}
                        {step === 1 && (
                            <motion.div
                                key="step1"
                                initial={{ x: shouldReduceMotion ? 0 : 16, opacity: 0 }}
                                animate={{ x: 0, opacity: 1 }}
                                exit={{ x: shouldReduceMotion ? 0 : -16, opacity: 0 }}
                                transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: "easeOut" }}
                                className="space-y-6 flex-1"
                            >
                                <div className="space-y-4">
                                    <div className="passenger-order-location-card passenger-order-pickup bento-card surface-card">
                                        <div className="flex items-center justify-between mb-5">
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center shadow-sm"><ArrowRight size={16} className={direction === 'rtl' ? 'rotate-180' : ''} /></div>
                                                <h3 className="font-black text-slate-800 text-lg">{t('מאיפה לאסוף אותך?')}</h3>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={async () => {
                                                    if (!navigator.geolocation) {
                                                        setErrorMessage(t('זיהוי מיקום לא נתמך בדפדפן זה'));
                                                        return;
                                                    }
                                                    setIsLoading(true);
                                                    navigator.geolocation.getCurrentPosition(async (pos) => {
                                                        if (!isGeoMountedRef.current) return; // FE-02
                                                        const { latitude, longitude } = pos.coords;
                                                        setValue('pickupLat', latitude);
                                                        setValue('pickupLng', longitude);

                                                        try {
                                                            const res = await sendToBackend<any>('searchAddress', { lat: latitude, lon: longitude, q: '' });
                                                            if (!isGeoMountedRef.current) return; // FE-02
                                                            if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
                                                                const first = res.data[0];
                                                                setValue('pickupExactAddress', first.display_name);
                                                                setValue('pickupBuildingNumber', '');
                                                                if (first.address) {
                                                                    const city = first.address.city || first.address.town || first.address.village || first.address.city_district || '';
                                                                    if (city) {
                                                                        setValue('pickupAddress', city);
                                                                    }
                                                                }
                                                            }
                                                        } catch (e) {
                                                            console.warn('Reverse geocode failed:', e);
                                                        } finally {
                                                            if (isGeoMountedRef.current) setIsLoading(false); // FE-02
                                                        }
                                                    }, (err) => {
                                                        if (!isGeoMountedRef.current) return; // FE-02
                                                        console.error(err);
                                                        setErrorMessage(t('לא הצלחנו לזהות את המיקום שלך. ודא שהרשאות המיקום מאושרות.'));
                                                        setIsLoading(false);
                                                    });
                                                }}
                                                className="flex min-h-11 items-center gap-1.5 text-xs font-black text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-xl hover:bg-emerald-100 transition-colors"
                                            >
                                                <MapPin size={14} /> זהה מיקום
                                            </button>
                                        </div>
                                        <div className="space-y-4">
                                            <Controller
                                                name="pickupAddress"
                                                control={control}
                                                render={({ field }) => (
                                                    <CityAutocomplete label={t('עיר')} value={field.value} onChange={(value) => { field.onChange(value); setValue('pickupBuildingNumber', ''); }} onSelect={(res) => { field.onChange(res.name); setValue('pickupBuildingNumber', ''); }} placeholder={t('בחר עיר...')} searchType="city" />
                                                )}
                                            />
                                            {errors.pickupAddress && <p className="text-red-500 text-xs font-bold">{errors.pickupAddress?.message}</p>}
                                            {!watch('pickupAddress') && watch('pickupLat') && (
                                                <p className="text-amber-700 text-[11px] font-bold animate-pulse">🔍 {t('מזהה עיר... נא לבחור עיר ידנית אם האיתור האוטומטי לא הצליח')}</p>
                                            )}
                                            <Controller
                                                name="pickupExactAddress"
                                                control={control}
                                                render={({ field }) => (
                                                    <GooglePlacesAutocomplete label={t('כתובת מדויקת')} value={field.value || ''} onChange={(value) => { field.onChange(value); setValue('pickupBuildingNumber', ''); }} onSelect={(res) => { field.onChange(res.streetName || res.address); setValue('pickupBuildingNumber', res.buildingNumber || ''); setValue('pickupLat', res.lat); setValue('pickupLng', res.lng); if (res.city) setValue('pickupAddress', res.city); }} placeholder={t('הזן רחוב...')} apiKey={googleMapsApiKey} cityContext={watch('pickupAddress')} required={false} />
                                                )}
                                            />
                                            <div>
                                                <label htmlFor="pickupBuildingNumber" className="mb-1 block text-sm font-bold text-gray-700">{t('מספר בניין')}</label>
                                                <input
                                                    id="pickupBuildingNumber"
                                                    {...register('pickupBuildingNumber')}
                                                    type="text"
                                                    inputMode="text"
                                                    autoComplete="address-line2"
                                                    maxLength={12}
                                                    placeholder={t('למשל 12 או 12א')}
                                                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-3 text-slate-900 outline-none focus:ring-2 focus:ring-yellow-400"
                                                />
                                                {errors.pickupBuildingNumber && <p className="text-red-500 text-xs font-bold">{errors.pickupBuildingNumber.message}</p>}
                                            </div>
                                            <PassengerVoiceButton
                                                label={t('דברו את כתובת האיסוף')}
                                                onTranscript={transcript => handleVoiceAddress('pickup', transcript)}
                                            />
                                        </div>
                                    </div>

                                    <div className="passenger-order-location-card passenger-order-destination bento-card surface-card">
                                        <div className="flex items-center gap-3 mb-5">
                                            <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center shadow-sm"><MapPin size={16} /></div>
                                            <h3 className="font-black text-slate-800 text-lg">{t('לאן נוסעים?')}</h3>
                                        </div>
                                        <div className="space-y-4">
                                            <Controller
                                                name="destinationAddress"
                                                control={control}
                                                render={({ field }) => (
                                                    <CityAutocomplete label={t('עיר')} value={field.value} onChange={(value) => { field.onChange(value); setValue('destinationBuildingNumber', ''); }} onSelect={(res) => { field.onChange(res.name); setValue('destinationBuildingNumber', ''); }} placeholder={t('בחר עיר...')} searchType="city" />
                                                )}
                                            />
                                            {errors.destinationAddress && <p className="text-red-500 text-xs font-bold">{errors.destinationAddress?.message}</p>}
                                            <Controller
                                                name="destinationExactAddress"
                                                control={control}
                                                render={({ field }) => (
                                                    <GooglePlacesAutocomplete label={t('כתובת מדויקת')} value={field.value || ''} onChange={(value) => { field.onChange(value); setValue('destinationBuildingNumber', ''); }} onSelect={(res) => { field.onChange(res.streetName || res.address); setValue('destinationBuildingNumber', res.buildingNumber || ''); setValue('destLat', res.lat); setValue('destLng', res.lng); if (res.city) setValue('destinationAddress', res.city); }} placeholder={t('הזן רחוב...')} apiKey={googleMapsApiKey} cityContext={watch('destinationAddress')} required={false} />
                                                )}
                                            />
                                            <div>
                                                <label htmlFor="destinationBuildingNumber" className="mb-1 block text-sm font-bold text-gray-700">{t('מספר בניין')}</label>
                                                <input
                                                    id="destinationBuildingNumber"
                                                    {...register('destinationBuildingNumber')}
                                                    type="text"
                                                    inputMode="text"
                                                    autoComplete="address-line2"
                                                    maxLength={12}
                                                    placeholder={t('למשל 12 או 12א')}
                                                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-3 text-slate-900 outline-none focus:ring-2 focus:ring-yellow-400"
                                                />
                                                {errors.destinationBuildingNumber && <p className="text-red-500 text-xs font-bold">{errors.destinationBuildingNumber.message}</p>}
                                            </div>
                                            <PassengerVoiceButton
                                                label={t('דברו את כתובת היעד')}
                                                onTranscript={transcript => handleVoiceAddress('destination', transcript)}
                                            />
                                        </div>
                                    </div>
                                </div>

                                <button type="button" onClick={nextStep} className="btn-primary w-full mt-8 py-3.5 text-base font-semibold shadow-md flex items-center justify-center gap-2">
                                    {t('המשך לשלב הבא')} <ArrowRight size={20} className={direction === 'rtl' ? 'rotate-180' : ''} />
                                </button>
                            </motion.div>
                        )}

                        {/* STEP 2: WHEN */}
                        {step === 2 && (
                            <motion.div
                                key="step2"
                                initial={{ x: shouldReduceMotion ? 0 : 16, opacity: 0 }}
                                animate={{ x: 0, opacity: 1 }}
                                exit={{ x: shouldReduceMotion ? 0 : -16, opacity: 0 }}
                                transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: "easeOut" }}
                                className="space-y-8 flex-1"
                            >
                                <div className="passenger-order-schedule surface-card p-6 sm:p-7 rounded-xl border border-slate-100 shadow-sm">
                                    <h3 className="font-black text-2xl text-slate-800 mb-8 flex items-center gap-3">
                                        <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-600 flex items-center justify-center shadow-sm">                                        <Calendar size={20} /></div> {t('מתי לאסוף אותך?')}
                                    </h3>

                                    <div className="space-y-6">
                                        <div>
                                            <label className="block text-xs font-black text-slate-500 mb-2 uppercase tracking-widest">{t('תאריך איסוף')}</label>
                                            <ShakeInput 
                                                isInvalid={!!errors.pickupDate} 
                                                {...register('pickupDate')} 
                                                type="date" 
                                                className="w-full p-5 bg-white border border-slate-200 rounded-2xl focus:ring-4 focus:ring-[#FACC15]/20 outline-none font-bold text-slate-800 shadow-sm transition-all cursor-pointer" 
                                                style={{ backgroundColor: '#ffffff', color: '#1e293b' }}
                                            />
                                            {errors.pickupDate && <p className="text-red-500 text-xs mt-2 font-bold">{errors.pickupDate?.message}</p>}
                                        </div>
                                        <div>
                                            <label className="block text-xs font-black text-slate-500 mb-2 uppercase tracking-widest">{t('שעת איסוף')}</label>
                                            <ShakeInput 
                                                isInvalid={!!errors.pickupTime} 
                                                {...register('pickupTime')} 
                                                type="time" 
                                                className="w-full p-5 bg-white border border-slate-200 rounded-2xl focus:ring-4 focus:ring-[#FACC15]/20 outline-none font-bold text-slate-800 shadow-sm transition-all cursor-pointer" 
                                                style={{ backgroundColor: '#ffffff', color: '#1e293b' }}
                                            />
                                            {errors.pickupTime && <p className="text-red-500 text-xs mt-2 font-bold">{errors.pickupTime?.message}</p>}
                                        </div>
                                    </div>
                                </div>

                                <div className="flex gap-4 mt-8">
                                    <button type="button" onClick={prevStep} className="btn-outline w-1/4 rounded-xl py-3.5 text-sm font-semibold">
                                        {t('חזרה')}
                                    </button>
                                    <button type="button" onClick={nextStep} className="btn-primary w-3/4 py-3.5 text-base font-semibold shadow-md flex items-center justify-center gap-2">
                                        {t('להמשך')} <ArrowRight size={20} className={direction === 'rtl' ? 'rotate-180' : ''} />
                                    </button>
                                </div>
                            </motion.div>
                        )}

                        {/* STEP 3: DETAILS */}
                        {step === 3 && (
                            <motion.div
                                key="step3"
                                initial={{ x: shouldReduceMotion ? 0 : 16, opacity: 0 }}
                                animate={{ x: 0, opacity: 1 }}
                                exit={{ x: shouldReduceMotion ? 0 : -16, opacity: 0 }}
                                transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: "easeOut" }}
                                className="space-y-6 flex-1"
                            >
                                <div className="passenger-order-details-layout grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(280px,0.85fr)] items-start gap-5 lg:gap-6">
                                <div className="passenger-order-passenger-details surface-card p-5 sm:p-6 rounded-xl border border-slate-100 shadow-sm space-y-5">
                                    <h3 className="font-semibold text-xl text-slate-800">{t('פרטי הנוסע והנסיעה')}</h3>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                                        <div>
                                            <label className="block text-xs font-semibold text-slate-600 mb-2">{t('שם מלא')}</label>
                                            <ShakeInput isInvalid={!!errors.customerName} {...register('customerName')} placeholder={t('שם הלקוח')} className={`w-full p-3 bg-white border ${errors.customerName ? 'border-red-500' : 'border-slate-200'} rounded-md focus:ring-4 focus:ring-[#FACC15]/20 outline-none font-medium text-slate-800 transition-all`} />
                                            {errors.customerName && <p className="text-red-500 text-xs mt-2 font-bold">{errors.customerName.message}</p>}
                                        </div>
                                        <div>
                                            <label className="block text-xs font-semibold text-slate-600 mb-2">{t('טלפון נייד')}</label>
                                            <ShakeInput isInvalid={!!errors.customerPhone} {...register('customerPhone')} type="tel" placeholder="050..." className={`w-full p-3 bg-white border ${errors.customerPhone ? 'border-red-500' : 'border-slate-200'} rounded-md focus:ring-4 focus:ring-[#FACC15]/20 outline-none font-medium text-slate-800 text-center tracking-widest transition-all`} dir="ltr" />
                                            {errors.customerPhone && <p className="text-red-500 text-xs mt-2 font-bold">{errors.customerPhone.message}</p>}
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2">
                                        <div className="col-span-1">
                                            <label className="block text-xs font-semibold text-slate-600 mb-2 flex items-center gap-1"><Users size={12} /> {t('נוסעים')}</label>
                                            <select {...register('passengers')} className="w-full p-3 bg-white border border-slate-200 rounded-md focus:ring-4 focus:ring-[#FACC15]/20 outline-none font-medium text-slate-800">
                                                {[1, 2, 3, 4, '5+'].map(num => <option key={num} value={num}>{num}</option>)}
                                            </select>
                                        </div>
                                        <div className="col-span-1">
                                            <label className="block text-xs font-semibold text-slate-600 mb-2 flex items-center gap-1"><Briefcase size={12} /> {t('מזוודות')}</label>
                                            <select {...register('luggage')} className="w-full p-3 bg-white border border-slate-200 rounded-md focus:ring-4 focus:ring-[#FACC15]/20 outline-none font-medium text-slate-800">
                                                {[0, 1, 2, 3, 4, '5+'].map(num => <option key={num} value={num}>{num}</option>)}
                                            </select>
                                        </div>
                                        <div className="col-span-2">
                                            <label className="block text-xs font-semibold text-slate-600 mb-2 flex items-center gap-1"><Plane size={12} /> {t('טיסה (אופציונלי)')}</label>
                                            <input {...register('flightNumber')} placeholder="LY001" className="w-full p-3 bg-white border border-slate-200 rounded-md focus:ring-4 focus:ring-[#FACC15]/20 outline-none font-medium text-slate-800" />
                                        </div>
                                    </div>

                                    <div>
                                        <label className="block text-xs font-semibold text-slate-600 mb-2">{t('הערות כלליות')}</label>
                                        <textarea {...register('pickupNotes')} placeholder={t('הערות לנהג (אפשר להשאיר ריק)')} className="w-full p-3 bg-white border border-slate-200 rounded-md focus:ring-4 focus:ring-[#FACC15]/20 outline-none font-normal text-slate-800 h-24 transition-all" />
                                    </div>

                                    <div>
                                        <label className="block text-xs font-semibold text-slate-600 mb-2 flex items-center gap-1"><CreditCard size={12} /> {t('אמצעי תשלום')}</label>
                                        <select {...register('paymentMethod')} className="w-full p-3 bg-white border border-slate-200 rounded-lg focus:ring-4 focus:ring-[#FACC15]/20 outline-none font-medium text-slate-900 appearance-none bg-[url('data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23475569%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpolyline%20points%3D%226%209%2012%2015%2018%209%22%3E%3C%2Fpolyline%3E%3C/svg%3E')] bg-[length:1rem] bg-[right_1rem_center] bg-no-repeat">
                                            <option value="cash">{t('מזומן לנהג')}</option>
                                            <option value="bit">{t('ביט / פייבוקס')}</option>
                                            <option value="credit">{t('כרטיס אשראי')}</option>
                                        </select>
                                        <p className="mt-2 text-xs text-slate-500">{t('התשלום מתבצע ישירות מול הנהג. האתר אינו גובה תשלום מהנוסע.')}</p>
                                    </div>
                                </div>
                                    
                                    {/* Price Calculation Dashboard - Premium */}
                                    <motion.div
                                        layout
                                        initial={shouldReduceMotion ? false : { scale: 0.98, opacity: 0 }}
                                        animate={{ scale: 1, opacity: 1 }}
                                        transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: "easeOut" }}
                                        className="passenger-order-price-card surface-card p-5 sm:p-6"
                                    >
                                        <h3 className="font-semibold text-xl text-slate-800 mb-4">{t('סיכום מחיר')}</h3>
                                        <div className="mb-5">
                                            <BiddingSlider
                                                basePrice={hasFreshPrice ? Math.max(price, 0) : 0}
                                                onBidChange={setTipAmount}
                                                showTotal={false}
                                                reducedMotion={Boolean(shouldReduceMotion)}
                                            />
                                        </div>
                                        {/* Show error when price calculation had an issue or still 0 after attempt */}
                                        {errorMessage && status === 'error' && !hasFreshPrice && (
                                            <div className="bg-red-50 text-red-600 p-4 rounded-2xl text-sm text-center border border-red-100 font-bold flex items-center justify-center gap-2 mb-3">
                                                <XCircle size={16} /> {errorMessage}
                                            </div>
                                        )}
                                        {!hasFreshPrice && !isLoading && !isCalculating && !hasCompleteOrderForPricing && (
                                            <p className="text-amber-700 text-xs font-bold text-center mb-4">{t('יש להשלים את פרטי החובה לפני חישוב המחיר.')}</p>
                                        )}
                                        {hasFreshPrice ? (
                                            <motion.div
                                                initial={shouldReduceMotion ? false : { y: 8, opacity: 0 }}
                                                animate={{ y: 0, opacity: 1 }}
                                                transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: "easeOut" }}
                                                className="border-t border-slate-200 pt-5"
                                            >
                                                <div className="space-y-3 text-sm">
                                                    <div className="flex items-center justify-between gap-3 text-slate-600">
                                                        <span>{t('מחיר הנסיעה')}</span>
                                                        <span dir="ltr">₪{price}</span>
                                                    </div>
                                                    {tipAmount > 0 && (
                                                        <div className="flex items-center justify-between gap-3 text-slate-600">
                                                            <span>{t('תמריץ לנהג')}</span>
                                                            <span dir="ltr">+₪{tipAmount}</span>
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="passenger-order-total mt-4 flex items-end justify-between gap-3 border-t border-slate-200 pt-4">
                                                    <p className="text-sm font-semibold text-slate-600">{t('סה״כ לתשלום משוער')}</p>
                                                    <p className="text-4xl font-bold text-slate-900 tracking-tight" dir="ltr">₪{price + tipAmount}</p>
                                                </div>
                                                {priceError && (
                                                    <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
                                                        {priceError}
                                                    </div>
                                                )}
                                                <div className="mt-4 flex flex-wrap gap-2 text-sm font-medium text-slate-600">
                                                    <span className="rounded-lg bg-slate-100 px-3 py-2">{distanceText || '--'}</span>
                                                    <span className="rounded-lg bg-slate-100 px-3 py-2">{durationText || '--'}</span>
                                                </div>
                                                <button type="button" onClick={() => handleManualCompute(false)} className="text-sm text-blue-700 font-semibold hover:underline mt-5 flex items-center justify-center gap-2">
                                                    <Search size={14} /> {t('עדכון המחיר (לאחר שינוי היעד)')}
                                                </button>
                                            </motion.div>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => handleManualCompute(false)}
                                                disabled={isLoading || isCalculating || !hasCompleteOrderForPricing}
                                                className={`btn-premium-accent w-full text-xl shadow-[0_20px_40px_-5px_rgba(245,158,11,0.4)] ${!hasCompleteOrderForPricing ? 'opacity-60 cursor-not-allowed' : ''}`}
                                            >
                                                {isLoading || isCalculating ? <><Loader2 className="animate-spin" size={28} /> {t('מחשב נתונים...')}</> : <><DollarSign size={28} /> {t('צפה במחיר סופי')}</>}
                                            </button>
                                        )}
                                    </motion.div>
                                </div>
                                {status === 'error' && (
                                    <div className="bg-red-50 text-red-600 p-4 rounded-lg text-sm text-center border border-red-100 font-semibold flex items-center justify-center gap-2">
                                        <XCircle size={18} /> {errorMessage || t('אירעה שגיאה, נסו שוב.')}
                                    </div>
                                )}

                                <div className="mt-6 flex flex-col items-center gap-1">
                                    <PassengerVoiceButton
                                        label={t('אשרו את ההזמנה בקול')}
                                        onTranscript={handleVoiceOrderConfirmation}
                                    />
                                    <p className="text-center text-xs font-medium text-slate-600">{t('לאישור בקול, לחצו ואמרו: אשר הזמנה.')}</p>
                                </div>
                                <div className="passenger-order-actions grid grid-cols-[minmax(96px,0.75fr)_minmax(0,2.25fr)] gap-3 mt-6 sm:flex sm:gap-4 sm:mt-8">
                                    <button type="button" onClick={prevStep} className="btn-outline min-h-14 rounded-lg py-3.5 text-sm font-semibold sm:w-1/4">
                                        {t('חזרה')}
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={isLoading || isSubmitting || isCalculating || !hasFreshPrice}
                                        className={`passenger-order-next-button btn-premium min-h-14 w-full rounded-lg text-base sm:w-3/4 sm:text-lg ${isLoading || isSubmitting || isCalculating || !hasFreshPrice ? 'opacity-60 cursor-not-allowed' : 'shadow-[0_12px_24px_-12px_rgba(37,99,235,0.3)]'}`}
                                    >
                                        {isLoading || isSubmitting
                                            ? <><Loader2 className="animate-spin" size={20} /> {t('שולחים את ההזמנה...')}</>
                                            : !hasFreshPrice
                                                ? t('יש לחשב מחיר')
                                                : <><CheckCircle size={20} /> {t('הזמינו מונית עכשיו')}</>}
                                    </button>
                                </div>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </form>

                {/* E-E-A-T & Trust Signals Section */}
                <div className="passenger-order-trust border-t border-slate-200 bg-slate-50 p-6 text-center rounded-b-2xl mt-2 relative z-10">
                    <div className="flex flex-wrap justify-center gap-4 mb-4">
                        <div className="flex items-center gap-1.5 text-xs text-slate-700 font-bold bg-white px-3 py-1.5 rounded-xl shadow-sm border border-slate-200">
                            <CheckCircle size={14} className="text-emerald-500" />
                            <span>{t('פרטי מסלול לפני שליחה')}</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-slate-700 font-bold bg-white px-3 py-1.5 rounded-xl shadow-sm border border-slate-200">
                            <Search size={14} className="text-blue-500" />
                            <span>{t('צפייה בפרטי מחיר')}</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-slate-700 font-bold bg-white px-3 py-1.5 rounded-xl shadow-sm border border-slate-200">
                            <Clock size={14} className="text-amber-500" />
                            <span>{t('בחירת מועד נסיעה')}</span>
                        </div>
                    </div>
                    <p className="text-slate-700 text-[11px] max-w-sm mx-auto leading-relaxed font-medium">
                        {t('פרטי המחיר, הנהג והנסיעה הזמינים יוצגו בהתאם להזמנה.')} <Link to="/about" className="text-blue-800 font-bold hover:underline">{t('קראו עוד עלינו')}</Link>.
                    </p>
                </div>
            </div>
        </div>
    );
};
