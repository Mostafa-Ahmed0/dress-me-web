// Port of data/weather/OpenMeteoApi.kt + OpenMeteoWeatherRepository.kt (browser fetch, same URLs).
import { isWet, type GeoLocation, type WeatherCondition, type WeatherSnapshot } from '../engine/model';
import { loadWeather, saveWeather } from './db';
import { fetchWithTimeout } from './fetch';

const TIMEOUT_MS = 15_000;

export const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
export const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
export const RAIN_WINDOW_HOURS = 12;

/** ~1 km precision: enough for weather, avoids sending an exact position. */
export const roundCoordinate = (v: number) => v.toFixed(2);

export function forecastUrl(lat: number, lon: number): string {
  const q = new URLSearchParams({
    latitude: roundCoordinate(lat),
    longitude: roundCoordinate(lon),
    current: 'temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m',
    hourly: 'precipitation_probability',
    forecast_hours: String(RAIN_WINDOW_HOURS),
    daily: 'temperature_2m_min,temperature_2m_max,precipitation_probability_max',
    forecast_days: '1',
    timezone: 'auto',
  });
  return `${FORECAST_URL}?${q}`;
}

export function geocodingUrl(query: string, count: number, language: string): string {
  return `${GEOCODING_URL}?${new URLSearchParams({ name: query, count: String(count), language, format: 'json' })}`;
}

export function wmoToCondition(code: number | null | undefined): WeatherCondition {
  switch (code) {
    case 0: case 1: return 'CLEAR';
    case 2: return 'PARTLY_CLOUDY';
    case 3: return 'CLOUDY';
    case 45: case 48: return 'FOG';
    case 51: case 53: case 55: case 56: case 57: return 'DRIZZLE';
    case 61: case 63: case 65: case 66: case 67: case 80: case 81: case 82: return 'RAIN';
    case 71: case 73: case 75: case 77: case 85: case 86: return 'SNOW';
    case 95: case 96: case 99: return 'THUNDERSTORM';
    default: return 'CLOUDY';
  }
}

export class WeatherServiceError extends Error {}
export class OfflineError extends Error {}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseForecast(body: any, locationName: string | null, fetchedAt: number): WeatherSnapshot {
  if (!body || typeof body !== 'object') throw new WeatherServiceError('Unexpected response from Open-Meteo');
  if (body.error) throw new WeatherServiceError(body.reason ?? 'Open-Meteo returned an error');
  const cur = body.current;
  if (!cur) throw new WeatherServiceError('Forecast has no current conditions');
  const t = cur.temperature_2m;
  if (typeof t !== 'number') throw new WeatherServiceError('Forecast has no temperature');
  const condition = wmoToCondition(cur.weather_code);
  const hourly: number[] = (body.hourly?.precipitation_probability ?? []).filter((x: unknown) => typeof x === 'number');
  const hourlyMax = hourly.length ? Math.max(...hourly) : null;
  const dailyMax = body.daily?.precipitation_probability_max?.[0];
  const p = hourlyMax ?? (typeof dailyMax === 'number' ? dailyMax : null) ?? 0;
  return {
    temperatureC: t,
    feelsLikeC: typeof cur.apparent_temperature === 'number' ? cur.apparent_temperature : t,
    precipitationProbability: Math.min(100, Math.max(0, Math.round(p))),
    isRaining: (cur.precipitation ?? 0) > 0 || isWet(condition),
    windKph: typeof cur.wind_speed_10m === 'number' ? cur.wind_speed_10m : 0,
    condition,
    locationName,
    fetchedAt,
    isManualOverride: false,
    dailyMinC: typeof body.daily?.temperature_2m_min?.[0] === 'number' ? body.daily.temperature_2m_min[0] : null,
    dailyMaxC: typeof body.daily?.temperature_2m_max?.[0] === 'number' ? body.daily.temperature_2m_max[0] : null,
  };
}

export function parseGeocoding(body: any): GeoLocation[] {
  if (body?.error) throw new WeatherServiceError(body.reason ?? 'Geocoding returned an error');
  return (body?.results ?? []).map((r: any) => ({
    name: r.name,
    latitude: r.latitude,
    longitude: r.longitude,
    region: r.admin1 && r.admin1.trim() && r.admin1 !== r.name ? r.admin1 : null,
    country: (r.country && r.country.trim()) || r.country_code || null,
  }));
}
/* eslint-enable @typescript-eslint/no-explicit-any */

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' }, signal }, TIMEOUT_MS);
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    if ((e as Error).name === 'TimeoutError') throw new WeatherServiceError('Open-Meteo did not answer');
    throw new OfflineError('offline');
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new WeatherServiceError('Unexpected response from Open-Meteo');
  }
  if (!res.ok) throw new WeatherServiceError(`Open-Meteo HTTP ${res.status}`);
  return body;
}

export async function fetchCurrent(lat: number, lon: number, locationName: string | null): Promise<WeatherSnapshot> {
  if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) throw new WeatherServiceError('Coordinates out of range');
  const snap = parseForecast(await getJson(forecastUrl(lat, lon)), locationName, Date.now());
  const stored = loadWeather();
  saveWeather({ ...stored, fetched: snap });
  return snap;
}

