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

import { DEFAULT_FOLDER } from "../shared/defaults.js";
import { settings } from "./settings.js";
import * as queue from "./queue-store.js";
import { processQueue, isQueueDownload } from "./download-runner.js";
import { showNotification } from "./badge.js";

// Called by Firefox every time a new download appears in its download list.
export async function handleDownloadCreated(download) {
  if (!shouldCapture(download)) return;

  // Stop the download. If Firefox won't (for example because it already
  // finished), leave it where it is so the file isn't downloaded twice.
  try {
    await browser.downloads.cancel(download.id);
  } catch (err) {
    console.log(`Could not cancel download ${download.id}, leaving it alone:`, err);
    return;
  }

  // Remove the cancelled entry so it doesn't clutter Firefox's download list.
  try {
    await browser.downloads.erase({ id: download.id });
  } catch (err) {
    console.log(`Could not remove download ${download.id} from the list:`, err);
  }

  const name = fileNameOnly(download.filename);
  const added = queue.addCapturedDownload(download.url, name, DEFAULT_FOLDER);
  const shownName = name || download.url;

  if (added) {
    console.log(`Captured download ${download.url} into the queue`);
    showNotification(
      settings.isPaused
        ? `Added to queue: ${shownName}\nThe queue is paused; resume it to download.`
        : `Added to queue: ${shownName}`
    );
    processQueue(); // does nothing if paused
  } else {
    showNotification(`Already in the queue: ${shownName}`);
  }
}

// Decides whether a new download should be moved into the queue.
function shouldCapture(download) {
  if (!settings.autoCaptureDownloads) return false;

  // Firefox fills this in when an add-on (including this one) started the download.
  if (download.byExtensionId) return false;
  // Extra check in case Firefox reports our download before we know its id.
  if (isQueueDownload(download.id, download.url)) return false;

  if (!/^https?:/i.test(download.url || "")) return false;
  if (download.state === "complete") return false;

  return true;
}

// Firefox gives the full path the file would be saved to, e.g.
// "C:\Users\me\Downloads\report.pdf". We only want "report.pdf".
function fileNameOnly(path) {
  return (path || "").split(/[\\/]/).pop();
}
