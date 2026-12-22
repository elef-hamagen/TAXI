import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BellRing, Clock3, RefreshCw } from 'lucide-react';
import { getNotificationQueueStatus } from '../services/adminApi';
import { PilotMetricsPanel } from './PilotMetricsPanel';

type QueueItem = {
  id: string; orderId: string; type: string; channel: string; state: string;
  attempts: number; lastError?: string; queuedAt?: string | number | null;
  nextAttemptAt?: string | number | null; stuck?: boolean;
};

const formatTime = (value?: string | number | null) => value ? new Date(value).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const labels: Record<string, string> = {
  post_create: 'שליחת הזמנה', assignment: 'הקצאת נהג', payment_driver: 'תשלום לנהג',
  payment_customer: 'תשלום לנוסע', completion_driver: 'סיום לנהג', completion_customer: 'סיום לנוסע', channel_retry: 'ניסיון ערוץ'
};

export const QueueMonitor: React.FC = () => {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [summary, setSummary] = useState({ total: 0, queued: 0, inflight: 0, stuck: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getNotificationQueueStatus();
      if (result.ok && result.data) {
        setItems(result.data.items || []);
        setSummary(result.data.summary || { total: 0, queued: 0, inflight: 0, stuck: 0 });
        setError('');
      } else {
        setError(result.error || 'לא ניתן לקרוא את מצב התורים');
      }
    } catch (error) {
      setError(error instanceof Error ? `קריאת מצב התורים נכשלה: ${error.message}` : 'קריאת מצב התורים נכשלה.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); const timer = window.setInterval(refresh, 30_000); return () => window.clearInterval(timer); }, [refresh]);

  return (
    <div className="space-y-6" dir="rtl">
      <PilotMetricsPanel />
      <div className="dashboard-panel p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><div className="rounded-xl bg-indigo-100 p-3 text-indigo-700"><BellRing size={20} /></div><div><h2 className="text-xl font-black text-slate-900">ניטור תורי הודעות</h2><p className="text-xs text-slate-500">רענון אוטומטי כל 30 שניות</p></div></div>
        <button type="button" onClick={refresh} disabled={loading} className="admin-button-secondary inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> רענן</button>
      </div>
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700">{error}</div>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[['סה״כ', summary.total], ['ממתינים', summary.queued], ['בעיבוד', summary.inflight], ['תקועים', summary.stuck]].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs font-bold text-slate-500">{label}</p><p className={`mt-1 text-2xl font-black ${label === 'תקועים' && Number(value) > 0 ? 'text-red-600' : 'text-slate-900'}`}>{value}</p></div>)}
      </div>
      {items.length === 0 ? <div className="py-12 text-center text-slate-500"><Clock3 className="mx-auto mb-3" size={32} /><p className="font-bold">אין הודעות בתור</p></div> : <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[760px] text-right text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">סוג</th><th className="p-3">הזמנה</th><th className="p-3">ערוץ</th><th className="p-3">מצב</th><th className="p-3">ניסיונות</th><th className="p-3">זמן</th><th className="p-3">שגיאה אחרונה</th></tr></thead><tbody>{items.map(item => <tr key={item.id} className="border-t border-slate-100"><td className="p-3 font-bold">{labels[item.type] || item.type}</td><td className="p-3 font-mono">{item.orderId || '—'}</td><td className="p-3">{item.channel}</td><td className="p-3"><span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-bold ${item.stuck ? 'bg-red-100 text-red-700' : item.state === 'inflight' ? 'bg-amber-100 text-amber-700' : 'bg-indigo-100 text-indigo-700'}`}>{item.stuck && <AlertTriangle size={12} />}{item.stuck ? 'תקוע' : item.state === 'inflight' ? 'בעיבוד' : 'ממתין'}</span></td><td className="p-3">{item.attempts}</td><td className="p-3 whitespace-nowrap">{formatTime(item.nextAttemptAt || item.queuedAt)}</td><td className="max-w-[260px] truncate p-3 text-xs text-slate-500" title={item.lastError}>{item.lastError || '—'}</td></tr>)}</tbody></table></div>}
      </div>
    </div>
  );
};
