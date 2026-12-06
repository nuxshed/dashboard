/** Mirrors worker/snapshot.ts. Kept separate so the client bundle never imports Worker code. */
export interface Weather {
  location: string;
  temp: number;
  feelsLike: number;
  code: number;
  condition: string;
  isDay: boolean;
  sunrise: string;
  sunset: string;
  today: number[];
  daily: { date: string; high: number; low: number; code: number; condition: string }[];
}

export interface Snapshot {
  generatedAt: string;
  weather: Weather | null;
  errors: string[];
}
