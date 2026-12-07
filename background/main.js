// Start-up for the background part of the add-on.
//
// The background runs the whole time Firefox is open. It owns the queue and
// starts the downloads. The popup and options page only display things and
// send it requests.
//
// What each file does:
//   settings.js         the user's settings, kept up to date from storage
//   queue-store.js      the queue itself, and saving it to storage
//   download-runner.js  starts downloads, waits between them, retries failures
//   download-capture.js moves downloads that pages start into the queue (capture mode)
//   queue-actions.js    adding pasted links and links found on a page
//   folder-tasks.js     downloading a whole folder listing
//   queue-filter.js     removing files that are already downloaded
//   menus.js            right-click menu entries and the keyboard shortcut
//   messages.js         answers requests from the popup, options page and pages
//   badge.js            the toolbar badge and notifications

import { SETTING_KEYS, applyStoredSettings, applySettingChanges, settings } from "./settings.js";
import { restoreQueue, onQueueChanged } from "./queue-store.js";
import { processQueue, handleDownloadChanged, onDownloadFinished } from "./download-runner.js";
import { handleDownloadCreated, rememberExistingDownloads, captureLog } from "./download-capture.js";
import { handleFileFinished } from "./folder-tasks.js";
import { createContextMenus, handleMenuClick, handleKeyboardShortcut } from "./menus.js";
import { handleMessage } from "./messages.js";
import { updateBadge } from "./badge.js";

// Connect the parts to each other.
onQueueChanged(updateBadge);
onDownloadFinished(handleFileFinished);

// Connect the parts to Firefox.
createContextMenus();
browser.contextMenus.onClicked.addListener(handleMenuClick);
browser.commands.onCommand.addListener(handleKeyboardShortcut);
browser.downloads.onChanged.addListener(handleDownloadChanged);
browser.downloads.onCreated.addListener(handleDownloadCreated);
browser.runtime.onMessage.addListener(handleMessage);
browser.storage.local.onChanged.addListener(handleStorageChanged);

// Capture mode leaves alone every download already in Firefox's list right now.
rememberExistingDownloads("add-on started");

// Load the settings and the queue saved last time, then carry on where we left off.
browser.storage.local
  .get([...SETTING_KEYS, "savedDownloadQueue", "savedRetryQueue", "savedQueuedUrls"])
  .then((stored) => {
    applyStoredSettings(stored);
    restoreQueue(stored);
    logCaptureStartup();
    updateBadge();
    processQueue(); // does nothing if paused
  });

// The popup and options page change settings (and pause/resume) by writing to
// storage. This picks those changes up straight away.
function handleStorageChanged(changes) {
  const { settingsChanged, pauseChanged, captureChanged } = applySettingChanges(changes);

  if (captureChanged) {
    captureLog(`Capture mode switched ${settings.autoCaptureDownloads ? "ON" : "OFF"}`);
    if (settings.autoCaptureDownloads) rememberExistingDownloads("capture mode switched on");
  }

  if (pauseChanged || settingsChanged) {
    // Resuming starts downloads; pausing just updates the badge.
    // A higher "max active downloads" may also let more files start now.
    processQueue();
  }
}

// Writes the start-up facts about capture mode to the add-on's console
// (about:debugging > this add-on > Inspect > Console), so a test run shows at
// once which version is loaded and whether capture mode can work.
function logCaptureStartup() {
  captureLog("Download Queue Manager started. Capture code version: check 5 (full logging)");
  captureLog(`Capture mode is ${settings.autoCaptureDownloads ? "ON" : "OFF"}. Queue is ${settings.isPaused ? "paused" : "running"}.`);

  if (!browser.downloads.onCreated.hasListener(handleDownloadCreated)) {
    console.error("[Capture] The download listener is NOT registered, so capture mode can't see any download!");
  } else {
    captureLog("Listening for new downloads.");
  }

  browser.extension.isAllowedIncognitoAccess().then((allowed) => {
    captureLog(
      allowed
        ? "Allowed in private windows: yes."
        : "Allowed in private windows: NO. Downloads in private windows are invisible to the add-on. " +
            "Fix: about:addons > Download Queue Manager > Run in Private Windows > Allow."
    );
  });
}
