import bigLyrics from "./big-lyrics.html?raw";
import countdownTimer from "./countdown-timer.html?raw";
import dataInspector from "./data-inspector.html?raw";
import lyricsChords from "./lyrics-chords.html?raw";
import readme from "./README.md?raw";

export type Starter = { id: string; name: string; html: string };

/** the authoring guide, copied into the templates folder alongside the starters */
export const startersReadme = readme;

/**
 * Bundled into the app and copied into the templates folder on first run. After
 * that they're ordinary user templates - editable, deletable, and not restored.
 */
export const starters: Starter[] = [
  { id: "starter-lyrics-chords", name: "Lyrics & Chords", html: lyricsChords },
  { id: "starter-big-lyrics", name: "Big Lyrics", html: bigLyrics },
  { id: "starter-countdown-timer", name: "Countdown Timer", html: countdownTimer },
  { id: "starter-data-inspector", name: "Data Inspector", html: dataInspector },
];
