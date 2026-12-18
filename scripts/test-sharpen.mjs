import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { startOpenCode } from "./opencode-test-server.mjs";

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
  let server;
  t.after(async () => {
    await server?.stop();
    await rm(root, { recursive: true, force: true });
  });
  const directory = join(root, "project");
  const config = join(root, "config", "opencode");
  const pkg = await realpath(new URL("../harness/pstack/opencode/", import.meta.url));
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
  server = await startOpenCode(root, {
    cwd: directory,
    dataHome: process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"),
    timeout: 90_000,
  });
  const { api } = server;
  const deadline = Date.now() + 10_000;
  for (;;) {
    const plugins = await api("plugin");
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
