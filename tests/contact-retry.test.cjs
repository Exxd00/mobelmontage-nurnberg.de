// Run after the production build with node --test tests/contact-retry.test.cjs.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { NextRequest } = require("next/server");
const root = path.join(__dirname, "..");

function sheetHarness() {
  const rows = [["Datum","Status","Event-Typ","Name","E-Mail","PLZ","Service","Priorität","Quelle","GCLID","Bewertung","Notizen"]];
  let held = false;
  const lock = {
    waitLock() { assert.equal(held, false); held = true; },
    hasLock() { return held; },
    releaseLock() { held = false; },
  };
  const sheet = {
    getSheetId: () => 0, getLastRow: () => rows.length,
    getLastColumn: () => rows[0].length, getMaxColumns: () => 26, getMaxRows: () => 1000,
    getRange(row, col) {
      assert.equal(held, true, "Read and append within the same script lock");
      return {
        getDisplayValues: () => [rows[0]],
        setValue(value) { rows[row-1][col-1] = value; },
        setValues([values]) { rows[row-1] = Array.from(values); },
        createTextFinder(key) {
          return { matchEntireCell() { return {findNext: () => rows.slice(1).some(values => values[col-1] === key)}; } };
        },
      };
    },
  };
  const sandbox = vm.createContext({
    SpreadsheetApp: {getActiveSpreadsheet: () => ({getSheets: () => [sheet]}), flush() { assert.equal(held, true); }},
    LockService: { getScriptLock: () => lock },
    Utilities: { formatDate: () => "25.11.2026 12:00" },
    ContentService: { MimeType: {JSON: "json"}, createTextOutput: value => ({setMimeType: () => value}) },
  });
  vm.runInContext(readFileSync(path.join(root, "public/google-sheets-script/script.gs"), "utf8"), sandbox);
  sandbox.formatRow = () => {};
  sandbox.addDropdowns = () => {};
  return { rows, write: contents => JSON.parse(sandbox.doPost({postData:{contents}})) };
}

function offlineContact(t) {
  t.mock.method(console, "log", () => {});
  const { POST } = require(path.join(root, ".next/server/app/api/contact/route.js")).routeModule.userland;
  const saved = {};
  const env = { RESEND_API_KEY: "offline", RECIPIENT_EMAIL: "office@example.invalid",
    RESEND_FROM_EMAIL: "local@example.invalid", SHEETS_WEBHOOK_URL: "https://sheet.invalid/fixture" };
  for (const [key, value] of Object.entries(env)) { saved[key] = process.env[key]; process.env[key] = value; }
  t.after(() => {
    for (const [key,value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  return {
    sheetUrl: env.SHEETS_WEBHOOK_URL,
    submit: body => POST(new NextRequest("http://localhost/api/contact", {method:"POST",body:JSON.stringify(body)})),
  };
}

test("retry after accepted email and worksheet write keeps one email and one lead row", async t => {
  const contact = offlineContact(t);
  const sheet = sheetHarness();
  const accepted = new Map();
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url === "https://api.resend.com/emails") {
      const id = init.headers["Idempotency-Key"];
      assert.match(id, /^montage\/[a-f\d]{64}$/);
      if (accepted.has(id)) assert.equal(accepted.get(id), init.body);
      accepted.set(id, init.body);
      return Response.json({id: "offline-message"});
    }
    assert.equal(url, contact.sheetUrl);
    return Response.json(sheet.write(init.body));
  });
  const enquiry = {
    attempt: "1795608000000/4987b2fd-00fa-4d0a-9b70-dd8230038ecd",
    service: "rueckruf", name: "Offline fixture", phone: "+49 911 0000000", message: "Möbel aufbauen",
  };
  const submit = async body => {
    const response = await contact.submit(body);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.notificationsSent, {sheets:true,email:true});
    return result.reference;
  };
  const first = await submit(enquiry);
  assert.equal(await submit(enquiry), first);
  assert.equal(accepted.size, 1);
  assert.equal(sheet.rows.length, 2);
  assert.deepEqual(sheet.rows[0].slice(-2), ["Notizen","Anfragenummer"]);
  assert.equal(sheet.rows[1].at(-1), first);
  assert.notEqual(await submit({...enquiry, message:"Weiteren Schrank aufbauen"}), first);
  assert.equal(accepted.size, 2);
  assert.equal(sheet.rows.length, 3);
});

