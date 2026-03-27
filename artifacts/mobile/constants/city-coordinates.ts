export const CITY_COORDINATES: Record<string, { lat: number; lng: number }> = {
  "Windhoek":       { lat: -22.5609, lng: 17.0658 },
  "Walvis Bay":     { lat: -22.9576, lng: 14.5053 },
  "Swakopmund":     { lat: -22.6784, lng: 14.5272 },
  "Ongwediva":      { lat: -17.7833, lng: 15.7667 },
  "Oshakati":       { lat: -17.7875, lng: 15.6881 },
  "Rundu":          { lat: -17.9333, lng: 19.7667 },
  "Katima Mulilo":  { lat: -17.5000, lng: 24.2667 },
  "Otjiwarongo":    { lat: -20.4639, lng: 16.6478 },
  "Gobabis":        { lat: -22.4500, lng: 18.9667 },
  "Keetmanshoop":   { lat: -26.5833, lng: 18.1333 },
  "Ondangwa":       { lat: -17.9167, lng: 15.9500 },
  "Rehoboth":       { lat: -23.3167, lng: 17.0833 },
  "Okahandja":      { lat: -21.9833, lng: 16.9167 },
  "Tsumeb":         { lat: -19.2333, lng: 17.7167 },
  "Mariental":      { lat: -24.6333, lng: 17.9667 },
  "Lüderitz":       { lat: -26.6481, lng: 15.1589 },
};

export function getCityCoordinates(city: string): { lat: number; lng: number } | null {
  const normalized = city.trim();
  if (CITY_COORDINATES[normalized]) return CITY_COORDINATES[normalized];

  const lower = normalized.toLowerCase();
  for (const [name, coords] of Object.entries(CITY_COORDINATES)) {
    if (name.toLowerCase() === lower) return coords;
  }

  return null;
}
