import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link, useNavigate, useParams, useLocation } from 'react-router-dom';
import { Helmet, HelmetProvider } from 'react-helmet-async';
import { ErrorBoundary } from '../components/ErrorBoundary';
import {
    clearPassengerSession,
    extractRecentRoutes,
    forgetPassengerSessionCheck,
    getPassengerHistory,
    isActiveOrderStatus,
    isPassengerSessionFresh,
    saveRecentRoutes,
    verifyPassengerSession,
} from '../services/passengerApi';
import {
    registerPassengerWithEmail,
    loginPassengerWithEmail,
    loginPassengerWithGoogle,
    checkGoogleRedirectResult,
    completePassengerPhoneRegistration,
    resetPassengerPasswordEmail,
    PassengerAuthResult,
} from '../services/passengerAuth';
import { normalizePhone, isValidPhone } from '../utils/phone';
import { PASSENGER_ROUTES } from '../config/routes';
import { getStatusConfig } from '../config/statusConfig';
import { PassengerI18nProvider, usePassengerI18n } from '../config/passengerI18n';
import { PassengerLanguageSwitcher } from '../components/PassengerLanguageSwitcher';
import { PassengerPublicFooter } from '../components/PassengerPublicFooter';
import { ConfirmationModal } from '../components/ConfirmationModal';
import { Car, CarFront, User, MapPin, Loader2, AlertCircle, LogOut, Clock, ShieldCheck, MapIcon, ChevronLeft, ArrowLeft, ArrowUpLeft, CircleDollarSign, Route as RouteIcon, Volume2, MessageCircle, RefreshCw, WifiOff, Info, Pause, Play } from 'lucide-react';
import { RateRide } from '../pages/RateRide';
import { TaxiLoadingScreen } from '../components/TaxiLoadingScreen';
import type { Order } from '../types';
import { blogArticles } from '../data/blogArticles';

// Lazy-loaded pages
const CustomerOrder = lazy(() => import('../pages/CustomerOrder').then(m => ({ default: m.CustomerOrder })));
const OrderStatus = lazy(() => import('../pages/OrderStatus').then(m => ({ default: m.OrderStatus })));
const PassengerProfile = lazy(() => import('../pages/PassengerProfile').then(m => ({ default: m.PassengerProfile })));
const PrivacyPolicy = lazy(() => import('../pages/PrivacyPolicy').then(m => ({ default: m.PrivacyPolicy })));
const TermsOfUse = lazy(() => import('../pages/TermsOfUse').then(m => ({ default: m.TermsOfUse })));
const SmartUIPreview = lazy(() => import('../pages/SmartUIPreview').then(m => ({ default: m.SmartUIPreview })));
const CompareTaxis = lazy(() => import('../pages/CompareTaxis').then(m => ({ default: m.CompareTaxis })));
const FAQ = lazy(() => import('../pages/FAQ').then(m => ({ default: m.FAQ })));
const Blog = lazy(() => import('../pages/Blog').then(m => ({ default: m.Blog })));
const BlogPost = lazy(() => import('../pages/BlogPost').then(m => ({ default: m.BlogPost })));
const About = lazy(() => import('../pages/About').then(m => ({ default: m.About })));
const Services = lazy(() => import('../pages/Services').then(m => ({ default: m.Services })));
const NotFound = lazy(() => import('../pages/NotFound').then(m => ({ default: m.NotFound })));
const LoadingSpinner: React.FC = () => {
    const { t, direction } = usePassengerI18n();
    return <TaxiLoadingScreen label={t('טוען...')} theme="light" dir={direction} />;
};

const PassengerRouteEffects: React.FC = () => {
    const { pathname } = useLocation();
    const { t } = usePassengerI18n();
    const routePath = pathname.replace(/\/+$/, '') || '/';
    const indexablePaths = [
        PASSENGER_ROUTES.home,
        PASSENGER_ROUTES.about,
        PASSENGER_ROUTES.services,
        PASSENGER_ROUTES.compare,
        PASSENGER_ROUTES.faq,
        PASSENGER_ROUTES.blog
    ];
    const isIndexable = indexablePaths.includes(routePath as typeof indexablePaths[number])
        || blogArticles.some(article => routePath === `${PASSENGER_ROUTES.blog}/${article.slug}`);
    const isHome = routePath === PASSENGER_ROUTES.home;
    const homeTitle = `${t('הזמנת מונית')} | TAXIPRO`;
    const homeDescription = 'נסיעות חכמות, יחד ובקלות. מזינים נקודת איסוף ויעד, בודקים אומדן מחיר לפני שליחת הבקשה, ועוקבים אחר הסטטוס ופרטי הנהג כשהם זמינים.';
    const homeUrl = 'https://taxi-pro-il.netlify.app/';
    const brandImageUrl = `${homeUrl}branding/taxipro-og-image.png`;

    useEffect(() => {
        window.scrollTo({ top: 0, behavior: 'instant' });
    }, [pathname]);

    const title = routePath.startsWith('/blog/')
        ? t('מגזין TAXIPRO')
        : routePath === PASSENGER_ROUTES.order
            ? t('הזמנת מונית')
            : routePath === PASSENGER_ROUTES.trackOrder
                ? t('מעקב נסיעה')
                : routePath === PASSENGER_ROUTES.profile
                    ? t('הפרופיל שלי')
                    : routePath === PASSENGER_ROUTES.rateRide
                        ? t('דירוג נסיעה')
                        : routePath === PASSENGER_ROUTES.privacyPolicy
                            ? t('מדיניות פרטיות')
                            : routePath === PASSENGER_ROUTES.termsOfUse
                                ? t('תקנון שימוש באפליקציית TAXIPRO-IL')
                            : routePath === PASSENGER_ROUTES.about
                                ? t('אודות TAXIPRO')
                                : routePath === PASSENGER_ROUTES.services
                                    ? t('השירותים שלנו')
                                    : routePath === PASSENGER_ROUTES.faq
                                        ? t('שאלות נפוצות')
                                        : routePath === PASSENGER_ROUTES.compare
                                            ? t('אפשרויות הנסיעה')
                                            : routePath === PASSENGER_ROUTES.blog
                                                ? t('מגזין המוניות')
                                                : routePath === PASSENGER_ROUTES.home
                                                    ? t('הזמנת מונית')
                                                    : t('העמוד לא נמצא');

    return (
        <Helmet>
            <title>{title} | TAXIPRO</title>
            {isHome && (
                <>
                    <meta name="description" content={homeDescription} />
                    <link rel="canonical" href={homeUrl} />
                    <meta property="og:type" content="website" />
                    <meta property="og:url" content={homeUrl} />
                    <meta property="og:title" content={homeTitle} />
                    <meta property="og:description" content={homeDescription} />
                    <meta property="og:image" content={brandImageUrl} />
                    <meta property="og:image:type" content="image/png" />
                    <meta property="og:image:width" content="1200" />
                    <meta property="og:image:height" content="630" />
                    <meta property="og:image:alt" content="TAXIPRO — נסיעות חכמות, יחד ובקלות" />
                    <meta name="twitter:card" content="summary_large_image" />
                    <meta name="twitter:image" content={brandImageUrl} />
                    <meta name="twitter:image:alt" content="TAXIPRO — נסיעות חכמות, יחד ובקלות" />
                    <script type="application/ld+json">
                        {JSON.stringify({
                            '@context': 'https://schema.org',
                            '@graph': [
                                {
                                    '@type': 'Organization',
                                    '@id': `${homeUrl}#organization`,
                                    name: 'TAXIPRO',
                                    url: homeUrl,
                                    logo: {
                                        '@type': 'ImageObject',
                                        url: `${homeUrl}branding/taxipro-logo-flat.svg`
                                    }
                                },
                                {
                                    '@type': 'WebSite',
                                    '@id': `${homeUrl}#website`,
                                    name: 'TAXIPRO',
                                    url: homeUrl,
                                    inLanguage: 'he-IL'
                                }
                            ]
                        })}
                    </script>
                </>
            )}
            {!isIndexable && <meta name="robots" content="noindex, nofollow" />}
        </Helmet>
    );
};

