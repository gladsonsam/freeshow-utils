import { writable } from "svelte/store";
import type { DisplayRef } from "./outputWindow";

export type OutputSettings = {
  /**
   * The chosen display, remembered in full so it can be recognised again after
   * being disconnected and reconnected - see `matchDisplay`. `null` means "no
   * choice made yet", which is not the same as "the chosen display is missing".
   */
  display: DisplayRef | null;
  fullscreen: boolean;
  /**
   * Open this template's output on its chosen display automatically - at app
   * start if the display is already there, and otherwise the moment it appears.
   */
  autoStart: boolean;
};

/**
 * Output settings are per template, because a real stage setup runs several at
 * once - lyrics on the foldback screen, a clock in the sound booth, notes on the
 * pastor's monitor. A single global "output display" can only describe one of
 * them.
 *
 * `fallback` seeds a template the first time it is seen, and follows the last
 * choice made anywhere so a newly created template lands somewhere sensible.
 * It is only ever a starting point: `ensureSettings` gives every known template
 * an entry of its own, so changing one screen never drags the others with it.
 */
export type OutputConfig = {
  fallback: OutputSettings;
  byTemplate: Record<string, OutputSettings>;
};

const KEY = "freeshow-utils.stage-output";

// fullscreen by default: an output window is for a stage monitor, and on Wayland
// it is also the only way the chosen display is honoured at all
const DEFAULTS: OutputSettings = {
  display: null,
  fullscreen: true,
  autoStart: false,
};

/**
 * Settings written before a display was remembered in full carried only a name
 * and an index. Keep both: they are still two of the signals `matchDisplay`
 * scores on, and a saved choice shouldn't be thrown away on upgrade.
 */
function migrate(settings: Partial<OutputSettings> & Record<string, unknown>): OutputSettings {
  const merged = { ...DEFAULTS, ...settings } as OutputSettings;
  if (merged.display) return merged;

  const name = settings.displayName;
  const index = settings.displayIndex;

  // the old default was a null name with index 0, which meant "nothing chosen
  // yet" rather than "display 1" - migrating that would leave every untouched
  // template pinned to, and waiting for, a display the operator never picked
  if (typeof name !== "string" || !name) return merged;

  return {
    ...merged,
    display: {
      name,
      index: typeof index === "number" ? index : 0,
      // never recorded - geometry scores nothing and the name carries the match
      width: -1,
      height: -1,
      x: -1,
      y: -1,
    },
  };
}

const empty = (): OutputConfig => ({ fallback: { ...DEFAULTS }, byTemplate: {} });

function load(): OutputConfig {
  if (typeof localStorage === "undefined") return empty();

  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return empty();

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return empty();

    // the previous shape was one flat OutputSettings for the whole module; keep
    // that choice as the fallback rather than dropping it
    if (!("byTemplate" in parsed)) {
      return { fallback: migrate(parsed), byTemplate: {} };
    }

    const byTemplate: Record<string, OutputSettings> = {};
    for (const [id, settings] of Object.entries(parsed.byTemplate ?? {})) {
      byTemplate[id] = migrate((settings ?? {}) as Record<string, unknown>);
    }

    return {
      fallback: migrate(parsed.fallback ?? {}),
      byTemplate,
    };
  } catch {
    return empty();
  }
}

export const outputConfig = writable<OutputConfig>(load());

outputConfig.subscribe((value) => {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // storage unavailable - the choice just won't persist
  }
});

/** the settings a template should use, falling back to the last choice made */
export function settingsFor(config: OutputConfig, templateId: string): OutputSettings {
  return config.byTemplate[templateId] ?? config.fallback;
}

/**
 * Pin down the settings of every template that doesn't have its own entry yet.
 * Until a template is pinned it reads `fallback`, which means it would follow
 * along every time another template's display changed.
 */
export function ensureSettings(templateIds: string[]) {
  outputConfig.update((config) => {
    const missing = templateIds.filter((id) => !(id in config.byTemplate));
    if (!missing.length) return config;

    const byTemplate = { ...config.byTemplate };
    for (const id of missing) byTemplate[id] = { ...config.fallback, autoStart: false };
    return { ...config, byTemplate };
  });
}

/** record a change for one template, and make it the starting point for the next */
export function updateSettings(templateId: string, patch: Partial<OutputSettings>) {
  outputConfig.update((config) => {
    const next = { ...settingsFor(config, templateId), ...patch };
    // fallback only seeds templates that have never been seen - every template
    // already in byTemplate keeps whatever it was set to
    // never the pin: a new template must not inherit a screen another one owns
    return { fallback: { ...next, autoStart: false }, byTemplate: { ...config.byTemplate, [templateId]: next } };
  });
}

/** drop settings for a template that no longer exists */
export function forgetSettings(templateId: string) {
  outputConfig.update((config) => {
    const { [templateId]: _removed, ...byTemplate } = config.byTemplate;
    return { ...config, byTemplate };
  });
}
