// "Auto download link capture mode": catches downloads that web pages start
// and moves them into the queue instead.
//
// Some sites have no link you can right-click, but clicking a button starts a
// download. While capture mode is switched on (in the popup), each download a
// page starts is cancelled straight away, removed from Firefox's download list,
// and its link is added to the end of the queue. The queue then downloads it
// in its turn, like any other file.
//
// Left alone, so they download normally:
//   - the queue's own downloads (catching those would loop forever)
//   - downloads started by any other add-on
//   - blob: and data: links, which only exist inside the page and can't be
//     fetched again later (anything that isn't an http/https link, really)
//   - downloads that already finished before we could cancel them
//   - downloads that were already in Firefox's list when the add-on started or
//     when capture mode was switched on, even if they are still running.
//     Firefox re-announces those as "new" when its download list loads, so
//     without this check a download that was already running got cancelled.
//
// Every step writes a line starting with "[Capture]" to the add-on's console
// (about:debugging > this add-on > Inspect > Console), so you can see exactly
// what happened to each download.

import { DEFAULT_FOLDER } from "../shared/defaults.js";
import { settings } from "./settings.js";
import * as queue from "./queue-store.js";
import { processQueue, isQueueDownload, isActiveOrQueued } from "./download-runner.js";
import { showNotification } from "./badge.js";

// How long (ms) to wait for Firefox to confirm a cancel before checking for ourselves.
const CANCEL_TIMEOUT = 5000;

// Writes one line to the add-on's console, with the same prefix every time.
export function captureLog(...parts) {
  console.log("[Capture]", ...parts);
}

// The ids of downloads that were already in Firefox's list when we last looked
// (at start-up, and each time capture mode is switched on). These are never touched.
let existingIds = new Set();
// Finishes once that list has been read, so no download is judged before then.
let existingIdsReady = Promise.resolve();

// Reads Firefox's download list and remembers every download in it as "not new".
export function rememberExistingDownloads(reason) {
  existingIdsReady = browser.downloads
    .search({})
    .then((all) => {
      existingIds = new Set(all.map((d) => d.id));
      captureLog(
        `Remembered ${all.length} download(s) already in Firefox's list (${reason}); these will be left alone:`,
        all.map((d) => `${d.id} ${d.state} ${d.url}`)
      );
    })
    .catch((err) => {
      console.error("[Capture] Could not read Firefox's download list:", err, err && err.stack);
    });
  return existingIdsReady;
}

// Called by Firefox every time a download appears in its download list.
//
// The order of the steps matters in real Firefox:
//   1. cancel the download
//   2. add its link to the queue (and save the queue)
//   3. only then remove it from Firefox's download list
// Firefox calls us while it is still adding the download to its own list, so
// the link is safely in the queue before we touch that list, and we don't wait
// for the removal at all.
export async function handleDownloadCreated(download) {
  try {
    // Log everything Firefox told us, before any decision.
    captureLog("Firefox reported a download:", {
      id: download.id,
      url: download.url,
      finalUrl: download.finalUrl,
      filename: download.filename,
      startTime: download.startTime,
      state: download.state,
      incognito: download.incognito,
      byExtensionId: download.byExtensionId,
      captureModeOn: settings.autoCaptureDownloads,
    });

    await existingIdsReady;

    const reason = reasonToSkip(download);
    if (reason) {
      captureLog(`Leaving download ${download.id} alone: ${reason}`);
      return;
    }

    await captureDownload(download);
  } catch (err) {
    console.error(`[Capture] Something went wrong with download ${download && download.id}:`, err, err && err.stack);
  }
}

