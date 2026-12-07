// Runs inside every web page you open. It does two small jobs for the background:
//  1. Collects the file links on the page when you choose "Queue All Video Links"
//     or press Ctrl+Shift+Y.
//  2. Remembers the text of the last link you right-clicked, so a folder
//     download can be named after it.

// ---------------------------------------------------------------------------
// 1. Collecting file links
// ---------------------------------------------------------------------------

// Returns every web link on the page whose file name ends in one of `extensions`,
// with duplicates removed.
function findFileLinks(extensions) {
  const links = Array.from(document.querySelectorAll("a[href]"))
    .map((a) => a.href)
    .filter((href) => href.startsWith("http") && endsWithExtension(href, extensions));

  return [...new Set(links)];
}

function endsWithExtension(href, extensions) {
  try {
    const path = decodeURIComponent(new URL(href).pathname).toLowerCase();
    return extensions.some((ext) => path.endsWith(ext));
  } catch (e) {
    return false; // the link can't be read, so skip it
  }
}

// ---------------------------------------------------------------------------
// 2. Remembering the last right-clicked link
// ---------------------------------------------------------------------------

let lastRightClicked = { url: null, text: null };

document.addEventListener(
  "contextmenu",
  (event) => {
    const link = event.target.closest("a");
    if (link) {
      lastRightClicked = { url: link.href, text: link.innerText.trim() };
    }
  },
  true
);

// ---------------------------------------------------------------------------
// Requests from the background
// ---------------------------------------------------------------------------

browser.runtime.onMessage.addListener((message) => {
  if (message.type === "scrape-links") {
    browser.runtime.sendMessage({
      type: "page-links",
      links: findFileLinks(message.extensions),
      usaOnly: message.usaOnly,
    });
    return undefined;
  }

  if (message.type === "get-link-text") {
    const text = lastRightClicked.url === message.url ? lastRightClicked.text : null;
    return Promise.resolve({ text });
  }

  return undefined;
});
