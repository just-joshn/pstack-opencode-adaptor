import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { createInterface } from "node:readline";

export async function startOpenCode(root, { cwd = root, dataHome, claudePath, timeout = 10_000 } = {}) {
  const password = randomUUID();
  const child = spawn("opencode", ["serve", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: root,
      OPENCODE_TEST_HOME: dataHome ? undefined : root,
      XDG_CONFIG_HOME: join(root, "config"),
      XDG_CACHE_HOME: join(root, "cache"),
      XDG_DATA_HOME: dataHome ?? join(root, "data"),
      XDG_STATE_HOME: join(root, "state"),
      GIT_CONFIG_GLOBAL: join(root, "gitconfig"),
      GIT_CONFIG_NOSYSTEM: "1",
      OPENCODE_CLAUDE_PATH: claudePath,
      OPENCODE_DISABLE_FREE_MODELS: "1",
      // OpenCode replaces its bundled catalog with models.dev shortly after startup, so results would depend on timing.
      OPENCODE_DISABLE_MODELS_FETCH: dataHome ? undefined : "1",
      OPENCODE_PASSWORD: password,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const stopped = new Promise((resolve) => child.once("close", resolve));
  function stop(signal) {
    child.kill(signal);
    return stopped;
  }

  const origin = await new Promise((resolve, reject) => {
    const output = createInterface({ input: child.stdout });
    const timer = setTimeout(() => {
      reject(new Error("Timed out starting the private OpenCode server"));
      child.kill("SIGKILL");
    }, 15_000);
    output.on("line", (line) => {
      const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) {
        clearTimeout(timer);
        resolve(url);
      }
    });
    child.once("error", reject);
    child.once("close", (code) => reject(new Error(`Private OpenCode server exited with code ${code}`)));
    output.once("close", () => clearTimeout(timer));
  });

  const headers = {
    Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
    "Content-Type": "application/json",
  };
  async function api(path, body, directory = cwd) {
    const url = new URL(`/api/${path}`, origin);
    if (["agent", "command", "model", "plugin", "skill"].includes(path)) {
      url.searchParams.set("location[directory]", directory);
    }
    const response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers,
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const text = await response.text();
    assert.ok(response.ok, `${path}: HTTP ${response.status}${dataHome ? "" : ` ${text}`}`);
    if (!text) return;
    const result = JSON.parse(text);
    return result.data ?? result;
  }
  return { api, stop, origin, password };
}
