import React, { useState, useEffect } from 'react';
import { Zap, XCircle, RefreshCw, X, FolderOpen, Cloud } from 'lucide-react';
import { Toast } from './Toast';
import { useSystemHealth } from '../services/systemHealthMonitor';
import { DEFAULT_RENDER_URL, getRenderUrl } from '../services/api';

interface ServerStatusWidgetProps {
    serverSpot?: string;
    compact?: boolean;
}

type BridgeHealthStatus = {
    connected?: boolean;
    qr?: string | null;
    lastUpdate?: string;
    userData?: any;
    bridgeStatus?: {
        error?: string;
        bridgeUrl?: string;
        statusCode?: number;
    };
    renderUrl?: string;
};

export const ServerStatusWidget: React.FC<ServerStatusWidgetProps> = ({ serverSpot, compact }) => {
    const { result: healthResult, loading: isLoading } = useSystemHealth();
    const status = healthResult?.ok ? healthResult.data as BridgeHealthStatus : null;
    const error = healthResult && !healthResult.ok ? healthResult.error || 'Server Unreachable' : status?.connected ? null : status?.bridgeStatus?.error || null;
    const [isQrModalOpen, setIsQrModalOpen] = useState(false);
    const [showFolderInstructions, setShowFolderInstructions] = useState(false);
    const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

    useEffect(() => {
        if (status?.qr && !status.connected) {
            setIsQrModalOpen(true);
            setShowFolderInstructions(false);
        } else {
            setIsQrModalOpen(false);
        }
    }, [status?.qr, status?.connected]);

    const handleOpenFolder = async () => {
    // openBridgeFolder not available in cloud GAS — show instructions instead
    setShowFolderInstructions(true);
  };

    const handleStartLogic = () => {
        setShowFolderInstructions(true);
    };

    if (!status && !error && isLoading) return <div className="animate-pulse bg-gray-200 h-8 w-32 rounded-lg"></div>;

    // Resolve the default Render URL for the cloud badge.
    // We DO NOT call Render directly here to avoid CORS / extra latency – the
    // health check still goes through GAS via getSystemHealth() above. This
    // badge is purely informational so the admin can see which cloud endpoint
    // is configured as the default.
    const renderUrl = status?.renderUrl || getRenderUrl() || DEFAULT_RENDER_URL;

    return (
        <>
            <div className="flex items-center gap-3 bg-white p-2 pr-4 pl-2 rounded-xl shadow-sm border border-slate-100">
                <div className="flex flex-col items-end">
                    <div className="flex items-center gap-1 text-[10px] text-slate-400" title={`Render URL: ${renderUrl}`}>
                        <Cloud size={10} />
                        <span className="font-mono">{renderUrl.replace(/^https?:\/\//, '')}</span>
                    </div>
                    <span className="text-xs font-bold text-slate-500 uppercase">
                        {status?.userData?.name || status?.userData?.id?.split(':')[0] || 'סטטוס שרת'}
                    </span>
                    <div className="flex items-center gap-1.5">
                        {status?.connected ? (
                            <>
                                <span className="text-xs font-black text-green-600">מחובר (v{status.userData?.version || '220'})</span>
                                <span className="flex h-2 w-2 relative">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                                    <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
                                </span>
                            </>
                        ) : (
                            <button
                                type="button"
                                className="flex items-center gap-1 cursor-pointer group relative bg-transparent border-0 p-0"
                                onClick={() => {
                                    if (status?.qr) setIsQrModalOpen(true);
                                    else setShowFolderInstructions(true);
                                }}
                            >
                                <div className="flex flex-col items-end">
                                    <span className="text-xs font-black text-red-500 flex items-center gap-1">
                                        {status?.qr ? 'התנתק - סרוק שוב' : (error ? 'שגיאת חיבור' : 'מנותק/כבוי')} <XCircle size={10} />
                                    </span>
                                    {error && (
                                        <span className="text-[10px] text-red-400 opacity-0 group-hover:opacity-100 transition-opacity absolute top-full right-0 mt-1 bg-white p-1 shadow border rounded whitespace-nowrap z-50">
                                            {error.includes('Bridge Unreachable') ? 'השרת לא זמין בכתובת המוגדרת' : error}
                                        </span>
                                    )}
                                </div>
                            </button>
                        )}
                    </div>
                </div>

                <div className="flex gap-1">
                    <button
                        type="button"
                        onClick={status?.connected ? handleOpenFolder : handleStartLogic}
                        className={`admin-icon-button min-h-11 min-w-11 p-2 rounded-xl transition flex items-center justify-center ${status?.connected ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-red-50 text-red-600 hover:bg-red-100'}`}
                        aria-label={status?.connected ? 'פתח תיקיית שרת' : 'הוראות הפעלה של השרת'}
                        title={status?.connected ? "פתח תיקיית שרת" : "הוראות הפעלה (שרת כבוי)"}
                    >
                        {status?.connected ? <FolderOpen size={18} /> : <Zap size={18} />}
                    </button>

                    {status?.qr && !status.connected && (
                        <button
                            type="button"
                            onClick={() => setIsQrModalOpen(true)}
                            className="admin-icon-button min-h-11 min-w-11 p-2 bg-yellow-100 text-yellow-700 rounded-xl animate-pulse"
                            aria-label="הצג קוד QR לחיבור השרת"
                            title="הצג קוד QR לחיבור השרת"
                        >
                            <RefreshCw size={18} aria-hidden="true" />
                        </button>
                    )}
                </div>
            </div>

            {isQrModalOpen && status?.qr && (
                <div className="fixed inset-0 bg-slate-950/75 z-[9999] flex items-center justify-center backdrop-blur-md p-3 sm:p-4 overflow-y-auto">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden relative my-auto border border-slate-100 max-h-[95vh] overflow-y-auto">
                        <button type="button" onClick={() => setIsQrModalOpen(false)} aria-label="סגור חלון QR" className="absolute top-4 right-4 min-h-11 min-w-11 flex items-center justify-center p-2 bg-gray-100 rounded-full hover:bg-gray-200 z-10"><X size={20} /></button>
                        <div className="p-8 flex flex-col items-center">
                            <h2 className="text-2xl font-black text-slate-900 mb-2">סריקת חיבור לוואטסאפ</h2>
                            <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3 mb-4 w-full">
                                <p className="text-sm font-bold text-yellow-800 text-center">
                                    ⚠️ אם קיים QR — יש לסרוק אותו עם הטלפון של: <span dir="rtl" className="text-yellow-900 underline">{status?.userData?.qrRole || 'ההתחברות הממתינה'}</span>
                                </p>
                            </div>
                            <p className="text-gray-500 mb-4 text-center text-sm">פתח את הוואטסאפ בטלפון{'>'} הגדרות{'>'} מכשירים מקושרים{'>'} קישור מכשיר</p>
                            <div className="p-4 bg-white border-2 border-slate-100 rounded-2xl shadow-inner">
                                <img src={status.qr} alt="Scan QR" className="w-64 h-64 object-contain mix-blend-multiply" />
                            </div>
                            <div className="mt-4 w-full space-y-2">
                                <div className={`flex items-center gap-2 p-2 rounded-lg ${status?.userData?.sessions?.dispatcher?.connected ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'}`}>
                                    <span className={`w-2 h-2 rounded-full ${status?.userData?.sessions?.dispatcher?.connected ? 'bg-green-500' : 'bg-red-500'}`}></span>
                                    <span className="text-sm font-bold">מנהל (ניהול)</span>
                                    <span className="text-xs mr-auto text-gray-500 font-mono">dispatcher</span>
                                </div>
                                <div className={`flex items-center gap-2 p-2 rounded-lg ${status?.userData?.sessions?.driver?.connected ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'}`}>
                                    <span className={`w-2 h-2 rounded-full ${status?.userData?.sessions?.driver?.connected ? 'bg-green-500' : 'bg-red-500'}`}></span>
                                    <span className="text-sm font-bold">נהג</span>
                                    <span className="text-xs mr-auto text-gray-500 font-mono">driver</span>
                                </div>
                                <div className={`flex items-center gap-2 p-2 rounded-lg ${status?.userData?.sessions?.passenger?.connected ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'}`}>
                                    <span className={`w-2 h-2 rounded-full ${status?.userData?.sessions?.passenger?.connected ? 'bg-green-500' : 'bg-red-500'}`}></span>
                                    <span className="text-sm font-bold">נוסע</span>
                                    <span className="text-xs mr-auto text-gray-500 font-mono">passenger</span>
                                </div>
                            </div>
                            <p className="mt-4 text-xs text-gray-400 font-mono">Server v220 • Secure Tunnel</p>
                        </div>
                    </div>
                </div>
            )}

            {showFolderInstructions && (
                <div className="fixed inset-0 bg-slate-950/75 z-[9999] flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg p-6 relative my-auto border border-slate-100">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-xl font-bold flex items-center gap-2"><Zap className="text-yellow-500" /> הפעלת השרת</h3>
                            <button type="button" onClick={() => setShowFolderInstructions(false)} aria-label="סגור הוראות הפעלה" className="min-h-11 min-w-11 flex items-center justify-center rounded-full"><X className="text-gray-400" /></button>
                        </div>

                        <div className="space-y-4">
                            <div className="bg-blue-50 p-4 rounded-xl border border-blue-100">
                                <p className="font-bold text-blue-800 mb-1">השרת כבוי כרגע.</p>
                                <p className="text-sm text-blue-600">הדפדפן לא יכול להפעיל קבצים במחשב שלך באופן ישיר כאשר השרת כבוי.</p>
                            </div>

                            <ol className="list-decimal list-inside space-y-2 text-gray-700 text-sm">
                                <li>גש למחשב הראשי.</li>
                                <li>פתח את התיקייה: <span dir="ltr" className="font-mono bg-gray-100 px-2 rounded select-all cursor-pointer hover:bg-gray-200" onClick={(e) => {
                                    const path = serverSpot || 'f:\\AVODOT\\TAXI-WORK\\whatsapp-taxi-bridge';
                                    navigator.clipboard.writeText(path);
                                    (e.target as HTMLElement).innerText = 'הועתק!';
                                    setTimeout(() => (e.target as HTMLElement).innerText = path, 1500);
                                }}>{serverSpot || 'f:\\AVODOT\\TAXI-WORK\\whatsapp-taxi-bridge'}</span> (לחץ להעתקה)</li>
                                <li>הפעל את <b>restart.bat</b></li>
                            </ol>
                        </div>

                        <div className="mt-6 flex justify-end">
                            <button onClick={() => setShowFolderInstructions(false)} className="bg-slate-900 text-white px-4 py-2 rounded-lg font-bold">הבנתי, סוגר</button>
                        </div>
                    </div>
                </div>
            )}
            {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
        </>
    );
};
