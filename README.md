# Beginner friendly website crawler

Site Scout is a small website crawler with a browser interface and a command line mode. Enter a URL to visit public pages on one website, collect titles, readable text, and links, and follow pages on that same website. It remembers pages it has already queued so it does not keep revisiting them.

The crawler checks `robots.txt`, identifies itself as `SimpleSiteCrawler/1.0`, waits between page requests, and stops at a page limit. It does not sign in, run page JavaScript, or bypass site restrictions. The web app accepts public HTTP or HTTPS sites and blocks local and private network addresses. Crawl only websites you own or have permission to access, and follow the site's terms and `robots.txt` rules.

## Requirements

- Node.js 20 or newer
- No third party packages are needed

## Run it

### Web app

Start the web interface locally:

```powershell
npm start
```

Open `http://localhost:3000`, enter a public website URL, and choose how many pages to explore. Results show each page's title, readable text, crawl status, and discovered links. The web app limits each crawl to 25 pages, waits at least one second between requests, checks `robots.txt`, and blocks local or private network addresses.

The results are returned in the browser and are not saved between crawls.

### Command line

From this folder, run:

```powershell
npm run crawl -- https://example.com
```

The start URL can also come from the `CRAWL_URL` environment variable. This is useful when running the crawler as a container or a Render Cron Job:

```powershell
$env:CRAWL_URL = "https://example.com"
npm run crawl
```

The crawler writes `crawl-results.json` in the current folder by default. You can choose a smaller page limit, change the wait between requests, set a timeout, or choose another output path:

```powershell
npm run crawl -- https://example.com --max-pages 25 --delay-ms 1500 --timeout-ms 12000 --output .\output\example.json
```

Use `npm run crawl -- --help` to see all options. `--delay-ms 0` disables the wait and is intended for local development or tests; use a respectful delay on real websites.

## Read the results

The JSON file has a summary (`startUrl`, `origin`, crawl time, page count, limits) and a `pages` array. Each page record includes:

- `url`: page URL without a fragment such as `#section`
- `title`: the page title, when available
- `text`: visible text extracted from the HTML
- `links`: discovered HTTP or HTTPS links, normalized to absolute URLs
- `status`: `ok`, `blocked_by_robots`, `http_error`, `non_html`, or `fetch_error`

HTTP failures also include an HTTP status and error description when available. Non HTML pages include their content type. A page blocked by `robots.txt` is recorded but not requested.

## Check the code

Run the tests with:

```powershell
npm test
```

The tests use sample HTML and mocked responses; they do not visit real websites.

## Run as a Docker container

Build the image and pass the start URL at runtime:

```sh
docker build -t beginner-friendly-site-crawler .
docker run --rm -p 3000:3000 beginner-friendly-site-crawler
```

Open `http://localhost:3000` to use the web app.

## Deploy on Render

Deploy this as a **Web Service** so people can open the app and enter a URL. Render needs this project in a connected Git repository. Set the runtime to Node, the build command to `npm install`, and the start command to `npm start`. The service listens on Render's `PORT` and exposes `/health` for health checks. The included `Dockerfile` can also be used as the service runtime.
