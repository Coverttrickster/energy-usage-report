const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const EnergyIntervals = require("../js/intervals.js");

const sampleCsv = fs.readFileSync(path.join(__dirname, "..", "scenarios", "sample-8760.csv"), "utf8");
const sampleRows = sampleCsv.trim().split("\n").slice(1);
const sampleValues = sampleRows.map((row) => Number(row.split(",")[1]));

test("the committed sample is the generated 2025 sample", () => {
  assert.equal(sampleCsv, EnergyIntervals.sampleCsv(2025));
});

test("timestamp and kWh columns with a header", () => {
  const result = EnergyIntervals.parseIntervalsCsv(sampleCsv);
  assert.equal(result.error, undefined);
  assert.equal(result.count, 8760);
  assert.equal(result.hasTimestamps, true);
  assert.equal(result.leapYear, false);
  const total = sampleValues.reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(result.summary.totalKwh - total) < 1e-6);
  assert.equal(result.summary.peakKwh, Math.max(...sampleValues));
  assert.equal(result.monthStarts.length, 12);
  assert.deepEqual(result.notes, []);
});

test("a single kWh column, with or without a header, uses an assumed calendar", () => {
  for (const text of [sampleValues.join("\n"), "kWh\n" + sampleValues.join("\n")]) {
    const result = EnergyIntervals.parseIntervalsCsv(text);
    assert.equal(result.error, undefined);
    assert.equal(result.count, 8760);
    assert.equal(result.hasTimestamps, false);
    assert.equal(EnergyIntervals.formatTime(result.times[0]), "Jan 1, 2025, 00:00");
    assert.equal(EnergyIntervals.formatTime(result.times[8759]), "Dec 31, 2025, 23:00");
  }
});

test("8,784 rows are accepted as a leap year with a note", () => {
  const result = EnergyIntervals.parseIntervalsCsv("kwh\n" + EnergyIntervals.sampleIntervals(2024).map((row) => row.kwh).join("\n"));
  assert.equal(result.error, undefined);
  assert.equal(result.count, 8784);
  assert.equal(result.leapYear, true);
  assert.match(result.notes.join(" "), /leap year/);
  assert.equal(result.times[(31 + 28) * 24].monthIndex, 1);
  assert.equal(result.times[(31 + 28) * 24].day, 29);
});

test("US-style dates with AM/PM and separate date and time columns", () => {
  const usRows = sampleRows.map((row) => {
    const [stamp, value] = row.split(",");
    const [date, time] = stamp.split(" ");
    const [year, month, day] = date.split("-");
    const hour = Number(time.split(":")[0]);
    return (month + "/" + day + "/" + year) + "," + ((hour % 12) || 12) + ":00 " + (hour < 12 ? "AM" : "PM") + "," + value;
  });
  const result = EnergyIntervals.parseIntervalsCsv("Date,Time,Usage (kWh)\n" + usRows.join("\n"));
  assert.equal(result.error, undefined);
  assert.equal(result.hasTimestamps, true);
  assert.equal(EnergyIntervals.formatTime(result.times[13]), "Jan 1, 2025, 13:00");
});

test("a utility export uses the incoming usage column", () => {
  const rows = sampleRows.map((row) => {
    const [stamp, value] = row.split(",");
    return stamp + ",3600," + value + ",0," + value + ",kWh,0.10";
  });
  const result = EnergyIntervals.parseIntervalsCsv("Start Datetime,Duration,Incoming Usage,Outgoing Usage,Net Usage,Unit,Net Cost\n" + rows.join("\n"));
  assert.equal(result.error, undefined);
  assert.equal(result.valueColumn, "Incoming Usage");
  assert.ok(Math.abs(result.summary.totalKwh - sampleValues.reduce((sum, value) => sum + value, 0)) < 1e-6);
});

test("rows out of time order are sorted", () => {
  const result = EnergyIntervals.parseIntervalsCsv("timestamp,kwh\n" + sampleRows.slice().reverse().join("\n"));
  assert.equal(result.error, undefined);
  assert.equal(EnergyIntervals.formatTime(result.times[0]), "Jan 1, 2025, 00:00");
  assert.equal(result.values[0], sampleValues[0]);
  assert.match(result.notes.join(" "), /sorted/);
});

test("wrong row counts are rejected", () => {
  const result = EnergyIntervals.parseIntervalsCsv("kwh\n" + sampleValues.slice(0, 100).join("\n"));
  assert.match(result.error, /Expected 8,760 hourly rows .* 100 data rows/);
});

test("non-numeric values are reported with the line number", () => {
  const rows = sampleValues.slice();
  rows[41] = "abc";
  const result = EnergyIntervals.parseIntervalsCsv("kwh\n" + rows.join("\n"));
  assert.match(result.error, /line 43: abc/);
});

test("an empty file is rejected", () => {
  assert.match(EnergyIntervals.parseIntervalsCsv("").error, /empty/);
});

test("the page points at the local scripts and stylesheet", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const asset of ["css/styles.css", "js/intervals.js", "js/chart.js", "js/app.js", "scenarios/sample-8760.csv"]) {
    assert.ok(html.includes(asset), "index.html references " + asset);
    assert.ok(fs.existsSync(path.join(__dirname, "..", asset)), asset + " exists");
  }
});
