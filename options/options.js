// The settings page: change the settings, see and edit the queue, add links
// by hand, and remove files that are already downloaded.
//
// This page doesn't change the queue itself. It sends requests to the
// background (see background/messages.js) and then redraws the list.

import { DEFAULT_SETTINGS, DEFAULT_FOLDER } from "../shared/defaults.js";
import { filenameFromUrl } from "../shared/url-utils.js";

// Shortcut for finding an element on this page by its id.
const byId = (id) => document.getElementById(id);

// The settings shown as number boxes. Each box's id matches the setting's name.
const NUMBER_SETTINGS = ["maxActiveDownloads", "downloadDelay", "retryDelay", "maxRetries"];

// Module scripts run after the page's HTML has loaded, so we can start right away.
setUpSettingsForm();
setUpQueueButtons();
setUpFolderCheck();
setUpFilterBanner();
setUpAddLinksPanel();
openPanelFromAddress();
loadSettings();
refreshQueue();

// Redraw the queue when it changes or the queue is paused or resumed elsewhere (e.g. in the popup).
browser.storage.local.onChanged.addListener((changes) => {
  if (changes.isPaused !== undefined || changes.savedDownloadQueue !== undefined) {
    refreshQueue();
  }
});

// ---------------------------------------------------------------------------
// Setting up the buttons
// ---------------------------------------------------------------------------

function setUpSettingsForm() {
  byId("options-form").addEventListener("submit", saveSettings);
}

function setUpQueueButtons() {
  byId("refresh-queue").addEventListener("click", refreshQueue);
  byId("toggle-pause").addEventListener("click", togglePause);

  byId("clear-queue").addEventListener("click", () => {
    if (confirm("Are you sure you want to completely clear the download queue?")) {
      browser.runtime.sendMessage({ type: "clear-queue" }).then(refreshQueue);
    }
  });

  // One click handler for all the remove (x) buttons in the list, including
  // ones added later. Each button remembers its position in `data-index`.
  byId("queue-list").addEventListener("click", (event) => {
    const removeButton = event.target.closest(".btn-remove-item");
    if (!removeButton) return;

    const index = parseInt(removeButton.dataset.index, 10);
    if (!isNaN(index)) {
      browser.runtime.sendMessage({ type: "remove-queue-item", index }).then(refreshQueue);
    }
  });
}

function setUpFolderCheck() {
  // The real folder picker is a hidden file input. The visible button clicks it.
  byId("btn-filter-folder").addEventListener("click", () => byId("folder-input").click());
  byId("folder-input").addEventListener("change", checkPickedFolder);
  byId("btn-filter-history").addEventListener("click", checkDownloadHistory);
}

function setUpFilterBanner() {
  byId("close-banner-btn").addEventListener("click", () => {
    byId("filter-banner").hidden = true;
  });

  byId("toggle-removed-btn").addEventListener("click", () => {
    const list = byId("removed-list-container");
    list.hidden = !list.hidden;
    byId("toggle-removed-btn").textContent = list.hidden ? "Show Details" : "Hide Details";
  });
}

function setUpAddLinksPanel() {
  byId("manual-folder").value = DEFAULT_FOLDER;
  byId("manual-folder").placeholder = DEFAULT_FOLDER;

  byId("btn-toggle-add-links").addEventListener("click", () => {
    const panel = byId("add-links-panel");
    if (panel.hidden) {
      showAddLinksPanel();
    } else {
      panel.hidden = true;
    }
  });

  const hidePanel = () => {
    byId("add-links-panel").hidden = true;
  };
  byId("close-add-links").addEventListener("click", hidePanel);
  byId("btn-cancel-links").addEventListener("click", hidePanel);
  byId("btn-submit-links").addEventListener("click", submitLinks);
}

function showAddLinksPanel() {
  byId("add-links-panel").hidden = false;
  byId("manual-urls").focus();
}

