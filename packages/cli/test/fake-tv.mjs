import http from "node:http";
import path from "node:path";
import { defaultSend } from "../dist/tv.js";
import { tempDir } from "./helpers.mjs";

const SECRET = "5".repeat(64);

/** The store on a TV as a computer sees it, on a real port of this machine. */
export async function fakeTv(change = {}) {
  const tv = {
    testing: true,
    code: "K7QF",
    // its answer on Samsung's own port 8001
    device: { id: "uuid:tv-of-the-test", modelName: "QE55" },
    // what becomes of a question, and of an install
    answers: [{ state: "waiting" }, { state: "allowed", secret: SECRET }],
    jobs: [{ state: "running", step: "sign" }, { state: "done" }],
    known: new Set(),
    seen: [],
    ...change
  };
  const refusal = (code, args) => [400, { code, args }];
  const routes = {
    "GET /computer": () => [200, { v: 1, testing: tv.testing, open: true }],
    "POST /computer": (body) => {
      if (body.code === undefined) return [200, { ask: "a1", code: tv.code }];
      if (body.code !== tv.code) return refusal("BAD_CODE");
      tv.known.add(SECRET);
      return [200, { secret: SECRET }];
    },
    "GET /computer/ask": () => {
      const answer = tv.answers.length > 1 ? tv.answers.shift() : tv.answers[0];
      if (answer.secret) tv.known.add(answer.secret);
      return [200, answer];
    }
  };
  const forKnown = {
    "POST /computer/dev": () => tv.refuse ?? [200, { id: "dev-demo-app" }],
    "POST /computer/widget": () => tv.refuse ?? [200, { id: "dev-wgt-demo" }],
    "POST /computer/preview": () => [200, { id: "try_pc-my-app" }],
    "POST /computer/log": () => [200, {}],
    "GET /computer/job": (_body, id) =>
      id === "dev-none"
        ? [200, { state: "gone" }]
        : [200, tv.jobs.length > 1 ? tv.jobs.shift() : tv.jobs[0]]
  };
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const data = Buffer.concat(chunks);
      const [route, id] = request.url.split("?id=");
      const key = request.method + " " + route;
      const body = data[0] === 0x7b ? JSON.parse(data) : data;
      if (id !== "dev-none") tv.seen.push([key, body]);
      const secret = String(request.headers.authorization).replace("TizenShelf ", "");
      const answers = { ...(tv.known.has(secret) ? forKnown : {}), ...routes };
      const [status, answer] = Object.hasOwn(answers, key)
        ? answers[key](body, id)
        : [401, { code: "NOT_PAIRED" }];
      response.writeHead(status).end(JSON.stringify(answer));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  tv.address = "127.0.0.1:" + server.address().port;
  tv.close = () => server.close();
  tv.bodies = (key) => tv.seen.filter(([route]) => route === key).map(([, body]) => body);
  tv.deps = {
    send: (method, url, options) =>
      url.endsWith(":8001/api/v2/")
        ? Promise.resolve({ status: 200, body: { device: tv.device }, from: "" })
        : defaultSend(method, url, options),
    secretsFile: path.join(tempDir(), "cache", "tvs.json"),
    sleep: () => new Promise((resolve) => setTimeout(resolve, 1))
  };
  return tv;
}
