<script lang="ts">
  import { onMount } from "svelte";
  import { open, save } from "@tauri-apps/plugin-dialog";
  import { openPath } from "@tauri-apps/plugin-opener";
  import Button from "$lib/ui/Button.svelte";
  import Modal from "$lib/ui/Modal.svelte";
  import Icon from "$lib/ui/Icon.svelte";
  import IconButton from "$lib/ui/IconButton.svelte";
  import { stageData } from "$lib/core/stageState";
  import DisplayMap from "./DisplayMap.svelte";
  import TemplateEditor from "./TemplateEditor.svelte";
  import TemplatePreview from "./TemplatePreview.svelte";
  import { fixtureStageData } from "./fixture";
  import { ensureSettings, outputConfig, settingsFor } from "./outputSettings";
  import { matchDisplay, refLabel, shortDisplayLabel, type Display } from "./outputWindow";
  import * as outputs from "./outputs";
  import {
    deleteTemplate,
    exportTemplateFile,
    listTemplates,
    newTemplate,
    newTemplateId,
    readTemplate,
    readTemplateFile,
    restoreStarters,
    seedStarters,
    templatesFolder,
    writeTemplate,
    type Template,
    type TemplateMeta,
  } from "./templates";

  let templates = $state<Template[]>([]);
  let editing = $state<Template | null>(null);
  let pendingDelete = $state<TemplateMeta | null>(null);
  let errorMessage = $state("");
  let loading = $state(true);
  let confirmRestore = $state(false);
  /** the template whose display picker is open, and whether picking also shows it */
  let picking = $state<{ template: TemplateMeta; andShow: boolean } | null>(null);
  const { displays, liveOutputs, outputError, outputWarning } = outputs;

  // previews show real output when FreeShow is up, sample data otherwise
  let previewData = $derived(
    $stageData.connected ? $stageData : fixtureStageData($stageData.timestamp || Date.now()),
  );

  /**
   * The live display a template is pinned to, or `null` when that display is not
   * connected right now. It deliberately does not fall back to another screen -
   * see `matchDisplay`.
   */
  const displayFor = (templateId: string) =>
    matchDisplay($displays, settingsFor($outputConfig, templateId).display);

  /** the remembered choice, connected or not, for labelling and for the picker */
  const targetFor = (templateId: string) => settingsFor($outputConfig, templateId).display;

  /** a template is waiting when it has a display pinned and that display is absent */
  const waitingFor = (templateId: string) => {
    const target = targetFor(templateId);
    return target && !matchDisplay($displays, target) ? refLabel(target) : "";
  };

  const nameOf = (templateId: string) =>
    templates.find((template) => template.id === templateId)?.name ?? "another template";

  onMount(() => {
    (async () => {
      try {
        await seedStarters();
      } catch (error) {
        errorMessage = `Could not install the starter templates: ${error}`;
      }
      await refresh();
      loading = false;
    })();
  });

  function choose(display: Display) {
    if (picking) outputs.chooseDisplay(picking.template, display, picking.andShow);
    picking = null;
  }

  function show(template: TemplateMeta) {
    // no screen chosen yet: ask, then show it there
    if (!targetFor(template.id)) picking = { template, andShow: true };
    else outputs.show(template);
  }

  async function refresh() {
    try {
      const metas = await listTemplates();
      // the gallery previews each template, so it needs the markup too; one
      // unreadable file shouldn't blank the whole gallery
      const loaded = await Promise.allSettled(metas.map((meta) => readTemplate(meta.id)));
      templates = loaded
        .filter((result) => result.status === "fulfilled")
        .map((result) => (result as PromiseFulfilledResult<Template>).value);
      // give each template its own output settings, so the pickers stay independent
      ensureSettings(templates.map((template) => template.id));
    } catch (error) {
      errorMessage = `Could not read the templates folder: ${error}`;
    }
  }

  /** wrap an action so a failure lands in the banner instead of the console */
  async function guard(action: () => Promise<void>) {
    try {
      errorMessage = "";
      await action();
    } catch (error) {
      errorMessage = String(error);
    }
  }

  const create = () =>
    guard(async () => {
      const template = newTemplate();
      await writeTemplate(template);
      await refresh();
      editing = template;
    });

  const edit = (meta: TemplateMeta) =>
    guard(async () => {
      editing = await readTemplate(meta.id);
    });

  const duplicate = (meta: TemplateMeta) =>
    guard(async () => {
      const source = await readTemplate(meta.id);
      await writeTemplate({
        id: newTemplateId(),
        name: `${source.name} copy`,
        created: new Date().toISOString(),
        html: source.html,
      });
      await refresh();
    });

  const remove = (meta: TemplateMeta) =>
    guard(async () => {
      // a live output would go on rendering a template that no longer exists
      await outputs.remove(meta.id);
      await deleteTemplate(meta.id);
      pendingDelete = null;
      await refresh();
    });

  const importTemplate = () =>
    guard(async () => {
      const picked = await open({
        multiple: false,
        filters: [{ name: "HTML template", extensions: ["html", "htm"] }],
      });
      const path = Array.isArray(picked) ? picked[0] : picked;
      if (typeof path !== "string" || !path) return;

      const imported = await readTemplateFile(path);
      await writeTemplate({
        id: newTemplateId(),
        name: imported.name,
        created: new Date().toISOString(),
        html: imported.html,
      });
      await refresh();
    });

  const exportTemplate = (meta: TemplateMeta) =>
    guard(async () => {
      const path = await save({
        defaultPath: `${meta.name.replace(/[^\w \-]/g, "")}.html`,
        filters: [{ name: "HTML template", extensions: ["html"] }],
      });
      if (!path) return;
      await exportTemplateFile(meta.id, path);
    });

  const openFolder = () => guard(async () => openPath(await templatesFolder()));

  const restore = () =>
    guard(async () => {
      await restoreStarters();
      confirmRestore = false;
      await refresh();
    });

  const saveEdits = (template: Template) =>
    guard(async () => {
      await writeTemplate(template);
      editing = template;
      await refresh();
    });

  function formatCreated(created: string): string {
    if (!created) return "";
    const date = new Date(created);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();
  }
