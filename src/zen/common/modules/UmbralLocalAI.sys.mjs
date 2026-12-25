/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";

import { readBoundedJSON } from "./UmbralNetwork.sys.mjs";

export const OLLAMA_ENDPOINT = "http://127.0.0.1:11434/v1";

export function getLocalEndpoint(value) {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.href.includes("?") ||
      url.href.includes("#")
    ) {
      return null;
    }
    url.pathname = url.pathname.replace(/\/+$/, "");
    return url;
  } catch {
    return null;
  }
}

export function hasLocalAIConfiguration() {
  const endpoint = getLocalEndpoint(
    Services.prefs.getStringPref("umbral.ai.endpoint", "")
  );
  const model = Services.prefs.getStringPref("umbral.ai.model", "");
  return !!endpoint && !!model.trim() && model.length <= 80;
}

// Called only by the explicit button in Settings. No configured key, prompt,
// cookies, installation or download request is ever sent during discovery.
export async function listOllamaModels({ signal } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 4000);
  try {
    const response = await fetch(new URL("/api/tags", OLLAMA_ENDPOINT).href, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    const data = await readBoundedJSON(response, 512 * 1024);
    if (!Array.isArray(data?.models)) {
      throw new Error("Invalid Ollama model list");
    }
    const names = new Set();
    for (const entry of data.models) {
      const name = entry?.name ?? entry?.model;
      if (
        typeof name !== "string" ||
        name.length > 80 ||
        !/^[a-z0-9][a-z0-9_.:/-]*$/i.test(name) ||
        entry.remote_host ||
        entry.remote_model ||
        /(?:-|:)cloud(?:$|[-:])/i.test(name)
      ) {
        continue;
      }
      names.add(name);
      if (names.size === 100) {
        break;
      }
    }
    return [...names].sort();
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

export async function requestCompletion(prompt, { signal, messages } = {}) {
  if (
    !Services.prefs.getBoolPref("umbral.ai.enabled", false) ||
    typeof prompt !== "string" ||
    !prompt.trim() ||
    prompt.length > 4000
  ) {
    throw new Error("Local assistant unavailable");
  }
  if (!hasLocalAIConfiguration()) {
    throw new Error("Invalid local assistant configuration");
  }
  const endpoint = getLocalEndpoint(
    Services.prefs.getStringPref("umbral.ai.endpoint", "")
  );
  const model = Services.prefs.getStringPref("umbral.ai.model", "");
  const requestMessages = Array.isArray(messages)
    ? messages
    : [{ role: "user", content: prompt }];
  const validMessages =
    !!requestMessages.length &&
    requestMessages.length <= 40 &&
    requestMessages.every(
      message =>
        ["user", "assistant"].includes(message?.role) &&
        typeof message.content === "string" &&
        message.content.length <= 12000
    ) &&
    requestMessages.reduce(
      (total, message) => total + message.content.length,
      0
    ) <= 32000;
  if (
    !validMessages ||
    requestMessages.at(-1)?.role !== "user" ||
    requestMessages.at(-1)?.content !== prompt
  ) {
    throw new Error("Invalid local assistant conversation");
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  const onDisabled = () => {
    if (!Services.prefs.getBoolPref("umbral.ai.enabled", false)) {
      abort();
    }
  };
  signal?.addEventListener("abort", abort, { once: true });
  Services.prefs.addObserver("umbral.ai.enabled", onDisabled);
  const timeout = setTimeout(abort, 60000);
  try {
    const logins = await Services.logins.searchLoginsAsync({
      origin: "chrome://umbral-ai",
      httpRealm: "Umbral local AI",
    });
    if (signal?.aborted) {
      abort();
    }
    onDisabled();
    controller.signal.throwIfAborted();
    const headers = { "Content-Type": "application/json" };
    // Keys saved by previous builds used a fixed username. Bind those to
    // the original address when switching endpoints, and scope new keys by URL.
    const login = logins.find(
      item =>
        item.username === endpoint.href ||
        (item.username === "api-key" &&
          Services.prefs.getStringPref(
            "umbral.ai.legacy-key-endpoint",
            endpoint.href
          ) === endpoint.href)
    );
    if (login?.password) {
      headers.Authorization = "Bearer " + login.password;
    }
    const response = await fetch(
      `${endpoint.href.replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          messages: requestMessages,
        }),
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      }
    );
    let answer;
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Local server request failed");
    }
    try {
      const body = await readBoundedJSON(response, 65536);
      answer = body?.choices?.[0]?.message?.content;
    } catch (error) {
      controller.signal.throwIfAborted();
      throw Object.assign(new Error("Invalid response", { cause: error }), {
        name: "UmbralLocalAIResponseError",
      });
    }
    if (typeof answer !== "string" || !answer.trim() || answer.length > 12000) {
      throw Object.assign(new Error("Unsupported local server response"), {
        name: "UmbralLocalAIResponseError",
      });
    }
    return answer;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
    Services.prefs.removeObserver("umbral.ai.enabled", onDisabled);
  }
}