async function captureDownload(download) {
  // Copy what we need now. Once the download is cancelled and removed,
  // Firefox may no longer be able to tell us about it.
  const id = download.id;
  const url = download.url;
  const name = fileNameOnly(download.filename);
  const shownName = name || url;

  // 1. Stop the download. If Firefox won't (for example because it already
  // finished), leave it where it is so the file isn't downloaded twice.
  captureLog(`Cancelling download ${id} (${shownName})`);
  const cancelled = await cancelDownload(id);
  if (!cancelled) {
    captureLog(`Download ${id} was not stopped, so it is NOT added to the queue`);
    return;
  }

  // 2. Add the link to the queue. If it is already waiting, retrying or
  // downloading, there's nothing to add (the download is cancelled either way).
  if (isActiveOrQueued(url) || queue.isRetrying(url)) {
    captureLog(`${url} is already in the queue, not adding it again`);
    showNotification(`Already in the queue: ${shownName}`);
  } else if (queue.addCapturedDownload(url, name, DEFAULT_FOLDER, download.incognito === true)) {
    captureLog(
      `Added to the queue: ${url} (file name "${name}", private: ${download.incognito === true}).`,
      `Queue now has ${queue.getWaiting().length} waiting. Queue is ${settings.isPaused ? "paused" : "running"}.`
    );
    showNotification(
      settings.isPaused
        ? `Added to queue: ${shownName}\nThe queue is paused; resume it to download.`
        : `Added to queue: ${shownName}\nThe queue is running, so it starts downloading now.`
    );
    processQueue(); // does nothing if paused
  } else {
    captureLog(`Could not add ${url} to the queue: the link isn't a usable web address`);
    showNotification(`Couldn't queue this download, its link isn't usable: ${shownName}`);
  }

  // 3. Remove the cancelled entry so it doesn't clutter Firefox's download list.
  // We don't wait for this: if it fails or never answers, the queue is already fine.
  browser.downloads
    .erase({ id })
    .then((erased) => captureLog(`Removed download ${id} from Firefox's list (erased ids: ${JSON.stringify(erased)})`))
    .catch((err) => captureLog(`Could not remove download ${id} from Firefox's list:`, err));
}

// Cancels a download. Returns true only if Firefox now shows it as stopped,
// false if it couldn't be stopped (for example because it already finished).
// We don't just trust Firefox's answer: afterwards we look the download up
// and check it really stopped, so a file is never queued while it is still
// downloading (that would download it twice).
async function cancelDownload(downloadId) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve("timeout"), CANCEL_TIMEOUT);
  });

  try {
    const result = await Promise.race([browser.downloads.cancel(downloadId), timeout]);
    captureLog(
      result === "timeout"
        ? `Firefox didn't confirm cancelling download ${downloadId} within ${CANCEL_TIMEOUT / 1000} s, checking it`
        : `Firefox confirmed cancelling download ${downloadId}`
    );
  } catch (err) {
    captureLog(`Firefox refused to cancel download ${downloadId}:`, err);
    return false;
  } finally {
    clearTimeout(timer);
  }

  let item;
  try {
    [item] = await browser.downloads.search({ id: downloadId });
  } catch (err) {
    console.error(`[Capture] Could not check download ${downloadId} after cancelling:`, err, err && err.stack);
    return false;
  }

  const stopped = !item || item.state === "interrupted";
  captureLog(
    `After cancelling, download ${downloadId} is ${item ? item.state : "gone from the list"}` +
      (item && item.error ? ` (${item.error})` : "") +
      (stopped ? "" : ". It is still going!")
  );
  return stopped;
}

// Says why a download should be left alone, or returns "" if it should be captured.
function reasonToSkip(download) {
  if (!settings.autoCaptureDownloads) return "capture mode is off";

  if (existingIds.has(download.id)) {
    return "it was already in Firefox's list before capture mode started watching";
  }

  // Firefox fills this in when an add-on (including this one) started the download.
  if (download.byExtensionId) return `it was started by an add-on (${download.byExtensionId})`;

  // Also check the queue's own downloads by id and by link, just in case.
  if (isQueueDownload(download.id, download.url)) return "it is one of the queue's own downloads";

  if (!/^https?:/i.test(download.url || "")) {
    return "its link isn't an http/https link, so it can't be fetched again later";
  }

  if (download.state === "complete") return "it had already finished";

  return "";
}

// Firefox gives the full path the file would be saved to, e.g.
// "C:\Users\me\Downloads\report.pdf". We only want "report.pdf".
function fileNameOnly(path) {
  return (path || "").split(/[\\/]/).pop();
}
