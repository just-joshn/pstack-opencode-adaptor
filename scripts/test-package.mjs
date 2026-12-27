import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("harness/pstack/opencode/package.json"));
const { version, packages } = JSON.parse(read("harness/pstack/opencode/package-lock.json"));

test("the manifest, its lockfile and the newest changelog entry have the same version", () => {
  const [, released] = /^## \[(.+?)\]/m.exec(read("CHANGELOG.md"));
  assert.deepEqual(
    { lockfile: version, lockfileRoot: packages[""].version, changelog: released },
    { lockfile: manifest.version, lockfileRoot: manifest.version, changelog: manifest.version },
  );
});

test("the plugin follows the latest OpenCode SDK and pins the effect version that SDK uses", () => {
  const { effect, ...dependencies } = manifest.dependencies;
  for (const name of ["@opencode/plugin", "@opencode/schema"]) {
    assert.equal(dependencies[name], "latest", name);
    assert.equal(effect, packages[`node_modules/${name}`].dependencies.effect, `effect must match ${name}`);
  }
});

test("statechart under node_modules, run by its relative path, draws the committed chart", (t) => {
  const source = fileURLToPath(new URL("../harness/pstack/opencode/skills/statechart/scripts", import.meta.url));
  const spec = join(source, "test/corpus/Login");
  const tmp = mkdtempSync(join(tmpdir(), "pstack-installed-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const installed = join(tmp, "node_modules/pstack/skills/statechart");
  cpSync(source, join(installed, "scripts"), { recursive: true });
  const out = join(tmp, "out");
  const { status, stderr } = spawnSync(
    "scripts/statechart",
    [join(spec, "Login.tla"), "--view", join(spec, "view.mjs"), "--out", out],
    {
      cwd: installed,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: [dirname(process.execPath), process.env.PATH].join(delimiter),
        JAVA: join(source, "test/java.ts"),
        TLA2TOOLS: "tla2tools.jar",
        STATECHART_REPLAY: spec,
        STATECHART_LOG: join(tmp, "configs.log"),
      },
    },
  );
  assert.equal(stderr, "");
  assert.equal(status, 0);
  for (const file of ["report.md", "chart.mmd"])
    assert.equal(readFileSync(join(out, file), "utf8"), readFileSync(join(spec, file), "utf8"), file);
});
