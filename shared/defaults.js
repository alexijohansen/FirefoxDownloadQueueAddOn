// Default values used by every part of the add-on.
// Change a default here and the background, popup and options page all pick it up.

// Settings the user can change on the options page, with their starting values.
export const DEFAULT_SETTINGS = {
  maxActiveDownloads: 1, // how many files may download at the same time
  downloadDelay: 5000, // pause (ms) after a download finishes before the next one starts
  retryDelay: 30000, // pause (ms) before a failed download is tried again
  maxRetries: 10, // how many times a failed file is retried before we give up on it
  scrapeExtensions: [".zip", ".7z", ".mp4", ".mkv", ".avi", ".mov", ".webm", ".flv"], // file types "Queue All Video Links" picks up
};

// Files are saved into this folder inside the user's Downloads folder,
// unless a different subfolder is chosen.
export const DEFAULT_FOLDER = "download_queue";

// After a download fails, wait this long (ms) before starting the next one,
// so a broken site doesn't get hammered with requests.
export const FAILURE_DELAY = 30000;

// The "USA only" scrape keeps only links whose address contains this text.
export const USA_ONLY_MARKER = "d3g";
