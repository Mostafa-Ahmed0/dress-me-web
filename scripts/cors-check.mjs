// Manual check (not part of CI): one real Open-Meteo city search ("London") and forecast, fetched from
// the app's own origin in headless Chromium, to confirm CORS works. Needs `npm run preview` running.
import { chromium } from '@playwright/test';

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('http://localhost:4173/dress-me-web/');
const result = await page.evaluate(async () => {
  const geo = await fetch('https://geocoding-api.open-meteo.com/v1/search?name=London&count=10&language=en&format=json');
  const g = await geo.json();
  const first = g.results[0];
  const q = new URLSearchParams({
    latitude: first.latitude.toFixed(2),
    longitude: first.longitude.toFixed(2),
    current: 'temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m',
    hourly: 'precipitation_probability',
    forecast_hours: '12',
    daily: 'temperature_2m_min,temperature_2m_max,precipitation_probability_max',
    forecast_days: '1',
    timezone: 'auto',
  });
  const fc = await fetch('https://api.open-meteo.com/v1/forecast?' + q);
  const f = await fc.json();
  return {
    origin: location.origin,
    geocodingStatus: geo.status,
    geocodingAcao: geo.headers.get('access-control-allow-origin'),
    city: `${first.name}, ${first.admin1}, ${first.country}`,
    forecastStatus: fc.status,
    forecastAcao: fc.headers.get('access-control-allow-origin'),
    current: f.current,
    hourlyCount: f.hourly?.precipitation_probability?.length,
  };
});
console.log(JSON.stringify(result, null, 2));
await browser.close();
