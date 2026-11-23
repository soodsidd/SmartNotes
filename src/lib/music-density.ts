export const MUSIC_DENSITY_METADATA_KEY = "music_density";

export type MusicDensity = "normal" | "compact" | "dense";

export const MUSIC_DENSITY_PRESETS: Record<MusicDensity, { systems: number; measuresPerSystem: number; systemStep: number; lineStep: number; bassOffset: number; clefScale: number }> = {
  normal: { systems: 5, measuresPerSystem: 1, systemStep: 194, lineStep: 12, bassOffset: 78, clefScale: 1 },
  compact: { systems: 6, measuresPerSystem: 3, systemStep: 160, lineStep: 10, bassOffset: 65, clefScale: 0.85 },
  dense: { systems: 7, measuresPerSystem: 4, systemStep: 137, lineStep: 8, bassOffset: 54, clefScale: 0.7 },
};

export function normalizeMusicDensity(value: unknown): MusicDensity {
  return value === "compact" || value === "dense" ? value : "normal";
}
