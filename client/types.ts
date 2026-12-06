/** Mirrors the Worker's JSON. Kept separate so the client bundle never imports Worker code. */
export interface Weather {
  location: string;
  temp: number;
  feelsLike: number;
  code: number;
  condition: string;
  isDay: boolean;
  sunrise: string;
  sunset: string;
  hourly: { time: string; temp: number }[];
  daily: { date: string; high: number; low: number; code: number; condition: string }[];
}

export interface Task {
  id: string;
  content: string;
  priority: number;
  time: string | null;
  overdue: boolean;
  project: string;
  recurring: boolean;
}

export interface Todo {
  tasks: Task[];
  doneToday: number;
  quickAdd: { label: string }[];
}

export type SourceState = "ok" | "off" | "error";

export interface Snapshot {
  generatedAt: string;
  weather: Weather | null;
  todo: Todo | null;
  status: { weather: SourceState; todoist: SourceState };
}

export interface NowPlaying {
  state: "off" | "login" | "idle" | "ok";
  playing: boolean;
  progressMs: number;
  at: number;
  track: {
    id: string;
    uri: string;
    title: string;
    artist: string;
    album: string;
    art: string | null;
    durationMs: number;
    liked: boolean | null;
  } | null;
  device: { name: string; type: string } | null;
}
