import React, { useState, useEffect } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { loginAdmin, testConnection } from '../services/adminApi';
import { initializeApiUrl } from '../services/api';
import { Lock, Mail, Loader2, AlertCircle, ArrowRight, Settings, Zap, CheckCircle, XCircle } from 'lucide-react';
import { ShakeInput } from '../components/ShakeInput';
import { setAdminLogin, setScriptUrl } from '../store/slices/authSlice';
import { RootState } from '../store';
import { AdminThemeToggle } from '../components/AdminThemeToggle';
import { useMasterContent } from '../services/masterContent';

interface LoginProps {
  onLogin?: () => void;
  isDarkTheme: boolean;
  onToggleTheme: () => void;
}

export const Login: React.FC<LoginProps> = ({ onLogin, isDarkTheme, onToggleTheme }) => {
  const masterContent = useMasterContent('admin');
  const dispatch = useDispatch();
  const { scriptUrl: reduxScriptUrl } = useSelector((state: RootState) => state.auth);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const [scriptUrl, setLocalScriptUrl] = useState(reduxScriptUrl || '');
  const [showUrlInput, setShowUrlInput] = useState(!reduxScriptUrl || reduxScriptUrl.trim() === '');

  // Connection Test State
  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'success' | 'failure'>('idle');
  const [testMessage, setTestMessage] = useState('');

  const location = useLocation();
  const navigate = useNavigate();

  const handleTestConnection = async () => {
    const trimmedUrl = scriptUrl.trim();
    if (!trimmedUrl || !trimmedUrl.startsWith('https://')) {
      setTestStatus('failure');
      setTestMessage('יש להזין כתובת תקינה המתחילה ב-https://');
      return;
    }
    
    dispatch(setScriptUrl(trimmedUrl));
    initializeApiUrl(trimmedUrl);
    
    setTestStatus('testing');
    const res = await testConnection();
    if (res.ok) {
      setTestStatus('success');
      const msg = res.data?.message || (res as any).message || 'Connected';
      const ver = res.data?.version || (res as any).version || '';
      setTestMessage(`${msg}${ver ? ` (גרסה: ${ver})` : ''}`);
    } else {
      setTestStatus('failure');
      setTestMessage(res.error || 'החיבור נכשל. בדוק את הכתובת והרשאות הסקריפט.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    const trimmedUrl = scriptUrl.trim();
    if (!trimmedUrl || !trimmedUrl.startsWith('https://')) {
      setError('⚙️ יש להגדיר כתובת שרת תקנית (הדבק את Google Script URL בשדה למעלה ולחץ Test).');
      setIsLoading(false);
      setShowUrlInput(true);
      return;
    }

    dispatch(setScriptUrl(trimmedUrl));
    initializeApiUrl(trimmedUrl);

    try {
      const response = await loginAdmin({ email, password });

       if (response.ok) {
         const token = response.data?.token;
         if (!token) {
           setError('שגיאת אימות: לא התקבל token תקין מהשרת');
           setIsLoading(false);
           return;
         }
         const expiresInSeconds = Number(response.data?.expiresIn) || 3600;
         const expiresAt = Date.now() + 1000 * expiresInSeconds;
         dispatch(setAdminLogin({ token, expiresAt }));
         onLogin?.();
         navigate('/dashboard', { replace: true });
       } else {
         setError(response.error || 'התחברות נכשלה');
       }
    } catch (err) {
      setError('שגיאת תקשורת עם השרת');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="admin-login min-h-screen flex items-center justify-center bg-midnight-950 p-4 sm:p-6 relative overflow-hidden font-sans" dir="rtl">
      {/* Background Decorative Elements */}
      <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-indigo-500/5 blur-[120px] rounded-full -translate-y-1/2 translate-x-1/2"></div>
      <div className="absolute bottom-0 left-0 w-[500px] h-[500px] bg-amber-500/5 blur-[120px] rounded-full translate-y-1/2 -translate-x-1/2"></div>

      <div className="admin-login-card bg-midnight-800 w-full max-w-md p-6 sm:p-8 rounded-xl border border-white/10 relative z-10">
        <Link to="/" className="absolute top-6 left-6 min-h-11 min-w-11 flex items-center justify-center text-text-muted hover:text-text-primary transition-colors bg-white/5 rounded-md border border-white/10" aria-label="חזרה">
          <ArrowRight size={20} />
        </Link>

        <div className="absolute top-6 right-20">
          <AdminThemeToggle isDark={isDarkTheme} onToggle={onToggleTheme} />
        </div>

        <button
          type="button"
          onClick={() => setShowUrlInput(!showUrlInput)}
          className={`absolute top-6 right-6 min-h-11 min-w-11 flex items-center justify-center transition-colors rounded-md border ${
            !scriptUrl ? 'bg-gold-500 text-midnight-950 border-gold-500' : 'text-text-muted hover:text-text-primary bg-white/5 border-white/10'
          }`}
          title="הגדרות תשתית"
          aria-label="הגדרות תשתית"
        >
          <Settings size={20} />
        </button>

        <div className="admin-login-brand text-center mb-8 pt-5">
          <div className="w-14 h-14 bg-gold-500/10 border border-gold-500/30 rounded-2xl flex items-center justify-center mx-auto mb-5">
            <Lock className="text-gold-300 w-7 h-7" />
          </div>
          <h1 className="text-[28px] sm:text-[32px] font-bold text-white tracking-tight mb-2">TAXIPRO</h1>
          <p className="text-slate-400 text-[13px] font-normal">{masterContent['login.brand.tagline'] ?? 'Premium Dispatch Platform'}</p>
          {!scriptUrl && !showUrlInput && (
            <div className="mt-4 p-3 bg-warning-bg border border-warning/20 rounded-md text-warning text-xs font-medium">
              ⚠️ שגיאה: כתובת שרת לא מוגדרת. יש ללחוץ על גלגל השיניים ולהגדיר כתובת.
            </div>
          )}
        </div>

        {showUrlInput && (
          <div className="mb-6 p-4 bg-midnight-900 rounded-lg border border-white/10 animate-in slide-in-from-top-4 duration-300">
            <label className="block text-[13px] font-medium text-slate-300 mb-2 px-1">כתובת תשתית (Endpoint)</label>
            <div className="flex gap-3 items-center">
              <input
                type="url"
                className="flex-1 h-11 px-3 bg-midnight-950 border border-white/10 rounded-md text-sm text-white placeholder:text-slate-500 outline-none focus:border-gold-500 focus:ring-2 focus:ring-gold-500/20 transition-colors font-mono"
                placeholder="https://script.google.com/..."
                dir="ltr"
                value={scriptUrl}
                onChange={(e) => {
                  setLocalScriptUrl(e.target.value);
                  setTestStatus('idle');
                }}
              />
              <button type="button" onClick={handleTestConnection} className="min-h-11 min-w-11 bg-gold-500 text-midnight-950 rounded-md hover:bg-gold-400 transition-colors disabled:opacity-50" disabled={testStatus === 'testing'} aria-label="בדיקת חיבור">
                {testStatus === 'testing' ? <Loader2 size={18} className="animate-spin" /> : <Zap size={18} />}
              </button>
            </div>
            {testStatus !== 'idle' && (
              <div className={`mt-4 text-xs font-medium p-3 rounded-md flex items-center gap-3 border ${testStatus === 'success' ? 'bg-success-bg text-success border-success/20' :
                testStatus === 'failure' ? 'bg-danger-bg text-danger border-danger/20' : ''
                }`}>
                {testStatus === 'success' ? <CheckCircle size={14} /> : <XCircle size={14} />}
                {testMessage}
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <label className="text-[13px] font-medium text-slate-300 px-1">מזהה משתמש</label>
            <div className="relative group/input">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 group-focus-within/input:text-gold-300 transition-colors w-5 h-5 pointer-events-none" />
              <ShakeInput
                isInvalid={!!error && error.includes('אימייל')}
                type="email"
                required
                autoComplete="email"
                dir="ltr"
                className="w-full h-12 pl-11 pr-4 bg-midnight-900 border border-white/10 rounded-xl text-white text-left text-sm font-medium outline-none focus:border-gold-500 focus:ring-2 focus:ring-gold-500/20 transition-colors placeholder:text-slate-500"
                placeholder="name@taxi-pro.ai"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[13px] font-medium text-slate-300 px-1">סיסמת אבטחה</label>
            <div className="relative group/input">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 group-focus-within/input:text-gold-300 transition-colors w-5 h-5 pointer-events-none" />
              <ShakeInput
                isInvalid={!!error && error.includes('סיסמה')}
                type="password"
                required
                autoComplete="current-password"
                dir="ltr"
                className="w-full h-12 pl-11 pr-4 bg-midnight-900 border border-white/10 rounded-xl text-white text-left text-sm font-medium outline-none focus:border-gold-500 focus:ring-2 focus:ring-gold-500/20 transition-colors placeholder:text-slate-500 font-mono"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </div>

          {error && (
            <div className="bg-danger-bg text-danger p-3 rounded-md text-sm font-medium flex items-center gap-3 border border-danger/20">
              <AlertCircle size={18} />
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full min-h-12 bg-gold-500 hover:bg-gold-400 text-midnight-950 font-semibold px-4 py-3 rounded-md transition-colors flex items-center justify-center gap-3 disabled:opacity-50"
          >
            {isLoading ? <Loader2 className="animate-spin" size={20} /> : (
              <>
                <span>כניסה למערכת</span>
                <ArrowRight size={20} className="rotate-180" />
              </>
            )}
          </button>
        </form>

        <div className="mt-10 text-center">
          <span className="text-xs font-normal text-slate-500">
            TAXIPRO • מערכת ניהול
          </span>
        </div>
      </div>
    </div>
  );
};
