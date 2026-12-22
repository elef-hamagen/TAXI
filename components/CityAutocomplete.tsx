
import React, { useState, useRef, useEffect } from 'react';
import { MapPin, Navigation, Loader2 } from 'lucide-react';
import { ISRAEL_CITIES, type City } from '../locations';
import { searchAddress } from '../services/passengerApi';
import { useOptionalPassengerI18n } from '../config/passengerI18n';

interface StreetDataCity {
  cityCode: string;
  name: string;
  regionName: string;
}

interface CityOption extends City {
  cityCode?: string;
  regionName?: string;
}

let streetDataCitiesPromise: Promise<StreetDataCity[]> | null = null;

const loadStreetDataCities = (): Promise<StreetDataCity[]> => {
  if (!streetDataCitiesPromise) {
    const baseUrl = (import.meta as any).env?.BASE_URL || '/';
    streetDataCitiesPromise = fetch(`${baseUrl}data/streets/index.json`)
      .then(response => {
        if (!response.ok) throw new Error(`Street city index request failed: ${response.status}`);
        return response.json();
      })
      .then(data => Array.isArray(data?.cities) ? data.cities : [])
      .catch(error => {
        streetDataCitiesPromise = null;
        throw error;
      });
  }
  return streetDataCitiesPromise;
};

const normalizeCityName = (name: string) => name.trim().replace(/[\s\u05BE-]+/g, '').toLocaleLowerCase();

const normalizeCityQuery = (value: unknown) => String(value ?? '')
  .normalize('NFKD')
  .replace(/[\u0591-\u05C7]/g, '')
  .toLocaleLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, '');

const getCitySuggestions = (
  query: string,
  includeStreetDataset: boolean,
  cityIndexLoading: boolean,
  streetDataCities: CityOption[]
): CityOption[] => {
  if (!query.trim() || (includeStreetDataset && cityIndexLoading)) return [];

  const normalizedQuery = normalizeCityQuery(query);
  const source = includeStreetDataset && streetDataCities.length
    ? [...streetDataCities, ...ISRAEL_CITIES]
    : ISRAEL_CITIES;
  const seenNames = new Set<string>();
  const seenCodes = new Set<string>();

  return source.filter(city => {
    const normalizedName = normalizeCityQuery(String(city.hebrew));
    const cityCode = 'cityCode' in city ? String(city.cityCode || '') : '';
    if (seenNames.has(normalizedName) || (cityCode && seenCodes.has(cityCode))) return false;
    seenNames.add(normalizedName);
    if (cityCode) seenCodes.add(cityCode);

    return [String(city.hebrew), String(city.english), 'regionName' in city ? String(city.regionName || '') : '']
      .some(candidate => normalizeCityQuery(candidate).includes(normalizedQuery));
  }).slice(0, 5);
};

interface CityAutocompleteProps {
  label?: string; // Made optional
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  placeholder?: string;
  searchType?: 'city' | 'address';
  includeStreetDataset?: boolean;
  cityContext?: string;
  className?: string;
  onSelect?: (result: any) => void;
}

