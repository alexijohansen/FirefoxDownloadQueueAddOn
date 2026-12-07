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
//   - downloads that were already in Firefox's list before capture mode was
//     switched on (or before the add-on started), even if they are still running

import { DEFAULT_FOLDER } from "../shared/defaults.js";
import { settings } from "./settings.js";
import * as queue from "./queue-store.js";
import { processQueue, isQueueDownload, isActiveOrQueued } from "./download-runner.js";
import { showNotification } from "./badge.js";

// How long (ms) to wait for Firefox to confirm a cancel before checking for ourselves.
const CANCEL_TIMEOUT = 5000;

// How old (ms) a download may be and still count as one the user just started.
// Firefox reports a clicked download within a moment, so this is kept short:
// anything older is a download that was already running, and is left alone.
const MAX_NEW_DOWNLOAD_AGE = 10000;

// Called by Firefox every time a new download appears in its download list.
//
// The order of the steps matters in real Firefox:
//   1. cancel the download
//   2. add its link to the queue (and save the queue)
//   3. only then remove it from Firefox's download list
// Firefox calls us while it is still adding the download to its own list.
// Removing it from that list at this moment may be slow or never report back.
// The add-on used to wait for that before adding the link, so if it hung the
// link was never added. Now the link is safely in the queue (and saved)
// before we touch the list, and we don't wait for the removal at all.
export async function handleDownloadCreated(download) {
  if (!shouldCapture(download)) return;

  // Copy what we need now. Once the download is cancelled and removed,
  // Firefox may no longer be able to tell us about it.
  const url = download.url;
  const name = fileNameOnly(download.filename);
  const shownName = name || url;
  console.log(`Capture mode: caught download ${download.id} for ${url}`);

  // Before touching anything, ask Firefox again which download has this id,
  // and make sure it is the same new download it just told us about (same
  // link, same start time, still downloading). If anything doesn't match,
  // leave it alone: cancelling the wrong download is worse than missing one.
  if (!(await isStillTheSameDownload(download))) return;

  // 1. Stop the download. If Firefox won't (for example because it already
  // finished), leave it where it is so the file isn't downloaded twice.
  console.log(`Capture mode: cancelling download ${download.id} (${download.filename})`);
  const cancelled = await cancelDownload(download.id);
  if (!cancelled) return;

  // 2. Add the link to the queue. If it is already waiting, retrying or
  // downloading, there's nothing to add (the download is cancelled either way).
  if (isActiveOrQueued(url) || queue.isRetrying(url)) {
    console.log(`Capture mode: ${url} is already in the queue`);
    showNotification(`Already in the queue: ${shownName}`);
  } else if (queue.addCapturedDownload(url, name, DEFAULT_FOLDER, download.incognito === true)) {
    console.log(`Capture mode: added ${url} to the queue`);
    showNotification(
      settings.isPaused
        ? `Added to queue: ${shownName}\nThe queue is paused; resume it to download.`
        : `Added to queue: ${shownName}\nThe queue is running, so it starts downloading now.`
    );
    processQueue(); // does nothing if paused
  } else {
    console.log(`Capture mode: Firefox gave a link we can't use: ${url}`);
    showNotification(`Couldn't queue this download, its link isn't usable: ${shownName}`);
  }

  // 3. Remove the cancelled entry so it doesn't clutter Firefox's download list.
  // We don't wait for this: if it fails or never answers, the queue is already fine.
  browser.downloads
    .erase({ id: download.id })
    .catch((err) => console.log(`Could not remove download ${download.id} from the list:`, err));
}

// Looks the download up again by its id and checks it is the one we were told about.
async function isStillTheSameDownload(download) {
  let current;
  try {
    [current] = await browser.downloads.search({ id: download.id });
  } catch (err) {
    console.log(`Capture mode: could not look up download ${download.id}, leaving it alone:`, err);
    return false;
  }

  const same =
    current &&
    current.url === download.url &&
    current.startTime === download.startTime &&
    current.state === "in_progress";

  if (!same) {
    console.log(
      `Capture mode: download ${download.id} isn't the one Firefox reported, leaving it alone.`,
      "Reported:", download,
      "Found:", current
    );
  }
  return same;
}

