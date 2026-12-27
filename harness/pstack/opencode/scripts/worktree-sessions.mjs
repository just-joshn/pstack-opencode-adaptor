import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const RECENT = 5 * 86_400_000;
const paths = new Map();
function physical(directory) {
  if (!paths.has(directory)) {
    let real;
    try {
      real = realpathSync.native(directory);
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      const parent = dirname(directory);
      real = parent === directory ? directory : join(physical(parent), basename(directory));
    }
    paths.set(directory, real);
  }
  return paths.get(directory);
}

const main = physical(process.argv[2]);
const trees = process.argv.slice(3).map((path) => ({ path, real: physical(path) }));
const under = (directory, root) => directory === root || directory.startsWith(root + sep);
const recent = [];
const historical = [];
const cutoff = Date.now() - RECENT;
let unlocatedBusy = false;

function record({ id, parentID, location, time }) {
  const dir = location?.directory;
  const busy = time?.busy != null && (time.idle == null || time.busy >= time.idle);
  const updated = Math.max(time?.updated ?? -1, time?.busy ?? -1);
  if (!isAbsolute(dir) || !Number.isFinite(updated) || updated < 0 || !id || /\s/.test(id + (parentID ?? "")))
    throw new Error("Incomplete session");
  const found = { busy, updated, session: parentID ? `${id}<${parentID}` : id };
  const inside = trees.filter((tree) => under(dir, tree.path) || under(physical(dir), tree.real));
  inside.forEach((tree) => note(tree, found));
  if (inside.length === trees.length) return;
  if (!inside.length && busy && !existsSync(dir)) unlocatedBusy = true;
  (busy || updated > cutoff ? recent : historical).push({ id, found });
}

function note(tree, found) {
  const last = tree.last;
  if (!last || (found.busy && !last.busy) || (found.busy === last.busy && found.updated > last.updated))
    tree.last = found;
}

