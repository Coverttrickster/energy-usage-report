const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");
const test = require("node:test");
const EnergyIntervals = require("../js/intervals.js");
const EnergyAnalysis = require("../js/analysis.js");

const HOUR_MS = 3600 * 1000;

function parseYear(values) {
  const result = EnergyIntervals.parseIntervalsCsv("kwh\n" + values.join("\n"));
  assert.equal(result.error, undefined);
  return result;
}

function flatYear(value) {
  return parseYear(new Array(8760).fill(value));
}

function hourIndex(monthIndex, day, hour) {
  return Math.round((Date.UTC(2025, monthIndex, day, hour) - Date.UTC(2025, 0, 1)) / HOUR_MS);
}

function withEdits(parsed, edits) {
  const values = parsed.values.slice();
  edits.forEach((edit) => {
    for (let index = edit.start; index < edit.end; index++) values[index] = edit.value;
  });
  return { values, times: parsed.times };
}

function eventsFor(analysis, cause) {
  return analysis.spikes.events.filter((event) => event.cause === cause);
}

test("month names match the interval parser", () => {
  assert.deepEqual(EnergyAnalysis.MONTH_NAMES, EnergyIntervals.MONTH_NAMES);
  assert.deepEqual(EnergyAnalysis.MONTH_SHORT, EnergyIntervals.MONTH_SHORT);
});

test("the sample year has a morning and evening shape, no solar, and no spikes", () => {
  const parsed = EnergyIntervals.parseIntervalsCsv(EnergyIntervals.sampleCsv(2025));
  const analysis = EnergyAnalysis.analyzeUsage(parsed);
  const report = EnergyAnalysis.describeUsage(analysis);

  assert.equal(analysis.hourCount, 8760);
  assert.equal(analysis.dayCount, 365);
  assert.equal(analysis.months.length, 12);
  assert.ok(Math.abs(analysis.annualKwh - parsed.summary.totalKwh) < 1e-6);
  const monthTotal = analysis.months.reduce((sum, month) => sum + month.totalKwh, 0);
  assert.ok(Math.abs(monthTotal - analysis.annualKwh) < 1e-6);
  assert.equal(analysis.days.weekday.count + analysis.days.weekend.count, 365);
  assert.ok(analysis.busiestMonth.averageDailyKwh >= analysis.quietestMonth.averageDailyKwh);
  assert.ok(analysis.loadFactor > 0 && analysis.loadFactor < 1);
  assert.ok(analysis.baseloadKwh < analysis.solar.middayKwh);

  assert.equal(analysis.shape.pattern, "morning-and-evening");
  assert.equal(analysis.shape.morningPeakHour, 7);
  assert.equal(analysis.shape.eveningPeakHour, 18);
  assert.equal(analysis.shape.quietHour, 0);
  assert.equal(analysis.byHour.weekday.length, 24);
  assert.equal(analysis.byHour.weekend.length, 24);
  assert.ok(analysis.byHour.all[18] > analysis.byHour.all[7]);

  assert.equal(analysis.solar.verdict, "unlikely");
  assert.equal(analysis.solar.negativeHours, 0);
  assert.equal(analysis.solar.batteryPossible, false);
  assert.equal(analysis.spikes.eventCount, 0);
  assert.equal(analysis.spikes.hourCount, 0);

  assert.match(report.paragraphs[0], /^This home used [\d,]+ kWh across 365 days/);
  assert.match(report.paragraphs[0], new RegExp(EnergyAnalysis.MONTH_NAMES[analysis.busiestMonth.monthIndex]));
  assert.match(report.paragraphs[1], /07:00/);
  assert.match(report.paragraphs[1], /18:00/);
  assert.equal(report.solar.verdict, "unlikely");
  assert.match(report.solar.paragraphs[0], /Solar is unlikely/);
  assert.match(report.solar.paragraphs[0], /net positive/);
  assert.equal(report.spikes.items.length, 0);
  assert.match(report.spikes.summary, /No hour rises/);
  assert.match(report.profile.caption, /Weekdays average their highest hour at \d{2}:00/);
  assert.equal(report.stats.length, 8);
});

test("a file without timestamps says the calendar is assumed", () => {
  const parsed = flatYear(0.5);
  assert.equal(parsed.hasTimestamps, false);
  const report = EnergyAnalysis.describeUsage(EnergyAnalysis.analyzeUsage(parsed), { assumedCalendar: true });
  assert.match(report.paragraphs[0], /no timestamps/);
  assert.match(report.paragraphs[0], /January 1/);
});

test("a flat year names EV charging, a water heater, cooling, and heat", () => {
  const base = flatYear(0.5);
  const edited = withEdits(base, [
    { start: hourIndex(0, 15, 18), end: hourIndex(0, 15, 22), value: 6 },
    { start: hourIndex(0, 16, 6), end: hourIndex(0, 16, 7), value: 4 },
    { start: hourIndex(0, 20, 5), end: hourIndex(0, 20, 10), value: 2.5 },
    { start: hourIndex(6, 16, 13), end: hourIndex(6, 16, 19), value: 4 },
  ]);
  const analysis = EnergyAnalysis.analyzeUsage(edited);
  const report = EnergyAnalysis.describeUsage(analysis);

  assert.equal(analysis.spikes.eventCount, 4);
  const ev = eventsFor(analysis, "ev");
  const water = eventsFor(analysis, "water-heater");
  const heating = eventsFor(analysis, "heating");
  const cooling = eventsFor(analysis, "cooling");
  assert.equal(ev.length, 1);
  assert.equal(water.length, 1);
  assert.equal(heating.length, 1);
  assert.equal(cooling.length, 1);

  assert.equal(ev[0].hours, 4);
  assert.equal(ev[0].startTime.day, 15);
  assert.equal(ev[0].startTime.hour, 18);
  assert.ok(Math.abs(ev[0].excessKwh - (24 - 2)) < 1e-9);
  assert.match(ev[0].causeDetail, /Level 2/);

  assert.equal(water[0].hours, 1);
  assert.equal(water[0].startTime.hour, 6);
  assert.match(water[0].causeDetail, /water heater/i);

  assert.equal(heating[0].hours, 5);
  assert.equal(heating[0].startTime.hour, 5);
  assert.match(heating[0].causeDetail, /electric heat/i);

  assert.equal(cooling[0].hours, 6);
  assert.equal(cooling[0].startTime.monthIndex, 6);
  assert.equal(cooling[0].startTime.hour, 13);
  assert.match(cooling[0].causeDetail, /air conditioning/i);

  assert.equal(report.spikes.items[0].title.includes("Jan 15, 2025, 18:00"), true);
  assert.match(report.spikes.items[0].cause, /EV charging/);
  assert.match(report.spikes.summary, /4 runs cover 16 hours/);
});

