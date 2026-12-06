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
  group: "today" | "inbox";
  date: string | null;
  project: string;
  recurring: boolean;
  parentId: string | null;
  order: number;
}

export interface Todo {
  tasks: Task[];
  doneToday: number;
}

export interface CalendarEvent {
  title: string;
  location: string;
  start: number;
  end: number;
  allDay: boolean;
  cal: number;
}

export interface Agenda {
  calendars: { name: string; color: string }[];
  events: CalendarEvent[];
  failed: number;
}

export type SourceState = "ok" | "off" | "error";

export interface Snapshot {
  generatedAt: string;
  weather: Weather | null;
  todo: Todo | null;
  agenda: Agenda | null;
  status: { weather: SourceState; todoist: SourceState; calendar: SourceState };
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
  } | null;
  device: { name: string; type: string } | null;
}
