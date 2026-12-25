/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const MAX_FILE_BYTES = 16 * 1024 * 1024;

// The temporary file is in the same directory as the target so IOUtils can
// replace the target after a complete write. This adapter does not decide
// retention or whether a window is private; its caller must enforce both.
export function createHistoryStorage({ io, path, temporaryPath }) {
  if (!io || !path || !temporaryPath || path === temporaryPath) {
    throw new Error("Invalid history storage configuration");
  }
  async function checkInterrupted() {
    try {
      await io.stat(temporaryPath);
    } catch (error) {
      if (error?.name === "NotFoundError") {
        return;
      }
      throw error;
    }
    throw Object.assign(
      new Error("Interrupted history write requires review"),
      {
        name: "UmbralHistoryInterruptedWriteError",
      }
    );
  }
  return {
    assertReady: checkInterrupted,
    async load() {
      await checkInterrupted();
      try {
        const info = await io.stat(path);
        if (info.size > MAX_FILE_BYTES) {
          throw new Error("History file is too large");
        }
        const data = await io.readJSON(path, { maxBytes: MAX_FILE_BYTES + 1 });
        if (!data || data.version !== 1 || !Array.isArray(data.conversations)) {
          throw new Error("Unsupported history file");
        }
        return data.conversations;
      } catch (error) {
        if (error?.name === "NotFoundError") {
          return [];
        }
        throw error;
      }
    },
    async save(conversations) {
      await checkInterrupted();
      const data = { version: 1, conversations };
      const bytes = new TextEncoder().encode(JSON.stringify(data));
      if (bytes.length > MAX_FILE_BYTES) {
        throw Object.assign(new Error("History file would be too large"), {
          name: "UmbralHistorySizeError",
        });
      }
      try {
        await io.write(path, bytes, { tmpPath: temporaryPath, flush: true });
      } catch (error) {
        try {
          await io.remove(temporaryPath);
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            "History write and cleanup failed"
          );
        }
        throw error;
      }
    },
    // Explicit recovery choice: retain the committed file and discard only
    // the uncommitted temporary file. The caller must explain this action.
    async discardInterrupted() {
      await io.remove(temporaryPath);
    },
    async remove() {
      // Remove the temporary file first; report either failure to the caller.
      await io.remove(temporaryPath);
      await io.remove(path);
    },
  };
}

export function profileHistoryStorage() {
  return createHistoryStorage({
    io: IOUtils,
    path: PathUtils.join(PathUtils.profileDir, "umbral-ai-history.json"),
    temporaryPath: PathUtils.join(
      PathUtils.profileDir,
      "umbral-ai-history.tmp"
    ),
  });
}
