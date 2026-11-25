const USER_AGENT = "SimpleSiteCrawler/1.0";
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

async function readResponseText(response) {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
    throw new Error("Page response exceeded the 2 MB safety limit");
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("Page response exceeded the 2 MB safety limit");
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

export function normalizeUrl(value, baseUrl) {
  try {
    const url = new URL(value, baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

function decodeEntities(value) {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);?/gi, (match, entity) => {
    if (entity[0] === "#") {
      const hex = entity[1]?.toLowerCase() === "x";
      const codePoint = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : "\uFFFD";
    }
    return named[entity.toLowerCase()] ?? match;
  });
}

function parseAttributes(source) {
  const attributes = new Map();
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match;
  while ((match = pattern.exec(source))) {
    attributes.set(match[1].toLowerCase(), decodeEntities(match[2] ?? match[3] ?? match[4] ?? ""));
  }
  return attributes;
}

export function extractPage(html, pageUrl) {
  let title = "";
  let titleDepth = false;
  let hiddenDepth = 0;
  const textParts = [];
  const links = [];
  const linkSet = new Set();
  const tokens = /<!--[\s\S]*?-->|<![^>]*>|<\?[^>]*\?>|<\/\s*([a-zA-Z][\w:-]*)\s*>|<\s*([a-zA-Z][\w:-]*)\b([^>]*)>|([^<]+)/g;
  const hiddenTags = new Set(["script", "style", "noscript", "svg", "template"]);
  const voidTags = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  let token;

  while ((token = tokens.exec(html))) {
    const [, closeTag, openTag, rawAttributes, rawText] = token;
    if (closeTag) {
      const tag = closeTag.toLowerCase();
      if (tag === "title") titleDepth = false;
      if (hiddenTags.has(tag) && hiddenDepth > 0) hiddenDepth -= 1;
      continue;
    }
    if (openTag) {
      const tag = openTag.toLowerCase();
      const attrs = parseAttributes(rawAttributes ?? "");
      if (tag === "title") titleDepth = true;
      if (hiddenTags.has(tag) && !/\/\s*>$/.test(token[0])) hiddenDepth += 1;
      if (tag === "a" && attrs.has("href")) {
        const link = normalizeUrl(attrs.get("href"), pageUrl);
        if (link && !linkSet.has(link)) {
          linkSet.add(link);
          links.push(link);
        }
      }
      if (["br", "hr", "p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"].includes(tag)) textParts.push(" ");
      if (voidTags.has(tag) && tag === "br") textParts.push(" ");
      continue;
    }
    if (rawText && hiddenDepth === 0) {
      const text = decodeEntities(rawText).replace(/\s+/g, " ").trim();
      if (text) {
        textParts.push(text);
        if (titleDepth) title += `${title ? " " : ""}${text}`;
      }
    }
  }

  return { title: title.replace(/\s+/g, " ").trim(), text: textParts.join(" ").replace(/\s+/g, " ").trim(), links };
}

function compileRobotsPattern(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}${pattern.endsWith("$") ? "" : ".*"}$`);
}

export function parseRobots(text, userAgent = USER_AGENT) {
  const groups = [];
  let group = null;
  let sawDirective = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const colon = line.indexOf(":");
    if (!line || colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!group || sawDirective) {
        group = { agents: [], rules: [] };
        groups.push(group);
        sawDirective = false;
      }
      group.agents.push(value.toLowerCase());
    } else if (group && (key === "allow" || key === "disallow")) {
      if (value) group.rules.push({ allow: key === "allow", pattern: value });
      sawDirective = true;
    }
  }

  const crawlerToken = userAgent.toLowerCase().split("/")[0];
  const matching = groups.filter((candidate) => candidate.agents.some((agent) => agent === "*" || crawlerToken.includes(agent)));
  const specific = matching.filter((candidate) => candidate.agents.some((agent) => agent !== "*"));
  const selected = specific.length ? specific : matching;
  const rules = selected.flatMap((candidate) => candidate.rules);

  return {
    isAllowed(url) {
      const path = `${url.pathname}${url.search}`;
      let winner = null;
      let winnerLength = -1;
      for (const rule of rules) {
        const matchLength = rule.pattern.replace(/\*|\$$/g, "").length;
        if (matchLength < winnerLength || !compileRobotsPattern(rule.pattern).test(path)) continue;
        if (matchLength > winnerLength || rule.allow) {
          winner = rule.allow;
          winnerLength = matchLength;
        }
      }
      return winner !== false;
    },
  };
}

async function fetchResponse(url, { fetchImpl, origin, timeoutMs, validateUrl = async () => {}, redirects = 0 }) {
  if (redirects > MAX_REDIRECTS) throw new Error("Too many redirects");
  const parsed = new URL(url);
  if (parsed.origin !== origin) throw new Error("Redirected outside the starting website");
  await validateUrl(parsed);
  const response = await fetchImpl(url, {
    headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1" },
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location");
    if (!location) throw new Error(`HTTP ${response.status} redirect had no Location header`);
    const nextUrl = normalizeUrl(location, url);
    if (!nextUrl || new URL(nextUrl).origin !== origin) throw new Error("Redirected outside the starting website");
    return fetchResponse(nextUrl, { fetchImpl, origin, timeoutMs, validateUrl, redirects: redirects + 1 });
  }
  return response;
}

async function loadRobots(origin, options) {
  const url = `${origin}/robots.txt`;
  try {
    const response = await fetchResponse(url, options);
    if (response.status === 404 || response.status === 410) return parseRobots("");
    if (!response.ok) throw new Error(`Could not check robots.txt (HTTP ${response.status})`);
    return parseRobots(await readResponseText(response));
  } catch (error) {
    throw new Error(`Could not safely read ${url}: ${error.message}`, { cause: error });
  }
}

function delay(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

export async function crawl(startUrl, {
  maxPages = 100,
  delayMs = 1000,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  validateUrl = async () => {},
  onProgress = () => {},
} = {}) {
  const normalizedStart = normalizeUrl(startUrl);
  if (!normalizedStart) throw new Error("Starting URL must be a valid HTTP or HTTPS URL without embedded credentials");
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new Error("maxPages must be a positive integer");
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new Error("delayMs must be zero or greater");
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) throw new Error("timeoutMs must be greater than zero");
  if (typeof fetchImpl !== "function") throw new Error("A fetch implementation is required");

  const startedAt = new Date().toISOString();
  const origin = new URL(normalizedStart).origin;
  const requestOptions = { fetchImpl, origin, timeoutMs, validateUrl };
  const robots = await loadRobots(origin, requestOptions);
  const queue = [normalizedStart];
  const queued = new Set(queue);
  const visited = new Set();
  const pages = [];
  let requestsMade = 1;

  while (queue.length && pages.length < maxPages) {
    const url = queue.shift();
    if (visited.has(url)) continue;
    visited.add(url);
    const parsedUrl = new URL(url);
    if (parsedUrl.origin !== origin) continue;

    if (!robots.isAllowed(parsedUrl)) {
      const page = { url, title: "", text: "", links: [], status: "blocked_by_robots" };
      pages.push(page);
      onProgress({ completed: pages.length, maxPages, page });
      continue;
    }

    if (pages.length || requestsMade > 1) await delay(delayMs);
    let page;
    try {
      const response = await fetchResponse(url, requestOptions);
      requestsMade += 1;
      if (!response.ok) {
        page = { url, title: "", text: "", links: [], status: "http_error", httpStatus: response.status, error: `HTTP ${response.status} ${response.statusText}`.trim() };
      } else {
        const contentType = response.headers.get("content-type") ?? "";
        if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
          page = { url, title: "", text: "", links: [], status: "non_html", httpStatus: response.status, contentType };
        } else {
          const extracted = extractPage(await readResponseText(response), url);
          page = { url, ...extracted, status: "ok", httpStatus: response.status };
          for (const link of extracted.links) {
            if (new URL(link).origin === origin && !queued.has(link) && !visited.has(link)) {
              queue.push(link);
              queued.add(link);
            }
          }
        }
      }
    } catch (error) {
      page = { url, title: "", text: "", links: [], status: "fetch_error", error: error.name === "TimeoutError" || error.name === "AbortError" ? "Request timed out" : error.message };
    }
    pages.push(page);
    onProgress({ completed: pages.length, maxPages, page });
  }

  return { startUrl: normalizedStart, origin, startedAt, pageCount: pages.length, maxPages, delayMs, pages };
}

export { USER_AGENT };