test("a value at the spike threshold stays put, and the next step above it counts", () => {
  const base = flatYear(0.5);
  const edited = withEdits(base, [
    { start: hourIndex(2, 3, 4), end: hourIndex(2, 3, 5), value: 1.75 },
    { start: hourIndex(2, 4, 4), end: hourIndex(2, 4, 5), value: 1.8 },
  ]);
  const analysis = EnergyAnalysis.analyzeUsage(edited);
  assert.equal(analysis.spikes.eventCount, 1);
  assert.equal(analysis.spikes.events[0].hours, 1);
  assert.equal(analysis.spikes.events[0].peakKwh, 1.8);
  assert.equal(analysis.spikes.events[0].cause, "other");
});

test("a gap of one quiet hour splits a run", () => {
  const base = flatYear(0.5);
  const start = hourIndex(3, 2, 1);
  const edited = withEdits(base, [
    { start: start, end: start + 2, value: 5 },
    { start: start + 3, end: start + 4, value: 5 },
  ]);
  const analysis = EnergyAnalysis.analyzeUsage(edited);
  assert.equal(analysis.spikes.eventCount, 2);
  const hours = analysis.spikes.events.map((event) => event.hours).sort((a, b) => a - b);
  assert.deepEqual(hours, [1, 2]);
});

test("daytime exports read as likely solar", () => {
  const base = flatYear(0.8);
  const values = base.values.slice();
  for (let index = 0; index < values.length; index++) {
    const hour = base.times[index].hour;
    if (hour >= 10 && hour <= 15) values[index] = -1.5;
  }
  const analysis = EnergyAnalysis.analyzeUsage({ values, times: base.times });
  const report = EnergyAnalysis.describeUsage(analysis);
  assert.equal(analysis.solar.verdict, "likely");
  assert.ok(analysis.solar.negativeHours > 2000);
  assert.equal(analysis.solar.daytimeNegativeHours, analysis.solar.negativeHours);
  assert.ok(analysis.solar.exportKwh > 3000);
  assert.equal(report.solar.verdictLabel, "Likely");
  assert.match(report.solar.paragraphs.join(" "), /Solar is likely/);
  assert.match(report.solar.paragraphs.join(" "), /rooftop solar/);
});

test("a summer midday dip below the overnight baseload reads as possible solar", () => {
  const base = flatYear(0.8);
  const values = base.values.slice();
  for (let index = 0; index < values.length; index++) {
    const hour = base.times[index].hour;
    const month = base.times[index].monthIndex;
    if (hour < 11 || hour > 14) continue;
    if (month === 11 || month <= 1) values[index] = 1.1;
    if (month >= 5 && month <= 7) values[index] = 0.4;
  }
  const analysis = EnergyAnalysis.analyzeUsage({ values, times: base.times });
  const report = EnergyAnalysis.describeUsage(analysis);
  assert.equal(analysis.solar.negativeHours, 0);
  assert.equal(analysis.solar.summerDip, true);
  assert.ok(analysis.solar.summerMiddayKwh < analysis.baseloadKwh);
  assert.ok(analysis.solar.winterMiddayKwh > analysis.solar.summerMiddayKwh);
  assert.equal(analysis.solar.verdict, "possible");
  assert.match(report.solar.paragraphs[0], /Solar is possible/);
  assert.match(report.solar.paragraphs[0], /Summer middays/);
});

test("overnight exports suggest a battery and do not by themselves suggest solar", () => {
  const base = flatYear(0.8);
  const values = base.values.slice();
  for (let day = 0; day < 20; day++) values[day * 24 + 2] = -1;
  const analysis = EnergyAnalysis.analyzeUsage({ values, times: base.times });
  const report = EnergyAnalysis.describeUsage(analysis);
  assert.equal(analysis.solar.verdict, "unlikely");
  assert.equal(analysis.solar.batteryPossible, true);
  assert.equal(analysis.solar.overnightNegativeHours, 20);
  assert.match(report.solar.paragraphs.join(" "), /battery/);
  assert.match(report.solar.paragraphs.join(" "), /None of them fall between 08:00 and 16:00/);
});

test("a leap-year February keeps 29 days", () => {
  const rows = EnergyIntervals.sampleIntervals(2024).map((row) => row.kwh);
  const analysis = EnergyAnalysis.analyzeUsage(parseYear(rows));
  assert.equal(analysis.dayCount, 366);
  assert.equal(analysis.months[1].days, 29);
  assert.equal(analysis.months[1].monthIndex, 1);
});

test("the page includes the usage analysis", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  for (const token of ["js/analysis.js", 'id="analysis"', 'id="profileChart"', 'id="solarVerdict"', 'id="spikeList"']) {
    assert.ok(html.includes(token), "index.html includes " + token);
  }
});
