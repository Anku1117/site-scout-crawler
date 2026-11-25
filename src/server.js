import { createServer } from "node:http";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crawl, normalizeUrl } from "./crawler.js";

const root = dirname(fileURLToPath(import.meta.url));
const publicDir = join(root, "public");
const port = Number(process.env.PORT) || 3000;
let crawlInProgress = false;
let lastCrawlCompletedAt = 0;

function isPublicAddress(address) {
  const version = isIP(address);
  if (version === 4) {
    const octets = address.split(".").map(Number);
    const [a, b, c] = octets;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 0 || b === 168) || a === 192 && b === 88 && c === 99) return false;
    if (a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    if (a === 255) return false;
    return true;
  }
  if (version === 6) {
    const normalized = address.toLowerCase();
    return /^(2[0-9a-f]{3}|3[0-9a-f]{3}):/.test(normalized)
      && !normalized.startsWith("2001:db8:")
      && !normalized.startsWith("3fff:");
  }
  return false;
}

async function validatePublicUrl(url) {
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost")
    || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("Enter a public website URL; local and private network addresses are not allowed.");
  }
  const version = isIP(hostname);
  const addresses = version ? [{ address: hostname }] : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error("This website resolves to a private or reserved network address and cannot be crawled.");
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 4096) throw new Error("Request is too large.");
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Error("Send a valid JSON request.");
  }
}

async function serveStatic(pathname, response) {
  const assets = {
    "/": ["index.html", "text/html; charset=utf-8"],
    "/index.html": ["index.html", "text/html; charset=utf-8"],
    "/app.css": ["app.css", "text/css; charset=utf-8"],
    "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  };
  const asset = assets[pathname];
  if (!asset) return false;
  const [filename, contentType] = asset;
  const contents = await readFile(join(publicDir, filename));
  response.writeHead(200, {
    "content-type": contentType,
    "cache-control": "no-cache",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    "x-frame-options": "DENY",
  });
  response.end(contents);
  return true;
}

const server = createServer(async (request, response) => {
  try {
    const requestUrl = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    if (request.method === "GET" && requestUrl.pathname === "/health") {
      sendJson(response, 200, { status: "ok" });
      return;
    }
    if (request.method === "GET" && await serveStatic(requestUrl.pathname, response)) return;
    if (request.method !== "POST" || requestUrl.pathname !== "/api/crawl") {
      sendJson(response, 404, { error: "Not found" });
      return;
    }

    if (crawlInProgress) {
      sendJson(response, 429, { error: "Another crawl is running. Please try again shortly." });
      return;
    }

    let input;
    try {
      input = await readJson(request);
    } catch (error) {
      sendJson(response, 400, { error: error.message });
      return;
    }
    const startUrl = normalizeUrl(input?.url);
    if (!startUrl) {
      sendJson(response, 400, { error: "Enter a valid HTTP or HTTPS URL." });
      return;
    }
    const maxPages = Number(input?.maxPages ?? 10);
    if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 25) {
      sendJson(response, 400, { error: "Choose between 1 and 25 pages." });
      return;
    }

    if (crawlInProgress) {
      sendJson(response, 429, { error: "Another crawl is running. Please try again shortly." });
      return;
    }
    if (Date.now() - lastCrawlCompletedAt < 5_000) {
      sendJson(response, 429, { error: "Please wait a few seconds before starting another crawl." });
      return;
    }
    crawlInProgress = true;
    try {
      const result = await crawl(startUrl, {
        maxPages,
        delayMs: 1000,
        timeoutMs: 10_000,
        validateUrl: validatePublicUrl,
      });
      sendJson(response, 200, {
        ...result,
        pages: result.pages.map((page) => ({
          ...page,
          text: page.text.slice(0, 8_000),
          textTruncated: page.text.length > 8_000,
          totalLinks: page.links.length,
          links: page.links.slice(0, 100),
        })),
      });
    } catch (error) {
      sendJson(response, 400, { error: error.message || "The crawl could not be completed." });
    } finally {
      crawlInProgress = false;
      lastCrawlCompletedAt = Date.now();
    }
  } catch (error) {
    if (!response.headersSent) sendJson(response, 500, { error: "The server could not handle this request." });
    else response.destroy(error);
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Site crawler web app listening on port ${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
