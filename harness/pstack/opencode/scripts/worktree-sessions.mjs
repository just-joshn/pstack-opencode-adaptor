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

const trees = process.argv.slice(2).map((path) => ({ path, real: physical(path) }));
const under = (directory, root) => directory === root || directory.startsWith(root + sep);
const elsewhere = [];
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
  if (busy || Date.now() - updated < RECENT) elsewhere.push({ id, found });
}

function note(tree, found) {
  const last = tree.last;
  if (!last || (found.busy && !last.busy) || (found.busy === last.busy && found.updated > last.updated))
    tree.last = found;
}

// A session that runs elsewhere still uses a worktree when its messages name
// a path inside it. Only sessions that could mark a worktree recent are read.
function mentions(text, tree) {
  return [tree.path, tree.real].some((path) => {
    const needle = JSON.stringify(path).slice(1, -1);
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
      if (namedAt(text, at, path)) return true;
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
  const plain = text.replace(/file:[^\s"\\]+/gi, (url) => {
    try {
      const path = fileURLToPath(url);
      paths.push(path, path.replace(/[^\p{L}\p{N}_/]+$/u, ""));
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

function evidence({ data }) {
  const attachments = [];
  const messages = data.map(({ files, payload, ...message }) => {
    const { files: pending, ...prompt } = payload ?? {};
    for (const { source } of files ?? pending ?? []) {
      if (source?.type !== "uri") continue;
      try {
        attachments.push(fileURLToPath(source.uri));
      } catch {}
    }
    return { ...message, payload: prompt };
  });
  return { attachments, text: JSON.stringify(messages) };
}

function paged(operation, fixed, first, each) {
  const seen = new Set();
  let next;
  do {
    const params = [...fixed, ...(next ? [`cursor=${next}`] : first)].flatMap((param) => ["--param", param]);
    const text = execFileSync("opencode", [...args, operation, ...params], {
      encoding: "utf8",
      timeout: 15000,
      maxBuffer: 1 << 30,
    });
    const page = JSON.parse(text);
    each(page);
    next = page.cursor?.next;
    if (next != null && (typeof next !== "string" || !next || seen.has(next) || seen.size >= 499))
      throw new Error(`Incomplete ${operation}`);
    seen.add(next);
  } while (next);
}

const server = process.env.PSTACK_OPENCODE_SERVER;
const args = [...(server ? ["--server", server] : []), "api"];
paged("session.list", [], ["limit=200", "order=desc"], (page) => page.data.forEach(record));
for (const { id, found } of elsewhere) {
  const scan = (page) => {
    const { attachments, text } = evidence(page);
    const { plain, paths } = decodeFileURLs(text);
    for (const tree of trees) {
      if (
        mentions(text, tree) ||
        mentions(plain, tree) ||
        paths.some((path) => resolvesInto(path, tree)) ||
        attachments.some((path) => resolvesInto(path, tree))
      )
        note(tree, found);
    }
  };
  paged("session.message.list", [`sessionID=${id}`], ["limit=200"], scan);
  paged("session.inbox.list", [`sessionID=${id}`], [], scan);
}

for (const { last } of trees) {
  if (unlocatedBusy && !last?.busy) console.log("unknown");
  else console.log(last ? `${Math.floor(last.updated / 1000)} ${Number(last.busy)} ${last.session}` : "none");
}
