import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { isAbsolute, sep } from "node:path";

const paths = new Map();
function physical(directory) {
  if (!paths.has(directory)) {
    try {
      paths.set(directory, realpathSync.native(directory));
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      paths.set(directory, directory);
    }
  }
  return paths.get(directory);
}

const trees = process.argv.slice(2).map((path) => ({ path, real: physical(path) }));
const under = (directory, root) => directory === root || directory.startsWith(root + sep);

function record({ id, parentID, location, time }) {
  const dir = location?.directory;
  const busy = time?.busy != null && time.idle == null;
  const updated = Math.max(time?.updated ?? -1, time?.busy ?? -1);
  if (!isAbsolute(dir) || !Number.isFinite(updated) || updated < 0 || !id || /\s/.test(id + (parentID ?? "")))
    throw new Error("Incomplete session");
  for (const tree of trees) {
    if (!under(dir, tree.path) && !under(physical(dir), tree.real)) continue;
    const last = tree.last;
    if (!last || (busy && !last.busy) || (busy === last.busy && updated > last.updated)) {
      tree.last = { busy, updated, session: parentID ? `${id}<${parentID}` : id };
    }
  }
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
  console.log(last ? `${Math.floor(last.updated / 1000)} ${Number(last.busy)} ${last.session}` : "none");
}
