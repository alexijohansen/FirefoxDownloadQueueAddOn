// The things a user can do to add links to the queue: pasting links,
// right-clicking a link, or grabbing all file links on a page.

import { DEFAULT_FOLDER, USA_ONLY_MARKER } from "../shared/defaults.js";
import * as queue from "./queue-store.js";
import { processQueue } from "./download-runner.js";

// Adds a list of links to the queue and starts downloading if the queue is running.
// Returns how many were added and skipped, and the new queue length.
export function addLinksToQueue(links, folder = DEFAULT_FOLDER) {
  const { added, skippedCount } = queue.addToQueue(links, folder);
  processQueue();

  return {
    addedCount: added.length,
    skippedCount,
    queueLength: queue.getWaiting().length,
  };
}

// Adds the file links found on a web page. Each batch goes into its own
// folder named after the current date and time, e.g. "download_queue/2026-12-07_15-37-50".
// With `usaOnly`, only links containing the USA marker are kept.
export function addPageLinks(links, usaOnly) {
  const batchFolder = `${DEFAULT_FOLDER}/${timestampForFolderName()}`;
  const wantedLinks = usaOnly ? links.filter(isUsaLink) : links;

  const { added } = queue.addToQueue(wantedLinks, batchFolder);
  const duplicates = wantedLinks.length - added.length;

  console.log(
    `Queued ${added.length} page links${usaOnly ? " (USA only)" : ""} into ${batchFolder}` +
      (duplicates > 0 ? `, skipped ${duplicates} already queued` : "")
  );

  processQueue();
}

function isUsaLink(link) {
  try {
    return decodeURIComponent(link).includes(USA_ONLY_MARKER);
  } catch (e) {
    return false; // the link has broken %-codes, so it can't be checked
  }
}

// The current date and time in a form that is safe in folder names: "2026-12-07_15-37-50".
function timestampForFolderName() {
  return new Date()
    .toISOString()
    .replace(/:/g, "-")
    .replace(/\..+/, "")
    .replace("T", "_");
}
