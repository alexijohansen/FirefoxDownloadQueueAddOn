// Starts downloads from the queue, one batch at a time, and deals with the results.
//
// Firefox has no built-in "download these one after another" feature, so this
// file does it: it hands files to Firefox's download manager, watches for
// them to finish or fail, waits a little between files, and retries failures.

import { FAILURE_DELAY } from "../shared/defaults.js";
import { filenameFromUrl } from "../shared/url-utils.js";
import { settings } from "./settings.js";
import * as queue from "./queue-store.js";
import { updateBadge } from "./badge.js";

// How many downloads are running or about to start. This goes up as soon as we
// ask Firefox for a download, before Firefox has given it an id.
let runningCount = 0;

// Downloads Firefox has started for us: Firefox's download id -> the queue item.
const runningDownloads = new Map();

// Links we have asked Firefox to download but whose download id we don't know yet.
// Firefox can announce a new download before telling us its id, so the capture
// code (download-capture.js) checks this list too, to avoid catching our own downloads.
const startingUrls = new Set();

// Functions to call when a download finishes (used by folder tasks).
const finishedListeners = [];

// ---------------------------------------------------------------------------
// Starting downloads
// ---------------------------------------------------------------------------

// Starts as many queued files as the "max active downloads" setting allows.
// Does nothing while the queue is paused or while we are in a waiting period.
export function processQueue() {
  if (settings.isPaused) {
    updateBadge();
    return;
  }

  if (isInWaitingPeriod()) return;

  while (runningCount < settings.maxActiveDownloads && queue.getWaiting().length > 0) {
    startDownload(queue.takeNext());
  }

  updateBadge();
}

function startDownload(item) {
  const { url, folder } = item;
  const filename = `${folder}/${saveNameFor(url, item.filename)}`;
  runningCount++;
  startingUrls.add(url);

  browser.downloads
    .download({
      url,
      filename,
      // If a file with this name already exists, Firefox adds (1), (2), ... to the new one.
      conflictAction: "uniquify",
      // Files caught in a private window are downloaded in private mode too, so
      // the site sees the same login. (Needs "Run in Private Windows" allowed.)
      incognito: item.incognito === true,
    })
    .then((downloadId) => {
      console.log(`Started download ${downloadId} for ${url} into ${filename}`);
      runningDownloads.set(downloadId, item);
      startingUrls.delete(url);
    })
    .catch((err) => {
      // Firefox refused to even start this one (bad link, blocked, etc.).
      console.error("Download start failed:", err);
      runningCount--;
      startingUrls.delete(url);
      scheduleRetry(item);
      waitThenProcessQueue(FAILURE_DELAY);
    });
}

// The file name to save a link under. Uses `knownName` if we have one (the name
// a website gave a download we caught), otherwise the end of the link, and
// falls back to a made-up name with a timestamp if neither gives a name.
export function saveNameFor(url, knownName = "") {
  return knownName || filenameFromUrl(url) || `downloaded_file_${Date.now()}`;
}

// True if this download was started by the queue itself (so it must not be caught).
// Checks the id, the links still starting, and the links already downloading,
// because Firefox doesn't always tell us an add-on started a download.
export function isQueueDownload(downloadId, url) {
  if (runningDownloads.has(downloadId) || startingUrls.has(url)) return true;
  for (const item of runningDownloads.values()) {
    if (item.url === url) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Waiting between downloads
// ---------------------------------------------------------------------------

// We pause between downloads (and for longer after a failure) so the site
// doesn't see a flood of requests. If a long wait is already running, asking
// for a shorter one doesn't cut it short.
let waitTimer = null;
let waitEndsAt = 0;

function isInWaitingPeriod() {
  return waitTimer !== null;
}

function waitThenProcessQueue(delay = settings.downloadDelay) {
  const endsAt = Date.now() + delay;
  if (endsAt <= waitEndsAt) return; // a longer wait is already running

  clearTimeout(waitTimer);
  waitEndsAt = endsAt;
  waitTimer = setTimeout(() => {
    waitTimer = null;
    waitEndsAt = 0;
    processQueue();
  }, delay);
}

// ---------------------------------------------------------------------------
// Retrying failed downloads
// ---------------------------------------------------------------------------

// True while a retry timer is counting down. Only one runs at a time, and it
// handles one file from the retry list each time it fires.
let retryTimerRunning = false;

// Puts a failed file on the retry list, unless it has already failed too often.
function scheduleRetry(item) {
  const { url } = item;
  const failures = queue.getFailureCount(url);

  if (failures >= settings.maxRetries) {
    // TODO (known bug): if this file belongs to a folder download, that folder
    // task now waits forever, because nothing tells it this file is done.
    console.error(`Giving up on ${url} after ${settings.maxRetries} retries`);
    return;
  }

  queue.setFailureCount(url, failures + 1);
  console.log(`Retry scheduled for ${url} in ${settings.retryDelay / 1000} seconds (attempt ${failures + 1})`);

  // Don't add it twice, and don't add it if it's already downloading or queued.
  if (!queue.isRetrying(url) && !isActiveOrQueued(url)) {
    queue.addToRetryList(item);
  }

  startRetryTimer();
}

function startRetryTimer() {
  if (retryTimerRunning) return;
  retryTimerRunning = true;
  setTimeout(retryNextFile, settings.retryDelay);
}

// Moves the next file from the retry list back to the front of the queue.
function retryNextFile() {
  retryTimerRunning = false;
  if (queue.getRetrying().length === 0) return;

  const item = queue.takeNextRetry();
  console.log(`Retrying ${item.url}`);

  // Check again: the same link may have been queued again in the meantime.
  if (!isActiveOrQueued(item.url)) {
    queue.putAtFront(item);
  } else {
    console.log(`Skipping retry (already active/queued): ${item.url}`);
  }

  processQueue();

  if (queue.getRetrying().length > 0) {
    startRetryTimer();
  }
}

// True if the link is downloading right now or waiting in the queue.
// The capture code (download-capture.js) uses this too, to spot real duplicates.
export function isActiveOrQueued(url) {
  for (const download of runningDownloads.values()) {
    if (download.url === url) return true;
  }
  return queue.isWaiting(url);
}

// ---------------------------------------------------------------------------
// Reacting to Firefox's download events
// ---------------------------------------------------------------------------

// Called by Firefox whenever one of its downloads changes.
// We only care about our own downloads finishing or failing.
export function handleDownloadChanged(change) {
  if (!change.state) return;

  const download = runningDownloads.get(change.id);
  if (!download) return; // not one of ours

  if (change.state.current === "complete") {
    handleFinished(change.id, download);
  }
  if (change.state.current === "interrupted") {
    handleFailed(change.id, download);
  }
}

function handleFinished(downloadId, { url, folder }) {
  console.log(`Completed: ${url}`);

  runningCount--;
  runningDownloads.delete(downloadId);
  queue.resetFailureCount(url);
  queue.removeFromRetryList(url);

  finishedListeners.forEach((listener) => listener(folder));

  waitThenProcessQueue();
}

function handleFailed(downloadId, item) {
  console.error("Download interrupted:", item.url);

  runningCount--;
  runningDownloads.delete(downloadId);
  scheduleRetry(item);
  updateBadge();

  waitThenProcessQueue(FAILURE_DELAY);
}

// Registers a function to call with the file's folder whenever a download finishes.
export function onDownloadFinished(listener) {
  finishedListeners.push(listener);
}

// How many downloads are running or starting, for the options page.
export function getRunningCount() {
  return runningCount;
}