</script>

{#if editing}
  <TemplateEditor
    template={editing}
    onSave={saveEdits}
    onBack={() => {
      editing = null;
      refresh();
    }}
  />
{:else}
  <div class="gallery">
    <div class="toolbar">
      <Button variant="primary" onclick={create}>+ New template</Button>
      <Button onclick={importTemplate}>Import…</Button>

      {#if $liveOutputs.size}
        <span class="live-count">
          {$liveOutputs.size} screen{$liveOutputs.size === 1 ? "" : "s"} live
        </span>
        <Button variant="ghost" onclick={outputs.stopAll}>Stop all</Button>
      {/if}

      <div class="spacer"></div>
      <Button variant="ghost" onclick={() => (confirmRestore = true)}>Restore starters</Button>
      <Button variant="ghost" onclick={openFolder}>Open templates folder</Button>
    </div>

    {#if $outputWarning}
      <div class="warn-box">{$outputWarning}</div>
    {/if}

    {#if errorMessage || $outputError}
      <div class="error-box">{errorMessage || $outputError}</div>
    {/if}

    {#if loading}
      <p class="empty">Loading templates…</p>
    {:else if !templates.length}
      <p class="empty">No templates yet — create one, or import a .html file.</p>
    {:else}
      <div class="grid">
        {#each templates as template (template.id)}
          {@const live = $liveOutputs.has(template.id)}
          {@const settings = settingsFor($outputConfig, template.id)}
          {@const waiting = waitingFor(template.id)}
          {@const chosen = displayFor(template.id)}
          {@const replaces = live ? null : outputs.occupant($liveOutputs, chosen, template.id)}
          <article class="card" class:live>
            <TemplatePreview html={template.html} data={previewData} />

            <div class="card-body">
              <h3 class="card-name">{template.name}</h3>
              <p class="card-meta">
                {#if live}
                  <span class="live-dot"></span>
                  Live on {$liveOutputs.get(template.id)?.name ?? "an unknown screen"}
                {:else if waiting}
                  <span class="wait-dot"></span>
                  Waiting for {waiting}
                {:else if replaces}
                  Screen is showing {nameOf(replaces)}
                {:else if formatCreated(template.created)}
                  Created {formatCreated(template.created)}
                {/if}
              </p>
            </div>

            <!-- each template picks its own screen: a stage rig runs lyrics on
                 one monitor and notes on another, at the same time -->
            <div class="card-output">
              <!-- A display that is pinned but not connected keeps its place
                   here. Dropping it would silently repoint the template at
                   whatever screen happens to be plugged in, which is how an
                   output ends up somewhere nobody chose. -->
              <button
                type="button"
                class="display-button"
                class:waiting
                onclick={() => (picking = { template, andShow: false })}
                title={waiting
                  ? `${waiting} is not connected — the output opens on it as soon as it is`
                  : "Choose the display this template outputs to"}
              >
                {#if waiting}
                  {waiting} (not connected)
                {:else if chosen}
                  <span class="display-ordinal">{chosen.index + 1}</span>
                  {shortDisplayLabel(chosen)}
                {:else if $displays.length}
                  Choose a display…
                {:else}
                  No displays detected
                {/if}
              </button>

              <IconButton
                title={settings.fullscreen
                  ? "Fullscreen output — click for windowed"
                  : "Windowed output — click for fullscreen"}
                active={settings.fullscreen}
                onclick={() => outputs.toggleFullscreen(template)}
              >
                <Icon name="fullscreen" />
              </IconButton>

              <IconButton
                title={settings.autoStart
                  ? "Shows on this screen automatically — click to turn off"
                  : "Show on this screen automatically (one template per screen)"}
                active={settings.autoStart}
                onclick={() => outputs.toggleAutoStart(template.id)}
              >
                <Icon name="pin" />
              </IconButton>
            </div>

            <div class="card-actions">
              <Button
                variant={live ? "danger" : "primary"}
                size="sm"
                disabled={!live && !!waiting}
                onclick={() => (live ? outputs.stop(template.id) : show(template))}
              >
                {live ? "Stop" : replaces ? "Replace" : "Show"}
              </Button>
              <div class="spacer"></div>
              <IconButton title="Edit template" onclick={() => edit(template)}>
                <Icon name="edit" />
              </IconButton>
              <IconButton title="Duplicate template" onclick={() => duplicate(template)}>
                <Icon name="duplicate" />
              </IconButton>
              <IconButton title="Export as .html" onclick={() => exportTemplate(template)}>
                <Icon name="export" />
              </IconButton>
              <IconButton title="Delete template" onclick={() => (pendingDelete = template)}>
                <Icon name="delete" />
              </IconButton>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<Modal
  open={confirmRestore}
  title="Restore starter templates"
  onClose={() => (confirmRestore = false)}
  width="420px"
>
  <p class="confirm">
    Rewrite the three bundled starters to their shipped versions. Any edits you made to those
    three are overwritten; your own templates are untouched.
  </p>
  {#snippet footer()}
    <Button variant="primary" onclick={restore}>Restore</Button>
    <Button variant="ghost" onclick={() => (confirmRestore = false)}>Cancel</Button>
  {/snippet}
</Modal>

<!-- The picker is a map rather than a list: see DisplayMap. It lives in a modal
     because a to-scale desktop arrangement needs more room than a card has. -->
<Modal
  open={!!picking}
  title={picking ? `Output display — ${picking.template.name}` : "Output display"}
  onClose={() => (picking = null)}
  width="640px"
>
  {#if picking}
    {@const templateId = picking.template.id}
    <p class="pick-hint">
      Click the screen this template should output to. The screens are drawn where they sit on
      the desktop, at their real sizes.
    </p>
    <DisplayMap
      displays={$displays}
      selected={displayFor(templateId)}
      missing={waitingFor(templateId) ? targetFor(templateId) : null}
      onchoose={choose}
    />
  {/if}
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (picking = null)}>Close</Button>
  {/snippet}
</Modal>

<Modal
  open={!!pendingDelete}
  title="Delete template"
  onClose={() => (pendingDelete = null)}
  width="380px"
>
  <p class="confirm">Delete “{pendingDelete?.name}”? This removes the file from disk.</p>
  {#snippet footer()}
    <Button variant="danger" onclick={() => pendingDelete && remove(pendingDelete)}>Delete</Button>
    <Button variant="ghost" onclick={() => (pendingDelete = null)}>Cancel</Button>
  {/snippet}
</Modal>

<style>
  .gallery {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-height: 0;
    padding: var(--space-5);
    overflow-y: auto;
  }

  .toolbar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .spacer {
    flex: 1;
  }

  .live-count {
    font-size: 0.82rem;
    color: var(--text-dim);
    padding-left: var(--space-2);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: var(--space-3);
  }

  .card {
    display: flex;
    flex-direction: column;
    background: var(--primary);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    /* the preview thumbnail is a black rectangle filling the card's top edge -
       without this it paints square corners over the rounded border */
    overflow: hidden;
    transition: border-color var(--transition);
  }

  .card:hover {
    border-color: var(--secondary-opacity);
  }

  /* a live output is the one piece of state worth spotting across the room */
  .card.live {
    border-color: var(--connected);
  }

  .card-body {
    padding: var(--space-3) var(--space-4) 0;
  }

  .card-name {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    word-break: break-word;
  }

  .card-meta {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-1) 0 0;
    min-height: 1.1rem;
    font-size: 0.78rem;
    color: var(--text-faint);
  }

  .live-dot,
  .wait-dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--connected);
    flex: none;
  }

  /* pinned to a display that isn't connected yet - not an error, just not there */
  .wait-dot {
    background: none;
    border: 1px solid var(--warning);
  }

  .card-output {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4) 0;
  }

  .display-button {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: 0.82rem;
    padding: var(--space-2) var(--space-3);
    background: var(--primary-darker);
    border: 1px solid transparent;
    border-radius: var(--radius);
    color: var(--text);
    cursor: pointer;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    transition:
      background var(--transition),
      border-color var(--transition);
  }

  .display-button:hover {
    background: var(--primary-lighter);
  }

  .display-button:focus-visible {
    outline: none;
    border-color: var(--secondary);
  }

  .display-button.waiting {
    color: var(--warning);
  }

  /* the same number the map draws on the screen, so the two read as one thing */
  .display-ordinal {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 17px;
    height: 17px;
    border-radius: var(--radius);
    background: var(--focus);
    color: var(--text-dim);
    font-size: 0.7rem;
    font-weight: 700;
  }

  .pick-hint {
    margin: 0 0 var(--space-4);
    color: var(--text-dim);
    font-size: 0.85rem;
  }

  .card-actions {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3) var(--space-2) var(--space-4);
  }

  .empty {
    margin: 0;
    color: var(--text-faint);
  }

  .confirm {
    margin: 0;
    line-height: 1.5;
  }

  .error-box {
    padding: var(--space-3) var(--space-4);
    background: var(--danger-soft);
    border: 1px solid var(--danger);
    border-radius: var(--radius);
    color: var(--danger);
    font-size: 0.85rem;
  }

  .warn-box {
    padding: var(--space-3) var(--space-4);
    background: rgb(245 180 0 / 0.14);
    border: 1px solid var(--warning);
    border-radius: var(--radius);
    color: var(--warning);
    font-size: 0.85rem;
  }
</style>
