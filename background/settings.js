// The user's settings, as the background script sees them right now.
//
// The options page and popup never talk to this file directly. They write to
// browser storage, and this file copies the new values in when storage changes.

import { DEFAULT_SETTINGS } from "../shared/defaults.js";

// Current settings. Other files read from this object, only this file writes to it.
// `isPaused` is stored next to the settings because the popup and options page
// switch it the same way: by writing it to storage.
// `autoCaptureDownloads` is the popup's "Auto download link capture mode" switch:
// while it is on, downloads that web pages start are moved into the queue.
export const settings = {
  ...DEFAULT_SETTINGS,
  isPaused: true,
  autoCaptureDownloads: false,
};

// The names of everything this file keeps track of in storage.
export const SETTING_KEYS = [...Object.keys(DEFAULT_SETTINGS), "isPaused", "autoCaptureDownloads"];

// Copies the values read from storage at start-up into `settings`.
export function applyStoredSettings(stored) {
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (stored[key] !== undefined) {
      settings[key] = stored[key];
    }
  }

  if (stored.isPaused !== undefined) {
    settings.isPaused = stored.isPaused;
  } else {
    // First run after installing: start paused, and remember that choice.
    settings.isPaused = true;
    browser.storage.local.set({ isPaused: true });
  }

  settings.autoCaptureDownloads = stored.autoCaptureDownloads === true;
}

// Copies changed values from a storage change event into `settings`.
// Tells the caller what kind of change it was, so it can react.
export function applySettingChanges(changes) {
  let settingsChanged = false;
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (changes[key]) {
      settings[key] = changes[key].newValue;
      settingsChanged = true;
    }
  }

  const pauseChanged = changes.isPaused !== undefined;
  if (pauseChanged) {
    settings.isPaused = changes.isPaused.newValue;
  }

  // The capture code checks this value each time a download starts. When it is
  // switched on, the caller also has the capture code note which downloads are
  // already in Firefox's list, so those are never touched.
  let captureChanged = false;
  if (changes.autoCaptureDownloads !== undefined) {
    const isOn = changes.autoCaptureDownloads.newValue === true;
    captureChanged = isOn !== settings.autoCaptureDownloads;
    settings.autoCaptureDownloads = isOn;
  }

  return { settingsChanged, pauseChanged, captureChanged };
}
