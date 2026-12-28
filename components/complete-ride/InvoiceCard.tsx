import React from 'react';
import { CheckCircle, Sparkles, ShieldCheck, Smartphone, Info, ArrowLeft, X } from 'lucide-react';

interface InvoiceCardProps {
    orderId: string | null;
    paymentMethod: 'bit' | 'paybox' | 'paypal' | null;
    financeData: any;
    onClose: () => void;
    onProfile: () => void;
}

const money = (value: unknown) => `₪${Number(value || 0).toLocaleString('he-IL')}`;

export const InvoiceCard: React.FC<InvoiceCardProps> = ({ orderId, paymentMethod, financeData, onClose, onProfile }) => {
    const commissionPaid = financeData?.commissionPaid === true;
    const methodLabel = paymentMethod === 'bit'
        ? 'BIT / PayBox'
        : paymentMethod === 'paypal'
            ? 'PayPal'
            : 'תשלום דיגיטלי';

    return (
        <section className="mx-auto w-full max-w-2xl animate-in zoom-in duration-500" dir="rtl">
            <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 px-5 py-7 text-white shadow-2xl sm:rounded-[2.5rem] sm:px-9 sm:py-10">
                <div className="pointer-events-none absolute -left-20 -top-24 h-64 w-64 rounded-full bg-emerald-400/20 blur-3xl" />
                <div className="pointer-events-none absolute -bottom-32 -right-16 h-72 w-72 rounded-full bg-amber-300/10 blur-3xl" />
                <div className="relative z-10 flex flex-col gap-7 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex items-start gap-4">
                        <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-emerald-400 text-slate-950 shadow-xl shadow-emerald-950/40 sm:h-20 sm:w-20">
                            <CheckCircle size={38} strokeWidth={2.5} />
                            <Sparkles className="absolute -right-2 -top-2 text-amber-300" size={21} />
                        </div>
                        <div>
                            <p className="mb-1 text-xs font-black uppercase tracking-[0.18em] text-emerald-300">
                                {commissionPaid ? 'התשלום נקלט' : 'הנסיעה הושלמה'}
                            </p>
                            <h2 className="text-3xl font-black tracking-tight sm:text-4xl">
                                {commissionPaid ? 'הכול מסודר.' : 'מלוא הסכום שלך.'}
                            </h2>
                            <p className="mt-2 max-w-sm text-sm font-medium leading-6 text-white/75">
                                {commissionPaid
                                    ? 'הנסיעה נסגרה בהצלחה והעמלה עודכנה במערכת.'
                                    : 'לא נגבתה עמלת תחנה בנסיעה זו, ולכן ההכנסה שלך היא מחיר הנסיעה המלא.'}
                            </p>
                        </div>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 sm:text-left">
                        <p className="text-xs font-bold text-slate-400">מספר הזמנה</p>
                        <p className="mt-1 font-mono text-lg font-black text-white">#{orderId || '—'}</p>
                    </div>
                </div>

                <div className="relative z-10 mt-8 grid gap-3 sm:grid-cols-3">
                    <div className={`rounded-2xl bg-white p-4 text-slate-950 ${commissionPaid ? 'sm:col-span-2' : 'sm:col-span-3'} sm:p-5`}>
                        <p className="text-xs font-black uppercase tracking-[0.14em] text-slate-500">הרווח שלך מהנסיעה</p>
                        <p className="mt-1 text-4xl font-black tracking-tight sm:text-5xl">{money(financeData?.driverProfit)}</p>
                        <p className="mt-2 text-xs font-bold text-emerald-700">
                            {commissionPaid ? 'הסכום נטו לאחר עמלת התחנה' : 'מלוא מחיר הנסיעה, ללא ניכוי עמלה'}
                        </p>
                    </div>
                    {commissionPaid && (
                        <div className="rounded-2xl border border-white/10 bg-white/[0.07] p-4 sm:p-5">
                            <p className="text-xs font-black text-slate-400">אמצעי תשלום</p>
                            <div className="mt-3 flex items-center gap-2 text-sm font-black text-white">
                                <Smartphone size={18} className="text-amber-300" /> {methodLabel}
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <div className="-mt-3 overflow-hidden rounded-[2rem] border border-slate-200 bg-white shadow-xl sm:-mt-5 sm:rounded-[2.5rem]">
                <div className="grid grid-cols-2 border-b border-slate-100">
                    <div className="p-5 sm:p-7">
                        <p className="text-xs font-bold text-slate-500">מחיר נסיעה ברוטו</p>
                        <p className="mt-2 text-xl font-black text-slate-900 sm:text-2xl">{money(financeData?.fullPrice)}</p>
                    </div>
                    <div className="border-r border-slate-100 p-5 sm:p-7">
                        <p className="text-xs font-bold text-slate-500">עמלת תחנה</p>
                        <p className={`mt-2 text-xl font-black sm:text-2xl ${commissionPaid ? 'text-rose-600' : 'text-emerald-700'}`}>
                            {commissionPaid ? `−${money(financeData?.commission)}` : 'לא נגבתה'}
                        </p>
                    </div>
                </div>

                <div className="p-5 sm:p-8">
                    <div className="mb-5 flex items-center justify-between gap-3">
                        <div>
                            <p className="text-xs font-black uppercase tracking-[0.14em] text-slate-600">תמונת מצב</p>
                            <h3 className="mt-1 text-xl font-black text-slate-900">הסיכום המצטבר שלך</h3>
                        </div>
                        <div className="rounded-xl bg-emerald-50 p-2.5 text-emerald-700"><ShieldCheck size={21} /></div>
                    </div>

                    <div className="grid gap-2 rounded-2xl bg-slate-50 p-4 text-sm sm:grid-cols-3 sm:gap-4">
                        <div><p className="text-xs font-bold text-slate-500">נסיעות שהושלמו</p><p className="mt-1 text-lg font-black text-slate-900">{financeData?.totalRides ?? 0}</p></div>
                        <div><p className="text-xs font-bold text-slate-500">עמלות ששולמו</p><p className="mt-1 text-lg font-black text-slate-900">{money(financeData?.totalCommission)}</p></div>
                        <div><p className="text-xs font-bold text-slate-500">הכנסות מצטברות</p><p className="mt-1 text-lg font-black text-emerald-700">{money(financeData?.totalRevenue ?? financeData?.totalEarnings)}</p></div>
                    </div>

                    <div className="mt-5 flex gap-3 rounded-2xl border border-slate-100 bg-white p-4 text-xs leading-5 text-slate-500">
                        <Info size={17} className="mt-0.5 shrink-0 text-slate-500" />
                        <p>
                            {commissionPaid
                                ? `הקבלה הדיגיטלית נשמרה במערכת. הנסיעה נרשמה כחלק מסיכום ההכנסות של ${new Date().getFullYear()}.`
                                : 'לא בוצע חיוב עמלה עבור נסיעה זו. מלוא מחיר הנסיעה נכלל בסיכום ההכנסות שלך.'}
                        </p>
                    </div>
                </div>

                <div className="grid gap-3 border-t border-slate-100 bg-slate-50 p-4 sm:grid-cols-2 sm:p-5">
                    <button onClick={onProfile} className="driver-action-cta inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 font-black text-white transition hover:bg-slate-800">
                        לפרופיל ולנתונים שלי <ArrowLeft size={17} />
                    </button>
                    <button onClick={onClose} className="driver-action-cta inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 font-black text-slate-600 transition hover:bg-slate-100">
                        <X size={17} /> סגור חלון
                    </button>
                </div>
            </div>
        </section>
    );
};
