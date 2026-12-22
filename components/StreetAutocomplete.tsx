import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import { GooglePlacesAutocomplete } from './GooglePlacesAutocomplete';

interface StreetRecord {
  streetCode: string;
  name: string;
  aliases: string[];
}

interface CityStreetFile {
  cityCode: string;
  cityName: string;
  streets: StreetRecord[];
}

interface StreetAutocompleteProps {
  cityCode?: string;
  cityName: string;
  apiKey: string;
  value: string;
  onChange: (value: string) => void;
  onSelect: (place: {
    address: string;
    fullAddress: string;
    lat?: number;
    lng?: number;
    city?: string;
    buildingNumber?: string;
  }) => void;
  placeholder?: string;
}

const cityStreetCache = new Map<string, Promise<StreetRecord[]>>();

const loadStreets = (cityCode: string): Promise<StreetRecord[]> => {
  const cached = cityStreetCache.get(cityCode);
  if (cached) return cached;

  const baseUrl = (import.meta as any).env?.BASE_URL || '/';
  const request = fetch(`${baseUrl}data/streets/by-city/${encodeURIComponent(cityCode)}.json`)
    .then(response => {
      if (!response.ok) throw new Error(`Street list request failed: ${response.status}`);
      return response.json() as Promise<CityStreetFile>;
    })
    .then(data => Array.isArray(data?.streets) ? data.streets : [])
    .catch(error => {
      cityStreetCache.delete(cityCode);
      throw error;
    });
  cityStreetCache.set(cityCode, request);
  return request;
};

const normalize = (value: string) => value
  .toLocaleLowerCase()
  .replace(/[\u0591-\u05C7]/g, '')
  .replace(/[\d]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim();

export const StreetAutocomplete: React.FC<StreetAutocompleteProps> = ({
  cityCode,
  cityName,
  apiKey,
  value,
  onChange,
  onSelect,
  placeholder = 'הקלד שם רחוב...'
}) => {
  const [streets, setStreets] = useState<StreetRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [googleMode, setGoogleMode] = useState(false);

  useEffect(() => {
    let active = true;
    setStreets([]);
    setLoadError(false);
    setGoogleMode(false);
    if (!cityCode) {
      setLoading(false);
      return () => { active = false; };
    }

    setLoading(true);
    loadStreets(cityCode)
      .then(items => { if (active) setStreets(items); })
      .catch(error => {
        if (!active) return;
        setLoadError(true);
        console.warn(`[StreetAutocomplete] Could not load streets for city ${cityCode}.`, error);
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [cityCode]);

  const matches = useMemo(() => {
    const query = normalize(value);
    if (!query || !streets.length) return [];
    return streets.filter(street =>
      [street.name, ...(street.aliases || [])].some(label => normalize(label).includes(query))
    ).slice(0, 8);
  }, [streets, value]);

  const selectStreet = (street: StreetRecord) => {
    onChange(street.name);
    onSelect({
      address: street.name,
      fullAddress: `${street.name}, ${cityName}`,
      city: cityName,
    });
    setIsOpen(false);
  };

  if (googleMode) {
    return (
      <div className="space-y-2">
        <GooglePlacesAutocomplete
          apiKey={apiKey}
          value={value}
          onChange={onChange}
          onSelect={place => onSelect({
            ...place,
            address: place.streetName || place.address
          })}
          placeholder="חפש כתובת מלאה או מספר בית..."
          cityContext={cityName}
        />
        <button type="button" onClick={() => setGoogleMode(false)} className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900">
          <X size={14} /> חזרה לחיפוש רחובות מקומי
        </button>
      </div>
    );
  }

  const hasCity = Boolean(cityName.trim());
  const showGoogleFallback = Boolean(apiKey && hasCity && value.trim().length >= 2);

  return (
    <div className="space-y-2">
      <div className="relative">
        <MapPin size={18} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
        <input
          value={value}
          onChange={event => { onChange(event.target.value); setIsOpen(true); }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={event => { if (event.key === 'Escape') setIsOpen(false); }}
          placeholder={hasCity ? placeholder : 'בחר עיר בשדה שמעל'}
          disabled={!hasCity}
          autoComplete="off"
          aria-label={`רחוב ב${cityName || 'עיר שנבחרה'}`}
          className="w-full rounded-lg border border-slate-300 bg-white py-3 pl-12 pr-10 text-right text-slate-900 shadow-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
        />
        {loading && <Loader2 size={16} className="absolute left-3 top-1/2 -translate-y-1/2 animate-spin text-slate-500" />}

        {isOpen && cityCode && value.trim().length > 0 && (
          <ul className="autocomplete-menu absolute z-[120] mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white text-slate-900 shadow-lg">
            {matches.map(street => (
              <li key={street.streetCode}>
                <button type="button" onClick={() => selectStreet(street)} className="flex min-h-11 w-full items-center gap-2 border-b border-slate-100 px-4 py-2 text-right text-sm text-slate-900 hover:bg-blue-50 hover:text-slate-950">
                  <MapPin size={14} className="shrink-0 text-slate-500" />
                  <span>{street.name}</span>
                  {street.aliases?.length > 0 && <span className="mr-auto text-xs text-slate-500">{street.aliases[0]}</span>}
                </button>
              </li>
            ))}
            {!loading && matches.length === 0 && !loadError && <li className="px-4 py-3 text-sm text-slate-600">לא נמצאו רחובות תואמים בעיר הזו.</li>}
            {loadError && <li className="px-4 py-3 text-sm text-amber-800">רשימת הרחובות המקומית לא זמינה כרגע.</li>}
          </ul>
        )}
      </div>

      {!hasCity && <p className="px-1 text-xs text-slate-500">בחר תחילה עיר איסוף או יעד כדי לטעון את רחובותיה.</p>}
      {hasCity && !cityCode && <p className="px-1 text-xs text-amber-800">רשימת הרחובות של העיר לא זמינה; ניתן להזין כתובת ידנית או להשתמש בחיפוש Google.</p>}
      {cityCode && <p className="px-1 text-xs text-slate-500">{loading ? 'טוען רחובות לעיר שנבחרה…' : `${streets.length.toLocaleString('he-IL')} רחובות זמינים בחיפוש מקומי.`}</p>}
      {showGoogleFallback && (
        <button type="button" onClick={() => { setIsOpen(false); setGoogleMode(true); }} className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 hover:text-blue-900">
          <Search size={14} /> חפש כתובת מלאה, מספר בית או כתובת חריגה ב־Google
        </button>
      )}
    </div>
  );
};
