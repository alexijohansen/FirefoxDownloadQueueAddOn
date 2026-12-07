// The right-click menu entries and the keyboard shortcut.

import { sanitizeFolderName } from "../shared/url-utils.js";
import { settings } from "./settings.js";
import { addLinksToQueue } from "./queue-actions.js";
import { saveNameFor } from "./download-runner.js";
import { queueFolderDownload, folderNameFromUrl } from "./folder-tasks.js";
import { showNotification } from "./badge.js";

// Each menu entry: where it shows up, its label, and what happens when clicked.
const MENU_ITEMS = {
  "queue-download": {
    contexts: ["link"],
    title: "Add Link to Download Queue",
    onClick: (info) => queueOneLink(info.linkUrl),
  },
  "scrape-video-links": {
    contexts: ["page"],
    title: "Queue All Video Links",
    onClick: (info, tab) => askPageForLinks(tab.id, false),
  },
  "scrape-video-links-usa": {
    contexts: ["page"],
    title: "Queue All Video Links (USA only)",
    onClick: (info, tab) => askPageForLinks(tab.id, true),
  },
  "queue-folder-download": {
    contexts: ["link"],
    title: "Queue Folder Download",
    onClick: (info, tab) => queueFolderLink(info.linkUrl, tab.id),
  },
};

// Adds the menu entries to Firefox's right-click menu.
export function createContextMenus() {
  for (const [id, item] of Object.entries(MENU_ITEMS)) {
    browser.contextMenus.create({ id, title: item.title, contexts: item.contexts });
  }
}

// Called by Firefox when one of our menu entries is clicked.
export function handleMenuClick(info, tab) {
  const item = MENU_ITEMS[info.menuItemId];
  if (item) item.onClick(info, tab);
}

// Called by Firefox when a keyboard shortcut from manifest.json is pressed.
// Ctrl+Shift+Y grabs all file links on the current tab.
export function handleKeyboardShortcut(command) {
  if (command !== "queue-video-links") return;

  browser.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
    if (tabs[0]) askPageForLinks(tabs[0].id, false);
  });
}

// ---------------------------------------------------------------------------

// "Add Link to Download Queue": queue one link and tell the user how it went.
function queueOneLink(url) {
  const result = addLinksToQueue([url]);
  const filename = saveNameFor(url);

  if (result.addedCount > 0) {
    console.log(`Queued download: ${url}`);
    const pausedNote = settings.isPaused ? ", queue is paused" : "";
    showNotification(`Added "${filename}" (${result.queueLength} in queue${pausedNote}).`);
  } else {
    console.log(`Skipped duplicate or invalid link: ${url}`);
    showNotification(`"${filename}" was not added: it is already queued or not a valid link.`);
  }
}

// Asks the page's content script to collect its file links. It answers with
// a separate "page-links" message, handled in messages.js.
function askPageForLinks(tabId, usaOnly) {
  browser.tabs.sendMessage(tabId, {
    type: "scrape-links",
    usaOnly,
    extensions: settings.scrapeExtensions,
  });
}

// "Queue Folder Download": names the folder after the link's text if the page
// can tell us what it was, otherwise after the end of the link.
function queueFolderLink(url, tabId) {
  let folderName = folderNameFromUrl(url);

  browser.tabs
    .sendMessage(tabId, { type: "get-link-text", url })
    .then((response) => {
      if (response && response.text) {
        folderName = sanitizeFolderName(response.text);
      }
    })
    .catch(() => {
      console.log("Could not get link text, using URL component instead.");
    })
    .finally(() => {
      queueFolderDownload(url, folderName);
    });
}
