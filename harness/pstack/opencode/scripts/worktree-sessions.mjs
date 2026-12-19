import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, sep } from "node:path";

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
let unlocatedBusy = false;

function record({ id, parentID, location, time }) {
  const dir = location?.directory;
  const busy = time?.busy != null && (time.idle == null || time.busy >= time.idle);
  const updated = Math.max(time?.updated ?? -1, time?.busy ?? -1);
  if (!isAbsolute(dir) || !Number.isFinite(updated) || updated < 0 || !id || /\s/.test(id + (parentID ?? "")))
    throw new Error("Incomplete session");
  let matched = false;
  for (const tree of trees) {
    if (!under(dir, tree.path) && !under(physical(dir), tree.real)) continue;
    matched = true;
    const last = tree.last;
    if (!last || (busy && !last.busy) || (busy === last.busy && updated > last.updated)) {
      tree.last = { busy, updated, session: parentID ? `${id}<${parentID}` : id };
    }
  }
  if (busy && !matched && !existsSync(dir)) unlocatedBusy = true;
}

const server = process.env.PSTACK_OPENCODE_SERVER;
const args = [...(server ? ["--server", server] : []), "api", "session.list"];
const seen = new Set();
let next;
do {
  const params = next ? ["--param", `cursor=${next}`] : ["--param", "limit=200", "--param", "order=desc"];
  const page = JSON.parse(execFileSync("opencode", [...args, ...params], { encoding: "utf8", timeout: 15000 }));
  page.data.forEach(record);
  next = page.cursor.next;
  if (next != null && (typeof next !== "string" || !next || seen.has(next) || seen.size >= 499))
    throw new Error("Incomplete session list");
  seen.add(next);
} while (next);

for (const { last } of trees) {
  if (unlocatedBusy && !last?.busy) console.log("unknown");
  else console.log(last ? `${Math.floor(last.updated / 1000)} ${Number(last.busy)} ${last.session}` : "none");
}
