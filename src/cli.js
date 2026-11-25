#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { crawl } from "./crawler.js";

function usage() {
  return `Usage: npm run crawl -- [<starting-url>] [options]

The starting URL can also be provided with the CRAWL_URL environment variable.

Options:
  --max-pages <number>  Maximum pages to record (default: 100)
  --delay-ms <number>   Pause between page requests in milliseconds (default: 1000)
  --timeout-ms <number> Page request timeout in milliseconds (default: 10000)
  --output <path>       JSON output file (default: ./crawl-results.json)
  --help                Show this help`;
}

function parseArgs(args) {
  const options = { maxPages: 100, delayMs: 1000, timeoutMs: 10_000, output: "./crawl-results.json" };
  let startUrl = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") return { help: true };
    if (["--max-pages", "--delay-ms", "--timeout-ms", "--output"].includes(arg)) {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`Option ${arg} requires a value`);
      index += 1;
      if (arg === "--output") options.output = value;
      else {
        const number = Number(value);
        if (!Number.isFinite(number)) throw new Error(`Option ${arg} must be a number`);
        if (arg === "--max-pages") options.maxPages = number;
        if (arg === "--delay-ms") options.delayMs = number;
        if (arg === "--timeout-ms") options.timeoutMs = number;
      }
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (startUrl) {
      throw new Error("Provide only one starting URL");
    } else startUrl = arg;
  }
  startUrl ??= process.env.CRAWL_URL || null;
  if (!startUrl) throw new Error("A starting URL is required");
  return { ...options, startUrl };
}

export async function run(args = process.argv.slice(2), { stdout = console.log, stderr = console.error } = {}) {
  try {
    const parsed = parseArgs(args);
    if (parsed.help) {
      stdout(usage());
      return 0;
    }
    stdout(`Starting crawl at ${parsed.startUrl}`);
    stdout(`Page limit: ${parsed.maxPages}; delay: ${parsed.delayMs} ms`);
    const result = await crawl(parsed.startUrl, {
      maxPages: parsed.maxPages,
      delayMs: parsed.delayMs,
      timeoutMs: parsed.timeoutMs,
      onProgress: ({ completed, maxPages, page }) => stdout(`[${completed}/${maxPages}] ${page.status}: ${page.url}`),
    });
    const outputPath = resolve(parsed.output);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
    stdout(`Finished: recorded ${result.pageCount} pages in ${outputPath}`);
    return 0;
  } catch (error) {
    stderr(`Crawler error: ${error.message}`);
    stderr("Run with --help to see available options.");
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run();
}
