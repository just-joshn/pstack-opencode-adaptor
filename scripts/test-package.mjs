import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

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
