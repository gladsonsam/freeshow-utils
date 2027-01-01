/**
 * What is on which screen. The one rule: a screen shows one template at a time.
 *
 * Output windows are fullscreen and always on top, so a second one on the same
 * screen only hides the first - and stopping it then appears to do nothing. Every
 * way of putting a template on a screen therefore goes through here, and takes
 * down whatever was there first.
 *
 * Runs from the module's `activate()`, so pinned outputs open and follow their
 * display whether or not the gallery is on screen.
 */
import { get, writable } from "svelte/store";
import { forgetSettings, outputConfig, settingsFor, updateSettings } from "./outputSettings";
import {
  closeOutputWindow,
  displayRef,
  listDisplays,
  listOpenOutputs,
  matchDisplay,
  moveOutputWindow,
  openOutputWindow,
  outputDisplay,
  refIsStale,
  refLabel,
  sameDisplay,
  sameDisplayList,
  type Display,
} from "./outputWindow";
import { listTemplates, type TemplateMeta } from "./templates";

export const displays = writable<Display[]>([]);
/** every template with a window up, and the screen it is on (`null` if off-screen) */
export const liveOutputs = writable<Map<string, Display | null>>(new Map());
export const outputError = writable("");
export const outputWarning = writable("");

/**
 * Pinned templates already dealt with for their display's current connection, so
 * that stopping or replacing one sticks. Cleared when the display goes away.
 */
const handled = new Set<string>();

/**
 * Polls a pinned display has been there for. A wireless one is still negotiating
 * when it first appears, and can drop and return several times.
 */
const seen = new Map<string, number>();
const SETTLE_POLLS = 3;

// opening a window takes long enough for a click and the poll to overlap, and two
// overlapping calls are exactly how a screen ends up with two windows
let queue: Promise<unknown> = Promise.resolve();

function serial(action: () => Promise<void>): Promise<void> {
  const result = queue.then(async () => {
    try {
      await action();
    } catch (error) {
      outputError.set(String(error));
    }
  });
  queue = result;
  return result;
}

const chosenDisplay = (templateId: string) =>
  matchDisplay(get(displays), settingsFor(get(outputConfig), templateId).display);

/** the other template currently on a screen, if any */
export function occupant(
  live: Map<string, Display | null>,
  display: Display | null,
  templateId: string,
): string | null {
  for (const [id, on] of live) {
    if (id !== templateId && sameDisplay(on, display)) return id;
  }
  return null;
}

async function refresh() {
  const next = await listDisplays();
  if (!sameDisplayList(get(displays), next)) displays.set(next);

  const live = new Map<string, Display | null>();
  for (const id of await listOpenOutputs()) live.set(id, await outputDisplay(id, next));
  liveOutputs.set(live);
}

