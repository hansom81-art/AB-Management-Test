// A candidate, not installed anywhere: lays the feeds of chosen channels in a private Drive folder, as desk.py tick --feeds reads them.
// See docs/video-desk.md. Nothing here starts by itself: no trigger is made, and FEEDS_ON is off until the owner sets it.
// Script properties: FEEDS_ON "yes", CHANNELS "UC… UC…". Scopes: script.external_request, script.storage, drive.file (Drive advanced service v3).
var ADDRESSES = ["https://www.youtube.com/xml/feeds/videos.xml?channel_id=", "https://www.youtube.com/feeds/videos.xml?channel_id="];
var FOLDER = "BCH 채널 피드 (자동)";

function collectFeeds() {
  var settings = PropertiesService.getScriptProperties();
  if (settings.getProperty("FEEDS_ON") !== "yes") return { state: "off" };
  var channels = (settings.getProperty("CHANNELS") || "").split(/[\s,]+/).filter(Boolean);
  if (!channels.every(function (key) { return /^UC[\w-]{22}$/.test(key); })) throw new Error("channel");
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { state: "busy" };
  try {
    var got = { state: "done", read: 0, failed: 0 };
    var folder = place(settings, "FOLDER", { name: FOLDER, mimeType: "application/vnd.google-apps.folder" });
    Array.from(new Set(channels)).forEach(function (key) {
      var text = readFeed(key);
      try {
        // An old feed left in place would look like "nothing new" for ever; this is refused by tick and told.
        var file = place(settings, "FILE_" + key, { name: key + ".xml", mimeType: "application/xml", parents: [folder] });
        Drive.Files.update({}, file, Utilities.newBlob(text || "<!-- not read -->", "application/xml", key + ".xml"));
      } catch (error) { // Such as a file the owner deleted: the next round makes a new one, and the other channels go on.
        settings.deleteProperty("FILE_" + key);
        text = "";
      }
      got[text ? "read" : "failed"] += 1;
    });
  } finally {
    lock.releaseLock();
  }
  console.log(JSON.stringify(got)); // Counts only.
  if (got.failed) throw new Error("feeds failed: " + got.failed); // Google then mails the owner.
  return got;
}

// The ID is kept, so a second round writes the same file. With drive.file the script sees only what it made itself.
function place(settings, name, about) {
  var id = settings.getProperty(name);
  if (!id) {
    id = Drive.Files.create(about).id;
    settings.setProperty(name, id);
  }
  return id;
}

// Only the two fixed addresses, each once, and no redirect is followed. What the feed says is judged by feed.py, not here.
function readFeed(key) {
  for (var i = 0; i < ADDRESSES.length; i += 1) {
    try {
      var reply = UrlFetchApp.fetch(ADDRESSES[i] + key, { followRedirects: false, muteHttpExceptions: true });
      var text = reply.getContentText("UTF-8");
      if (reply.getResponseCode() === 200 && (text.indexOf("<entry") >= 0 || i === 1 && text.indexOf("<feed") >= 0)) return text;
    } catch (error) {
      console.log("no connection");
    }
  }
  return "";
}
