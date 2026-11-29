const fs = require("fs");
const path = require("path");
const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

/**
 * Registers Android App Actions (`actions.intent.CREATE_ITEM`) via
 * `res/xml/shortcuts.xml` so users can say:
 *   "Hey Google, add milk to PantryRun"
 * on Android devices with Google Assistant / Gemini, launching
 * `pantryrun://add?item={item.name}` and immediately syncing the item
 * over E2EE Yjs to every connected family device.
 */

const RES_PATH = "app/src/main/res/xml/shortcuts.xml";

const SHORTCUTS_XML = `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
  <capability android:name="actions.intent.CREATE_ITEM">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="com.shiftlogichq.pantryrun"
      android:targetClass="com.shiftlogichq.pantryrun.MainActivity">
      <url-template android:value="pantryrun://add{?item,list}" />
      <parameter
        android:name="item.name"
        android:key="item" />
      <parameter
        android:name="itemList.name"
        android:key="list" />
    </intent>
  </capability>

  <capability android:name="actions.intent.OPEN_APP_FEATURE">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="com.shiftlogichq.pantryrun"
      android:targetClass="com.shiftlogichq.pantryrun.MainActivity">
      <url-template android:value="pantryrun://add{?item}" />
      <parameter
        android:name="feature"
        android:key="item" />
    </intent>
  </capability>
</shortcuts>
`;

function setAssistantShortcutsMeta(androidManifest) {
  const application = androidManifest.manifest.application?.find((a) =>
    a.$?.["android:name"]?.endsWith(".MainApplication")
  );
  if (!application) {
    throw new Error("AndroidManifest.xml is missing the MainApplication element");
  }
  const activity = application.activity?.find((a) =>
    a.$?.["android:name"]?.endsWith(".MainActivity")
  );
  if (!activity) {
    throw new Error("AndroidManifest.xml is missing the MainActivity element");
  }
  activity["meta-data"] = activity["meta-data"] || [];
  const existing = activity["meta-data"].find(
    (m) => m.$?.["android:name"] === "android.app.shortcuts"
  );
  if (existing) {
    existing.$["android:resource"] = "@xml/shortcuts";
  } else {
    activity["meta-data"].push({
      $: {
        "android:name": "android.app.shortcuts",
        "android:resource": "@xml/shortcuts",
      },
    });
  }
  return androidManifest;
}

function withAssistantShortcuts(config) {
  config = withAndroidManifest(config, (cfg) => {
    cfg.modResults = setAssistantShortcutsMeta(cfg.modResults);
    return cfg;
  });

  return withDangerousMod(config, [
    "android",
    (cfg) => {
      const dest = path.join(cfg.modRequest.platformProjectRoot, RES_PATH);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, SHORTCUTS_XML);
      return cfg;
    },
  ]);
}

module.exports = withAssistantShortcuts;
module.exports.setAssistantShortcutsMeta = setAssistantShortcutsMeta;
module.exports.SHORTCUTS_XML = SHORTCUTS_XML;
module.exports.RES_PATH = RES_PATH;
