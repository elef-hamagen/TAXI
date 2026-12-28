import React from 'react';
import { Languages } from 'lucide-react';
import { passengerLanguageNames, PASSENGER_LANGUAGES, usePassengerI18n } from '../config/passengerI18n';

export const PassengerLanguageSwitcher: React.FC = () => {
    const { language, setLanguage, t } = usePassengerI18n();
    const languageLabel = t('שפת הממשק');

    return (
        <label className="passenger-language-switcher fixed z-[1100] top-[max(0.75rem,env(safe-area-inset-top))] right-3 inline-flex h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white/95 px-3 text-sm font-bold text-slate-900 shadow-lg backdrop-blur-md focus-within:ring-2 focus-within:ring-amber-500">
            <Languages size={17} aria-hidden="true" />
            <span className="sr-only">{languageLabel}</span>
            <select
                value={language}
                onChange={event => setLanguage(event.target.value as typeof language)}
                aria-label={languageLabel}
                className="max-w-28 cursor-pointer border-0 bg-transparent p-0 text-sm font-bold text-slate-900 outline-none focus:ring-0"
            >
                {PASSENGER_LANGUAGES.map(option => (
                    <option key={option} value={option}>{passengerLanguageNames[option]}</option>
                ))}
            </select>
        </label>
    );
};
