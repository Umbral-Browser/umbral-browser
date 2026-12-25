/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// ZenPreloadedScripts imports this module in the current browser window.
/* global window, document */

// Request and selection state belong to this window; history is shared by the
// history service and private windows use its separate memory-only store.
const enabledPref = "umbral.ai.enabled";
const conversation = [];
let requestAbort = null;

function enabled() {
  return Services.prefs.getBoolPref(enabledPref, false);
}

function init() {
  const panel = document.getElementById("umbral-ai-sidebar");
  const splitter = document.getElementById("umbral-ai-sidebar-splitter");
  const toggle = document.getElementById("umbral-ai-sidebar-toggle");
  if (!panel || !splitter || !toggle || window.gUmbralLocalAISidebar) {
    return;
  }
  window.MozXULElement.insertFTLIfNeeded(
    "browser/preferences/zen-preferences.ftl"
  );

  toggle.setAttribute("aria-controls", panel.id);
  toggle.setAttribute("aria-expanded", "false");
  toggle.hidden = !enabled();
  document.l10n.translateFragment(toggle).catch(console.error);
  document.l10n.translateFragment(panel).catch(console.error);

  const log = document.getElementById("umbral-ai-sidebar-conversation");
  const content = document.getElementById("umbral-ai-sidebar-content");
  const empty = document.getElementById("umbral-ai-sidebar-empty");
  const form = document.getElementById("umbral-ai-sidebar-form");
  const prompt = document.getElementById("umbral-ai-sidebar-prompt");
  const send = document.getElementById("umbral-ai-sidebar-send");
  const cancel = document.getElementById("umbral-ai-sidebar-cancel");
  const clear = document.getElementById("umbral-ai-sidebar-clear");
  const status = document.getElementById("umbral-ai-sidebar-status");
  const unconfigured = document.getElementById(
    "umbral-ai-sidebar-unconfigured"
  );
  const formContainer = document.getElementById(
    "umbral-ai-sidebar-form-container"
  );
  const promptHint = document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "p"
  );
  promptHint.id = "umbral-ai-prompt-hint";
  promptHint.setAttribute("data-l10n-id", "umbral-ai-prompt-hint");
  prompt.setAttribute("aria-describedby", promptHint.id);
  form.insertBefore(promptHint, prompt.nextSibling);
  document.l10n.translateFragment(promptHint).catch(console.error);
  let history,
    manager,
    activeId = null,
    unsubscribe,
    initializing;
  let requestRevision = null,
    requestId = null,
    activeRevision = null,
    displayedGeneration = -1,
    recoveryOnly = false,
    loadingPageText = false;
  const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/PrivateBrowsingUtils.sys.mjs"
  );
  const isPrivate = PrivateBrowsingUtils.isWindowPrivate(window);
  const htmlNS = "http://www.w3.org/1999/xhtml";
  const historyControls = document.createElementNS(htmlNS, "details");
  historyControls.className = "umbral-ai-history-controls";
  historyControls.id = "umbral-ai-history-menu";
  const historySummary = document.createElementNS(htmlNS, "summary");
  historySummary.setAttribute("data-l10n-id", "umbral-ai-history-menu");
  historyControls.appendChild(historySummary);
  const historyPanel = document.createElementNS(htmlNS, "div");
  historyPanel.className = "umbral-ai-history-panel";
  historyControls.appendChild(historyPanel);
  function control(tag, id, l10nId) {
    const node = document.createElementNS(htmlNS, tag);
    node.id = id;
    if (l10nId) {
      node.setAttribute("data-l10n-id", l10nId);
    }
    historyPanel.appendChild(node);
    return node;
  }
  const historyLabel = control(
    "label",
    "umbral-ai-history-label",
    "umbral-ai-history-label"
  );
  historyLabel.htmlFor = "umbral-ai-history-select";
  const selector = control("select", "umbral-ai-history-select");
  const newChat = control(
    "button",
    "umbral-ai-history-new",
    "umbral-ai-history-new"
  );
  const deleteAll = control(
    "button",
    "umbral-ai-history-delete-all",
    "umbral-ai-history-delete-all"
  );
  const warning = control(
    "p",
    "umbral-ai-history-warning",
    "umbral-ai-history-warning"
  );
  const keep = control(
    "button",
    "umbral-ai-history-keep",
    "umbral-ai-history-keep"
  );
  const confirm = control(
    "button",
    "umbral-ai-history-confirm",
    "umbral-ai-history-confirm"
  );
  let recovery = null;
  let deletion = null;
  function confirmDeletion(value, selected = false) {
    deletion = value
      ? {
          generation: displayedGeneration,
          ids: selected ? [...recovery.marked] : null,
        }
      : null;
    warning.hidden = keep.hidden = confirm.hidden = !value;
    deleteAll.hidden = value || !!recovery?.marked.size;
    if (recovery) {
      recovery.mark.hidden = value;
      recovery.apply.hidden = value || !recovery.marked.size;
    }
    if (value) {
      document.l10n.setAttributes(
        warning,
        selected
          ? "umbral-ai-history-warning-marked"
          : "umbral-ai-history-warning",
        selected ? { count: deletion.ids.length } : null
      );
      document.l10n.setAttributes(
        confirm,
        selected
          ? "umbral-ai-history-confirm-marked"
          : "umbral-ai-history-confirm"
      );
    }
  }
  confirmDeletion(false);
  historyControls.addEventListener("toggle", () => {
    if (!historyControls.open) {
      confirmDeletion(false);
    }
  });
  const historyStatus = control("p", "umbral-ai-history-status");
  historyStatus.setAttribute("role", "status");
  historyStatus.setAttribute("aria-live", "polite");
  const recover = control(
    "button",
    "umbral-ai-history-recover",
    "umbral-ai-history-recover"
  );
  recover.hidden = true;
  for (const button of [newChat, deleteAll, keep, confirm, recover]) {
    button.type = "button";
  }
  panel.insertBefore(historyControls, unconfigured);
  document.l10n.translateFragment(historyControls).catch(console.error);
  historyControls.addEventListener("keydown", event => {
    if (event.key === "Escape" && historyControls.open) {
      event.preventDefault();
      historyControls.open = false;
      historySummary.focus();
    }
  });
  const dismissHistory = event => {
    if (historyControls.open && !historyControls.contains(event.target)) {
      historyControls.open = false;
    }
  };
  document.addEventListener("pointerdown", dismissHistory);

  // Recovery is the only mode in which a single deletion may be insufficient.
  // Keep the selection in this window until one complete repair is confirmed.
  function setupRecovery(plan) {
    recovery?.mark.remove();
    recovery?.apply.remove();
    recovery = null;
    newChat.hidden = newChat.disabled = !!plan;
    if (!plan) {
      return;
    }
    const mark = control("button", "umbral-ai-history-mark");
    const apply = control("button", "umbral-ai-history-delete-marked");
    mark.type = apply.type = "button";
    historyPanel.insertBefore(mark, newChat);
    historyPanel.insertBefore(apply, deleteAll);
    recovery = {
      mark,
      apply,
      required: new Set(plan.required),
      minimum: plan.minimum,
      marked: new Set(),
    };
    mark.addEventListener("click", () => {
      const option = selector.selectedOptions[0];
      if (!recovery || !activeId || option?.value !== activeId) {
        return;
      }
      if (recovery.marked.delete(activeId)) {
        option.removeAttribute("label");
      } else {
        recovery.marked.add(activeId);
        option.label = "✓ " + option.textContent;
      }
      updateRecovery();
    });
    apply.addEventListener("click", () => {
      if (recovery?.marked.size && !apply.disabled && !apply.hidden) {
        confirmDeletion(true, true);
        keep.focus();
      }
    });
  }

  function updateRecovery() {
    if (!recovery) {
      return;
    }
    confirmDeletion(false);
    const { mark, apply, marked, minimum, required } = recovery;
    mark.disabled = !activeId;
    document.l10n.setAttributes(
      mark,
      marked.has(activeId)
        ? "umbral-ai-history-unmark"
        : "umbral-ai-history-mark"
    );
    apply.disabled =
      marked.size < minimum || [...required].some(id => !marked.has(id));
    document.l10n.setAttributes(apply, "umbral-ai-history-delete-marked", {
      count: marked.size,
    });
    document.l10n.setAttributes(historyStatus, "umbral-ai-history-read-only", {
      minimum,
    });
  }

  function historyError(error) {
    console.error("Umbral AI history:", error);
    historyControls.open = true;
    const errors = {
      UmbralHistoryInterruptedWriteError: "umbral-ai-history-interrupted",
      UmbralHistoryLimitError: "umbral-ai-history-limit",
      UmbralHistorySizeError: "umbral-ai-history-size",
    };
    historyStatus.setAttribute(
      "data-l10n-id",
      errors[error?.name] || "umbral-ai-history-error"
    );
    recover.hidden = error?.name !== "UmbralHistoryInterruptedWriteError";
  }
  async function refreshHistory() {
    if (!history) {
      return;
    }
    const selected = activeId;
    const view = await history.view(selected);
    if (
      selected !== activeId ||
      view.generation < displayedGeneration ||
      window.closed
    ) {
      return;
    }
    const { active: record, summaries } = view;
    if (
      requestAbort &&
      requestId &&
      (!record ||
        record.id !== requestId ||
        record.revision !== requestRevision)
    ) {
      requestAbort.abort();
    }
    if (activeId && !record) {
      activeId = null;
    }
    activeRevision = record?.revision ?? null;
    recoveryOnly = view.recoveryOnly;
    if (displayedGeneration !== view.generation) {
      displayedGeneration = view.generation;
      setupRecovery(view.recovery);
      selector.replaceChildren();
      const blank = document.createElementNS(htmlNS, "option");
      blank.value = "";
      blank.disabled = true;
      blank.setAttribute("data-l10n-id", "umbral-ai-history-empty");
      selector.appendChild(blank);
      for (const item of summaries) {
        const option = document.createElementNS(htmlNS, "option");
        option.value = item.id;
        const title = item.title || "…";
        option.textContent = recovery?.required.has(item.id)
          ? "⚠ " + title
          : title;
        selector.appendChild(option);
      }
      document.l10n.translateFragment(selector).catch(console.error);
      deleteAll.disabled = !summaries.length;
      confirmDeletion(false);
      if (recoveryOnly) {
        historyControls.open = true;
      } else {
        historyStatus.removeAttribute("data-l10n-args");
        historyStatus.removeAttribute("data-l10n-id");
        historyStatus.textContent = "";
      }
    }
    selector.value = activeId || "";
    updateRecovery();
    conversation.splice(0, conversation.length, ...(record?.messages || []));
    render();
    updateConfiguration();
  }
  async function initializeHistory() {
    if (history) {
      return history;
    }
    if (initializing) {
      return initializing;
    }
    initializing = (async () => {
      const { historyManager } = ChromeUtils.importESModule(
        "chrome://browser/content/UmbralAIHistoryService.sys.mjs"
      );
      manager = historyManager();
      const store = isPrivate ? manager.private() : await manager.normal();
      if (window.closed) {
        throw new Error("Window closed");
      }
      history = store;
      unsubscribe = store.subscribe(() => refreshHistory().catch(historyError));
      await refreshHistory();
      recover.hidden = true;
      return store;
    })();
    try {
      return await initializing;
    } finally {
      initializing = null;
    }
  }
  function abandonRequest() {
    requestAbort?.abort();
    requestId = null;
    requestRevision = null;
  }
  selector.addEventListener("change", () => {
    abandonRequest();
    activeId = selector.value || null;
    confirmDeletion(false);
    if (!recoveryOnly) {
      historyControls.open = false;
      historySummary.focus();
    }
    refreshHistory().catch(historyError);
  });
  newChat.addEventListener("click", async () => {
    try {
      abandonRequest();
      const store = await initializeHistory();
      activeId = await store.create();
      await refreshHistory();
      historyControls.open = false;
      prompt.focus();
    } catch (error) {
      historyError(error);
    }
  });
  deleteAll.addEventListener("click", () => {
    if (!deleteAll.hidden) {
      confirmDeletion(true);
      keep.focus();
    }
  });
  keep.addEventListener("click", () => {
    const trigger = deletion?.ids ? recovery.apply : deleteAll;
    confirmDeletion(false);
    trigger.focus();
  });
  confirm.addEventListener("click", async () => {
    if (!deletion || confirm.hidden || !historyControls.open) {
      return;
    }
    const { ids, generation } = deletion;
    confirmDeletion(false);
    try {
      abandonRequest();
      const store = await initializeHistory();
      const changed = ids
        ? await store.removeForRecovery(ids, generation)
        : await store.clear(generation);
      if (changed) {
        activeId = null;
      }
      await refreshHistory();
      if (changed) {
        historyControls.open = false;
        historySummary.focus();
      }
    } catch (error) {
      historyError(error);
    }
  });
  recover.addEventListener("click", async () => {
    try {
      await manager.discardInterrupted();
      if (history) {
        await refreshHistory();
        historyStatus.removeAttribute("data-l10n-id");
        recover.hidden = true;
      } else {
        await initializeHistory();
      }
    } catch (error) {
      historyError(error);
    }
  });

  function configured() {
    const { hasLocalAIConfiguration } = ChromeUtils.importESModule(
      "chrome://browser/content/UmbralLocalAI.sys.mjs"
    );
    return hasLocalAIConfiguration();
  }

  function updateConfiguration() {
    const ready = configured();
    unconfigured.hidden = ready;
    content.hidden = !ready;
    formContainer.hidden = !ready;
    addSelection.disabled = addPage.disabled =
      loadingPageText || !!requestAbort;
    send.disabled =
      !ready ||
      !history ||
      recoveryOnly ||
      loadingPageText ||
      !enabled() ||
      !!requestAbort ||
      !prompt.value.trim();
  }

  function render() {
    log.replaceChildren();
    const waiting =
      !!requestAbort &&
      !requestAbort.signal.aborted &&
      !!requestId &&
      requestId === activeId;
    empty.hidden = !!conversation.length || waiting;
    log.hidden = conversation.length === 0 && !waiting;
    clear.disabled = recoveryOnly || !activeId;
    for (const item of conversation) {
      const entry = document.createElement("div");
      entry.className = `umbral-ai-message umbral-ai-${item.role}-message`;
      entry.textContent = item.content;
      log.appendChild(entry);
    }
    if (waiting) {
      const indicator = document.createElement("div");
      indicator.id = "umbral-ai-waiting";
      indicator.className =
        "umbral-ai-message umbral-ai-assistant-message umbral-ai-waiting";
      indicator.setAttribute("aria-hidden", "true");
      const dots = document.createElement("span");
      dots.className = "umbral-ai-waiting-dots";
      for (let i = 0; i < 3; i++) {
        dots.appendChild(document.createElement("span"));
      }
      const label = document.createElement("span");
      label.setAttribute("data-l10n-id", "umbral-ai-waiting");
      indicator.appendChild(dots);
      indicator.appendChild(label);
      log.appendChild(indicator);
      document.l10n.translateFragment(indicator).catch(console.error);
    }
    log.scrollTop = log.scrollHeight;
  }

  function close() {
    panel.collapsed = true;
    splitter.collapsed = true;
    toggle.setAttribute("aria-expanded", "false");
    if (!toggle.hidden) {
      window.requestAnimationFrame(() => {
        if (panel.collapsed && !toggle.hidden) {
          toggle.focus();
        }
      });
    }
  }

  function updateEnabled() {
    toggle.hidden = !enabled();
    updateConfiguration();
    if (!enabled()) {
      requestAbort?.abort();
      close();
    }
  }

  toggle.addEventListener("command", () => {
    if (!enabled()) {
      return;
    }
    const opening = panel.collapsed;
    panel.collapsed = !opening;
    splitter.collapsed = !opening;
    toggle.setAttribute("aria-expanded", String(opening));
    if (opening) {
      initializeHistory().catch(historyError);
      (configured()
        ? prompt
        : document.getElementById("umbral-ai-sidebar-configure")
      ).focus();
    }
  });
  document
    .getElementById("umbral-ai-sidebar-configure")
    .addEventListener("command", () => {
      window.openPreferences("paneUmbralAI");
    });
  const sourceControls = document.createElementNS(htmlNS, "div");
  sourceControls.id = "umbral-ai-source-controls";
  const sourceStatus = document.createElementNS(htmlNS, "p");
  sourceStatus.id = "umbral-ai-source-status";
  sourceStatus.setAttribute("role", "status");
  function sourceButton(action, selection) {
    const button = document.createElementNS(htmlNS, "button");
    button.id = "umbral-ai-add-" + action;
    button.setAttribute("data-l10n-id", button.id);
    button.type = "button";
    button.addEventListener("click", () => addPageText(selection));
    sourceControls.appendChild(button);
    return button;
  }
  const addSelection = sourceButton("selection", true);
  const addPage = sourceButton("page", false);
  form.insertBefore(sourceControls, prompt);
  form.insertBefore(sourceStatus, prompt);
  document.l10n.translateFragment(sourceControls).catch(console.error);

  async function addPageText(selection) {
    if (!enabled() || !configured() || requestAbort || loadingPageText) {
      return;
    }
    const browser = window.gBrowser.selectedBrowser;
    const global = browser.browsingContext?.currentWindowGlobal;
    const draft = prompt.value;
    const prefix = draft ? draft + "\n\n" : "";
    const remaining = 4000 - prefix.length;
    const selected = activeId;
    if (remaining < 1) {
      sourceStatus.setAttribute("data-l10n-id", "umbral-ai-source-full");
      return;
    }
    loadingPageText = true;
    updateConfiguration();
    try {
      if (!global || !["http", "https"].includes(browser.currentURI.scheme)) {
        throw new Error("Unsupported document");
      }
      const result = await global
        .getActor("ZenContentHandler")
        .sendQuery("Umbral:ReadDraftText", { selection });
      if (
        !enabled() ||
        !configured() ||
        window.closed ||
        panel.collapsed ||
        window.gBrowser.selectedBrowser !== browser ||
        global !== browser.browsingContext?.currentWindowGlobal ||
        activeId !== selected ||
        draft !== prompt.value
      ) {
        return;
      }
      if (!result || typeof result.text !== "string" || !result.text.trim()) {
        sourceStatus.setAttribute(
          "data-l10n-id",
          selection ? "umbral-ai-selection-empty" : "umbral-ai-source-empty"
        );
        return;
      }
      const part = result.text
        .slice(0, remaining)
        .replace(/[\uD800-\uDBFF]$/, "");
      prompt.value = prefix + part;
      prompt.rows = 6;
      prompt.focus();
      prompt.setSelectionRange(prefix.length, prefix.length);
      prompt.scrollTop = 0;
      sourceStatus.setAttribute(
        "data-l10n-id",
        result.truncated || part.length < result.text.length
          ? "umbral-ai-source-truncated"
          : "umbral-ai-source-review"
      );
    } catch {
      sourceStatus.setAttribute("data-l10n-id", "umbral-ai-source-empty");
    } finally {
      loadingPageText = false;
      if (!window.closed) {
        updateConfiguration();
      }
    }
  }
  function clearSourceStatus() {
    sourceStatus.removeAttribute("data-l10n-id");
    sourceStatus.textContent = "";
    prompt.rows = 2;
  }
  prompt.addEventListener("input", () => {
    if (!prompt.value) {
      clearSourceStatus();
    }
    updateConfiguration();
  });
  prompt.addEventListener("keydown", event => {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.isComposing ||
      event.keyCode === 229
    ) {
      return;
    }
    event.preventDefault();
    if (!event.repeat && !send.disabled) {
      form.requestSubmit();
    }
  });
  document
    .getElementById("umbral-ai-sidebar-close")
    .addEventListener("command", close);
  clear.addEventListener("command", async () => {
    if (recoveryOnly) {
      return;
    }
    // A response already in flight must not restore a cleared conversation.
    status.removeAttribute("data-l10n-id");
    status.textContent = "";
    abandonRequest();
    try {
      const id = activeId;
      activeId = null;
      if (id && history) {
        await history.remove(id);
      }
      await refreshHistory();
    } catch (error) {
      historyError(error);
    }
  });
  cancel.addEventListener("click", () => requestAbort?.abort());
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const text = prompt.value.trim();
    if (
      !enabled() ||
      !configured() ||
      requestAbort ||
      loadingPageText ||
      recoveryOnly ||
      !text ||
      text.length > 4000
    ) {
      return;
    }

    prompt.value = "";
    clearSourceStatus();
    addSelection.disabled = addPage.disabled = true;
    send.disabled = true;
    cancel.hidden = false;
    status.setAttribute("data-l10n-id", "umbral-ai-request-pending");
    requestAbort = new AbortController();
    const controller = requestAbort;
    let writingHistory = true;
    let userMessageSaved = false;
    try {
      const store = await initializeHistory();
      controller.signal.throwIfAborted();
      let id = activeId;
      const message = { role: "user", content: text };
      const revision = activeRevision ?? 0;
      if (!id) {
        id = await store.create(message);
      } else if (
        !(await store.append(id, revision, message, { reserveReply: true }))
      ) {
        throw new Error("Conversation changed");
      }
      userMessageSaved = true;
      controller.signal.throwIfAborted();
      activeId = id;
      requestId = id;
      requestRevision = revision + 1;
      await refreshHistory();
      controller.signal.throwIfAborted();
      writingHistory = false;
      const { requestCompletion } = ChromeUtils.importESModule(
        "chrome://browser/content/UmbralLocalAI.sys.mjs"
      );
      let requestMessages = [];
      let chars = 0;
      for (const item of [...conversation].reverse()) {
        if (
          requestMessages.length >= 40 ||
          chars + item.content.length > 32000
        ) {
          break;
        }
        requestMessages.unshift({ role: item.role, content: item.content });
        chars += item.content.length;
      }
      const answer = await requestCompletion(text, {
        signal: controller.signal,
        messages: requestMessages,
      });
      controller.signal.throwIfAborted();
      writingHistory = true;
      // Our own reply changes the revision. The conditional append still
      // rejects a reply if another window modified the conversation first.
      requestId = null;
      if (
        activeId !== id ||
        !(await store.append(id, requestRevision, {
          role: "assistant",
          content: answer,
        }))
      ) {
        throw new Error("Conversation changed");
      }
      requestId = null;
      requestRevision = null;
      await refreshHistory();
      status.removeAttribute("data-l10n-id");
      status.textContent = "";
    } catch (error) {
      if (writingHistory && !controller.signal.aborted) {
        historyError(error);
      }
      if (!userMessageSaved && !controller.signal.aborted && !prompt.value) {
        prompt.value = text;
      }
      let messageId = "umbral-ai-request-error";
      if (controller.signal.aborted || !enabled()) {
        messageId = "umbral-ai-request-cancelled";
      } else if (error.name === "AbortError") {
        messageId = "umbral-ai-request-timeout";
      } else if (error.name === "UmbralLocalAIResponseError") {
        messageId = "umbral-ai-response-error";
      }
      status.setAttribute("data-l10n-id", messageId);
    } finally {
      if (requestAbort === controller) {
        requestAbort = null;
        requestId = null;
        requestRevision = null;
      }
      render();
      cancel.hidden = true;
      updateConfiguration();
    }
  });

  const controller = {
    close,
    get conversation() {
      return conversation.map(item => ({ ...item }));
    },
  };
  window.gUmbralLocalAISidebar = controller;
  Services.prefs.addObserver(enabledPref, updateEnabled);
  for (const pref of ["umbral.ai.endpoint", "umbral.ai.model"]) {
    Services.prefs.addObserver(pref, updateConfiguration);
  }
  window.addEventListener(
    "unload",
    () => {
      requestAbort?.abort();
      unsubscribe?.();
      document.removeEventListener("pointerdown", dismissHistory);
      Services.prefs.removeObserver(enabledPref, updateEnabled);
      for (const pref of ["umbral.ai.endpoint", "umbral.ai.model"]) {
        Services.prefs.removeObserver(pref, updateConfiguration);
      }
      delete window.gUmbralLocalAISidebar;
    },
    { once: true }
  );
  render();
  updateEnabled();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
