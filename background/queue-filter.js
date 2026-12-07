// "Check Download Folder" and "Check History": removes files from the queue
// that are already downloaded, so a crashed session can pick up where it left off.
//
// The top half of this file only compares names and doesn't change anything.
// The bottom half uses it to remove matching files from the queue.

import * as queue from "./queue-store.js";
import { saveNameFor } from "./download-runner.js";

// ---------------------------------------------------------------------------
// Matching queue items against files on disk
// ---------------------------------------------------------------------------

// Names can differ in small ways between the link and the file on disk
// (capital letters, %20 instead of a space), so every name is compared in
// two forms: lower case as-is, and lower case with %-codes decoded.
function nameForms(name) {
  let decoded = name.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch (e) {
    // broken %-codes: keep the name as it is
  }
  return [decoded.toLowerCase(), name.toLowerCase()];
}

// When Firefox saves a file whose name is taken, it adds a number:
// "video (1).mp4". This removes that number again: "video.mp4".
function removeDuplicateNumber(filename) {
  return filename.replace(/\s*\(\d+\)(?=\.[^.]+$)/i, "");
}

// Unfinished downloads (.part / .crdownload) and empty files don't count
// as downloaded, so they stay in the queue and can finish.
function isUnfinished(file) {
  const name = (file.name || "").toLowerCase();
  return name.endsWith(".part") || name.endsWith(".crdownload") || file.size === 0;
}

// Turns a list of files on disk into quick lookup sets of their names and paths.
// Each file looks like { name, relativePath, size }.
function buildFileIndex(files) {
  const names = new Set();
  const paths = new Set();
  let unfinishedCount = 0;

  for (const file of files) {
    if (isUnfinished(file)) {
      unfinishedCount++;
      continue;
    }

    const name = file.name || "";
    nameForms(name).forEach((form) => names.add(form));
    nameForms(removeDuplicateNumber(name)).forEach((form) => names.add(form));

    if (file.relativePath) {
      const path = normalizePath(file.relativePath);
      paths.add(path);
      // Also store the path without the top folder the user picked,
      // e.g. "Downloads/sub/file.mp4" is also stored as "sub/file.mp4".
      paths.add(withoutFirstFolder(path));
    }
  }

  return { names, paths, unfinishedCount };
}

// Lower case, with Windows "\" turned into "/", so paths from any system compare equal.
function normalizePath(path) {
  return path.toLowerCase().replace(/\\/g, "/");
}

function withoutFirstFolder(path) {
  const slash = path.indexOf("/");
  return slash === -1 ? path : path.substring(slash + 1);
}

function hasName(index, name) {
  return nameForms(name).some((form) => index.names.has(form));
}

// True if a queue item looks like it is already on disk.
// Tries several ways, from most to least certain.
function isAlreadyDownloaded(item, index, historyUrls) {
  const { url, folder } = item;

  // 1. Firefox's history says this exact link was downloaded.
  if (historyUrls && historyUrls.has(url)) return true;

  // 2. A file with the same name exists.
  const filename = saveNameFor(url);
  if (hasName(index, filename)) return true;

  // 3. A file exists at the same path, with or without the top folder.
  if (index.paths.has(normalizePath(`${folder}/${filename}`))) return true;
  const slash = folder.indexOf("/");
  if (slash !== -1 && index.paths.has(normalizePath(`${folder.substring(slash + 1)}/${filename}`))) {
    return true;
  }

  // 4. Last resort: the raw end of the link, or a file name passed in the
  //    link itself, like "download.php?file=video.mp4".
  try {
    const parsed = new URL(url);
    const lastPart = parsed.pathname.split("/").pop();
    if (lastPart && hasName(index, lastPart)) return true;

    for (const param of ["file", "filename", "name"]) {
      const value = parsed.searchParams.get(param);
      if (value && hasName(index, value)) return true;
    }
  } catch (e) {
    // not a readable link, so no match
  }

  return false;
}

// ---------------------------------------------------------------------------
// Removing already-downloaded files from the queue
// ---------------------------------------------------------------------------

// Removes queue items that match files in a folder the user picked.
// `historyUrls` (optional) is a set of links Firefox says it downloaded.
export function filterQueueByFiles(files, historyUrls = null) {
  if (!Array.isArray(files)) {
    return { success: false, error: "Invalid files list" };
  }

  const index = buildFileIndex(files);
  const removed = queue.removeWhere((item) => isAlreadyDownloaded(item, index, historyUrls));

  return {
    success: true,
    totalScanned: files.length,
    skippedIncomplete: index.unfinishedCount,
    removedCount: removed.length,
    remainingCount: queue.countPending(),
    removedItems: removed.map((item) => ({
      url: item.url,
      filename: saveNameFor(item.url),
    })),
  };
}

// Same as above, but uses Firefox's own list of finished downloads
// instead of asking the user to pick a folder.
export async function filterQueueByHistory() {
  try {
    const finished = await browser.downloads.search({ state: "complete" });
    const files = [];
    const historyUrls = new Set();

    for (const download of finished) {
      if (download.exists === false) continue; // the file was deleted from disk since
      if (download.url) historyUrls.add(download.url);

      const name = download.filename ? download.filename.split(/[\\/]/).pop() : "";
      if (name) {
        files.push({ name, relativePath: name, size: download.fileSize || 1 });
      }
    }

    return { ...filterQueueByFiles(files, historyUrls), isHistory: true };
  } catch (err) {
    console.error("Error searching download history:", err);
    return { success: false, error: err.message };
  }
}
