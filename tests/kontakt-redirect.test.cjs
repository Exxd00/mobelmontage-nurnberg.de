// Run after next build. Requests stay on the loopback interface.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const { createInterface } = require("node:readline");
const test = require("node:test");

test("/kontakt keeps the inquiry context and attribution in the actual HTTP redirect", { timeout: 30000 }, async t => {
  const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "0"], {
    cwd: join(__dirname, ".."), stdio: ["ignore", "pipe", "inherit"], windowsHide: true,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NO_COLOR: "1" },
  });
  t.after(() => server.kill());
  let origin;
  for await (const line of createInterface({ input: server.stdout })) {
    const url = line.match(/http:\/\/127\.0\.0\.1:\d+/);
    if (url) origin = url[0];
    if (line.includes("Ready in")) break;
  }
  assert.ok(origin, "Next.js published its local address");

  async function location(query = "") {
    const response = await fetch(origin + "/kontakt" + query, { redirect: "manual" });
    await response.text();
    assert.equal(response.status, 307);
    return response.headers.get("location");
  }

  assert.equal(await location(), "/#kontakt-form");
  const tagged = new URLSearchParams({
    leistung: "lieferungen", ort: "nuernberg", gclid: "qa_click", gbraid: "qa_gb",
    wbraid: "qa_wb", gad_source: "1", gad_campaignid: "123", utm_source: "google",
    utm_medium: "cpc", utm_campaign: "Möbel & Küche",
  });
  const target = new URL(await location("?" + tagged), origin);
  assert.equal(target.origin, origin);
  assert.equal(target.pathname, "/");
  assert.equal(target.hash, "#kontakt-form");
  assert.deepEqual([...target.searchParams].sort(), [...tagged].sort());

  const invalid = new URLSearchParams([
    ["leistung", "moebelmontage"], ["leistung", "lieferungen"], ["ort", "nuernberg"],
    ["gclid", "first"], ["gclid", "second"], ["wbraid", " "],
    ["utm_medium", "bad\nvalue"], ["utm_campaign", "x".repeat(257)], ["unrelated", "discard"],
  ]);
  assert.equal(await location("?" + invalid), "/?ort=nuernberg#kontakt-form");
});
