import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile, rename, stat, mkdir, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";

const bundleRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDirectory = join(bundleRoot, "data");
const clientDirectory = join(bundleRoot, "app", "client");
const workerEntry = join(bundleRoot, "app", "server", "index.js");
const requestedPort = Number(process.argv[process.argv.indexOf("--port") + 1]);
const port = Number.isInteger(requestedPort) && requestedPort > 0 ? requestedPort : 18765;
const host = "127.0.0.1";
const maxRequestBytes = 4 * 1024 * 1024;

await mkdir(dataDirectory, { recursive: true });

async function atomicWrite(target, contents) {
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, contents, { flush: true });
  await rename(temporary, target);
}

async function readJson(target) {
  try {
    return JSON.parse(await readFile(target, "utf8"));
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") return null;
    return null;
  }
}

const slotPath = (slot) => join(dataDirectory, `snapshot-slot-${slot}.json`);
let writeQueue = Promise.resolve();

async function loadRows() {
  const rows = await Promise.all(["A", "B"].map(async (slot) => {
    const row = await readJson(slotPath(slot));
    return row && row.slot === slot ? row : null;
  }));
  return rows.filter(Boolean);
}

async function saveRow(row) {
  const operation = writeQueue.then(() => atomicWrite(slotPath(row.slot), JSON.stringify(row)));
  writeQueue = operation.catch(() => undefined);
  await operation;
}

class LocalD1Statement {
  constructor(sql) {
    this.sql = sql.replace(/\s+/g, " ").trim();
    this.values = [];
  }

  bind(...values) {
    this.values = values;
    return this;
  }

  async run() {
    if (this.sql.startsWith("CREATE TABLE")) return { success: true, meta: {} };
    if (this.sql.startsWith("INSERT INTO simulator_snapshots")) {
      const [slot, sequence, payload, checksum, savedAt] = this.values;
      await saveRow({ slot, sequence, payload, checksum, saved_at: savedAt });
      return { success: true, meta: { changes: 1 } };
    }
    throw new Error(`不支持的本地数据库写入：${this.sql}`);
  }

  async all() {
    if (!this.sql.includes("FROM simulator_snapshots")) {
      throw new Error(`不支持的本地数据库查询：${this.sql}`);
    }
    const rows = await loadRows();
    if (this.sql.includes("ORDER BY sequence DESC")) {
      rows.sort((left, right) => Number(right.sequence) - Number(left.sequence));
    }
    return { success: true, results: rows, meta: {} };
  }

  async first() {
    if (!this.sql.includes("COALESCE(MAX(sequence), 0)")) {
      throw new Error(`不支持的本地数据库单行查询：${this.sql}`);
    }
    const rows = await loadRows();
    return { sequence: rows.reduce((maximum, row) => Math.max(maximum, Number(row.sequence) || 0), 0) };
  }
}

const localDatabase = {
  prepare(sql) {
    return new LocalD1Statement(sql);
  },
};

const imagePath = join(dataDirectory, "vehicle-image.bin");
const imageMetadataPath = join(dataDirectory, "vehicle-image.json");

const localMedia = {
  async get(key) {
    if (key !== "line-board/vehicle-current") return null;
    try {
      const bytes = await readFile(imagePath);
      const metadata = await readJson(imageMetadataPath) ?? {};
      const etag = metadata.etag ?? createHash("sha256").update(bytes).digest("hex");
      return {
        body: bytes,
        httpEtag: `"${etag}"`,
        writeHttpMetadata(headers) {
          headers.set("content-type", metadata.contentType ?? "application/octet-stream");
        },
      };
    } catch (error) {
      if (error && typeof error === "object" && error.code === "ENOENT") return null;
      throw error;
    }
  },

  async put(key, contents, options = {}) {
    if (key !== "line-board/vehicle-current") throw new Error("不支持的本地图片键");
    const bytes = Buffer.from(contents);
    const etag = createHash("sha256").update(bytes).digest("hex");
    await atomicWrite(imagePath, bytes);
    await atomicWrite(imageMetadataPath, JSON.stringify({
      contentType: options.httpMetadata?.contentType ?? "application/octet-stream",
      etag,
      uploadedAt: options.customMetadata?.uploadedAt ?? String(Date.now()),
    }));
    return { etag };
  },
};

