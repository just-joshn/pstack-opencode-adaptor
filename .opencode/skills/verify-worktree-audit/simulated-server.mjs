// Preloaded into the real worktree-sessions.mjs by check.mjs. It answers each `opencode api` call from memory and runs
// one server step just before a chosen call. It follows OpenCode 2.6.7: core/src/session/store.ts for reads and
// core/src/session/projector.ts for steps.
import childProcess from "node:child_process";
import { writeSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const { main, tree, sessionPage, sessions, step } = JSON.parse(process.env.SIMULATION);
const calls = [];

const steps = {
  "the chat is active"(chat) {
    chat.time.updated = Date.now();
  },
  "the waiting prompt is delivered"(chat) {
    chat.messages.push({ type: "user", text: chat.inbox.shift().payload.text });
  },
  "the queued move into the worktree runs"(chat) {
    chat.inbox.shift();
    move(chat, tree);
  },
  "the chat moves out of the worktree"(chat) {
    move(chat, main);
  },
};

function move(chat, directory) {
  const previous = { location: chat.location };
  chat.location = { directory };
  chat.messages.push({ type: "location-switched", location: chat.location, previous });
  chat.time.updated = Date.now();
}

const reads = {
  "location.get": () => ({ directory: main, project: { id: "project", canonical: main } }),
  // The cursor does not keep the limit. `sessionPage` stands for the audit's 200 and 1 for OpenCode's default of 50.
  "session.list"({ order = "desc", limit, cursor }) {
    const anchor = cursor ? JSON.parse(cursor) : { order };
    const sign = anchor.order === "desc" ? -1 : 1;
    const data = sessions
      .filter(({ time }) => anchor.time === undefined || sign * (time.updated - anchor.time) > 0)
      .sort((a, b) => sign * (a.time.updated - b.time.updated))
      .slice(0, limit ? sessionPage : 1)
      .map(({ messages: _messages, inbox: _inbox, ...info }) => info);
    const last = data.at(-1);
    return { data, cursor: { next: last && JSON.stringify({ order: anchor.order, time: last.time.updated }) } };
  },
  // One message a page, so that a page boundary falls between any two messages.
  "session.message.list"({ sessionID, order = "desc", cursor }) {
    const { messages } = sessions.find(({ id }) => id === sessionID);
    const from = cursor ? JSON.parse(cursor) : { order, at: order === "desc" ? messages.length : -1 };
    const at = from.at + (from.order === "desc" ? -1 : 1);
    const message = messages[at];
    return { data: message ? [message] : [], cursor: { next: message && JSON.stringify({ order: from.order, at }) } };
  },
  "session.inbox.list": ({ sessionID }) => ({ data: sessions.find(({ id }) => id === sessionID).inbox }),
};

childProcess.execFileSync = (command, args) => {
  const operation = args[args.indexOf("api") + 1];
  if (command !== "opencode" || !reads[operation]) throw new Error(`Not simulated: ${command} ${args.join(" ")}`);
  if (step?.before === calls.length) {
    const chat = sessions.find(({ id }) => id === "chat");
    steps[step.name](chat);
    calls.push(`* ${step.name}`);
  }
  const params = Object.fromEntries(
    args.flatMap((arg, i) =>
      args[i - 1] === "--param" ? [[arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]] : [],
    ),
  );
  const result = reads[operation](params);
  const about = params.sessionID ? ` of ${params.sessionID}` : "";
  const found = operation === "session.list" ? ` -> ${result.data.map(({ id }) => id).join(", ") || "no more"}` : "";
  calls.push(`${operation}${about}${found}`);
  return JSON.stringify(result);
};
syncBuiltinESMExports();
process.on("exit", () => writeSync(3, JSON.stringify(calls)));