const tokenStart = /(?:^|[\s"'`([{<>=:;,!?*“‘|]|(?<!\\)(?:\\\\)*\\[bfnrt])/;
const pathStart = new RegExp(`(?<=${tokenStart.source}(?:@|file://)?)`, "iy");
const fileURL = new RegExp(String.raw`(?<=${tokenStart.source})file:[^\s"\\|]+`, "gi");
function mentions(text, tree) {
  return [tree.path, tree.real].some((path) => {
    const needle = JSON.stringify(path).slice(1, -1);
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
      pathStart.lastIndex = at;
      if (pathStart.test(text) && namedAt(text, at, path)) return true;
    }
    return false;
  });
}

const longer = new Map();
function extensions(path) {
  if (!longer.has(path)) {
    let names = [];
    try {
      names = readdirSync(dirname(path));
    } catch {}
    const name = basename(path);
    const found = names.filter((other) => other.length > name.length && other.startsWith(name));
    longer.set(
      path,
      found.map((other) => join(dirname(path), other)),
    );
  }
  return longer.get(path);
}

const dots = /\.+(?:[\w+/-]|\\\\)/y;
// A percent escape continues a name written inside a file URL.
const more = /[\w+-]|%[0-9a-f]{2}/iy;
function ends(text, end) {
  // Dots belong to the name only when more of a path follows them.
  const continues = text[end] === "." ? dots : more;
  continues.lastIndex = end;
  return !continues.test(text);
}

function namedAt(text, at, path) {
  const spelled = (name) => {
    const needle = JSON.stringify(name).slice(1, -1);
    return text.startsWith(needle, at) && ends(text, at + needle.length);
  };
  // A sibling whose name extends this one is the checkout named when the text spells it in full.
  return spelled(path) && !extensions(path).some(spelled);
}

// A file URL spells its path in whatever encoding the caller chose, so search
// the decoded path as well as the text as written.
function decodeFileURLs(text) {
  const paths = [];
  const plain = text.replace(fileURL, (url) => {
    try {
      const path = fileURLToPath(url);
      const stem = path.replace(/[^\p{L}\p{N}_/]+$/u, "");
      let target = path;
      if (stem !== path && !existsSync(path)) {
        target = stem;
        for (const name of extensions(stem)) {
          if (name.length > target.length && path.startsWith(name)) target = name;
        }
      }
      paths.push(target);
      return JSON.stringify(path).slice(1, -1);
    } catch {
      return url;
    }
  });
  return { plain, paths };
}

// A file URL can also reach a worktree through a symlink, which no spelling of the worktree path matches.
function resolvesInto(path, tree) {
  try {
    return under(physical(path), tree.real);
  } catch {
    return false;
  }
}

const shellToken =
  /(^|[\s;|&()])?('[^']*'|"(?:\\.|[^"\\])*")|\\.|(?<![^\s;|&()])#[^\n]*|(^|[\s;|&()])-[a-z0-9]*[a-z](?=\/)|(?<![<>])&(?=\/|file:)/gis;

function evidence({ data }) {
  const exactPaths = [];
  const shellCommands = [];
  const addShellCommand = (command) => {
    if (typeof command !== "string" || !/[&-]/.test(command)) return;
    const separated = command.replace(shellToken, (token, beforeQuote, quoted, beforeOption) => {
      if (beforeQuote !== undefined) return beforeQuote + quoted.replace(/^(['"])-[a-z0-9]*[a-z](?=\/)/i, "$1");
      if (beforeOption !== undefined) return beforeOption + " ";
      return token === "&" ? " " : token;
    });
    if (separated !== command) shellCommands.push(separated);
  };
  const addDirectory = (location) => {
    const dir = location?.directory;
    if (typeof dir === "string" && isAbsolute(dir)) exactPaths.push(dir);
  };
  const messages = data.map(({ files, payload, ...message }) => {
    if (message.type === "shell") addShellCommand(message.command);
    if (message.type === "assistant")
      for (const part of message.content ?? []) {
        if (part.type === "tool" && part.name === "shell") addShellCommand(part.state?.input?.command);
      }
    if (message.type === "move") {
      addDirectory(payload?.location);
      return message;
    }
    const { files: pending, ...prompt } = payload ?? {};
    for (const { source } of files ?? pending ?? []) {
      if (source?.type !== "uri") continue;
      try {
        exactPaths.push(fileURLToPath(source.uri));
      } catch {}
    }
    if (message.type === "location-switched") {
      const { location, previous, ...rest } = message;
      addDirectory(location);
      addDirectory(previous?.location);
      return { ...rest, payload: prompt };
    }
    return { ...message, payload: prompt };
  });
  return { exactPaths, text: JSON.stringify([messages, shellCommands]) };
}

function api(operation, params) {
  return JSON.parse(
    execFileSync("opencode", [...args, operation, ...params.flatMap((param) => ["--param", param])], {
      encoding: "utf8",
      timeout: 15000,
      maxBuffer: 1 << 30,
    }),
  );
}

// Every page needs the same parameters. The cursor does not keep the limit, and OpenCode's default is 50.
function paged(operation, params, each) {
  const seen = new Set();
  let next;
  do {
    const page = api(operation, [...params, ...(next ? [`cursor=${next}`] : [])]);
    next = page.cursor?.next;
    if (next != null && (typeof next !== "string" || !next || seen.has(next) || seen.size >= 499))
      throw new Error(`Incomplete ${operation}`);
    if (each(page) === false) return;
    seen.add(next);
  } while (next);
}

function scanSession({ id, found }, candidates, historical = false) {
  const scan = (page) => {
    const { exactPaths, text } = evidence(page);
    const { plain, paths } = decodeFileURLs(text);
    for (const tree of candidates) {
      if (
        mentions(text, tree) ||
        mentions(plain, tree) ||
        paths.some((path) => resolvesInto(path, tree)) ||
        exactPaths.some((path) => resolvesInto(path, tree))
      ) {
        note(tree, found);
        if (historical) candidates.delete(tree);
      }
    }
    return candidates.size > 0;
  };
  // Delivery moves a prompt from the inbox to the messages, so read the inbox first.
  paged("session.inbox.list", [`sessionID=${id}`], scan);
  if (candidates.size) paged("session.message.list", [`sessionID=${id}`, "limit=200"], scan);
}

const server = process.env.PSTACK_OPENCODE_SERVER;
const args = [...(server ? ["--server", server] : []), "api"];
const { directory, project } = api("location.get", [`location[directory]=${main}`]);
if (
  typeof project?.id !== "string" ||
  !project.id ||
  !isAbsolute(directory) ||
  !isAbsolute(project.canonical) ||
  physical(directory) !== main ||
  physical(project.canonical) !== main
)
  throw new Error("Could not resolve the main worktree's OpenCode project");
// Oldest first: a session that becomes active moves ahead of the cursor, not behind it.
let longestPage = 0;
paged("session.list", ["limit=200", "order=asc", `project=${project.id}`], ({ data }) => {
  for (const session of data) {
    if (session.projectID !== project.id) throw new Error("Session is outside the OpenCode project");
    record(session);
  }
  longestPage = Math.max(longestPage, data.length);
  // A shorter page holds every session ahead of the cursor. Busy sessions would keep adding pages.
  return data.length === longestPage;
});
for (const session of recent) scanSession(session, new Set(trees));
if (!unlocatedBusy) {
  historical.sort((a, b) => b.found.updated - a.found.updated);
  for (const session of historical) {
    const candidates = new Set(
      trees.filter(
        (tree) => !tree.unknownHistory && !tree.last?.busy && (tree.last?.updated ?? -1) < session.found.updated,
      ),
    );
    if (!candidates.size) continue;
    try {
      scanSession(session, candidates, true);
    } catch {
      for (const tree of candidates) tree.unknownHistory = true;
    }
  }
}

for (const { last, unknownHistory } of trees) {
  if (unknownHistory || (unlocatedBusy && !last?.busy)) console.log("unknown");
  else console.log(last ? `${Math.floor(last.updated / 1000)} ${Number(last.busy)} ${last.session}` : "none");
}
