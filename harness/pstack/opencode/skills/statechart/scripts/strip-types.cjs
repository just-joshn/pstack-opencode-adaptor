// OpenCode installs plugins under node_modules, where Node and Deno refuse to strip TypeScript types themselves.
const { readFileSync } = require("node:fs");
const { registerHooks, stripTypeScriptTypes } = require("node:module");
const { fileURLToPath } = require("node:url");

registerHooks({
  load: (url, context, next) =>
    /\/node_modules\/.*\.ts$/.test(url)
      ? { format: "module", source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), "utf8")), shortCircuit: true }
      : next(url, context),
});
