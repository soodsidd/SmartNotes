import * as React from "react";
import { MUSIC_DENSITY_PRESETS, type MusicDensity } from "@/lib/music-density";

/** Fixed A4 paper coordinates shared by the staff and ink canvas. */
export const MUSIC_PAPER_WIDTH = 794;
export const MUSIC_PAPER_HEIGHT = 1123;

export function MusicStaff({ title, density = "normal" }: { title?: string; density?: MusicDensity }) {
  const preset = MUSIC_DENSITY_PRESETS[density];
  return (
    <div className="music-staff" aria-label={`${density} grand staff music paper`} data-density={density}>
      <div className="music-staff__title">{title || "Untitled music page"}</div>
      <svg viewBox="0 0 794 1123" width={MUSIC_PAPER_WIDTH} height={MUSIC_PAPER_HEIGHT} aria-hidden="true">
        {Array.from({ length: preset.systems }, (_, system) => {
          const top = 140 + system * preset.systemStep;
          const bass = top + preset.bassOffset;
          const lineEnd = bass + 4 * preset.lineStep;
          return (
            <g key={system}>
              {[0, 1, 2, 3, 4].map((line) => (
                <React.Fragment key={line}>
                  <line className="music-staff__line" x1="104" x2="724" y1={top + line * preset.lineStep} y2={top + line * preset.lineStep} />
                  <line className="music-staff__line" x1="104" x2="724" y1={bass + line * preset.lineStep} y2={bass + line * preset.lineStep} />
                </React.Fragment>
              ))}
              <path className="music-staff__brace" d={`M 96 ${top - 2} C 86 ${top + 12 * preset.clefScale}, 86 ${lineEnd - 17 * preset.clefScale}, 96 ${lineEnd + 2} M 99 ${top - 2} L 99 ${lineEnd + 2}`} />
              <text className="music-staff__clef" x="108" y={top + 39 * preset.clefScale} fontSize={54 * preset.clefScale}>𝄞</text>
              <text className="music-staff__clef" x="109" y={bass + 42 * preset.clefScale} fontSize={43 * preset.clefScale}>𝄢</text>
              {Array.from({ length: preset.measuresPerSystem - 1 }, (_, measure) => (
                <line key={measure} className="music-staff__line" x1={104 + ((measure + 1) * 620) / preset.measuresPerSystem} x2={104 + ((measure + 1) * 620) / preset.measuresPerSystem} y1={top} y2={lineEnd} />
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