export const CityAutocomplete: React.FC<CityAutocompleteProps> = ({
  label,
  value,
  onChange,
  required,
  placeholder,
  searchType = 'city',
  includeStreetDataset = false,
  cityContext,
  className,
  onSelect
}) => {
  const passengerI18n = useOptionalPassengerI18n();
  const t = passengerI18n?.t ?? ((source: string) => source);
  const [isOpen, setIsOpen] = useState(false);
  const [filteredCities, setFilteredCities] = useState<CityOption[]>([]);
  const [streetDataCities, setStreetDataCities] = useState<CityOption[]>([]);
  const [cityIndexLoading, setCityIndexLoading] = useState(false);
  const [backendResults, setBackendResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [geoLoading, setGeoLoading] = useState(false);
  const [userCoords, setUserCoords] = useState<{ lat: number, lon: number } | null>(null);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    if (searchType !== 'city' || !includeStreetDataset) return;
    let active = true;
    setCityIndexLoading(true);
    setLoading(true);
    loadStreetDataCities()
      .then(cities => {
        if (!active) return;
        const knownCities = new Map(ISRAEL_CITIES.map(city => [normalizeCityName(city.hebrew), city]));
        setStreetDataCities(cities.map(city => {
          const known = knownCities.get(normalizeCityName(city.name));
          return {
            ...known,
            hebrew: city.name,
            english: known?.english || '',
            cityCode: city.cityCode,
            regionName: city.regionName,
          };
        }));
      })
      .catch(error => {
        console.warn('[CityAutocomplete] Street city index unavailable; using built-in city list.', error);
      })
      .finally(() => {
        if (active) {
          setCityIndexLoading(false);
          setLoading(false);
        }
      });
    return () => { active = false; };
  }, [searchType, includeStreetDataset]);

  // The city index loads asynchronously. Re-run the current query when it
  // becomes available so users do not have to clear and retype their input.
  useEffect(() => {
    if (searchType !== 'city') return;
    setFilteredCities(getCitySuggestions(value, includeStreetDataset, cityIndexLoading, streetDataCities));
  }, [value, searchType, includeStreetDataset, cityIndexLoading, streetDataCities]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const handleGeoLocate = () => {
    if (!navigator.geolocation) return;
    setGeoLoading(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        setUserCoords({ lat: latitude, lon: longitude });
        setGeoLoading(false);
        if (inputRef.current?.value) {
          searchBackendProxy(inputRef.current.value, latitude, longitude);
        }
      },
      () => {
        setGeoLoading(false);
      }
    );
  };

  const searchBackendProxy = async (q: string, lat?: number, lon?: number) => {
    if (!q || q.length < 2) {
      setBackendResults([]);
      return;
    }
    try {
      setLoading(true);
      const fullQuery = cityContext ? `${q}, ${cityContext}` : q;
      const res = await searchAddress(fullQuery, lat, lon);

      if (res.ok && res.data) {
        setBackendResults(res.data);
      } else {
        setBackendResults([]);
      }
    } catch (e) {
      setBackendResults([]);
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const query = e.target.value;
    onChange(query);
    setIsOpen(true);

    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (searchType === 'city') {
      if (!query) {
        setFilteredCities([]);
        setIsOpen(false);
        return;
      }
      const results = getCitySuggestions(query, includeStreetDataset, cityIndexLoading, streetDataCities);
      setFilteredCities(results);
      setBackendResults([]);
    } else { // address search
      // Address search: NO local city filtering (redundant and confusing for street fields)
      setFilteredCities([]);

      debounceRef.current = window.setTimeout(() => {
        searchBackendProxy(query, userCoords?.lat, userCoords?.lon);
      }, 300);
    }
  };

  const handleSelect = (result: any) => {
    const selectedValue = typeof result === 'string' ? result : (result.full_address || result.name || result.hebrew);
    onChange(selectedValue);
    if (onSelect) {
      // If it's a predefined city from locations.ts, it has .lat/.lng
      // If it's a backend result, it has .lat/.lng (or .point.lat etc mapped in api)
      onSelect(result);
    }
    setIsOpen(false);
    setFilteredCities([]);
    setBackendResults([]);
  };

  return (
    <div className={`relative ${className}`} ref={wrapperRef}>
      <label className="block text-sm font-bold text-gray-700 mb-1">{label}</label>
      <div className="relative">
        <div className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 w-5 h-5 z-10 pointer-events-none">
          {searchType === 'city' ? <MapPin size={20} /> : <MapPin size={20} />}
        </div>

        <input
          ref={inputRef}
          type="text"
          required={required}
          placeholder={placeholder}
          value={value}
          onChange={handleInputChange}
          onFocus={() => setIsOpen(true)}
          autoComplete="off"
          className="w-full pr-10 pl-12 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-yellow-400 outline-none bg-white text-black transition shadow-sm"
        />

        {searchType === 'address' && (
          <button
            type="button"
            onClick={handleGeoLocate}
            title={t('אתר אותי')}
            aria-label={t('אתר אותי')}
            className="absolute left-2 top-1/2 -translate-y-1/2 min-h-11 min-w-11 flex items-center justify-center p-2 text-slate-600 hover:text-blue-600 rounded-full hover:bg-blue-50 transition-all"
          >
            {geoLoading ? <Loader2 size={16} className="animate-spin" /> : <Navigation size={16} />}
          </button>
        )}
      </div>

      {isOpen && (
        <ul className="autocomplete-menu absolute z-50 w-full bg-white text-slate-900 border border-gray-200 rounded-lg mt-1 max-h-60 overflow-y-auto shadow-lg">
          {(filteredCities.length > 0 || backendResults.length > 0) ? (
            <>
              {filteredCities.map(city => (
                <li key={('cityCode' in city && city.cityCode) || city.english || city.hebrew} onClick={() => handleSelect({ ...city, name: city.hebrew, isCity: true })} className="px-4 py-2 text-slate-900 hover:bg-gray-100 hover:text-slate-950 cursor-pointer text-right">
                  {city.hebrew}{'regionName' in city && city.regionName ? <span className="mr-2 text-xs text-slate-500">{city.regionName}</span> : null}
                </li>
              ))}
              {backendResults.map((result, index) => (
                <li key={index} onClick={() => handleSelect({ ...result, name: result.full_address || result.name })} className="px-4 py-2 text-slate-900 hover:bg-gray-100 hover:text-slate-950 cursor-pointer text-right">
                  {result.full_address || result.name}
                </li>
              ))}
            </>
          ) : (
            (loading || geoLoading) ? <li className="px-4 py-2 text-gray-500 flex items-center gap-2"><Loader2 className="animate-spin" size={16} /> {t('טוען...')}</li> :
              (value.length > 1 && <li className="px-4 py-2 text-gray-500">{t('אין תוצאות')}</li>)
          )}
        </ul>
      )}
    </div>
  );
};
