import test from "node:test";
import assert from "node:assert/strict";
import { crawl, extractPage, normalizeUrl, parseRobots } from "../src/crawler.js";

function response(body, { status = 200, contentType = "text/html; charset=utf-8", headers = {} } = {}) {
  return new Response(body, { status, headers: { "content-type": contentType, ...headers } });
}

test("normalizes links, decodes text, and ignores executable or hidden content", () => {
  const page = extractPage(`<!doctype html><title>One &amp; Two</title><h1>Hello&nbsp;world</h1><script>secret()</script><a href="/next#top">Next</a><a href="mailto:a@example.com">Mail</a>`, "https://example.com/start");
  assert.equal(page.title, "One & Two");
  assert.match(page.text, /Hello world/);
  assert.doesNotMatch(page.text, /secret/);
  assert.deepEqual(page.links, ["https://example.com/next"]);
});

test("normalizes URL fragments while preserving query strings", () => {
  assert.equal(normalizeUrl("../page?q=1#section", "https://example.com/a/start"), "https://example.com/page?q=1");
  assert.equal(normalizeUrl("javascript:alert(1)", "https://example.com/"), null);
  assert.equal(normalizeUrl("https://user:pass@example.com/"), null);
});

test("applies robots rules with longest-match allow precedence", () => {
  const robots = parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/open\n");
  assert.equal(robots.isAllowed(new URL("https://example.com/private/page")), false);
  assert.equal(robots.isAllowed(new URL("https://example.com/private/open/page")), true);
  assert.equal(robots.isAllowed(new URL("https://example.com/public")), true);
});

test("crawls same-origin links once, obeys robots, and respects the page limit", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.endsWith("/robots.txt")) return response("User-agent: *\nDisallow: /blocked");
    if (url.endsWith("/")) return response('<title>Home</title><a href="/a#top">A</a><a href="/a">A duplicate</a><a href="https://elsewhere.test/">Elsewhere</a><a href="/blocked">Blocked</a>');
    return response("<title>A</title><p>Page A</p>");
  };
  const result = await crawl("https://example.com/", { fetchImpl, delayMs: 0, maxPages: 2 });
  assert.equal(result.pageCount, 2);
  assert.deepEqual(result.pages.map((page) => page.url), ["https://example.com/", "https://example.com/a"]);
  assert.equal(calls.filter((url) => url.endsWith("/a")).length, 1);
  assert.equal(calls.some((url) => url.includes("elsewhere.test")), false);
  assert.equal(calls.some((url) => url.endsWith("/blocked")), false);
});

test("records robots-blocked start pages without fetching them", async () => {
  const calls = [];
  const result = await crawl("https://example.test/private", {
    delayMs: 0,
    fetchImpl: async (url) => {
      calls.push(url);
      return url.endsWith("robots.txt") ? response("User-agent: *\nDisallow: /") : response("<title>Should not fetch</title>");
    },
  });
  assert.equal(result.pages[0].status, "blocked_by_robots");
  assert.deepEqual(calls, ["https://example.test/robots.txt"]);
});

test("records non-HTML responses and HTTP errors", async () => {
  const result = await crawl("https://example.test/", {
    delayMs: 0,
    fetchImpl: async (url) => {
      if (url.endsWith("robots.txt")) return response("");
      return url.endsWith("/file") ? response("data", { contentType: "application/pdf" }) : response('<a href="/file">PDF</a><a href="/missing">Missing</a>');
    },
    maxPages: 3,
  });
  assert.equal(result.pages.find((page) => page.url.endsWith("/file")).status, "non_html");
  // Separate HTTP error path; the fake response models a server error.
  const errors = await crawl("https://error.test/", {
    delayMs: 0,
    fetchImpl: async (url) => url.endsWith("robots.txt") ? response("") : response("unavailable", { status: 503 }),
  });
  assert.equal(errors.pages[0].status, "http_error");
});

test("records timed out requests and rejects cross-origin redirects", async () => {
  const timedOut = await crawl("https://timeout.test/", {
    delayMs: 0,
    fetchImpl: async (url) => {
      if (url.endsWith("robots.txt")) return response("");
      const error = new Error("timed out");
      error.name = "TimeoutError";
      throw error;
    },
  });
  assert.equal(timedOut.pages[0].status, "fetch_error");
  assert.equal(timedOut.pages[0].error, "Request timed out");

  const redirected = await crawl("https://redirect.test/", {
    delayMs: 0,
    fetchImpl: async (url) => url.endsWith("robots.txt") ? response("") : new Response(null, { status: 302, headers: { location: "https://other.test/" } }),
  });
  assert.equal(redirected.pages[0].status, "fetch_error");
  assert.match(redirected.pages[0].error, /outside the starting website/);
});

test("fails safely if robots.txt cannot be checked", async () => {
  await assert.rejects(() => crawl("https://unavailable.test/", {
    delayMs: 0,
    fetchImpl: async (url) => url.endsWith("robots.txt") ? response("", { status: 503 }) : response("<p>no</p>"),
  }), /Could not safely read/);
});
