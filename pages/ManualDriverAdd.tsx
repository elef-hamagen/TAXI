
import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { sendToBackend } from '../services/adminApi';
import { UserPlus, ArrowRight, User, Phone, MapPin, FileText, Car, CheckCircle, AlertCircle, Loader2, Send, ChevronDown } from 'lucide-react';
import { ISRAEL_DISTRICTS } from '../locations';
import { useVehicleLookup } from '../hooks/useVehicleLookup';
import { formatVehicleDate, normalizeVehiclePlate, TEST_EXPIRY_LABEL } from '../utils/vehicle';

export const ManualDriverAdd: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [isLoading, setIsLoading] = useState(false);
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  const telegramIdFromUrl = searchParams.get('telegramId') || '';

  const [formData, setFormData] = useState({
    driverName: '',
    phone: '',
    serviceArea: '',
    licenseNumber: '',
    taxiPlateNumber: '',
    telegramId: telegramIdFromUrl
  });
  const vehicleLookup = useVehicleLookup(formData.taxiPlateNumber);

  useEffect(() => {
    if (telegramIdFromUrl && formData.telegramId !== telegramIdFromUrl) {
        setFormData(prev => ({ ...prev, telegramId: telegramIdFromUrl }));
    }
  }, [telegramIdFromUrl]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setStatus('idle');
    setErrorMsg('');

    // Basic phone validation
    const digits = formData.phone.replace(/\D/g, '');
    if (!(digits.length === 10 && digits.startsWith('05'))) {
      setIsLoading(false);
      setStatus('error');
      setErrorMsg('מספר הטלפון אינו תקין. נא להזין מספר נייד ישראלי (05...).');
      return;
    }
    
    try {
      // Use registerDriver for admin manual add (activates immediately)
      const res = await sendToBackend('registerDriver', {
        ...formData,
        taxiPlateNumber: normalizeVehiclePlate(formData.taxiPlateNumber)
      });
      if (res.ok) {
        setStatus('success');
      } else {
        setStatus('error');
        setErrorMsg(res.error || 'שגיאה בהוספת נהג');
      }
    } catch (err) {
      setStatus('error');
      setErrorMsg('שגיאת תקשורת');
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = () => {
      setFormData({
        driverName: '',
        phone: '',
        serviceArea: '',
        licenseNumber: '',
        taxiPlateNumber: '',
        telegramId: ''
      });
      setStatus('idle');
  };

  if (status === 'success') {
      return (
        <div className="min-h-screen bg-white flex items-center justify-center p-4">
            <div className="bg-white p-8 rounded-2xl shadow-xl border border-gray-100 max-w-md w-full text-center">
                <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
                    <CheckCircle className="text-green-600 w-8 h-8" />
                </div>
                <h2 className="text-2xl font-bold mb-2">הנהג נוסף בהצלחה!</h2>
                <p className="text-gray-500 mb-6">הנהג {formData.driverName} נקלט במערכת בסטטוס "פעיל".</p>
                <div className="flex flex-col gap-3">
                    <button type="button" onClick={handleReset} className="admin-button-primary admin-primary-button min-h-11 w-full">
                        הוסף נהג נוסף
                    </button>
                    <button type="button" onClick={() => navigate('/admin')} className="admin-button-secondary min-h-11 w-full">
                        חזור ללוח הבקרה
                    </button>
                </div>
            </div>
        </div>
      );
  }

  return (
    <div className="min-h-screen bg-white font-sans">
      {/* Header */}
      <div className="bg-slate-900 text-white p-6 shadow-md">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
            <div className="flex items-center gap-4">
                <Link to="/admin" aria-label="חזרה ללוח הבקרה" className="min-h-11 min-w-11 flex items-center justify-center p-2 hover:bg-slate-800 rounded-full transition">
                    <ArrowRight size={24} />
                </Link>
                <h1 className="text-2xl font-bold flex items-center gap-2">
                    <UserPlus className="text-yellow-400" />
                    הוספת נהג ידנית
                </h1>
            </div>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-3xl mx-auto p-6 bg-white">
        <div className="bg-white rounded-2xl shadow-xl border border-gray-200 overflow-hidden">
            <div className="p-6 border-b border-gray-100 bg-blue-50">
                <p className="text-blue-800 text-sm flex items-center gap-2">
                    <AlertCircle size={16} />
                    טופס זה מיועד לשימוש מנהל המערכת. נהגים שיתווספו כאן יוגדרו כ"פעילים" באופן מיידי.
                </p>
            </div>
            
            <form onSubmit={handleSubmit} className="p-8 space-y-6 bg-white">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                        <label className="block text-sm font-bold text-gray-700 mb-2">שם מלא</label>
                        <div className="relative">
                            <User className="absolute right-3 top-3 text-gray-400 w-5 h-5" />
                            <input 
                                required 
                                type="text" 
                                placeholder="ישראל ישראלי"
                                className="w-full pr-10 pl-3 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none bg-white text-black transition placeholder-gray-400"
                                value={formData.driverName}
                                onChange={e => setFormData({...formData, driverName: e.target.value})}
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-bold text-gray-700 mb-2">טלפון נייד</label>
                        <div className="relative">
                            <Phone className="absolute right-3 top-3 text-gray-400 w-5 h-5" />
                            <input 
                                required 
                                type="tel" 
                                placeholder="050-0000000"
                                className="w-full pr-10 pl-3 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none bg-white text-black transition placeholder-gray-400"
                                value={formData.phone}
                                onChange={e => setFormData({...formData, phone: e.target.value})}
                            />
                        </div>
                    </div>
                </div>

                <div>
                    <label className="block text-sm font-bold text-gray-700 mb-2">אזור שירות</label>
                    <div className="relative">
                        <MapPin className="absolute right-3 top-3 text-gray-400 w-5 h-5 pointer-events-none" />
                        <ChevronDown className="absolute left-3 top-3 text-gray-400 w-5 h-5 pointer-events-none" />
                        <select
                            required
                            className="w-full pr-10 pl-3 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none bg-white text-black transition appearance-none cursor-pointer"
                            value={formData.serviceArea}
                            onChange={e => setFormData({...formData, serviceArea: e.target.value})}
                        >
                            <option value="" disabled>בחר אזור שירות...</option>
                            {ISRAEL_DISTRICTS.map(district => (
                                <option key={district} value={district}>{district}</option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                        <label className="block text-sm font-bold text-gray-700 mb-2">מספר רישיון</label>
                        <div className="relative">
                            <FileText className="absolute right-3 top-3 text-gray-400 w-5 h-5" />
                            <input 
                                required 
                                type="text" 
                                className="w-full pr-10 pl-3 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none bg-white text-black transition"
                                value={formData.licenseNumber}
                                onChange={e => setFormData({...formData, licenseNumber: e.target.value})}
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-bold text-gray-700 mb-2">מספר כובע / לוחית</label>
                        <div className="relative">
                            <Car className="absolute right-3 top-3 text-gray-400 w-5 h-5" />
                            <input 
                                required 
                                type="text" 
                                inputMode="numeric"
                                dir="ltr"
                                maxLength={8}
                                className="w-full pr-10 pl-3 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none bg-white text-black transition"
                                value={formData.taxiPlateNumber}
                                onChange={e => setFormData({...formData, taxiPlateNumber: normalizeVehiclePlate(e.target.value)})}
                                onBlur={() => { void vehicleLookup.check(formData.taxiPlateNumber); }}
                            />
                        </div>
                        {vehicleLookup.state.status === 'loading' && <p className="mt-2 text-sm text-slate-600">בודק מול מאגר משרד התחבורה…</p>}
                        {vehicleLookup.state.vehicle && (
                          <p className={`mt-2 rounded-lg border p-3 text-sm ${vehicleLookup.state.vehicle.status === 'verified' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : vehicleLookup.state.vehicle.status === 'expired_test' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
                            {vehicleLookup.state.vehicle.status === 'verified'
                              ? `אומת כמונית פעילה: ${vehicleLookup.state.vehicle.manufacturer || '—'} ${vehicleLookup.state.vehicle.model || ''}, ${vehicleLookup.state.vehicle.year || '—'} · ${TEST_EXPIRY_LABEL} ${formatVehicleDate(vehicleLookup.state.vehicle.testExpiry)} · ${vehicleLookup.state.vehicle.seats ?? '—'} מקומות`
                              : vehicleLookup.state.vehicle.status === 'expired_test'
                                ? `${TEST_EXPIRY_LABEL} פג ב-${formatVehicleDate(vehicleLookup.state.vehicle.testExpiry)}. ניתן להמשיך בהרשמה.`
                                : vehicleLookup.state.vehicle.status === 'cancelled'
                                  ? 'הרכב רשום כמבוטל במאגר. ניתן להמשיך בהרשמה.'
                                  : ['not_taxi', 'not_found', 'invalid_plate'].includes(vehicleLookup.state.vehicle.status)
                                    ? 'המספר אינו רשום כמונית במאגר משרד התחבורה. ניתן להמשיך בהרשמה.'
                                    : vehicleLookup.state.vehicle.status === 'unavailable' || vehicleLookup.state.vehicle.status === 'unavailable_expiry'
                                      ? 'לא ניתן לאמת את הרכב כרגע. ניתן להמשיך בהרשמה.'
                                      : 'הרכב לא אומת. ניתן להמשיך בהרשמה ובדיקת התחנה.'}
                          </p>
                        )}
                        {(vehicleLookup.state.status === 'unavailable' || vehicleLookup.state.status === 'rate_limited') && (
                          <div className="mt-2 text-sm text-slate-600">
                            לא ניתן לאמת כעת.
                            <button type="button" onClick={() => { void vehicleLookup.check(undefined, true); }} className="mr-2 font-bold text-blue-700 underline">בדוק שוב</button>
                          </div>
                        )}
                    </div>
                </div>

                <div>
                    <label className="block text-sm font-bold text-gray-700 mb-2">Telegram ID (אופציונלי)</label>
                    <div className="relative">
                        <Send className="absolute right-3 top-3 text-gray-400 w-5 h-5" />
                        <input 
                            type="text" 
                            placeholder="לדוגמה: 123456789"
                            className="w-full pr-10 pl-3 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none bg-white text-black transition placeholder-gray-400"
                            value={formData.telegramId}
                            onChange={e => setFormData({...formData, telegramId: e.target.value})}
                        />
                    </div>
                    {telegramIdFromUrl && <p className="text-xs text-green-600 mt-1">זוהה אוטומטית מהקישור</p>}
                    <p className="text-xs text-gray-500 mt-1">נדרש עבור קבלת הודעות בבוט. ניתן למצוא באמצעות הבוט @userinfobot</p>
                </div>

                {status === 'error' && (
                    <div className="bg-red-50 text-red-600 p-4 rounded-lg flex items-center gap-2">
                        <AlertCircle size={20} />
                        {errorMsg}
                    </div>
                )}

                <div className="pt-4 border-t border-gray-100 flex items-center justify-end gap-4">
                     <button 
                        type="button" 
                        onClick={() => navigate('/admin')}
                        className="admin-button-secondary min-h-11"
                    >
                        ביטול
                    </button>
                    <button 
                        type="submit" 
                        disabled={isLoading}
                        className="admin-confirm-button admin-button-primary min-h-11 inline-flex items-center gap-2"
                    >
                        {isLoading ? <Loader2 className="animate-spin" /> : <UserPlus size={20} />}
                        הוסף נהג
                    </button>
                </div>
            </form>
        </div>
      </div>
    </div>
  );
};
