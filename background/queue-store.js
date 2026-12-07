// The download queue and everything that is saved with it.
//
// This is the only file that changes the queue. Everything else asks it to,
// through the functions below. That way the list of known links, the saved
// copy in storage and the toolbar badge can't fall out of step with the queue.
//
// A queue item always looks like this: { url: "https://...", folder: "download_queue/..." }
// Items caught by "Auto download link capture mode" may also carry a `filename`:
// the name the website gave the file, used instead of guessing one from the link.
// They may also carry `incognito: true` if they were caught in a private window,
// so the queue downloads them in a private window too, with that window's login.

import { DEFAULT_FOLDER } from "../shared/defaults.js";
import { isValidUrl } from "../shared/url-utils.js";

// Files waiting for their turn to download, first in line at the front.
let waiting = [];

// Files that failed and are waiting for their retry timer.
let retrying = [];

// Every link we have accepted, so the same link isn't queued twice.
// TODO (known bug): links are never removed from here when they finish
// downloading, so a finished file can't be queued again until the queue is cleared.
let knownUrls = new Set();

// How many times each link has failed so far.
const failureCounts = new Map();

// Functions to call whenever the queue changes (used to refresh the badge).
const changeListeners = [];

// ---------------------------------------------------------------------------
// Reading the queue
// ---------------------------------------------------------------------------

export function getWaiting() {
  return waiting;
}

export function getRetrying() {
  return retrying;
}

// Files still to download, counting the ones waiting to be retried.
export function countPending() {
  return waiting.length + retrying.length;
}

export function isWaiting(url) {
  return waiting.some((item) => item.url === url);
}

export function isRetrying(url) {
  return retrying.some((item) => item.url === url);
}

// ---------------------------------------------------------------------------
// Adding to the queue
// ---------------------------------------------------------------------------

// Adds links to the end of the queue, saving them into `folder`.
// Blank lines are ignored. Broken links and links we already know are skipped.
// Returns the links that were added and how many were skipped.
export function addToQueue(links, folder = DEFAULT_FOLDER) {
  const added = [];
  let skippedCount = 0;

  for (const rawLink of links) {
    const link = (rawLink || "").trim();
    if (!link) continue;

    if (!isValidUrl(link) || knownUrls.has(link)) {
      skippedCount++;
      continue;
    }

    knownUrls.add(link);
    waiting.push({ url: link, folder: folder || DEFAULT_FOLDER });
    added.push(link);
  }

  if (added.length > 0) queueChanged();
  return { added, skippedCount };
}

// Adds one download that a web page started and that we caught (see download-capture.js).
// `filename` is the name the site chose for the file; it may be empty.
// Returns true if it was added, false if the link is broken.
//
// Unlike addToQueue, this does NOT skip links in `knownUrls`. That list never
// forgets finished files (see the TODO above), so clicking the same download
// button a second time would otherwise be silently thrown away, even though the
// download had already been cancelled. The capture code checks for real
// duplicates (still waiting, retrying or downloading) before calling this.
//
// The queue is saved straight away rather than 50 ms later, so the options
// page sees the new item at once and it survives a restart.
// `incognito` is true if the download was started in a private window.
export function addCapturedDownload(url, filename, folder = DEFAULT_FOLDER, incognito = false) {
  if (!isValidUrl(url)) return false;

  knownUrls.add(url);
  const item = { url, folder };
  if (filename) item.filename = filename;
  if (incognito) item.incognito = true;
  waiting.push(item);

  queueChanged({ saveNow: true });
  return true;
}

// Puts an item back at the very front of the queue (used for retries).
export function putAtFront(item) {
  waiting.unshift(item);
  queueChanged();
}

// Moves an item onto the retry list.
export function addToRetryList(item) {
  retrying.push(item);
  queueChanged();
}

// ---------------------------------------------------------------------------
// Taking from the queue
// ---------------------------------------------------------------------------

// Takes the next file off the front of the queue so it can start downloading.
// TODO (known bug): once taken, the file is no longer in the saved queue, so if
// the browser closes mid-download that file is forgotten.
export function takeNext() {
  const item = waiting.shift();
  queueChanged();
  return item;
}

