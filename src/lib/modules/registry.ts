import type { Component } from "svelte";
import StageDisplay from "./stage-display/StageDisplay.svelte";
import { activate as activateOutputs } from "./stage-display/outputs";
import ShowProcessor from "./show-processor/ShowProcessor.svelte";
import KeyChanger from "./key-changer/KeyChanger.svelte";
import { activate as activateKeyChanger } from "./key-changer/service";
import ShowRewriter from "./show-rewriter/ShowRewriter.svelte";

export type AppModule = {
  id: string;
  name: string;
  icon: string;
  description: string;
  component: Component<any>;
  /**
   * Background work that must not wait for the module to be opened - following
   * output, answering a Stream Deck. The shell calls it once when the main
   * window starts, tray launch included, and it keeps running whichever module
   * is on screen. Returns its teardown. The component should only be a view
   * onto whatever state this maintains, since it is mounted and unmounted as the
   * operator moves between modules.
   */
  activate?: () => (() => void) | void;
};

/**
 * The modules that ship with the app. The sidebar renders straight from this
 * list, so adding one is a single entry here plus a folder under src/lib/modules
 * - the shell never needs touching.
 *
 * These are built in only because they shipped first. They get no privileges a
 * third-party module wouldn't have: same connection, same UI kit, same data.
 * Keep it that way - the goal is for this list to eventually be seeded from
 * user-installed modules too.
 */
export const appModules: AppModule[] = [
  {
    id: "stage-display",
    name: "Stage Display",
    icon: "🎤",
    description: "Live lyrics, chords and cues on a second screen, driven by your own templates.",
    component: StageDisplay,
    activate: activateOutputs,
  },
  {
    id: "show-processor",
    name: "Show Processor",
    icon: "📝",
    description: "Reshape show text with your own Python scripts — reformat, translate, clean up.",
    component: ShowProcessor,
  },
  {
    id: "key-changer",
    name: "Key Changer",
    icon: "🎹",
    description: "Put the song on output into any key, from here or from a Stream Deck.",
    component: KeyChanger,
    activate: activateKeyChanger,
  },
  {
    id: "show-rewriter",
    name: "Show Rewriter",
    icon: "✍️",
    description: "Hand a show's words to an AI model with an instruction, review it, write it back.",
    component: ShowRewriter,
  },
];

/** start every module's background work; returns one teardown for all of it */
export function activateModules(): () => void {
  const teardowns = appModules.map((module) => module.activate?.());
  return () => {
    for (const teardown of teardowns) teardown?.();
  };
}

export function findModule(id: string): AppModule {
  return appModules.find((module) => module.id === id) ?? appModules[0];
}
