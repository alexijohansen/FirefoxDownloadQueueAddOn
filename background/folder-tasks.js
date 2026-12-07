// "Queue Folder Download": downloads every file in a web server's folder listing,
// including its subfolders, keeping the same folder layout on disk.
//
// Folders are handled one at a time. A folder task is finished when its listing
// has been read and every file found in it has downloaded. Then the next one starts.

import { DEFAULT_FOLDER } from "../shared/defaults.js";
import * as queue from "./queue-store.js";
import { processQueue } from "./download-runner.js";

// Folder tasks waiting their turn.
const waitingTasks = [];

// The folder being worked on now, or null. Looks like:
// { url, folderName, filesLeft: number, isReadingListing: boolean }
let currentTask = null;

// Adds a folder to the list of folders to download.
export function queueFolderDownload(url, folderName) {
  console.log(`Queuing folder task: ${url} -> ${folderName}`);
  waitingTasks.push({ url, folderName, filesLeft: 0, isReadingListing: false });
  startNextTask();
}

// A folder name to use when we can't get a better one from the link text:
// the last part of the address, e.g. ".../files/Holiday/" gives "Holiday".
export function folderNameFromUrl(url) {
  return url.split("/").filter(Boolean).pop() || "scraped_folder";
}

// Called whenever any download finishes. If the file belonged to the current
// folder task, count it off.
export function handleFileFinished(fileFolder) {
  if (currentTask && fileFolder.startsWith(taskFolder(currentTask))) {
    currentTask.filesLeft--;
    finishTaskIfDone();
  }
}

// ---------------------------------------------------------------------------

async function startNextTask() {
  if (currentTask || waitingTasks.length === 0) return;

  currentTask = waitingTasks.shift();
  currentTask.isReadingListing = true;
  console.log(`Starting folder task: ${currentTask.folderName}`);

  // Folder listings need a "/" at the end, or links inside them resolve wrongly.
  const listingUrl = currentTask.url.endsWith("/") ? currentTask.url : currentTask.url + "/";
  await queueFilesInFolder(listingUrl, taskFolder(currentTask));

  currentTask.isReadingListing = false;
  console.log(`Scraping finished for ${currentTask.folderName}, waiting for ${currentTask.filesLeft} files...`);

  // The folder may have been empty, or every file already downloaded.
  finishTaskIfDone();
}

function finishTaskIfDone() {
  if (currentTask && !currentTask.isReadingListing && currentTask.filesLeft <= 0) {
    console.log(`Folder task completed: ${currentTask.folderName}`);
    currentTask = null;
    startNextTask();
  }
}

// Where on disk the files of a task go, e.g. "download_queue/Holiday".
function taskFolder(task) {
  return `${DEFAULT_FOLDER}/${task.folderName}`;
}

// Reads a folder listing page, queues every file on it, and goes into each
// subfolder to do the same. `saveFolder` is where on disk these files go.
async function queueFilesInFolder(listingUrl, saveFolder) {
  try {
    const links = await readLinksFromPage(listingUrl);

    for (const href of links) {
      if (!isLinkInsideFolder(href, listingUrl)) continue;

      const absoluteUrl = new URL(href, listingUrl).href;

      if (href.endsWith("/")) {
        // A subfolder: go into it, and keep the same name on disk.
        const subfolderName = href.slice(0, -1);
        await queueFilesInFolder(absoluteUrl, `${saveFolder}/${subfolderName}`);
      } else {
        queueFile(absoluteUrl, saveFolder);
      }
    }

    processQueue();
  } catch (error) {
    console.error(`Error scraping ${listingUrl}:`, error);
  }
}

function queueFile(url, saveFolder) {
  const { added } = queue.addToQueue([url], saveFolder);
  if (added.length === 0) return; // already queued

  if (currentTask) currentTask.filesLeft++;
  console.log(`Queued file: ${url} into ${saveFolder}`);
}

// Downloads a page and returns the href of every link on it, exactly as written.
async function readLinksFromPage(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

  const html = await response.text();
  const page = new DOMParser().parseFromString(html, "text/html");

  return Array.from(page.querySelectorAll("a"))
    .map((link) => link.getAttribute("href"))
    .filter(Boolean);
}

// Folder listings also link to the parent folder, sort options, other sites, and so on.
// We only follow links that point further down into the same folder.
function isLinkInsideFolder(href, listingUrl) {
  // "../" is the parent folder, "./" is this folder, "?" and "#" change the sort order.
  if (href === "../" || href === "./" || href.startsWith("?") || href.startsWith("#")) {
    return false;
  }

  const target = new URL(href, listingUrl);
  const sameSite = target.hostname === new URL(listingUrl).hostname;
  const belowThisFolder = target.href.startsWith(listingUrl);
  return sameSite && belowThisFolder;
}