// Takes the next file off the retry list.
export function takeNextRetry() {
  const item = retrying.shift();
  queueChanged();
  return item;
}

// ---------------------------------------------------------------------------
// Removing from the queue
// ---------------------------------------------------------------------------

// Drops a link from the retry list, for example because it finally downloaded.
export function removeFromRetryList(url) {
  retrying = retrying.filter((item) => item.url !== url);
  queueChanged();
}

// Removes the item at a position in the waiting queue.
// Returns the removed item, or null if the position doesn't exist.
export function removeAt(index) {
  if (index < 0 || index >= waiting.length) return null;

  const [removed] = waiting.splice(index, 1);
  forgetUrl(removed.url);
  queueChanged({ saveNow: true });
  return removed;
}

// Removes every item, in both the queue and the retry list, that `shouldRemove` says yes to.
// Returns the removed items.
export function removeWhere(shouldRemove) {
  const removed = [];

  const keep = (item) => {
    if (shouldRemove(item)) {
      removed.push(item);
      forgetUrl(item.url);
      return false;
    }
    return true;
  };

  waiting = waiting.filter(keep);
  retrying = retrying.filter(keep);

  queueChanged({ saveNow: true });
  return removed;
}

// Empties the whole queue.
export function clearQueue() {
  waiting = [];
  retrying = [];
  failureCounts.clear();
  knownUrls.clear();
  console.log("Download queue cleared.");
  queueChanged({ saveNow: true });
}

// Forgets everything about a link, so it can be queued again later.
function forgetUrl(url) {
  knownUrls.delete(url);
  failureCounts.delete(url);
}

// ---------------------------------------------------------------------------
// Failure counts
// ---------------------------------------------------------------------------

export function getFailureCount(url) {
  return failureCounts.get(url) || 0;
}

export function setFailureCount(url, count) {
  failureCounts.set(url, count);
}

export function resetFailureCount(url) {
  failureCounts.delete(url);
}

// ---------------------------------------------------------------------------
// Change notifications
// ---------------------------------------------------------------------------

// Registers a function to call every time the queue changes.
export function onQueueChanged(listener) {
  changeListeners.push(listener);
}

function queueChanged({ saveNow = false } = {}) {
  changeListeners.forEach((listener) => listener());
  saveQueue({ saveNow });
}

// ---------------------------------------------------------------------------
// Saving and restoring (so the queue survives a crash or restart)
// ---------------------------------------------------------------------------

let saveTimer = null;

// Writes the queue to storage. Normally waits 50 ms so that many quick
// changes in a row turn into one write. `saveNow` skips the wait.
export function saveQueue({ saveNow = false } = {}) {
  clearTimeout(saveTimer);
  saveTimer = null;

  if (saveNow) {
    return writeToStorage();
  }

  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeToStorage().catch((err) => {
      console.error("Failed to save queue state:", err);
    });
  }, 50);
}

function writeToStorage() {
  return browser.storage.local.set({
    savedDownloadQueue: waiting,
    savedRetryQueue: retrying,
    savedQueuedUrls: Array.from(knownUrls),
  });
}

// Puts back the queue that was saved last time the browser ran.
// Older versions of the add-on saved plain links instead of { url, folder }
// items, so those are converted here, once.
export function restoreQueue(stored) {
  if (Array.isArray(stored.savedDownloadQueue)) {
    waiting = stored.savedDownloadQueue.map(toQueueItem);
  }
  if (Array.isArray(stored.savedRetryQueue)) {
    retrying = stored.savedRetryQueue.map(toQueueItem);
  }

  if (Array.isArray(stored.savedQueuedUrls)) {
    knownUrls = new Set(stored.savedQueuedUrls);
  } else {
    // Very old saves didn't store the known links, so rebuild them from the queue.
    knownUrls = new Set([...waiting, ...retrying].map((item) => item.url));
  }
}

function toQueueItem(saved) {
  if (typeof saved === "string") {
    return { url: saved, folder: DEFAULT_FOLDER };
  }
  const item = { url: saved.url, folder: saved.folder || DEFAULT_FOLDER };
  if (saved.filename) item.filename = saved.filename;
  if (saved.incognito) item.incognito = true;
  return item;
}