// The popup opens this page with "#filter-folder" or "#add-links" at the end of
// the address, meaning "open this straight away".
function openPanelFromAddress() {
  const hash = window.location.hash;
  if (hash !== "#filter-folder" && hash !== "#add-links") return;

  // Remove the "#..." so a page reload doesn't open it again.
  history.replaceState(null, "", window.location.pathname);

  // Wait a moment so the new tab has focus before opening anything.
  if (hash === "#filter-folder") {
    setTimeout(() => byId("folder-input").click(), 150);
  } else {
    setTimeout(showAddLinksPanel, 100);
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

// Fills in the form with the saved settings (or the defaults if never saved).
function loadSettings() {
  browser.storage.local.get(DEFAULT_SETTINGS).then((saved) => {
    for (const name of NUMBER_SETTINGS) {
      byId(name).value = saved[name];
    }
    byId("scrapeExtensions").value = saved.scrapeExtensions.join(", ");
  });
}

// Saves the form. The background notices the change and uses the new values straight away.
function saveSettings(event) {
  event.preventDefault(); // stop the browser reloading the page

  const newSettings = {};
  for (const name of NUMBER_SETTINGS) {
    newSettings[name] = parseInt(byId(name).value, 10);
  }

  // "mp4, .mkv" becomes [".mp4", ".mkv"]: split on commas, trim, add missing dots.
  newSettings.scrapeExtensions = byId("scrapeExtensions")
    .value.split(",")
    .map((ext) => ext.trim())
    .filter((ext) => ext.length > 0)
    .map((ext) => (ext.startsWith(".") ? ext : `.${ext}`));

  browser.storage.local.set(newSettings).then(() => {
    showStatus(byId("status"), "Options saved.", { hideAfter: 2000 });
  });
}

// Pause and resume work by flipping `isPaused` in storage; the background reacts to it.
function togglePause() {
  browser.storage.local.get({ isPaused: true }).then((saved) => {
    browser.storage.local.set({ isPaused: !saved.isPaused });
  });
}

// ---------------------------------------------------------------------------
// The queue list
// ---------------------------------------------------------------------------

// Asks the background for the queue and redraws the list, the count and the pause button.
function refreshQueue() {
  browser.runtime
    .sendMessage({ type: "get-queue" })
    .then((response) => {
      const items = (response && response.queue) || [];
      const isPaused = response && response.isPaused !== undefined ? response.isPaused : true;

      showQueueCount(items.length, isPaused);
      showPauseButton(isPaused);
      showQueueItems(items);
    })
    .catch((error) => {
      console.error("Error fetching queue:", error);
      const errorRow = document.createElement("li");
      errorRow.className = "empty-state error";
      errorRow.textContent = "Error loading queue. Is the extension running?";
      byId("queue-list").replaceChildren(errorRow);
    });
}

function showQueueCount(count, isPaused) {
  const badge = byId("queue-badge-count");
  badge.textContent = `${count} queued`;
  badge.classList.toggle("paused", isPaused);
}

function showPauseButton(isPaused) {
  const button = byId("toggle-pause");
  button.textContent = isPaused ? "Resume Queue" : "Pause Queue";
  button.className = isPaused ? "btn primary" : "btn secondary";
}

function showQueueItems(items) {
  const list = byId("queue-list");

  if (items.length === 0) {
    list.replaceChildren(copyTemplate("queue-empty-template"));
    return;
  }

  list.replaceChildren(...items.map(makeQueueRow));
}

// Builds one row of the queue list from the template in options.html.
// Text is set with textContent, so a strange link can never inject HTML.
function makeQueueRow(item, index) {
  const row = copyTemplate("queue-item-template");
  const filename = filenameFromUrl(item.url) || item.url;

  row.querySelector(".queue-index").textContent = `#${index + 1}`;

  const filenameEl = row.querySelector(".queue-filename");
  filenameEl.textContent = filename;
  filenameEl.title = filename;

  row.querySelector(".queue-folder-badge").textContent = `📁 ${item.folder}`;

  const urlEl = row.querySelector(".queue-url");
  urlEl.textContent = item.url;
  urlEl.title = item.url;

  row.querySelector(".btn-remove-item").dataset.index = index;
  return row;
}

// Returns a fresh copy of the first element inside a <template>.
function copyTemplate(id) {
  return byId(id).content.firstElementChild.cloneNode(true);
}

// ---------------------------------------------------------------------------
// Removing files that are already downloaded
// ---------------------------------------------------------------------------

// Runs after the user picks a folder. Only file names, paths and sizes are
// sent to the background; the files themselves are never read.
async function checkPickedFolder(event) {
  const input = event.target;
  const files = Array.from(input.files || []);
  if (files.length === 0) return;

  const fileInfo = files.map((file) => ({
    name: file.name,
    relativePath: file.webkitRelativePath,
    size: file.size,
  }));
  const folderName = (files[0].webkitRelativePath || "").split("/")[0] || "selected folder";

  try {
    const response = await withBusyButton(byId("btn-filter-folder"), "Scanning files...", () =>
      browser.runtime.sendMessage({ type: "filter-queue-by-files", files: fileInfo })
    );

    if (!response || !response.success) {
      showFilterMessage("Error Filtering Folder", "Could not process folder files.");
      return;
    }
    showFilterResult(`Folder Scan: "${folderName}"`, response);
    refreshQueue();
  } catch (err) {
    console.error("Filter error:", err);
    showFilterMessage("Error", `An error occurred: ${err.message}`);
  } finally {
    input.value = ""; // so picking the same folder again still counts as a change
  }
}

async function checkDownloadHistory() {
  try {
    const response = await withBusyButton(byId("btn-filter-history"), "Checking...", () =>
      browser.runtime.sendMessage({ type: "filter-queue-by-history" })
    );

    if (!response || !response.success) {
      showFilterMessage("History Check", "Could not check download history.");
      return;
    }
    showFilterResult("Firefox Download History Check", response);
    refreshQueue();
  } catch (err) {
    console.error("History filter error:", err);
    showFilterMessage("Error", `An error occurred: ${err.message}`);
  }
}

// Greys out a button and shows `busyText` on it while `task` runs,
// then puts the button back the way it was.
async function withBusyButton(button, busyText, task) {
  const originalContent = button.innerHTML;
  button.disabled = true;
  button.textContent = busyText;
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.innerHTML = originalContent;
  }
}

// Shows the result banner with a plain message (used for errors).
function showFilterMessage(title, text) {
  byId("filter-banner").hidden = false;
  byId("filter-banner-title").textContent = title;
  byId("filter-banner-desc").textContent = text;
  byId("toggle-removed-btn").hidden = true;
  byId("removed-list-container").hidden = true;
}

// Shows the result banner with what was scanned and removed, plus a
// "Show Removed Files" button that lists the removed files.
function showFilterResult(title, result) {
  const { totalScanned, skippedIncomplete, removedCount, remainingCount } = result;
  const removedItems = result.removedItems || [];

  let summary =
    `Scanned ${totalScanned} file(s) in folder. ` +
    `Removed ${removedCount} already-downloaded file(s) from the queue. ` +
    `${remainingCount} file(s) remain to download.`;
  if (skippedIncomplete > 0) {
    summary += ` (Skipped ${skippedIncomplete} incomplete or empty file(s) so they can complete).`;
  }
  showFilterMessage(title, summary);

  if (removedItems.length === 0) return;

  const rows = removedItems.map((item) => {
    const row = document.createElement("li");
    row.textContent = item.filename || item.url;
    row.title = item.url;
    return row;
  });
  byId("removed-list").replaceChildren(...rows);

  const toggleButton = byId("toggle-removed-btn");
  toggleButton.hidden = false;
  toggleButton.textContent = `Show Removed Files (${removedItems.length})`;
}

// ---------------------------------------------------------------------------
// Adding links by hand
// ---------------------------------------------------------------------------

function submitLinks() {
  const statusEl = byId("add-links-status");
  const folder = byId("manual-folder").value.trim() || DEFAULT_FOLDER;

  // One link per line (spaces work too). Anything that isn't a web link is ignored.
  const links = byId("manual-urls")
    .value.split(/[\r\n\s]+/)
    .map((text) => text.trim())
    .filter((text) => /^(https?|ftp):\/\//.test(text));

  if (links.length === 0) {
    showStatus(statusEl, "Please enter at least one valid HTTP/HTTPS URL.", { isError: true });
    return;
  }

  if (byId("add-paused-check").checked) {
    browser.storage.local.set({ isPaused: true });
  }

  browser.runtime
    .sendMessage({ type: "add-links", links, folder })
    .then((response) => {
      if (!response) return;

      showStatus(
        statusEl,
        `Added ${response.addedCount} links to queue (${response.skippedCount} skipped/duplicate).`,
        { hideAfter: 2000 }
      );
      byId("manual-urls").value = "";
      refreshQueue();

      // Close the panel together with the message.
      setTimeout(() => {
        byId("add-links-panel").hidden = true;
      }, 2000);
    })
    .catch(() => {
      showStatus(statusEl, "Error adding links.", { isError: true });
    });
}

// Shows a short message next to a button, in red for errors.
// With `hideAfter`, the message fades out after that many milliseconds.
function showStatus(element, text, { isError = false, hideAfter = 0 } = {}) {
  element.textContent = text;
  element.classList.toggle("error", isError);
  element.classList.add("visible");

  if (hideAfter > 0) {
    setTimeout(() => element.classList.remove("visible"), hideAfter);
  }
}