async function close(templateId: string) {
  handled.add(templateId);
  await closeOutputWindow(templateId);
  // closing is asynchronous, and a window still in the list still counts as live
  for (let tries = 0; tries < 20 && (await listOpenOutputs()).has(templateId); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** open a template on a display, or move it there, replacing whatever was on it */
async function place(template: TemplateMeta, display: Display) {
  const { fullscreen } = settingsFor(get(outputConfig), template.id);
  await refresh();

  for (const [id, on] of get(liveOutputs)) {
    if (id !== template.id && sameDisplay(on, display)) await close(id);
  }

  handled.add(template.id);
  const warning = get(liveOutputs).has(template.id)
    ? await moveOutputWindow(template.id, display, fullscreen)
    : await openOutputWindow(template, { display, fullscreen });
  outputWarning.set(warning ?? "");
  await refresh();
}

/** only one template can be the automatic one for a display */
function unpinOthers(templateId: string, display: Display) {
  for (const id of Object.keys(get(outputConfig).byTemplate)) {
    if (id === templateId || !settingsFor(get(outputConfig), id).autoStart) continue;
    if (sameDisplay(chosenDisplay(id), display)) updateSettings(id, { autoStart: false });
  }
}

function command(action: () => Promise<void>): Promise<void> {
  return serial(async () => {
    outputError.set("");
    outputWarning.set("");
    await action();
  });
}

export const show = (template: TemplateMeta) =>
  command(async () => {
    const display = chosenDisplay(template.id);
    // never fall back to another screen: that is the operator's, mid-service
    if (!display) {
      const ref = settingsFor(get(outputConfig), template.id).display;
      outputWarning.set(`${refLabel(ref)} is not connected.`);
      return;
    }
    await place(template, display);
  });

export const stop = (templateId: string) =>
  command(async () => {
    await close(templateId);
    await refresh();
  });

export const stopAll = () =>
  command(async () => {
    for (const id of await listOpenOutputs()) await close(id);
    await refresh();
  });

/** remember a template's screen; `andShow`, or already being live, puts it there now */
export const chooseDisplay = (template: TemplateMeta, display: Display, andShow = false) =>
  command(async () => {
    updateSettings(template.id, { display: displayRef(display) });
    handled.delete(template.id);
    if (settingsFor(get(outputConfig), template.id).autoStart) unpinOthers(template.id, display);
    if (andShow || get(liveOutputs).has(template.id)) await place(template, display);
  });

export const toggleFullscreen = (template: TemplateMeta) =>
  command(async () => {
    const { fullscreen } = settingsFor(get(outputConfig), template.id);
    updateSettings(template.id, { fullscreen: !fullscreen });
    const on = get(liveOutputs).get(template.id);
    if (on) await place(template, on);
  });

export const toggleAutoStart = (templateId: string) =>
  command(async () => {
    const autoStart = !settingsFor(get(outputConfig), templateId).autoStart;
    updateSettings(templateId, { autoStart });
    // switching it on should start it, even if it was stopped earlier
    handled.delete(templateId);
    const display = chosenDisplay(templateId);
    if (autoStart && display) unpinOthers(templateId, display);
  });

export const remove = (templateId: string) =>
  command(async () => {
    await close(templateId);
    forgetSettings(templateId);
    await refresh();
  });

/**
 * Keep every pinned template on its display. A wireless stage display connects
 * minutes after the app starts, so this waits for it rather than trying once.
 * Anything already showing on that screen was put there by hand, and stays.
 */
async function reconcile() {
  await refresh();
  let templates: TemplateMeta[] | null = null;

  for (const id of Object.keys(get(outputConfig).byTemplate)) {
    const settings = settingsFor(get(outputConfig), id);
    const target = chosenDisplay(id);

    // a choice made before we asked monitors for their device path: rewrite it
    // while the display is in front of us, so it survives a rearranged desktop
    if (target && refIsStale(settings.display, target)) {
      updateSettings(id, { display: displayRef(target) });
    }

    if (!settings.autoStart) continue;
    if (!target) {
      handled.delete(id);
      seen.delete(id);
      continue;
    }

    const polls = (seen.get(id) ?? 0) + 1;
    seen.set(id, polls);
    // once per connection: moving a window again and again is how to wedge a
    // wireless link, and would also fight an operator who moved it
    if (handled.has(id) || polls < SETTLE_POLLS) continue;

    const live = get(liveOutputs);
    const taken = !!occupant(live, target, id);

    handled.add(id);
    if (live.has(id)) {
      // it may have opened before its display connected
      const on = live.get(id);
      if (on && !taken && !sameDisplay(on, target)) await place({ id } as TemplateMeta, target);
    } else if (!taken) {
      templates ??= await listTemplates();
      const template = templates.find((entry) => entry.id === id);
      if (template) await place(template, target);
    }
  }
}

/** poll, because nothing tells us when a display connects or a window dies */
export function activate(): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    await serial(reconcile);
    busy = false;
  };

  tick();
  const interval = setInterval(tick, 1000);
  return () => clearInterval(interval);
}
