// Answers messages from the popup, the options page and the content script.
//
// Each message has a `type`. The table below says which function handles
// each type. Whatever the function returns is sent back as the answer.

import { settings } from "./settings.js";
import * as queue from "./queue-store.js";
import { getRunningCount } from "./download-runner.js";
import { addLinksToQueue, addPageLinks } from "./queue-actions.js";
import { filterQueueByFiles, filterQueueByHistory } from "./queue-filter.js";
import { showNotification } from "./badge.js";

const HANDLERS = {
  // The popup and options page ask for this to show the queue.
  "get-queue": () => ({
    queue: queue.getWaiting(),
    retryQueue: queue.getRetrying(),
    isPaused: settings.isPaused,
    activeDownloads: getRunningCount(),
  }),

  "clear-queue": (message) => {
    queue.clearQueue();
    if (message.showNotification) {
      showNotification("Download queue has been fully cleared!");
    }
    return { success: true };
  },

  // The "Add Links" panel on the options page.
  "add-links": (message) => {
    if (!Array.isArray(message.links)) return undefined;
    return addLinksToQueue(message.links, message.folder);
  },

  // The remove (x) button next to a queue item on the options page.
  "remove-queue-item": (message) => {
    if (typeof message.index !== "number") return undefined;

    const removed = queue.removeAt(message.index);
    if (!removed) return { success: false, error: "Index out of bounds" };
    return { success: true, queueLength: queue.getWaiting().length };
  },

  // "Check Download Folder" and "Check History" on the options page.
  "filter-queue-by-files": (message) => filterQueueByFiles(message.files || []),
  "filter-queue-by-history": () => filterQueueByHistory(),

  // The content script sends the file links it found on a page.
  "page-links": (message) => {
    if (Array.isArray(message.links)) {
      addPageLinks(message.links, message.usaOnly);
    }
  },
};

// Called by Firefox for every message sent to the background script.
// Returning a promise sends its result back to whoever sent the message.
export function handleMessage(message) {
  const handler = HANDLERS[message.type];
  if (!handler) return undefined;
  return Promise.resolve(handler(message));
}