test("accepts minimal contact and partial quote details, preserving the supplied reply method and scope", async t => {
  const contact = offlineContact(t);
  const mail = [];
  const rows = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const payload = JSON.parse(init.body);
    if (url === "https://api.resend.com/emails") {
      mail.push(payload);
      return Response.json({ id: "local" });
    }
    assert.equal(url, contact.sheetUrl);
    rows.push(payload);
    return Response.json({ success: true });
  });
  const person = { name: "Lokaler Test", email: "local@example.invalid" };
  async function submit(data) {
    const response = await contact.submit(data);
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.deepEqual(result.notificationsSent, {sheets: true, email: true});
    return { email: mail.at(-1), row: rows.at(-1) };
  }
  const minimal = await submit(person);
  assert.equal(minimal.email.reply_to, person.email);
  assert.match(minimal.email.text, /Allgemeine Anfrage/);
  assert.match(minimal.email.html, /mailto:local@example.invalid/);
  assert.doesNotMatch(minimal.email.text, /Telefon:|WhatsApp:|Terminwunsch|Auftragsdetails/);
  assert.equal(minimal.row.service, "-");
  assert.equal(minimal.row.priority, "-");
  assert.equal(minimal.row.plz, "-");
  for (const service of ["", "moebelmontage", "kuechenmontage", "lieferungen", "andere", "umzuege", "entruempelung"]) {
    const {email, row} = await submit({name: person.name, phone: "+49 911 0000000", service});
    assert.equal(email.reply_to, undefined);
    assert.match(email.text, /Jetzt anrufen: tel:/);
    assert.equal(row.email, "-");
    assert.equal(row.phone, undefined);
  }
  const business = await submit({...person, businessInquiry: true, serviceDetails: {company: "Beispielbetrieb"}});
  assert.match(business.email.text, /Firma: Beispielbetrieb/);
  const partial = await submit({...person, service: "kuechenmontage", serviceDetails: {specification: "METOD", kitchenCondition: "Vormontierte Schränke"}});
  assert.match(partial.email.text, /Plan & Maße: METOD/);
  assert.match(partial.email.text, /Vormontierte Schränke/);
  const delivery = await submit({...person, service: "lieferungen", serviceDetails: {pickupAddress: "Fürth", deliveryAddress: "90402 Nürnberg"}});
  assert.equal(delivery.row.plz, "90402");
  assert.match(delivery.email.text, /Adresse: Fürth/);
  const file = { filename: "plan.pdf", content: Buffer.from("%PDF-1.7\nOffline").toString("base64") };
  const attachment = await submit({...person, service: "moebelmontage", fileAttachments: [file]});
  assert.deepEqual(attachment.email.attachments, [file]);
  assert.match(attachment.email.text, /plan\.pdf/);
  assert.doesNotMatch(attachment.email.text, /Modelle & Ausstattung:/);
});

test("requires a reachable contact, retains callback phone and validates provided optional values and files", async t => {
  const contact = offlineContact(t);
  let outbound = 0;
  t.mock.method(globalThis, "fetch", async () => { outbound++; throw Error("Unexpected provider call"); });
  const person = {name: "Lokaler Test", email: "local@example.invalid"};
  const cases = [
    [{phone: "0911000000"}, "name"],
    [{name: "Lokaler Test"}, "phone"],
    [{...person, phone: "abc"}, "phone"],
    [{...person, phone: "0911000000", email: "person@"}, "email"],
    [{...person, service: "rueckruf"}, "phone"],
    [{...person, service: "ungültig"}, "service"],
    [{...person, plz: "ABC"}, "plz"],
    [{...person, service: "moebelmontage", serviceDetails: {itemCount: "-2"}}, "itemCount"],
    [{...person, serviceDetails: {timeframe: "An einem festen Datum", requestedDate: "ungültig"}}, "requestedDate"],
    [{...person, fileAttachments: [{filename: "file.exe", content: "aGVsbG8="}]}, undefined],
    [{...person, fileAttachments: [{filename: "bild.png", content: "%"}]}, undefined],
  ];
  for (const [data, field] of cases) {
    const response = await contact.submit(data);
    assert.equal(response.status, 400);
    const result = await response.json();
    assert.equal(result.success, false);
    assert.equal(result.field, field);
  }
  assert.equal(outbound, 0);
});