// Cancels a download. Returns true only if Firefox now shows it as stopped,
// false if it couldn't be stopped (for example because it already finished).
//
// We don't just trust Firefox's answer: afterwards we look the download up
// and check it really stopped. If it is still downloading, it is NOT queued,
// so the file isn't downloaded twice. We also note which other downloads were
// running before, and warn in the console if one of them stopped instead.
async function cancelDownload(downloadId) {
  const othersBefore = await runningDownloadsExcept(downloadId);

  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve("timeout"), CANCEL_TIMEOUT);
  });

  try {
    const result = await Promise.race([browser.downloads.cancel(downloadId), timeout]);
    if (result === "timeout") {
      console.log(`Capture mode: Firefox took too long to confirm cancelling download ${downloadId}, checking it`);
    }
  } catch (err) {
    console.log(`Capture mode: could not cancel download ${downloadId}, leaving it alone:`, err);
    return false;
  } finally {
    clearTimeout(timer);
  }

  let item;
  try {
    [item] = await browser.downloads.search({ id: downloadId });
  } catch (err) {
    console.log(`Capture mode: could not check download ${downloadId} after cancelling:`, err);
    return false;
  }

  // Warn if a download that was running before has stopped instead.
  const othersAfter = await runningDownloadsExcept(downloadId);
  const stoppedOthers = othersBefore.filter((other) => !othersAfter.some((d) => d.id === other.id));
  if (stoppedOthers.length > 0) {
    console.warn("Capture mode: these other downloads stopped while cancelling, please report this:", stoppedOthers);
  }

  const stopped = !item || item.state === "interrupted";
  if (!stopped) {
    console.warn(
      `Capture mode: Firefox said download ${downloadId} was cancelled, but it is still ${item.state}. Not queuing it.`,
      item
    );
  } else {
    console.log(`Capture mode: download ${downloadId} is stopped`);
  }
  return stopped;
}

// The downloads Firefox is running right now, apart from `downloadId`.
async function runningDownloadsExcept(downloadId) {
  try {
    const running = await browser.downloads.search({ state: "in_progress" });
    return running.filter((d) => d.id !== downloadId).map((d) => ({ id: d.id, url: d.url, filename: d.filename }));
  } catch (err) {
    return [];
  }
}

// Decides whether a new download should be moved into the queue.
function shouldCapture(download) {
  if (!settings.autoCaptureDownloads) return false;

  console.log(
    `Capture mode: Firefox reported download ${download.id} (${download.state}, started ${download.startTime}): ${download.url}`
  );

  // Firefox doesn't only report brand-new downloads here. It can also report
  // downloads that were already in its list (for example right after the
  // add-on is reloaded or Firefox restarts). Those may be running right now,
  // so only touch a download that started after capture mode began watching,
  // and only in the last minute.
  if (!isNewDownload(download)) {
    console.log(`Capture mode: ignoring download ${download.id}, it isn't new (started ${download.startTime})`);
    return false;
  }

  // Only downloads that are actually running can be cancelled and queued.
  if (download.state && download.state !== "in_progress") return false;

  // Firefox usually fills this in when an add-on (including this one) started the download.
  if (download.byExtensionId) return false;
  // Firefox doesn't always fill it in, so also check the queue's own downloads
  // by id and by link.
  if (isQueueDownload(download.id, download.url)) return false;

  if (!/^https?:/i.test(download.url || "")) return false;

  return true;
}

// True if the download started after capture mode began watching, and recently.
// A download with no readable start time is treated as not new, to be safe.
function isNewDownload(download) {
  const startedAt = Date.parse(download.startTime || "");
  if (Number.isNaN(startedAt)) return false;

  const now = Date.now();
  return startedAt >= settings.captureWatchingSince && now - startedAt <= MAX_NEW_DOWNLOAD_AGE;
}

// Firefox gives the full path the file would be saved to, e.g.
// "C:\Users\me\Downloads\report.pdf". We only want "report.pdf".
function fileNameOnly(path) {
  return (path || "").split(/[\\/]/).pop();
}