type PassengerAccess = 'checking' | 'valid' | 'unreachable' | 'rejected' | 'guest';

/** Why the login screen is being shown, passed through router state. */
type AuthNotice = 'expired' | 'required';

const readStoredSession = () => ({
    phone: localStorage.getItem('taxi_passenger_phone') || '',
    token: localStorage.getItem('taxi_passenger_token') || '',
});

/**
 * Gate for pages that need a logged-in passenger.
 * - While the server is being asked: a loading screen (never a blank page).
 * - No answer (offline / timeout): a retry screen. The user stays logged in.
 * - The server refuses the session: stored credentials are removed and the
 *   login screen explains that a new login is needed.
 */
const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { t, direction } = usePassengerI18n();
    const [attempt, setAttempt] = useState(0);
    const [access, setAccess] = useState<PassengerAccess>(() => {
        const { phone, token } = readStoredSession();
        if (!phone) return 'guest';
        return isPassengerSessionFresh(phone, token) ? 'valid' : 'checking';
    });

    useEffect(() => {
        const { phone, token } = readStoredSession();
        if (!phone) {
            setAccess('guest');
            return;
        }
        if (isPassengerSessionFresh(phone, token)) {
            setAccess('valid');
            return;
        }
        let cancelled = false;
        setAccess('checking');
        void verifyPassengerSession(phone, token).then(result => {
            if (cancelled) return;
            if (result === 'rejected') clearPassengerSession();
            setAccess(result);
        });
        return () => { cancelled = true; };
    }, [attempt]);

    useEffect(() => {
        // Logging out in another tab must also close this one.
        const handleStorage = (event: StorageEvent) => {
            if (event.key === 'taxi_passenger_phone' && !event.newValue) setAccess('guest');
        };
        window.addEventListener('storage', handleStorage);
        return () => window.removeEventListener('storage', handleStorage);
    }, []);

    if (access === 'checking') {
        return <TaxiLoadingScreen label={t('בודקים את החיבור...')} theme="light" dir={direction} />;
    }
    if (access === 'unreachable') {
        return (
            <main className="passenger-state-screen" dir={direction}>
                <section className="passenger-state-card" role="alert">
                    <div className="passenger-state-icon" aria-hidden="true"><WifiOff size={30} /></div>
                    <h1>{t('אין חיבור לשרת')}</h1>
                    <p>{t('לא הצלחנו לבדוק את החיבור שלכם. בדקו את האינטרנט ונסו שוב.')}</p>
                    <div className="tp-action-stack">
                        <button type="button" className="tp-cta" onClick={() => setAttempt(current => current + 1)}>
                            <RefreshCw size={22} aria-hidden="true" />
                            {t('נסו שוב')}
                        </button>
                        <Link to={PASSENGER_ROUTES.home} className="tp-action-quiet">{t('חזרה לדף הבית')}</Link>
                    </div>
                </section>
            </main>
        );
    }
    if (access === 'rejected' || access === 'guest') {
        const authNotice: AuthNotice = access === 'rejected' ? 'expired' : 'required';
        return <Navigate to={PASSENGER_ROUTES.home} replace state={{ authNotice }} />;
    }
    return <>{children}</>;
};

const OrderRouteRedirect = () => <Navigate to={PASSENGER_ROUTES.order} replace />;

const PassengerRideDetailsRedirect: React.FC = () => {
    const { orderId } = useParams<{ orderId: string }>();
    if (!orderId) return <Navigate to={PASSENGER_ROUTES.profile} replace />;
    return <Navigate to={`${PASSENGER_ROUTES.trackOrder}?orderId=${encodeURIComponent(orderId)}`} replace />;
};

// ==========================================
// REDESIGNED: Passenger Landing Page (Native Mobile UX)
// ==========================================
const WELCOME_CAROUSEL_INTERVAL_MS = 3000;

