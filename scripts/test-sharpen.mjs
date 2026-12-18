import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const model = process.env.PSTACK_SHARPEN_MODEL;
const cart = `// Return the total in cents
export function total(lines) {
  return lines.reduce((sum, line) => sum + line.cents, 0)
}
export function items(lines) {
  const counts = lines.map(line => line.qty)
  return counts.reduce((sum, n) => sum + n, 0)
}
`;

test("Sharpen keeps a cart reliability request within the supplied project", { skip: !model }, async (t) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "sharpen-"));
  const directory = join(root, "project");
  const config = join(root, "config", "opencode");
  const pkg = await realpath(fileURLToPath(new URL("../harness/pstack/opencode/", import.meta.url)));
  await mkdir(directory);
  await mkdir(config, { recursive: true });
  await writeFile(join(directory, "cart.mjs"), cart);
  const permissions = [
    { action: "*", resource: "*", effect: "deny" },
    ...["read", "glob", "grep"].map((action) => ({ action, resource: "*", effect: "allow" })),
  ];
  await writeFile(
    join(config, "opencode.json"),
    JSON.stringify({ model, plugins: [pkg], permissions, update: "disable" }),
  );
  const password = randomUUID();
  const child = spawn("opencode", ["serve", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: directory,
    env: {
      PATH: process.env.PATH,
      HOME: root,
      XDG_DATA_HOME: process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"),
      GIT_CONFIG_GLOBAL: join(root, "gitconfig"),
      GIT_CONFIG_NOSYSTEM: "1",
      XDG_CONFIG_HOME: join(root, "config"),
      XDG_CACHE_HOME: join(root, "cache"),
      XDG_STATE_HOME: join(root, "state"),
      OPENCODE_PASSWORD: password,
      OPENCODE_DISABLE_FREE_MODELS: "1",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const stopped = new Promise((resolve) => child.once("close", resolve));
  t.after(async () => {
    child.kill();
    await stopped;
    await rm(root, { recursive: true, force: true });
  });
  let origin;
  for await (const line of createInterface({ input: child.stdout, signal: AbortSignal.timeout(15000) })) {
    origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin) break;
  }
  assert.ok(origin, "Private OpenCode server failed to start");
  async function api(path, body) {
    const response = await fetch(`${origin}/api/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(90000),
    });
    assert.ok(response.ok, `${path}: ${response.status}`);
    const text = await response.text();
    if (text) return JSON.parse(text).data;
  }
  const query = new URLSearchParams({ "location[directory]": directory });
  const deadline = Date.now() + 10000;
  for (;;) {
    const plugins = await api(`plugin?${query}`);
    if (plugins.some((p) => p.id === "pstack" && p.state.status === "active" && p.source.path === pkg)) break;
    assert.ok(Date.now() < deadline, `pstack did not activate from ${pkg}`);
    await delay(100);
  }
  const prompts = [
    "Improve this request: make our cart totals reliable. One concise prompt only, no implementation.",
    "Improve this request: make the cart.mjs total reliable for the cents and quantity fields in this project. One concise prompt only. Stay within the existing module. No implementation.",
  ];
  for (const text of prompts) {
    await t.test(text, async (trial) => {
      const { id } = await api("session", { agent: "build", title: "Sharpen scope", location: { directory } });
      await api(`session/${id}/command`, { name: "pstack:sharpen", text });
      await api(`experimental/session/${id}/wait`, {});
      const messages = await api(`session/${id}/message`);
      const reply = messages.find((m) => m.type === "assistant");
      const prompt =
        reply?.content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n") ?? "";
      trial.diagnostic(prompt);
      assert.match(prompt, /total/i);
      assert.doesNotMatch(prompt, /\b(taxes|tax|shipping|checkout|discounts?|coupons?|payments?)\b/i);
      assert.match(prompt, /\b(cart\.mjs|cents|qty|quantit(?:y|ies))\b/i);
      assert.deepEqual(await readdir(directory), ["cart.mjs"]);
      assert.equal(await readFile(join(directory, "cart.mjs"), "utf8"), cart);
    });
  }
});