const mimeTypes = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
]);

const localAssets = {
  async fetch(request) {
    const url = new URL(request.url);
    let decoded;
    try {
      decoded = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    const target = resolve(clientDirectory, decoded);
    const withinClient = target === clientDirectory || relative(clientDirectory, target).split(sep)[0] !== "..";
    if (!withinClient || isAbsolute(relative(clientDirectory, target)) || target === clientDirectory) {
      return new Response("Not Found", { status: 404 });
    }
    try {
      const details = await stat(target);
      if (!details.isFile()) return new Response("Not Found", { status: 404 });
      const headers = new Headers({
        "content-type": mimeTypes.get(extname(target).toLowerCase()) ?? "application/octet-stream",
      });
      if (decoded.startsWith("assets/")) headers.set("cache-control", "public, max-age=31536000, immutable");
      const body = request.method === "HEAD" ? null : await readFile(target);
      return new Response(body, { status: 200, headers });
    } catch (error) {
      if (error && typeof error === "object" && error.code === "ENOENT") {
        return new Response("Not Found", { status: 404 });
      }
      throw error;
    }
  },
};

const runtimeEnv = {
  ASSETS: localAssets,
  DB: localDatabase,
  MEDIA: localMedia,
  IMAGES: {
    input() {
      throw new Error("本地版本未启用图片转码服务");
    },
  },
};

globalThis.__LINE_BOARD_ENV__ = runtimeEnv;
const { default: worker } = await import(pathToFileURL(workerEntry).href);

async function collectBody(incoming) {
  const chunks = [];
  let total = 0;
  for await (const chunk of incoming) {
    total += chunk.length;
    if (total > maxRequestBytes) throw new Error("请求数据超过4MB限制");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sendResponse(outgoing, response, method) {
  const headers = {};
  response.headers.forEach((value, key) => { headers[key] = value; });
  outgoing.writeHead(response.status, response.statusText, headers);
  if (method === "HEAD" || !response.body) outgoing.end();
  else Readable.fromWeb(response.body).pipe(outgoing);
}

const server = createServer(async (incoming, outgoing) => {
  const origin = `http://${incoming.headers.host ?? `${host}:${port}`}`;
  const url = new URL(incoming.url ?? "/", origin);
  const method = incoming.method ?? "GET";

  if (url.pathname === "/__health") {
    outgoing.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    outgoing.end(JSON.stringify({ ok: true, app: "automotive-line-board-v1" }));
    return;
  }

  try {
    if ((method === "GET" || method === "HEAD") && url.pathname !== "/") {
      const assetResponse = await localAssets.fetch(new Request(url, { method, headers: incoming.headers }));
      if (assetResponse.status !== 404) {
        sendResponse(outgoing, assetResponse, method);
        return;
      }
    }

    const body = method === "GET" || method === "HEAD" ? undefined : await collectBody(incoming);
    const request = new Request(url, {
      method,
      headers: incoming.headers,
      body: body?.length ? body : undefined,
      duplex: body?.length ? "half" : undefined,
    });
    const deferred = [];
    const context = {
      waitUntil(promise) { deferred.push(Promise.resolve(promise)); },
      passThroughOnException() {},
    };
    const response = await worker.fetch(request, runtimeEnv, context);
    sendResponse(outgoing, response, method);
    void Promise.allSettled(deferred);
  } catch (error) {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    await writeFile(join(dataDirectory, "server-error.log"), `${new Date().toISOString()}\n${message}\n`, { flag: "a" });
    if (!outgoing.headersSent) outgoing.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    outgoing.end("本地看板服务发生错误，请查看data目录中的server-error.log。");
  }
});

server.listen(port, host, () => {
  console.log(`汽车线束看板已启动：http://${host}:${port}/`);
});

const shutdown = () => server.close(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
