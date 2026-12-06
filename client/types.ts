/** Mirrors worker/snapshot.ts. Kept separate so the client bundle never imports Worker code. */
export interface Weather {
  location: string;
  temp: number;
  feelsLike: number;
  code: number;
  condition: string;
  isDay: boolean;
  high: number;
  low: number;
  sunrise: string;
  sunset: string;
  hourly: { time: string; temp: number; code: number }[];
}

export interface Snapshot {
  generatedAt: string;
  weather: Weather | null;
  errors: string[];
}