export async function searchCities(query: string, signal?: AbortSignal, max = 10): Promise<GeoLocation[]> {
  const q = query.trim();
  if (!q) return [];
  const lang = (navigator.language || 'en').split('-')[0] || 'en';
  return parseGeocoding(await getJson(geocodingUrl(q, Math.min(100, Math.max(1, max)), lang), signal));
}

// ---------------------------------------------------------------- trip forecast (daily, up to 16 days)

/** Open-Meteo forecasts at most 16 days ahead (today + 15). */
export const TRIP_HORIZON_DAYS = 16;

export function tripForecastUrl(lat: number, lon: number, startDate: string, endDate: string): string {
  const q = new URLSearchParams({
    latitude: roundCoordinate(lat),
    longitude: roundCoordinate(lon),
    daily: 'weather_code,temperature_2m_min,temperature_2m_max,apparent_temperature_min,apparent_temperature_max,precipitation_probability_max,precipitation_sum,wind_speed_10m_max',
    start_date: startDate,
    end_date: endDate,
    timezone: 'auto',
  });
  return `${FORECAST_URL}?${q}`;
}

/** Daily forecast -> one snapshot per day, weighted to daytime (0.6 max + 0.4 min). */
/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseTripForecast(body: any, locationName: string | null, fetchedAt: number): { date: string; weather: WeatherSnapshot }[] {
  if (!body || typeof body !== 'object') throw new WeatherServiceError('Unexpected response from Open-Meteo');
  if (body.error) throw new WeatherServiceError(body.reason ?? 'Open-Meteo returned an error');
  const d = body.daily;
  const dates: unknown[] = d?.time ?? [];
  const num = (k: string, i: number): number | null => (typeof d?.[k]?.[i] === 'number' ? d[k][i] : null);
  const out: { date: string; weather: WeatherSnapshot }[] = [];
  dates.forEach((date, i) => {
    const lo = num('temperature_2m_min', i);
    const hi = num('temperature_2m_max', i);
    if (typeof date !== 'string' || lo == null || hi == null) return;
    const alo = num('apparent_temperature_min', i) ?? lo;
    const ahi = num('apparent_temperature_max', i) ?? hi;
    const condition = wmoToCondition(num('weather_code', i));
    const p = num('precipitation_probability_max', i) ?? 0;
    out.push({
      date,
      weather: {
        temperatureC: 0.6 * hi + 0.4 * lo,
        feelsLikeC: 0.6 * ahi + 0.4 * alo,
        precipitationProbability: Math.min(100, Math.max(0, Math.round(p))),
        isRaining: isWet(condition) || (num('precipitation_sum', i) ?? 0) >= 1,
        // The daily maximum overstates the wind most of the day.
        windKph: 0.7 * (num('wind_speed_10m_max', i) ?? 0),
        condition,
        locationName,
        fetchedAt,
        isManualOverride: false,
        dailyMinC: lo,
        dailyMaxC: hi,
      },
    });
  });
  if (!out.length) throw new WeatherServiceError('Forecast has no days');
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export async function fetchTripForecast(place: GeoLocation, startDate: string, endDate: string) {
  return parseTripForecast(await getJson(tripForecastUrl(place.latitude, place.longitude, startDate, endDate)), place.name, Date.now());
}

export function setManualOverride(temperatureC: number, condition: WeatherCondition) {
  const s = loadWeather();
  const wet = isWet(condition);
  saveWeather({
    ...s,
    override: {
      temperatureC,
      feelsLikeC: temperatureC,
      precipitationProbability: wet ? 100 : 0,
      isRaining: wet,
      windKph: 0,
      condition,
      locationName: s.fetched?.locationName ?? s.override?.locationName ?? null,
      fetchedAt: Date.now(),
      isManualOverride: true,
      dailyMinC: null,
      dailyMaxC: null,
    },
  });
}

export function clearManualOverride() {
  saveWeather({ ...loadWeather(), override: null });
}

export const effectiveWeather = (): WeatherSnapshot | null => {
  const s = loadWeather();
  return s.override ?? s.fetched;
};

// ---------------------------------------------------------------- device location

export class LocationPermissionError extends Error {}
export class LocationUnavailableError extends Error {}

export function currentPosition(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new LocationUnavailableError('no geolocation'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      // Rounded to 2 decimals (~1 km) before anything else touches it.
      (p) => resolve({ latitude: Number(p.coords.latitude.toFixed(2)), longitude: Number(p.coords.longitude.toFixed(2)) }),
      (e) => reject(e.code === e.PERMISSION_DENIED ? new LocationPermissionError(e.message) : new LocationUnavailableError(e.message)),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 30 * 60 * 1000 },
    );
  });
}

// ---------------------------------------------------------------- wording (ui/today/WeatherWording.kt)

export const conditionLabel = (s: WeatherSnapshot, name: string) => (s.isManualOverride ? name : `${name} now`);
export function rainLabel(s: WeatherSnapshot): string | null {
  if (s.isManualOverride) return null;
  const p = s.precipitationProbability;
  return p <= 0 ? `No rain expected in the next ${RAIN_WINDOW_HOURS} h` : `${p}% chance of rain in the next ${RAIN_WINDOW_HOURS} h`;
}
