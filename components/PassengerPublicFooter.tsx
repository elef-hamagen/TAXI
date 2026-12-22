import React from 'react';
import { Link } from 'react-router-dom';
import { PASSENGER_ROUTES } from '../config/routes';
import { usePassengerI18n } from '../config/passengerI18n';

export const PassengerPublicFooter: React.FC = () => {
    const { t } = usePassengerI18n();

    return (
        <footer className="border-t border-slate-200 bg-white px-5 py-8 text-slate-600">
            <div className="mx-auto max-w-6xl space-y-4">
                <nav aria-label={t('מידע ושירות לנוסעים')} className="flex flex-wrap gap-x-5 gap-y-1 text-sm font-bold">
                    <Link to={PASSENGER_ROUTES.about} className="inline-flex min-h-11 items-center hover:text-slate-950">{t('אודות')}</Link>
                    <Link to={PASSENGER_ROUTES.services} className="inline-flex min-h-11 items-center hover:text-slate-950">{t('שירותים')}</Link>
                    <Link to={PASSENGER_ROUTES.compare} className="inline-flex min-h-11 items-center hover:text-slate-950">{t('השוואת אפשרויות')}</Link>
                    <Link to={PASSENGER_ROUTES.faq} className="inline-flex min-h-11 items-center hover:text-slate-950">{t('שאלות נפוצות')}</Link>
                    <Link to={PASSENGER_ROUTES.blog} className="inline-flex min-h-11 items-center hover:text-slate-950">{t('מגזין TAXIPRO')}</Link>
                    <Link to={PASSENGER_ROUTES.termsOfUse} className="inline-flex min-h-11 items-center hover:text-slate-950">{t('תקנון שימוש')}</Link>
                    <Link to={PASSENGER_ROUTES.privacyPolicy} className="inline-flex min-h-11 items-center hover:text-slate-950">{t('מדיניות פרטיות')}</Link>
                </nav>
                <p className="max-w-4xl text-xs leading-relaxed">
                    {t('המחיר המוצג הוא אומדן בלבד. התשלום מתבצע ישירות מול הנהג; האתר אינו גובה תשלום מהנוסע.')}
                </p>
            </div>
        </footer>
    );
};
