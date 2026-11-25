const form = document.querySelector("#crawl-form");
const urlInput = document.querySelector("#url-input");
const submitButton = document.querySelector("#submit-button");
const errorMessage = document.querySelector("#error-message");
const resultsSection = document.querySelector("#results-section");
const resultsTitle = document.querySelector("#results-title");
const summary = document.querySelector("#summary");
const pagesList = document.querySelector("#pages-list");

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function displayResults(result) {
  resultsTitle.textContent = new URL(result.startUrl).hostname + " explored.";
  summary.replaceChildren();
  pagesList.replaceChildren();

  const okCount = result.pages.filter((page) => page.status === "ok").length;
  const blockedCount = result.pages.filter((page) => page.status === "blocked_by_robots").length;
  const chips = [
    ["Pages found", result.pageCount],
    ["Readable pages", okCount],
    ["Blocked by robots.txt", blockedCount],
    ["Website", result.origin],
  ];
  for (const [label, value] of chips) {
    const chip = element("div", "summary-chip");
    chip.append(element("strong", "", String(value)), document.createTextNode(` ${label}`));
    summary.append(chip);
  }

  if (result.pages.length === 0) {
    pagesList.append(element("div", "empty-state", "No pages were available to show. The site may disallow crawling in robots.txt."));
  }

  result.pages.forEach((page, index) => {
    const card = element("details", "page-card");
    const heading = element("summary");
    const number = element("span", "page-number", String(index + 1).padStart(2, "0"));
    const titleBlock = element("span");
    titleBlock.append(
      element("span", "page-title", page.title || page.url),
      element("span", "page-url", page.url),
    );
    const status = element("span", `page-status${page.status === "ok" ? "" : " error"}`, page.status.replaceAll("_", " "));
    const chevron = element("span", "chevron", "⌄");
    chevron.setAttribute("aria-hidden", "true");
    heading.append(number, titleBlock, status, chevron);

    const details = element("div", "page-details");
    if (page.text) details.append(element("p", "", `${page.text}${page.textTruncated ? "… (text shortened for display)" : ""}`));
    if (page.error) details.append(element("p", "", page.error));
    if (page.httpStatus) details.append(element("p", "", `HTTP status: ${page.httpStatus}`));
    if (page.contentType) details.append(element("p", "", `Content type: ${page.contentType}`));
    if (page.links?.length) {
      details.append(element("h3", "", `Discovered links (${page.totalLinks ?? page.links.length})`));
      const list = element("ul");
      for (const href of page.links.slice(0, 20)) {
        const item = element("li");
        const link = element("a", "", href);
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        item.append(link);
        list.append(item);
      }
      if (page.links.length > 20) list.append(element("li", "", `${page.links.length - 20} more links`));
      details.append(list);
    }
    card.append(heading, details);
    pagesList.append(card);
  });

  resultsSection.hidden = false;
  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorMessage.hidden = true;
  submitButton.disabled = true;
  submitButton.querySelector("span:first-child").textContent = "Exploring…";

  try {
    const response = await fetch("/api/crawl", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: urlInput.value.trim(), maxPages: Number(document.querySelector("#max-pages").value) }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "The crawl could not be completed.");
    displayResults(payload);
  } catch (error) {
    errorMessage.textContent = error.message || "Something went wrong. Please try again.";
    errorMessage.hidden = false;
  } finally {
    submitButton.disabled = false;
    submitButton.querySelector("span:first-child").textContent = "Explore site";
  }
});

document.querySelector("#new-crawl").addEventListener("click", () => {
  resultsSection.hidden = true;
  urlInput.focus();
  window.scrollTo({ top: 0, behavior: "smooth" });
});
