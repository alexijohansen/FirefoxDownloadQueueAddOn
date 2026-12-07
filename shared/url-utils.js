// Small helpers for working with web addresses and file names.

// Returns the file name at the end of a web address, for example
// "https://site.com/videos/My%20Clip.mp4" gives "My Clip.mp4".
// Returns an empty string if the address has no file name or can't be read.
export function filenameFromUrl(url) {
  try {
    const lastPart = new URL(url).pathname.split("/").pop() || "";
    return decodeURIComponent(lastPart);
  } catch (e) {
    return "";
  }
}

// Turns any text into a name that is safe to use as a folder name,
// by swapping characters Windows and macOS don't allow for underscores.
export function sanitizeFolderName(name) {
  const safeName = name
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return safeName || "scraped_folder";
}

// True if the text is a complete web address that the browser understands.
export function isValidUrl(text) {
  try {
    new URL(text);
    return true;
  } catch (e) {
    return false;
  }
}
