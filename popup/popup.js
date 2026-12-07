// The small window that opens when you click the add-on's toolbar button.
// It shows whether the queue is running and how many files are waiting,
// and has buttons for the most common actions.

const byId = (id) => document.getElementById(id);

// Whether the queue is paused, as last reported by the background.
let isPaused = true;

document.addEventListener("DOMContentLoaded", () => {
  refreshPopup();

  // Pausing from the options page (or anywhere else) changes storage,
  // so redraw whenever storage changes.
  browser.storage.local.onChanged.addListener(refreshPopup);

  // "Auto download link capture mode" is saved in storage; the background reads it from there.
  byId("auto-capture").addEventListener("change", (event) => {
    browser.storage.local.set({ autoCaptureDownloads: event.target.checked });
  });

  // Pause and resume work by flipping `isPaused` in storage; the background reacts to it.
  byId("toggle-pause").addEventListener("click", () => {
    browser.storage.local.set({ isPaused: !isPaused });
  });

  byId("clear-queue").addEventListener("click", () => {
    if (confirm("Are you sure you want to completely clear the download queue?")) {
      browser.runtime.sendMessage({ type: "clear-queue", showNotification: true }).then(refreshPopup);
    }
  });

  // These two open the options page with a panel already open (see options.js).
  byId("filter-folder").addEventListener("click", () => openOptionsAt("#filter-folder"));
  byId("add-links").addEventListener("click", () => openOptionsAt("#add-links"));

  byId("open-settings").addEventListener("click", () => {
    browser.runtime.openOptionsPage();
    window.close();
  });
});

function openOptionsAt(hash) {
  browser.tabs.create({ url: browser.runtime.getURL(`options/options.html${hash}`) });
  window.close();
}

// Asks the background for the queue and redraws the popup.
function refreshPopup() {
  browser.storage.local.get("autoCaptureDownloads").then((stored) => {
    byId("auto-capture").checked = stored.autoCaptureDownloads === true;
  });

  browser.runtime
    .sendMessage({ type: "get-queue" })
    .then((response) => {
      if (!response) return;

      isPaused = response.isPaused !== undefined ? response.isPaused : true;
      const queueLength = response.queue ? response.queue.length : 0;

      showStatus();
      byId("queue-count").textContent = `${queueLength} queued`;
      showPauseButton();
    })
    .catch((err) => {
      console.error("Error updating popup UI:", err);
    });
}

// The coloured dot and the "Paused" / "Running" label.
function showStatus() {
  byId("status-dot").className = isPaused ? "status-dot paused" : "status-dot active";
  byId("status-text").textContent = isPaused ? "Paused" : "Running";
}

// The play/pause icon and text on the main button.
function showPauseButton() {
  document.querySelector(".icon-play").style.display = isPaused ? "block" : "none";
  document.querySelector(".icon-pause").style.display = isPaused ? "none" : "block";
  byId("toggle-text").textContent = isPaused ? "Resume Queue" : "Pause Queue";
}
