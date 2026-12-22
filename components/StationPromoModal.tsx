import React, { useState } from 'react';
import { X, Check, ArrowLeft, Star, TrendingUp, Shield, Zap } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

interface StationPromoModalProps {
    isOpen: boolean;
    onClose: () => void;
}

export const StationPromoModal: React.FC<StationPromoModalProps> = ({ isOpen, onClose }) => {
    const [activeTab, setActiveTab] = useState<'info' | 'pricing'>('info');
    const navigate = useNavigate();

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 overflow-hidden" dir="rtl">
            {/* Backdrop with premium blur */}
            <div
                className="absolute inset-0 bg-black/80 backdrop-blur-md transition-opacity"
                onClick={onClose}
            ></div>

            {/* Modal Content - Cinematic Dark Design */}
            <div className="relative bg-[#0a0a0b] border border-white/10 rounded-[2.5rem] shadow-[0_0_50px_rgba(0,0,0,0.5)] w-full max-w-3xl max-h-[85vh] overflow-y-auto flex flex-col md:grid md:grid-cols-2 animate-in fade-in zoom-in duration-500">

                {/* Close Button */}
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="סגור"
                    className="absolute top-6 left-6 min-h-11 min-w-11 flex items-center justify-center p-2 bg-white/10 hover:bg-white/20 text-white/80 hover:text-white rounded-full transition-all z-[110] border border-white/10 shadow-xl"
                >
                    <X size={24} />
                </button>

                {/* Left Side: Cinematic Pitch */}
                <div className={`${activeTab === 'info' ? 'flex' : 'hidden md:flex'} p-6 md:p-10 bg-gradient-to-br from-slate-900 via-slate-850 to-black text-white relative overflow-hidden flex-col justify-between min-h-[400px] border-r border-white/5`}>

                    {/* Animated Background Orbs */}
                    <div className="absolute top-0 right-0 w-80 h-80 bg-yellow-500/10 rounded-full blur-[100px] -mr-40 -mt-40 animate-pulse"></div>
                    <div className="absolute bottom-0 left-0 w-96 h-96 bg-blue-600/10 rounded-full blur-[120px] -ml-48 -mb-48"></div>

                    <div className="relative z-10">
                        <div className="inline-flex items-center gap-2 px-4 py-1.5 bg-yellow-400/10 text-yellow-500 rounded-full text-[10px] font-black tracking-widest uppercase mb-6 border border-yellow-400/20">
                            <Zap size={14} /> המערכת המתקדמת בעולם לשנת 2027
                        </div>

                        <h2 className="text-3xl md:text-4xl font-black mb-4 leading-[1.1] tracking-tight">
                            הפוך את התחנה שלך <br />
                            <span className="text-transparent bg-clip-text bg-gradient-to-r from-yellow-400 via-amber-200 to-yellow-600">למותג פרימיום</span>
                        </h2>

                        <p className="text-gray-400 mb-6 text-lg font-light leading-relaxed max-w-md">
                            מערכת הניהול Taxi Pro מחליפה את הניירת בטכנולוגיית AI חכמה. חסוך 40% בהוצאות התפעול מהחודש הראשון.
                        </p>

                        <div className="space-y-4 mb-8">
                            <FeatureRow icon={Zap} text="שיגור נסיעות אוטומטי בוואטסאפ ובטלגרם" />
                            <FeatureRow icon={TrendingUp} text="דוחות כספיים, ניהול עמלות ואישור תשלומים" />
                            <FeatureRow icon={Shield} text="שליטה מלאה על הצי ודירוג נהגים בזמן אמת" />
                        </div>

                        <div className="p-5 bg-white/5 rounded-3xl border border-white/10 backdrop-blur-xl group hover:border-yellow-400/30 transition-all">
                            <p className="text-sm text-gray-300 mb-3 italic font-light">"המערכת פשוט שלטת לנו בבלגן. היום הכל רץ לבד והנהגים מרוצים פי 2."</p>
                            <div className="flex items-center gap-3">
                                <div className="w-8 h-8 rounded-full bg-yellow-400/20 flex items-center justify-center text-yellow-400 text-xs font-bold">דכ</div>
                                <div>
                                    <p className="text-xs font-bold text-white">דוד כהן</p>
                                    <p className="text-[10px] text-slate-500">מנכ"ל מוניות המרכז</p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Right Side: Pricing & Login */}
                <div className={`${activeTab === 'pricing' ? 'flex' : 'hidden md:flex'} p-6 md:p-10 bg-[#0a0a0b] flex-col justify-center min-h-[400px]`}>

                    {/* Mobile Tabs Switcher */}
                    <div className="flex md:hidden mb-8 p-1 bg-white/5 rounded-2xl border border-white/10">
                        <button type="button" onClick={() => setActiveTab('info')} className={`flex-1 min-h-11 py-3 rounded-xl text-sm font-bold transition-all ${activeTab === 'info' ? 'bg-white/10 text-white shadow-lg' : 'text-gray-400'}`}>למה אנחנו?</button>
                        <button type="button" onClick={() => setActiveTab('pricing')} className={`flex-1 min-h-11 py-3 rounded-xl text-sm font-bold transition-all ${activeTab === 'pricing' ? 'bg-white/10 text-white shadow-lg' : 'text-gray-400'}`}>מסלולים</button>
                    </div>

                    <div className="space-y-1 mb-6">
                        <h3 className="text-2xl font-black text-white">התחל עכשיו</h3>
                        <p className="text-gray-500 text-base font-light">בחר את המודל העסקי המדויק עבורך.</p>
                    </div>

                    <div className="space-y-4 mb-8">
                        {/* Plan 1 */}
                        <div className="group p-4 border border-white/10 rounded-3xl hover:border-yellow-400/50 hover:bg-yellow-400/5 transition-all cursor-pointer relative overflow-hidden">
                            <div className="absolute top-0 left-0 bg-yellow-400 text-black text-[10px] font-black px-3 py-1 rounded-br-2xl">פריימרי</div>
                            <div className="flex justify-between items-center mb-1">
                                <span className="font-bold text-lg text-white">מודל עמלות</span>
                                <span className="text-xl font-black text-yellow-400">₪0 <span className="text-xs font-normal text-gray-500">/ חודש</span></span>
                            </div>
                            <p className="text-xs text-gray-400">עמלה לפי נסיעה, עם דיווח ואישור במערכת. אידיאלי לתחנות בצמיחה.</p>
                        </div>

                        {/* Plan 2 */}
                        <div className="group p-4 border border-white/10 rounded-3xl hover:border-yellow-400/50 hover:bg-white/5 transition-all cursor-pointer relative">
                            <div className="flex justify-between items-center mb-1">
                                <span className="font-bold text-lg text-white">רישיון מלא (SaaS)</span>
                                <span className="text-xl font-black text-white">₪499 <span className="text-xs font-normal text-gray-500">/ חודש</span></span>
                            </div>
                            <p className="text-xs text-gray-400">הכל כלול: מיתוג אישי, ללא עמלות נסיעה ותמיכה VIP.</p>
                        </div>
                    </div>

                    <div className="space-y-3">
                        <Link
                            to="/login?demo=true"
                            onClick={onClose}
                            className="group w-full py-4 bg-yellow-400 hover:bg-yellow-300 text-black rounded-2xl font-black text-base transition-all shadow-[0_0_30px_rgba(250,204,21,0.2)] flex items-center justify-center gap-3 active:scale-95"
                        >
                            <Star size={18} className="fill-current" />
                            כניסת מנהלים / דמו
                            <ArrowLeft size={18} className="group-hover:-translate-x-2 transition-transform" />
                        </Link>

                        <a
                            href="https://wa.me/972549946953?text=שלום, אשמח לקבל פרטים על מערכת Taxi Pro"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="admin-whatsapp-link w-full py-4 text-base"
                        >
                            שוחח עם מומחה בוואטסאפ
                        </a>
                    </div>

                    <p className="text-center text-[10px] text-gray-600 mt-6 font-mono tracking-widest uppercase">
                        &copy; 2027 TAXI_PRO_GLOBAL // PRECISION_ENGINEERING
                    </p>
                </div>
            </div>
        </div>
    );
};

const FeatureRow: React.FC<{ icon: React.ElementType, text: string }> = ({ icon: Icon, text }) => (
    <div className="flex items-center gap-4 group">
        <div className="p-2.5 bg-white/5 border border-white/10 rounded-xl text-yellow-400 group-hover:scale-110 group-hover:bg-yellow-400/10 transition-all"><Icon size={20} /></div>
        <span className="text-lg text-gray-300 font-light">{text}</span>
    </div>
);
