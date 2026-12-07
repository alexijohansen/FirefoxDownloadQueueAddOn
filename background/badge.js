// The little label on the add-on's toolbar button, and pop-up notifications.

import { settings } from "./settings.js";
import { countPending } from "./queue-store.js";

const PAUSED_COLOUR = "#d73a49"; // red
const RUNNING_COLOUR = "#0060df"; // blue

// Shows a pause sign while paused, otherwise the number of files still to download.
export function updateBadge() {
  if (settings.isPaused) {
    browser.browserAction.setBadgeText({ text: "⏸" });
    browser.browserAction.setBadgeBackgroundColor({ color: PAUSED_COLOUR });
    return;
  }

  const pending = countPending();
  if (pending > 0) {
    browser.browserAction.setBadgeText({ text: pending.toString() });
    browser.browserAction.setBadgeBackgroundColor({ color: RUNNING_COLOUR });
  } else {
    browser.browserAction.setBadgeText({ text: "" });
  }
}

// Shows a system notification with the add-on's name and icon.
export function showNotification(message) {
  browser.notifications.create({
    type: "basic",
    iconUrl: browser.runtime.getURL("icons/icon.png"),
    title: "Download Queue Manager",
    message,
  });
}