const PassengerLanding: React.FC = () => {
    const navigate = useNavigate();
    const { t, direction } = usePassengerI18n();
    const location = useLocation();
    const authNotice = (location.state as { authNotice?: AuthNotice } | null)?.authNotice;
    // Read synchronously so a logged-in passenger never sees the login screen flash.
    const [isLoggedIn, setIsLoggedIn] = useState(() => Boolean(
        localStorage.getItem('taxi_passenger_phone') &&
        localStorage.getItem('taxi_passenger_token')
    ));
    const [sessionRevision, setSessionRevision] = useState(0);
    const [phone, setPhone] = useState('');
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [authStep, setAuthStep] = useState<'welcome' | 'auth' | 'complete-phone'>('welcome');
    const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
    const [welcomeSlide, setWelcomeSlide] = useState(0);
    const [isWelcomeAutoPlayPaused, setIsWelcomeAutoPlayPaused] = useState(false);
    const welcomeSwipeStartRef = useRef<{ x: number; y: number } | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isGoogleLoading, setIsGoogleLoading] = useState(false);
    const [isResettingPassword, setIsResettingPassword] = useState(false);
    const [resetNotice, setResetNotice] = useState('');
    const isLoading = isSubmitting || isGoogleLoading;
    const [error, setError] = useState('');
    const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
    const [activeOrder, setActiveOrder] = useState<Order | null>(null);
    const [welcomePlayed, setWelcomePlayed] = useState(false);
    const [welcomePlaying, setWelcomePlaying] = useState(false);
    const [welcomeSpeechError, setWelcomeSpeechError] = useState('');
    const welcomeAudioRef = useRef<HTMLAudioElement>(null);
    const welcomeAudioStartedRef = useRef(false);
    const welcomeAttemptRef = useRef(false);
    const welcomeFallbackStartedRef = useRef(false);
    const welcomeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

    useEffect(() => {
        if (isLoggedIn || authStep !== 'welcome' || isWelcomeAutoPlayPaused) return;
        const timer = window.setInterval(() => {
            setWelcomeSlide(current => current === 0 ? 1 : 0);
        }, WELCOME_CAROUSEL_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [authStep, isLoggedIn, isWelcomeAutoPlayPaused, welcomeSlide]);

    const handleWelcomeSwipeStart = (event: React.TouchEvent<HTMLDivElement>) => {
        const touch = event.touches[0];
        if (touch) welcomeSwipeStartRef.current = { x: touch.clientX, y: touch.clientY };
    };

    const handleWelcomeSwipeEnd = (event: React.TouchEvent<HTMLDivElement>) => {
        const start = welcomeSwipeStartRef.current;
        const touch = event.changedTouches[0];
        welcomeSwipeStartRef.current = null;
        if (!start || !touch) return;

        const deltaX = touch.clientX - start.x;
        const deltaY = touch.clientY - start.y;
        if (Math.abs(deltaX) < 50 || Math.abs(deltaX) <= Math.abs(deltaY)) return;
        setWelcomeSlide(current => current === 0 ? 1 : 0);
    };

    const finishWelcomeGreeting = () => {
        welcomeAttemptRef.current = false;
        setWelcomePlaying(false);
        setWelcomePlayed(true);
        setWelcomeSpeechError('');
    };

    const failWelcomeGreeting = (message: string) => {
        welcomeAttemptRef.current = false;
        setWelcomePlaying(false);
        setWelcomePlayed(false);
        setWelcomeSpeechError(t(message));
    };

    const playSpeechFallback = () => {
        if (welcomeFallbackStartedRef.current || welcomeAudioStartedRef.current) return;
        welcomeFallbackStartedRef.current = true;
        welcomeAudioRef.current?.pause();
        if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
            failWelcomeGreeting('לא ניתן להשמיע את הברכה. נסו שוב.');
            return;
        }

        try {
            window.speechSynthesis.cancel();
            const greeting = new SpeechSynthesisUtterance('שמחים שבחרתם בנו. מוזמנים למלא את ההזמנה ולצאת לדרך.');
            greeting.lang = 'he-IL';
            const voices = window.speechSynthesis.getVoices();
            const hebrewVoice = voices.find(voice => voice.lang.toLowerCase() === 'he-il' && /asaf/i.test(voice.name))
                ?? voices.find(voice => voice.lang.toLowerCase() === 'he-il');
            if (hebrewVoice) greeting.voice = hebrewVoice;
            greeting.onstart = () => setWelcomePlaying(true);
            greeting.onend = finishWelcomeGreeting;
            greeting.onerror = () => failWelcomeGreeting('לא ניתן להשמיע את הברכה. נסו שוב.');
            welcomeUtteranceRef.current = greeting;
            window.speechSynthesis.speak(greeting);
        } catch (speechError) {
            console.warn('[PassengerLanding] Welcome speech fallback failed:', speechError);
            failWelcomeGreeting('לא ניתן להשמיע את הברכה. נסו שוב.');
        }
    };

    const playWelcomeGreeting = () => {
        if (welcomePlayed || welcomeAttemptRef.current) return;
        const audio = welcomeAudioRef.current;
        if (!audio) {
            failWelcomeGreeting('לא ניתן להשמיע את הברכה. נסו שוב.');
            return;
        }

        welcomeAttemptRef.current = true;
        welcomeAudioStartedRef.current = false;
        welcomeFallbackStartedRef.current = false;
        setWelcomePlaying(true);
        setWelcomeSpeechError('');
        try {
            if ('speechSynthesis' in window) window.speechSynthesis.cancel();
            audio.currentTime = 0;
        } catch (resetError) {
            console.warn('[PassengerLanding] Could not reset welcome playback:', resetError);
        }

        try {
            const playResult = audio.play();
            void playResult.catch(error => {
                console.warn('[PassengerLanding] Welcome audio could not be played:', error);
                if (!welcomeAudioStartedRef.current) playSpeechFallback();
                else failWelcomeGreeting('לא ניתן להשמיע את הברכה. נסו שוב.');
            });
        } catch (audioError) {
            console.warn('[PassengerLanding] Welcome audio playback failed:', audioError);
            playSpeechFallback();
        }
    };

    const handleWelcomeAudioPlaying = () => {
        welcomeAudioStartedRef.current = true;
        welcomeUtteranceRef.current = null;
        setWelcomePlaying(true);
        setWelcomeSpeechError('');
    };

    const handleWelcomeAudioEnded = () => {
        welcomeUtteranceRef.current = null;
        finishWelcomeGreeting();
    };

    const handleWelcomeAudioError = () => {
        if (!welcomeAttemptRef.current) return;
        if (!welcomeAudioStartedRef.current) {
            playSpeechFallback();
            return;
        }
        failWelcomeGreeting('לא ניתן להשמיע את הברכה. נסו שוב.');
    };

    useEffect(() => () => {
        welcomeAudioRef.current?.pause();
        welcomeUtteranceRef.current = null;
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    }, []);

    const finalizePassengerSession = (result: PassengerAuthResult) => {
        if (result.needsPhone) {
            setName(result.name || '');
            setEmail(result.email || '');
            setAuthStep('complete-phone');
            setError('');
            return;
        }
        const verifiedPhone = normalizePhone(result.phone);
        if (!isValidPhone(verifiedPhone)) {
            throw new Error(t('מספר הטלפון אינו תקין'));
        }
        forgetPassengerSessionCheck();
        localStorage.setItem('taxi_passenger_phone', verifiedPhone);
        localStorage.setItem('taxi_passenger_token', result.token);
        localStorage.setItem('taxi_passenger_profile', JSON.stringify({
            name: result.name || t('נוסע'),
            phone: verifiedPhone,
            email: result.email || '',
            totalRides: Number(result.totalRides || 0),
            memberSince: result.memberSince || '',
        }));
        setPhone(verifiedPhone);
        setPassword('');
        setAuthStep('welcome');
        setIsLoggedIn(true);
        navigate(PASSENGER_ROUTES.order);
    };

    // Complete Google Sign-In redirect flow if returning from mobile redirect.
    useEffect(() => {
        if (isLoggedIn) return;
        let cancelled = false;
        void checkGoogleRedirectResult()
            .then(result => {
                if (!cancelled && result) finalizePassengerSession(result);
            })
            .catch(err => {
                if (!cancelled) {
                    setAuthStep('auth');
                    setError(err instanceof Error ? err.message : t('שגיאה בהתחברות עם Google'));
                }
            });
        return () => { cancelled = true; };
    }, [isLoggedIn]);

    useEffect(() => {
        const handleStorage = (event: StorageEvent) => {
            if (event.key !== 'taxi_passenger_phone' && event.key !== 'taxi_passenger_token') return;
            const hasSession = Boolean(
                localStorage.getItem('taxi_passenger_phone') &&
                localStorage.getItem('taxi_passenger_token')
            );
            setIsLoggedIn(hasSession);
            setSessionRevision(revision => revision + 1);
            if (!hasSession) setActiveOrder(null);
        };
        window.addEventListener('storage', handleStorage);
        return () => window.removeEventListener('storage', handleStorage);
    }, []);

    const handleEmailAuthSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (isLoading) return;
        setIsSubmitting(true);
        setError('');
        setResetNotice('');
        try {
            const result = authMode === 'register'
                ? await registerPassengerWithEmail({ name, phone, email, password })
                : await loginPassengerWithEmail({ email, password });
            finalizePassengerSession(result);
        } catch (err) {
            setError(err instanceof Error ? err.message : t('שגיאה בהתחברות'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleGoogleAuth = async () => {
        if (isLoading) return;
        setIsGoogleLoading(true);
        setError('');
        setResetNotice('');
        try {
            const result = await loginPassengerWithGoogle();
            if (result) finalizePassengerSession(result);
        } catch (err) {
            setError(err instanceof Error ? err.message : t('שגיאה בהתחברות עם Google'));
        } finally {
            setIsGoogleLoading(false);
        }
    };

    const handleCompletePhoneSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (isLoading) return;
        setIsSubmitting(true);
        setError('');
        try {
            const result = await completePassengerPhoneRegistration({ phone, name });
            finalizePassengerSession(result);
        } catch (err) {
            setError(err instanceof Error ? err.message : t('שגיאה בשמירת מספר הטלפון'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleForgotPassword = async () => {
        if (isResettingPassword || isLoading) return;
        setIsResettingPassword(true);
        setError('');
        setResetNotice('');
        try {
            await resetPassengerPasswordEmail(email);
            setResetNotice(t('קישור לאיפוס סיסמה נשלח לכתובת האימייל שלך.'));
        } catch (err) {
            setError(err instanceof Error ? err.message : t('שגיאה בשליחת מייל איפוס סיסמה'));
        } finally {
            setIsResettingPassword(false);
        }
    };

    // Home shows the ride that is currently in progress, and warms the
    // "recent routes" shortcut used by the order page.
    useEffect(() => {
        if (!isLoggedIn) return;
        let cancelled = false;
        void getPassengerHistory(1, 20).then(response => {
            if (cancelled || !response.ok || !response.data) return;
            const items: Order[] = Array.isArray(response.data.items) ? response.data.items : [];
            setActiveOrder(items.find(item => isActiveOrderStatus(item.status)) || null);
            saveRecentRoutes(extractRecentRoutes(items));
        });
        return () => { cancelled = true; };
    }, [isLoggedIn, sessionRevision]);

    const handleLogout = () => {
        clearPassengerSession();
        setShowLogoutConfirm(false);
        setActiveOrder(null);
        setIsLoggedIn(false);
        setPhone('');
        setEmail('');
        setPassword('');
        setResetNotice('');
    };

    // Dashboard State
    if (isLoggedIn) {
        const profileRaw = localStorage.getItem('taxi_passenger_profile');
        let profile = { name: "נוסע", totalRides: 0 };
        if (profileRaw) {
            try {
                const savedProfile = JSON.parse(profileRaw);
                profile = {
                    name: typeof savedProfile.name === 'string' && savedProfile.name.trim() ? savedProfile.name : 'נוסע',
                    totalRides: Number.isFinite(Number(savedProfile.totalRides)) ? Number(savedProfile.totalRides) : 0
                };
            } catch {
                profile = { name: 'נוסע', totalRides: 0 };
            }
        }
        const activeOrderTrackingPath = activeOrder
            ? `${PASSENGER_ROUTES.trackOrder}?orderId=${encodeURIComponent(String(activeOrder.orderId))}`
            : PASSENGER_ROUTES.trackOrder;
        return (
            <div className="passenger-home min-h-screen pb-24 font-sans text-slate-900" dir={direction}>
                <div className="passenger-home-statusbar h-10 bg-slate-900" aria-hidden="true"></div>

                <header className="passenger-home-header bg-slate-900 text-white px-6 pb-12 pt-4 rounded-b-[2.5rem] shadow-2xl relative overflow-hidden">
                    <div className="absolute -top-10 -right-10 w-40 h-40 bg-yellow-400 opacity-10 rounded-full blur-3xl"></div>
                    <div className="passenger-home-inner relative z-10">
                        <div className="passenger-home-topline flex justify-between items-center mb-6 gap-4">
                            <div className="flex items-center gap-3">
                                <div className="w-12 h-12 bg-yellow-400 rounded-2xl flex items-center justify-center text-slate-900 shadow-lg shrink-0 overflow-hidden">
                                    <img src="/branding/taxipro-icon.svg" alt="" aria-hidden="true" className="h-full w-full object-cover" />
                                </div>
                                <div>
                                    <p className="text-slate-300 text-xs font-bold uppercase tracking-widest">TAXIPRO</p>
                                    <h1 className="text-xl sm:text-2xl font-black">{t('שלום')}, {profile.name.trim().split(/\s+/)[0] || t('נוסע')}</h1>
                                </div>
                            </div>
                        </div>

                        <div className="passenger-home-summary bg-white/5 border border-white/10 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
                            <div className="flex items-center gap-3">
                                <Clock className="text-yellow-400" size={18} />
                                <span className="text-sm font-bold">{t('הנסיעות שלך במקום אחד')}</span>
                            </div>
                            <div className="flex items-center gap-2 text-sm font-bold text-slate-200">
                                <span className="text-xl font-black text-white">{profile.totalRides}</span>
                                <span>{t('נסיעות בחשבון')}</span>
                            </div>
                        </div>
                    </div>
                </header>

                <main className="passenger-home-content max-w-6xl mx-auto px-4 sm:px-6 -mt-8 relative z-20 space-y-4">
                    {activeOrder && (
                        <Link to={activeOrderTrackingPath} className="passenger-home-active-ride">
                            <span className="passenger-home-active-ride-icon" aria-hidden="true"><Car size={26} strokeWidth={2.4} /></span>
                            <span className="passenger-home-active-ride-copy">
                                <span className="passenger-home-active-ride-eyebrow">{t('הנסיעה שלך')}</span>
                                <strong>{t(getStatusConfig(String(activeOrder.status)).label)}</strong>
                                <span className="passenger-home-active-ride-route">{activeOrder.pickupAddress} ← {activeOrder.destinationAddress}</span>
                            </span>
                            <span className="passenger-home-active-ride-go">{t('למעקב')}<ChevronLeft size={20} strokeWidth={3} aria-hidden="true" className={direction === 'ltr' ? 'rotate-180' : ''} /></span>
                        </Link>
                    )}

                    <Link to={PASSENGER_ROUTES.order} className="passenger-home-order-cta group bg-yellow-400 p-6 rounded-3xl shadow-xl shadow-yellow-400/20 flex items-center gap-5 active:scale-95 transition-all">
                        <div className="w-16 h-16 bg-slate-900 rounded-2xl flex items-center justify-center text-yellow-400 shadow-inner">
                            <MapPin size={32} strokeWidth={2.5} />
                        </div>
                        <div className="flex-1">
                            <h2 className="text-2xl font-black text-slate-900 leading-tight">{t('לאן נוסעים?')}</h2>
                            <p className="text-slate-800 text-base font-bold">{t('להזמנת נסיעה עכשיו')}</p>
                        </div>
                        <div className="w-10 h-10 bg-white/30 rounded-full flex items-center justify-center text-slate-900 group-hover:translate-x-[-5px] transition-transform">
                            <ChevronLeft size={24} strokeWidth={3} className={direction === 'ltr' ? 'rotate-180' : ''} />
                        </div>
                    </Link>

                    <div className="grid grid-cols-2 gap-4">
                        <Link to={activeOrderTrackingPath} className="passenger-home-shortcut bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col items-center text-center gap-2 active:scale-95 transition-all">
                            <div className="w-12 h-12 bg-blue-50 text-blue-500 rounded-xl flex items-center justify-center mb-1">
                                <Clock size={24} />
                            </div>
                            <span className="font-black text-base">{t('מעקב נסיעה')}</span>
                            <span className="text-[13px] text-slate-600 font-bold">{t('איפה המונית שלי?')}</span>
                        </Link>
                        <Link to={PASSENGER_ROUTES.profile} className="passenger-home-shortcut bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col items-center text-center gap-2 active:scale-95 transition-all">
                            <div className="w-12 h-12 bg-purple-50 text-purple-500 rounded-xl flex items-center justify-center mb-1">
                                <User size={24} />
                            </div>
                            <span className="font-black text-base">{t('הפרופיל שלי')}</span>
                            <span className="text-[13px] text-slate-600 font-bold">{t('הגדרות והיסטוריה')}</span>
                        </Link>
                    </div>
                </main>

                <section className="passenger-home-secondary max-w-6xl mx-auto px-4 sm:px-6 mt-8">
                    <div className="bg-slate-900 rounded-3xl p-6 sm:p-8 text-white relative overflow-hidden shadow-lg">
                        <div className="relative z-10">
                            <p className="text-amber-300 text-xs font-black tracking-widest mb-2">{t('TAXIPRO · הדרך הפשוטה להזמין')}</p>
                            <h2 className="text-xl sm:text-2xl font-black mb-2">{t('יודעים לאן? אנחנו נעזור עם הדרך.')}</h2>
                            <p className="text-slate-200 text-sm leading-relaxed mb-5 max-w-2xl">{t('מזינים נקודת איסוף ויעד, בודקים את פרטי הנסיעה וממשיכים להזמנה.')}</p>
                            <Link to={PASSENGER_ROUTES.faq} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-amber-400 px-5 py-2 text-sm font-black text-slate-950 hover:bg-amber-300 transition-colors">
                                {t('איך זה עובד?')}
                                <ArrowUpLeft size={16} aria-hidden="true" />
                            </Link>
                        </div>
                        <RouteIcon className="absolute -bottom-8 left-4 h-32 w-32 text-white/10 rotate-12" aria-hidden="true" />
                    </div>
                </section>

                <div className="passenger-home-logout max-w-6xl mx-auto px-4 sm:px-6 mt-6">
                    <button type="button" onClick={() => setShowLogoutConfirm(true)} className="tp-action-quiet">
                        <LogOut size={18} aria-hidden="true" />
                        {t('יציאה מהחשבון')}
                    </button>
                </div>

                <nav aria-label={t('ניווט ראשי לנוסע')} className="passenger-bottom-nav fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-xl border-t border-slate-200 pb-safe z-50 px-6">
                    <div className="max-w-3xl mx-auto flex justify-between py-3">
                        <Link to={PASSENGER_ROUTES.home} aria-current="page" className="flex flex-col items-center gap-1 text-amber-800">
                            <div className="w-12 h-6 bg-yellow-100 rounded-full flex items-center justify-center mb-0.5">
                                <Car size={20} strokeWidth={2.5} />
                            </div>
                            <span className="text-[13px] font-black">{t('ראשי')}</span>
                        </Link>
                        <Link to={PASSENGER_ROUTES.order} className="flex flex-col items-center gap-1 text-slate-700 hover:text-amber-800 transition-colors">
                            <MapIcon size={20} />
                            <span className="text-[13px] font-bold">{t('הזמנה')}</span>
                        </Link>
                        <Link to={PASSENGER_ROUTES.profile} className="flex flex-col items-center gap-1 text-slate-700 hover:text-amber-800 transition-colors">
                            <User size={20} />
                            <span className="text-[13px] font-bold">{t('פרופיל')}</span>
                        </Link>
                    </div>
                </nav>

                <ConfirmationModal
                    isOpen={showLogoutConfirm}
                    type="warning"
                    title={t('לצאת מהחשבון?')}
                    message={t('כדי להיכנס שוב תצטרכו להתחבר עם האימייל או חשבון Google שלכם.')}
                    confirmText={t('יציאה מהחשבון')}
                    cancelText={t('להישאר מחובר')}
                    onConfirm={handleLogout}
                    onCancel={() => setShowLogoutConfirm(false)}
                />
                <PassengerPublicFooter />
            </div>
        );
    }

    // Auth Flow (Native App Style)
    return (
        <div className={`passenger-auth min-h-screen font-sans relative ${authStep === 'welcome' ? 'passenger-auth-welcome' : ''}`} dir={direction}>

            {authStep === 'welcome' && (
                <main className="passenger-welcome-shell">
                    <div
                        className="passenger-welcome-carousel"
                        role="group"
                        aria-label={t('מידע ושירות לנוסעים')}
                        onTouchStart={handleWelcomeSwipeStart}
                        onTouchEnd={handleWelcomeSwipeEnd}
                        onTouchCancel={() => { welcomeSwipeStartRef.current = null; }}
                    >
                        <div
                            className="passenger-welcome-track"
                            style={{ transform: welcomeSlide === 0 ? 'translateX(0)' : 'translateX(-50%)' }}
                        >
                    <section
                        className={`passenger-welcome-hero passenger-welcome-slide ${welcomeSlide === 0 ? 'is-active' : ''}`}
                        aria-hidden={welcomeSlide !== 0}
                        dir={direction}
                    >
                        <div className="passenger-welcome-brand">
                            <div className="passenger-brand-mark" aria-hidden="true">
                                <img src="/branding/taxipro-icon.svg" alt="" className="h-full w-full rounded-[inherit] object-cover" />
                            </div>
                            <span>TAXIPRO <span className="passenger-brand-separator">/</span> {t('נסיעה בראש שקט')}</span>
                        </div>
                        <div className="passenger-welcome-copy">
                            <p className="passenger-kicker"><span></span> {t('הדרך שלך מתחילה כאן')}</p>
                            <h1>{t('TAXIPRO — תכנון והזמנת נסיעה')}</h1>
                            <p className="passenger-welcome-tagline">{t('נסיעות חכמות, יחד ובקלות — בלי ניחושים על המחיר, בלי חוסר ודאות על הנהג.')}</p>
                            <p className="passenger-welcome-description">{t('מזינים נקודת איסוף ויעד, בודקים את פרטי הנסיעה ואת האומדן למחיר, וממשיכים לשליחת בקשת הזמנה. האומדן והאפשרויות שיוצגו עשויים להשתנות בהתאם למסלול ולפרטי ההזמנה.')}</p>
                            <button
                                type="button"
                                onClick={() => {
                                    setAuthMode('register');
                                    setAuthStep('auth');
                                    setError('');
                                    setResetNotice('');
                                }}
                                className="passenger-primary-button mt-5"
                            >
                                {t('להזמנת נסיעה עכשיו')}
                                <ArrowLeft size={18} aria-hidden="true" />
                            </button>
                            <audio
                                ref={welcomeAudioRef}
                                src="/audio/speech.mp3"
                                preload="auto"
                                aria-hidden="true"
                                onPlaying={handleWelcomeAudioPlaying}
                                onEnded={handleWelcomeAudioEnded}
                                onError={handleWelcomeAudioError}
                            />
                            <button
                                                type="button"
                                                onClick={playWelcomeGreeting}
                                                disabled={welcomePlayed || welcomePlaying}
                                                className="passenger-welcome-speech-button"
                            >
                                                <Volume2 size={18} aria-hidden="true" />
                                                {welcomePlayed ? t('הברכה הושמעה') : welcomePlaying ? t('משמיעים ברכה...') : t('השמעת ברכת פתיחה')}
                            </button>
                            {welcomeSpeechError && <p className="passenger-welcome-speech-error" role="alert">{welcomeSpeechError}</p>}
                            <div className="passenger-benefit-list">
                                <div><CircleDollarSign size={18} aria-hidden="true" /><span>{t('אומדן מחיר לפני שליחת בקשת הנסיעה')}</span></div>
                                <div><MapPin size={18} aria-hidden="true" /><span>{t('איסוף ויעד במקום אחד')}</span></div>
                                <div><ShieldCheck size={18} aria-hidden="true" /><span>{t('סטטוס ופרטי נהג כשהם זמינים')}</span></div>
                            </div>
                            <p className="passenger-welcome-description">{t('המחיר המוצג הוא אומדן בלבד. התשלום מתבצע ישירות מול הנהג; האתר אינו גובה תשלום מהנוסע.')}</p>
                        </div>
                        <div className="passenger-route-visual" aria-hidden="true">
                            <div className="passenger-route-heading"><span>{t('המסלול שלך')}</span><span>01 — 02</span></div>
                            <div className="passenger-route-stop"><i className="passenger-route-dot passenger-route-dot-start"></i><div><small>{t('איסוף')}</small><strong>{t('הנקודה שלך')}</strong></div><MapPin size={18} /></div>
                            <div className="passenger-route-connector"></div>
                            <div className="passenger-route-stop"><i className="passenger-route-dot passenger-route-dot-end"></i><div><small>{t('יעד')}</small><strong>{t('הדרך פתוחה')}</strong></div><Car size={18} /></div>
                        </div>
                    </section>
                    <div
                        className={`passenger-welcome-slide passenger-welcome-signup-slide ${welcomeSlide === 1 ? 'is-active' : ''}`}
                        aria-hidden={welcomeSlide !== 1}
                        dir={direction}
                    >
                    <section className="passenger-auth-card">
                        <div className="passenger-auth-card-icon"><ArrowUpLeft size={22} aria-hidden="true" /></div>
                        <p className="passenger-auth-card-eyebrow">{t('מתחילים לנסוע')}</p>
                        <h2>{t('איך תרצו להמשיך?')}</h2>
                        <p className="passenger-auth-card-copy">{t('התחברו לחשבון קיים או צרו חשבון חדש בכמה צעדים.')}</p>
                        <div className="passenger-auth-actions">
                            <button type="button" onClick={() => { setAuthMode('login'); setAuthStep('auth'); setError(''); setResetNotice(''); }} className="passenger-primary-button">
                                {t('התחברות לחשבון')}
                                <ArrowLeft size={18} aria-hidden="true" className={direction === 'ltr' ? 'rotate-180' : ''} />
                            </button>
                            <button type="button" onClick={() => { setAuthMode('register'); setAuthStep('auth'); setError(''); setResetNotice(''); }} className="passenger-secondary-button">
                                <User size={18} aria-hidden="true" />
                                {t('יצירת חשבון חדש')}
                            </button>
                        </div>
                        <p className="passenger-auth-note">{t('הכניסה מאובטחת באמצעות אימייל וסיסמה או חשבון Google.')}</p>
                        <nav aria-label={t('מידע ושירות לנוסעים')} className="passenger-auth-footer-links">
                            <Link to={PASSENGER_ROUTES.faq}>{t('שאלות נפוצות')}</Link>
                            <Link to={PASSENGER_ROUTES.about}>{t('אודות')}</Link>
                            <Link to={PASSENGER_ROUTES.services}>{t('שירותים')}</Link>
                            <Link to={PASSENGER_ROUTES.privacyPolicy}>{t('פרטיות')}</Link>
                            <Link to={PASSENGER_ROUTES.termsOfUse}>{t('תקנון שימוש')}</Link>
                        </nav>
                    </section>
                        </div>
                        </div>
                    </div>
                    <div className="passenger-welcome-carousel-controls">
                        <div className="passenger-welcome-slide-buttons" role="group" aria-label={t('בחירת כרטיס')}>
                            <button
                                type="button"
                                onClick={() => setWelcomeSlide(0)}
                                aria-pressed={welcomeSlide === 0}
                                className={welcomeSlide === 0 ? 'is-active' : ''}
                            >
                                {t('מידע על השירות')}
                            </button>
                            <button
                                type="button"
                                onClick={() => setWelcomeSlide(1)}
                                aria-pressed={welcomeSlide === 1}
                                className={welcomeSlide === 1 ? 'is-active' : ''}
                            >
                                {t('יצירת חשבון חדש')}
                            </button>
                        </div>
                        <button
                            type="button"
                            onClick={() => setIsWelcomeAutoPlayPaused(paused => !paused)}
                            className="passenger-welcome-autoplay"
                            aria-label={t(isWelcomeAutoPlayPaused ? 'המשך החלפה אוטומטית' : 'השהה החלפה אוטומטית')}
                        >
                            {isWelcomeAutoPlayPaused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
                            {t(isWelcomeAutoPlayPaused ? 'המשך החלפה אוטומטית' : 'השהה החלפה אוטומטית')}
                        </button>
                    </div>
                </main>
            )}

            {(authStep === 'auth' || authStep === 'complete-phone') && (
                <main className="passenger-login-shell">
                    <button type="button" onClick={() => {
                        setError('');
                        setResetNotice('');
                        setAuthStep('welcome');
                    }} className="passenger-back-button" aria-label={t('חזרה')}>
                        <ArrowLeft className={direction === 'rtl' ? 'rotate-180' : ''} size={24} />
                    </button>

                    <section className="passenger-login-card">
                        <div className="passenger-login-mark"><CarFront size={21} aria-hidden="true" /></div>
                        <p className="passenger-auth-card-eyebrow">{t('TAXIPRO · כניסה מאובטחת')}</p>
                        <h2 className="text-2xl font-semibold mb-2 leading-tight">
                            {authStep === 'complete-phone'
                                ? t('השלמת פרטי קשר')
                                : (authMode === 'register' ? t('יצירת חשבון חדש') : t('התחברות לחשבון'))}
                        </h2>
                        <p className="text-slate-500 text-sm font-normal mb-6">
                            {authStep === 'complete-phone'
                                ? t('כדי שנוכל לתאם איתך את הנסיעה, יש להזין מספר טלפון ליצירת קשר.')
                                : (authMode === 'register'
                                    ? t('הירשמו עם אימייל וסיסמה או התחברו במהירות עם חשבון Google.')
                                    : t('התחברו עם האימייל והסיסמה שלכם או באמצעות Google.'))}
                        </p>

                        {authStep === 'auth' && (
                            <>
                                <button
                                    type="button"
                                    onClick={handleGoogleAuth}
                                    disabled={isLoading}
                                    className="w-full min-h-12 mb-5 flex items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-slate-900 hover:bg-slate-50 transition-colors disabled:opacity-50"
                                >
                                    {isGoogleLoading ? (
                                        <Loader2 className="animate-spin" size={18} />
                                    ) : (
                                        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                                            <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                                            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                                            <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                                            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                                        </svg>
                                    )}
                                    <span>{authMode === 'register' ? t('הרשמה עם Google') : t('התחברות עם Google')}</span>
                                </button>

                                <div className="relative flex items-center justify-center mb-5">
                                    <div className="border-t border-slate-200 w-full" />
                                    <span className="bg-white px-3 text-xs font-bold text-slate-500 whitespace-nowrap">{t('או באמצעות אימייל')}</span>
                                    <div className="border-t border-slate-200 w-full" />
                                </div>

                                <form onSubmit={handleEmailAuthSubmit} className="space-y-4">
                                    {authMode === 'register' && (
                                        <>
                                            <div>
                                                <label htmlFor="passenger-register-name" className="block text-sm font-bold text-slate-700 mb-1.5">{t('שם מלא')}</label>
                                                <input id="passenger-register-name" value={name} onChange={e => setName(e.target.value)} maxLength={100} required placeholder={t('ישראל ישראלי')} autoComplete="name" className="passenger-auth-input w-full h-12 bg-white border border-slate-200 px-3 text-base font-normal outline-none transition-colors placeholder-slate-500" />
                                            </div>
                                            <div>
                                                <label htmlFor="passenger-register-phone" className="block text-sm font-bold text-slate-700 mb-1.5">{t('מספר טלפון')}</label>
                                                <input id="passenger-register-phone" value={phone} onChange={e => setPhone(e.target.value)} type="tel" dir="ltr" required autoComplete="tel" inputMode="tel" placeholder="05X-XXXXXXX" className="passenger-auth-input w-full h-12 bg-white border border-slate-200 px-3 text-base font-medium outline-none transition-colors text-center tracking-wider placeholder-slate-500" />
                                            </div>
                                        </>
                                    )}

                                    <div>
                                        <label htmlFor="passenger-login-email" className="block text-sm font-bold text-slate-700 mb-1.5">{t('אימייל')}</label>
                                        <input id="passenger-login-email" value={email} onChange={e => setEmail(e.target.value)} type="email" dir="ltr" required autoComplete="email" placeholder="name@example.com" className="passenger-auth-input w-full h-12 bg-white border border-slate-200 px-3 text-base font-normal outline-none transition-colors placeholder-slate-500" />
                                    </div>

                                    <div>
                                        <div className="flex items-center justify-between mb-1.5">
                                            <label htmlFor="passenger-login-password" className="block text-sm font-bold text-slate-700">{t('סיסמה')}</label>
                                            {authMode === 'login' && (
                                                <button
                                                    type="button"
                                                    onClick={handleForgotPassword}
                                                    disabled={isResettingPassword || isLoading}
                                                    className="min-h-11 px-2 text-sm font-bold text-amber-800 hover:underline disabled:opacity-50"
                                                >
                                                    {isResettingPassword ? t('שולח...') : t('שכחתי סיסמה')}
                                                </button>
                                            )}
                                        </div>
                                        <input
                                            id="passenger-login-password"
                                            value={password}
                                            onChange={e => setPassword(e.target.value)}
                                            type="password"
                                            dir="ltr"
                                            required
                                            minLength={6}
                                            autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                                            placeholder="••••••"
                                            className="passenger-auth-input w-full h-12 bg-white border border-slate-200 px-3 text-base font-normal outline-none transition-colors placeholder-slate-500"
                                        />
                                    </div>

                                    {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-800 p-4 rounded-xl text-sm font-bold flex items-center gap-3"><AlertCircle size={18} /> {error}</div>}
                                    {resetNotice && <div role="status" className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-4 rounded-xl text-sm font-bold">{resetNotice}</div>}

                                    <div className="pt-2 space-y-3">
                                        <button
                                            type="submit"
                                            disabled={isLoading}
                                            className="passenger-primary-button w-full min-h-12 py-3 disabled:opacity-50"
                                        >
                                            {isSubmitting ? <Loader2 className="animate-spin" /> : (authMode === 'register' ? t('הרשמה והמשך') : t('התחברות'))}
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setAuthMode(mode => mode === 'login' ? 'register' : 'login');
                                                setError('');
                                                setResetNotice('');
                                            }}
                                            className="w-full min-h-11 py-2 text-sm font-bold text-slate-700 hover:text-slate-950 transition-colors"
                                        >
                                            {authMode === 'register' ? t('כבר יש לך חשבון? להתחברות') : t('עדיין אין לך חשבון? להרשמה')}
                                        </button>
                                    </div>
                                </form>
                            </>
                        )}

                        {authStep === 'complete-phone' && (
                            <form onSubmit={handleCompletePhoneSubmit} className="space-y-4">
                                <div>
                                    <label htmlFor="passenger-google-name" className="block text-sm font-bold text-slate-700 mb-1.5">{t('שם מלא')}</label>
                                    <input id="passenger-google-name" value={name} onChange={e => setName(e.target.value)} maxLength={100} required placeholder={t('ישראל ישראלי')} autoComplete="name" className="passenger-auth-input w-full h-12 bg-white border border-slate-200 px-3 text-base font-normal outline-none transition-colors placeholder-slate-500" />
                                </div>
                                <div>
                                    <label htmlFor="passenger-google-phone" className="block text-sm font-bold text-slate-700 mb-1.5">{t('מספר טלפון')}</label>
                                    <input id="passenger-google-phone" value={phone} onChange={e => setPhone(e.target.value)} type="tel" dir="ltr" required autoComplete="tel" inputMode="tel" placeholder="05X-XXXXXXX" className="passenger-auth-input w-full h-12 bg-white border border-slate-200 px-3 text-base font-medium outline-none transition-colors text-center tracking-wider placeholder-slate-500" />
                                </div>

                                {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-800 p-4 rounded-xl text-sm font-bold flex items-center gap-3"><AlertCircle size={18} /> {error}</div>}

                                <div className="pt-2">
                                    <button
                                        type="submit"
                                        disabled={isLoading}
                                        className="passenger-primary-button w-full min-h-12 py-3 disabled:opacity-50"
                                    >
                                        {isSubmitting ? <Loader2 className="animate-spin" /> : t('שמירה והמשך להזמנה')}
                                    </button>
                                </div>
                            </form>
                        )}
                    </section>
                </main>
            )}
            <PassengerPublicFooter />
        </div>
    );
};

// ==========================================
// Main Passenger App Shell
// ==========================================
const PassengerAppContent: React.FC = () => {
    const { direction } = usePassengerI18n();
    return (
        <div className="app-shell app-shell-passenger relative" dir={direction}>
            <HelmetProvider>
                <ErrorBoundary>
                    <BrowserRouter>
                        <PassengerRouteEffects />
                        <PassengerLanguageSwitcher />
                        <Suspense fallback={<LoadingSpinner />}>
                            <Routes>
                                <Route path={PASSENGER_ROUTES.home} element={<PassengerLanding />} />
                                <Route path={PASSENGER_ROUTES.order} element={<ProtectedRoute><CustomerOrder /></ProtectedRoute>} />
                                <Route path={PASSENGER_ROUTES.orderLegacy} element={<OrderRouteRedirect />} />
                                <Route path={PASSENGER_ROUTES.trackOrder} element={<ProtectedRoute><OrderStatus /></ProtectedRoute>} />
                                <Route path={PASSENGER_ROUTES.profile} element={<ProtectedRoute><PassengerProfile /></ProtectedRoute>} />
                                <Route path={PASSENGER_ROUTES.rateRide} element={<RateRide />} />
                                <Route path={PASSENGER_ROUTES.rideDetails} element={<ProtectedRoute><PassengerRideDetailsRedirect /></ProtectedRoute>} />
                                <Route path={PASSENGER_ROUTES.privacyPolicy} element={<PrivacyPolicy />} />
                                <Route path={PASSENGER_ROUTES.termsOfUse} element={<TermsOfUse />} />
                                <Route path={PASSENGER_ROUTES.about} element={<Suspense fallback={<LoadingSpinner />}><About /></Suspense>} />
                                <Route path={PASSENGER_ROUTES.services} element={<Suspense fallback={<LoadingSpinner />}><Services /></Suspense>} />
                                <Route path={PASSENGER_ROUTES.smartPreview} element={import.meta.env.DEV ? <SmartUIPreview /> : <NotFound />} />
                                {/* SEO Public Routes */}
                                <Route path={PASSENGER_ROUTES.compare} element={<Suspense fallback={<LoadingSpinner />}><CompareTaxis /></Suspense>} />
                                <Route path={PASSENGER_ROUTES.faq} element={<Suspense fallback={<LoadingSpinner />}><FAQ /></Suspense>} />
                                <Route path={PASSENGER_ROUTES.blog} element={<Suspense fallback={<LoadingSpinner />}><Blog /></Suspense>} />
                                <Route path={PASSENGER_ROUTES.blogPost} element={<Suspense fallback={<LoadingSpinner />}><BlogPost /></Suspense>} />
                                <Route path="*" element={<NotFound />} />
                            </Routes>
                        </Suspense>
                    </BrowserRouter>
                </ErrorBoundary>
            </HelmetProvider>
        </div>
    );
};

export const PassengerApp: React.FC = () => (
    <PassengerI18nProvider>
        <PassengerAppContent />
    </PassengerI18nProvider>
);
