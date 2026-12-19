import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeSignIn, mergePath, parseShellOutput } from "../src/desktop/shellEnv.ts";
import {
  notaryAuth,
  notaryCheckArgs,
  notarySubmitArgs,
  parseCodesignDetails,
  parseIdentities,
  parseSpctl,
  pickIdentity,
  releaseDmgName,
  signatureProblems,
} from "../scripts/desktop/signing.ts";
import { envName } from "../src/brand.ts";

const IDENTITIES = `  1) 5B87CA8445661A508B204F14E7C719F51B4A0349 "Apple Distribution: Example (ABCDE12345)"
  2) 903D6F7FFA4CE80DBBEB80FBA6B8F172182BB065 "Developer ID Application: Example (ABCDE12345)"
     2 valid identities found`;

test("picks the Developer ID Application identity and refuses others", () => {
  const identities = parseIdentities(IDENTITIES);
  assert.equal(identities.length, 2);
  assert.deepEqual(pickIdentity(identities), identities[1]);
  assert.ok("problem" in pickIdentity(identities.slice(0, 1)));
  assert.ok("problem" in pickIdentity(identities, "Apple Distribution"));
});

test("notarization takes the API key from the environment", () => {
  assert.ok("problem" in notaryAuth({}));
  assert.ok("problem" in notaryAuth({ [envName("NOTARY_KEY_ID")]: "KEY123" }));
  const key = notaryAuth({ [envName("NOTARY_KEY_ID")]: "KEY123", [envName("NOTARY_ISSUER")]: "issuer", HOME: "/Users/x" });
  assert.ok("keyFile" in key);
  assert.match(key.keyFile, /AuthKey_KEY123\.p8$/);
  assert.deepEqual(notarySubmitArgs("app.zip", key), [
    "notarytool",
    "submit",
    "app.zip",
    "--key",
    key.keyFile,
    "--key-id",
    "KEY123",
    "--issuer",
    "issuer",
    "--wait",
    "--output-format",
    "json",
  ]);
});

test("notarization uses a keychain profile when one is named, as CI does", () => {
  const ci = notaryAuth({
    [envName("NOTARY_PROFILE")]: "ci-notary",
    [envName("NOTARY_KEYCHAIN")]: "/tmp/signing.keychain-db",
    [envName("NOTARY_KEY_ID")]: "KEY123",
    [envName("NOTARY_ISSUER")]: "issuer",
  });
  assert.deepEqual(ci, { profile: "ci-notary", keychain: "/tmp/signing.keychain-db" });
  assert.deepEqual(notarySubmitArgs("app.zip", ci), [
    "notarytool",
    "submit",
    "app.zip",
    "--keychain-profile",
    "ci-notary",
    "--keychain",
    "/tmp/signing.keychain-db",
    "--wait",
    "--output-format",
    "json",
  ]);
  const local = notaryAuth({ [envName("NOTARY_PROFILE")]: " my-notary ", [envName("NOTARY_KEYCHAIN")]: "  " });
  assert.deepEqual(local, { profile: "my-notary", keychain: undefined });
  assert.deepEqual(notaryCheckArgs(local), ["notarytool", "history", "--keychain-profile", "my-notary", "--output-format", "json"]);
});

test("reads codesign and spctl verdicts", () => {
  const signed = parseCodesignDetails("CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1\nTimestamp=Dec 19, 2026\nTeamIdentifier=ABCDE12345\n");
  assert.deepEqual(signatureProblems(signed, "ABCDE12345"), []);
  const adHoc = parseCodesignDetails("CodeDirectory v=20400 size=1 flags=0x2(adhoc) hashes=1\nSignature=adhoc\nTeamIdentifier=not set\n");
  assert.deepEqual(signatureProblems(adHoc, "ABCDE12345"), [
    "ad-hoc signature",
    "no hardened runtime",
    "no secure timestamp",
    "team none, expected ABCDE12345",
  ]);
  assert.deepEqual(parseSpctl("/x.dmg: accepted\nsource=Notarized Developer ID\n"), { accepted: true, source: "Notarized Developer ID" });
  assert.equal(parseSpctl("/x.app: rejected\nsource=no usable signature\n").accepted, false);
  assert.match(releaseDmgName("0.0.1"), /^[\w-]+-0\.0\.1-arm64\.dmg$/);
});

test("takes PATH and Claude Code sign-in from the login shell output", () => {
  const output = "noise\n__PATH_START__/opt/homebrew/bin:/usr/bin__PATH_END__\n__ENV_START__ANTHROPIC_API_KEY=k\0AWS_PROFILE=work\0HOME=/x\0__ENV_END__\n";
  assert.deepEqual(parseShellOutput(output), { path: "/opt/homebrew/bin:/usr/bin", signIn: { ANTHROPIC_API_KEY: "k" } });
  assert.deepEqual(claudeSignIn({ CLAUDE_CODE_USE_BEDROCK: "1", AWS_PROFILE: "work", OPENAI_API_KEY: "x" }), {
    CLAUDE_CODE_USE_BEDROCK: "1",
    AWS_PROFILE: "work",
  });
  assert.equal(parseShellOutput("__PATH_START__not a path__PATH_END__").path, undefined);
  assert.equal(mergePath("/a:/b", "/b:/c", "relative"), "/a:/b:/c");
});
