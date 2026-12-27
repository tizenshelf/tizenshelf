import assert from "node:assert/strict";
import test from "node:test";
import { androidStringsXml, installerText } from "../dist/installer-strings.js";

test("names the device and fills the values", () => {
  assert.equal(installerText("ready_title", "computer"), "Your TV trusts this computer");
  assert.equal(installerText("wifi_body", "phone"), "This phone has no address on the TV's Wi-Fi.");
  assert.equal(
    installerText("find_none_body", "phone"),
    "Turn the TV on, and put it on the same Wi-Fi as this phone."
  );
  assert.equal(installerText("find_wifi_title", "computer"), "Connect to the network");
  assert.equal(installerText("find_wifi_title", "phone"), "Connect to Wi-Fi");
  assert.equal(installerText("step_of", "phone", "2", "5"), "Step 2 of 5");
});

test("writes android resources the build accepts", () => {
  const xml = androidStringsXml();
  assert.match(xml, /<string name="tv_model">Samsung %1\$s<\/string>/);
  assert.match(xml, /<string name="install_sent">%1\$s of %2\$s<\/string>/);
  assert.match(xml, /name="problem_address_title">Check the TV\\'s address</);
  assert.match(xml, /name="guided_apps">On the TV, open &lt;b>Apps&lt;\/b>\./);
  assert.doesNotMatch(xml, /\{(here|Here|network|1|2)\}/);
  const italian = androidStringsXml("it");
  assert.doesNotMatch(italian, /Looking for your TV|\{(here|Here|network|1|2)\}/);
  assert.match(italian, /<string name="find_looking">/);
});
