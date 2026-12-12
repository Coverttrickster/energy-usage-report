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

test("full-year net usage is one summed bar per month", () => {
  const result = EnergyIntervals.parseIntervalsCsv(sampleCsv);
  const bars = EnergyIntervals.aggregateNetUsage(result.values, result.times, 0, result.count, "month");
  assert.equal(bars.length, 12);
  assert.equal(bars[0].start, 0);
  assert.equal(bars[0].time.monthIndex, 0);
  assert.equal(bars[0].time.day, 1);
  for (let i = 0; i < bars.length; i++) {
    assert.equal(bars[i].start, result.monthStarts[i].index);
    const next = i + 1 < bars.length ? bars[i + 1].start : result.count;
    assert.equal(bars[i].end, next);
    let expected = 0;
    for (let j = bars[i].start; j < bars[i].end; j++) expected += result.values[j];
    assert.ok(Math.abs(bars[i].value - expected) < 1e-6);
  }
  const total = bars.reduce((sum, bar) => sum + bar.value, 0);
  assert.ok(Math.abs(total - result.summary.totalKwh) < 1e-6);
});

test("a month sums to one bar per day and a day sums to its hours", () => {
  const result = EnergyIntervals.parseIntervalsCsv(sampleCsv);
  const days = EnergyIntervals.aggregateNetUsage(result.values, result.times, 0, 31 * 24, "day");
  assert.equal(days.length, 31);
  assert.equal(days[14].time.day, 15);
  const hours = EnergyIntervals.aggregateNetUsage(result.values, result.times, days[14].start, days[14].end, "hour");
  assert.equal(hours.length, 24);
  assert.equal(hours[13].value, result.values[days[14].start + 13]);
  assert.equal(hours[13].end, hours[13].start + 1);
  const daySum = hours.reduce((sum, bar) => sum + bar.value, 0);
  assert.ok(Math.abs(daySum - days[14].value) < 1e-6);
});

test("a leap-year February has 29 daily bars", () => {
  const rows = EnergyIntervals.sampleIntervals(2024).map((row) => row.kwh);
  const result = EnergyIntervals.parseIntervalsCsv("kwh\n" + rows.join("\n"));
  const febStart = 31 * 24;
  const marchStart = (31 + 29) * 24;
  const days = EnergyIntervals.aggregateNetUsage(result.values, result.times, febStart, marchStart, "day");
  assert.equal(days.length, 29);
  assert.equal(days[28].time.day, 29);
  assert.equal(days[28].time.monthIndex, 1);
});

test("positive and negative hours net into the day and the month", () => {
  const values = new Array(8760).fill(1);
  for (let i = 0; i < 31 * 24; i++) values[i] = -1.5;
  for (let hour = 0; hour < 12; hour++) values[31 * 24 + hour] = -2;
  const result = EnergyIntervals.parseIntervalsCsv("kwh\n" + values.join("\n"));
  const months = EnergyIntervals.aggregateNetUsage(result.values, result.times, 0, result.count, "month");
  assert.ok(months[0].value < 0);
  assert.ok(months[1].value > 0);
  const february = EnergyIntervals.aggregateNetUsage(result.values, result.times, months[1].start, months[1].end, "day");
  assert.ok(february[0].value < 0);
  assert.ok(february[1].value > 0);
  let firstDay = 0;
  for (let hour = 0; hour < 24; hour++) firstDay += hour < 12 ? -2 : 1;
  assert.ok(Math.abs(february[0].value - firstDay) < 1e-9);
});

test("a repeated clock hour stays its own bar and still sums into the day", () => {
  const times = [];
  const values = [];
  for (let hour = 0; hour < 24; hour++) {
    times.push({ year: 2025, monthIndex: 10, day: 2, hour, minute: 0, ms: Date.UTC(2025, 10, 2, hour) });
    values.push(hour === 1 ? -2 : 0.5);
  }
  times.splice(2, 0, { year: 2025, monthIndex: 10, day: 2, hour: 1, minute: 0, ms: Date.UTC(2025, 10, 2, 1) });
  values.splice(2, 0, -3);
  const hours = EnergyIntervals.aggregateNetUsage(values, times, 0, values.length, "hour");
  assert.equal(hours.length, 25);
  assert.equal(hours[1].value, -2);
  assert.equal(hours[2].value, -3);
  const days = EnergyIntervals.aggregateNetUsage(values, times, 0, values.length, "day");
  assert.equal(days.length, 1);
  const expected = values.reduce((sum, value) => sum + value, 0);
  assert.equal(days[0].value, expected);
});

test("the page points at the local scripts and stylesheet", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const asset of ["css/styles.css", "js/intervals.js", "js/analysis.js", "js/chart.js", "js/app.js", "scenarios/sample-8760.csv"]) {
    assert.ok(html.includes(asset), "index.html references " + asset);
    assert.ok(fs.existsSync(path.join(__dirname, "..", asset)), asset + " exists");
  }
});
