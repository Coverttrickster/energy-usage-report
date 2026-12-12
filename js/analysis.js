/*
 * Reads a year of hourly net kWh and describes how the home uses energy.
 * No DOM and no dependencies. The browser and the Node tests both load this file.
 *
 * The series must already be in time order, the way parseIntervalsCsv returns it.
 * Solar and spike results are pattern estimates. They name what the hours resemble.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.EnergyAnalysis = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  // A spike has to clear all three bars. The robust spread flags a wild hour in a tight
  // bucket. The ratio and the kWh floor keep a small overnight wiggle, or a flat bucket
  // whose spread is zero, from qualifying. Only hours above the usual level count.
  const SPIKE_ROBUST_Z = 6;
  const SPIKE_MIN_RATIO = 1.75;
  const SPIKE_MIN_EXCESS_KWH = 1.25;
  const ROBUST_SIGMA = 1.4826;

  // Daytime exports are the strong solar signal. The summer-midday test catches generation
  // that offsets use without pushing the hour negative. 0.05 kWh ignores float dust.
  const EXPORT_FLOOR_KWH = 0.05;
  const SOLAR_DAY_START = 8;
  const SOLAR_DAY_END = 16;
  const MIDDAY_START = 11;
  const MIDDAY_END = 14;
  const SHOWN_RUNS = 6;

  const CAUSE_LABELS = {
    ev: "EV charging",
    "water-heater": "Water heater",
    cooling: "Air conditioning",
    heating: "Electric heat",
    other: "Unspecified",
  };

  function zeros(count) {
    const values = [];
    for (let i = 0; i < count; i++) values.push(0);
    return values;
  }

  function median(values) {
    if (!values.length) return 0;
    const sorted = values.slice().sort(function (a, b) { return a - b; });
    const mid = sorted.length >> 1;
    if (sorted.length % 2 === 1) return sorted[mid];
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function mean(total, count) {
    return count ? total / count : 0;
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function weekdayIndex(time) {
    return new Date(time.ms).getUTCDay();
  }

  function isWeekend(time) {
    const day = weekdayIndex(time);
    return day === 0 || day === 6;
  }

  function isSummer(monthIndex) {
    return monthIndex >= 5 && monthIndex <= 7;
  }

  function isWinter(monthIndex) {
    return monthIndex === 11 || monthIndex <= 1;
  }

  function indexOfMax(values) {
    let best = 0;
    for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
    return best;
  }

  function indexOfMin(values) {
    let best = 0;
    for (let i = 1; i < values.length; i++) if (values[i] < values[best]) best = i;
    return best;
  }

  function indexOfMaxIn(values, start, end) {
    let best = start;
    for (let i = start + 1; i <= end; i++) if (values[i] > values[best]) best = i;
    return best;
  }

  function divideSeries(sums, counts) {
    const means = [];
    for (let i = 0; i < sums.length; i++) means.push(mean(sums[i], counts[i]));
    return means;
  }

  function formatKwh(value, digits) {
    const shown = Math.abs(value) < 1e-9 ? 0 : value;
    return shown.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + " kWh";
  }

  function digitsFor(value) {
    const abs = Math.abs(value);
    if (abs >= 100) return 0;
    if (abs >= 10) return 1;
    return 2;
  }

  function formatClock(hour) {
    return pad2(hour) + ":00";
  }

  function formatStamp(time) {
    return WEEKDAY[weekdayIndex(time)] + " " + MONTH_SHORT[time.monthIndex] + " " + time.day + ", " + time.year + ", " + formatClock(time.hour);
  }

  function percentMore(higher, lower) {
    if (!(lower > 0)) return 0;
    return Math.round(((higher - lower) / lower) * 100);
  }

  function countPhrase(count, singular, plural) {
    return count.toLocaleString("en-US") + " " + (count === 1 ? singular : plural);
  }

  function buildMonths(values, times, count) {
    const months = [];
    let start = 0;
    while (start < count) {
      const monthIndex = times[start].monthIndex;
      const year = times[start].year;
      let total = 0;
      let days = 0;
      let index = start;
      while (index < count && times[index].monthIndex === monthIndex && times[index].year === year) {
        const day = times[index].day;
        total += values[index];
        index += 1;
        while (index < count && times[index].monthIndex === monthIndex && times[index].year === year && times[index].day === day) {
          total += values[index];
          index += 1;
        }
        days += 1;
      }
      months.push({
        monthIndex: monthIndex,
        year: year,
        start: start,
        end: index,
        totalKwh: total,
        days: days,
        averageDailyKwh: mean(total, days),
      });
      start = index;
    }
    return months;
  }

  function extremeMonth(months, wantMax) {
    let best = months[0];
    for (let i = 1; i < months.length; i++) {
      const better = wantMax ? months[i].averageDailyKwh > best.averageDailyKwh : months[i].averageDailyKwh < best.averageDailyKwh;
      if (better) best = months[i];
    }
    return best;
  }

  function seasonOf(months, match) {
    let total = 0;
    let days = 0;
    for (let i = 0; i < months.length; i++) {
      if (!match(months[i].monthIndex)) continue;
      total += months[i].totalKwh;
      days += months[i].days;
    }
    return { totalKwh: total, days: days, averageDailyKwh: mean(total, days) };
  }

  function dominantSeason(winter, summer) {
    if (!(winter.days && summer.days && winter.averageDailyKwh > 0 && summer.averageDailyKwh > 0)) return "balanced";
    const higher = Math.max(winter.averageDailyKwh, summer.averageDailyKwh);
    const lower = Math.min(winter.averageDailyKwh, summer.averageDailyKwh);
    if ((higher - lower) / lower < 0.08) return "balanced";
    return winter.averageDailyKwh > summer.averageDailyKwh ? "winter" : "summer";
  }

  function summarizeDays(values, times, count) {
    const groups = {
      weekday: { count: 0, totalKwh: 0, averageKwh: 0 },
      weekend: { count: 0, totalKwh: 0, averageKwh: 0 },
    };
    let index = 0;
    while (index < count) {
      const day = times[index].day;
      const monthIndex = times[index].monthIndex;
      const year = times[index].year;
      const weekend = isWeekend(times[index]);
      let total = 0;
      while (index < count && times[index].day === day && times[index].monthIndex === monthIndex && times[index].year === year) {
        total += values[index];
        index += 1;
      }
      const group = groups[weekend ? "weekend" : "weekday"];
      group.count += 1;
      group.totalKwh += total;
    }
    groups.weekday.averageKwh = mean(groups.weekday.totalKwh, groups.weekday.count);
    groups.weekend.averageKwh = mean(groups.weekend.totalKwh, groups.weekend.count);
    return groups;
  }

  function buildProfiles(values, times, count) {
    const sums = { weekday: zeros(24), weekend: zeros(24), all: zeros(24) };
    const counts = { weekday: zeros(24), weekend: zeros(24), all: zeros(24) };
    for (let i = 0; i < count; i++) {
      const hour = times[i].hour;
      if (hour < 0 || hour > 23) continue;
      const key = isWeekend(times[i]) ? "weekend" : "weekday";
      sums[key][hour] += values[i];
      counts[key][hour] += 1;
      sums.all[hour] += values[i];
      counts.all[hour] += 1;
    }
    return {
      weekday: divideSeries(sums.weekday, counts.weekday),
      weekend: divideSeries(sums.weekend, counts.weekend),
      all: divideSeries(sums.all, counts.all),
    };
  }

  function dailyShape(byHour) {
    const means = byHour.all;
    const morningPeakHour = indexOfMaxIn(means, 5, 10);
    const afternoonPeakHour = indexOfMaxIn(means, 12, 16);
    const eveningPeakHour = indexOfMaxIn(means, 16, 21);
    const quietHour = indexOfMin(means);
    const dayMax = indexOfMax(means);
    const morning = means[morningPeakHour];
    const evening = means[eveningPeakHour];
    const quiet = means[quietHour];
    let pattern = "evening";
    if (dayMax >= 12 && dayMax <= 16 && means[dayMax] >= evening && morning < means[dayMax] * 0.9) pattern = "afternoon";
    else if (morning > evening * 1.1 && morning > quiet * 1.35) pattern = "morning";
    else if (morning > quiet * 1.35 && evening > morning * 1.1) pattern = "morning-and-evening";
    else if (dayMax <= 10) pattern = "morning";
    return {
      pattern: pattern,
      morningPeakHour: morningPeakHour,
      afternoonPeakHour: afternoonPeakHour,
      eveningPeakHour: eveningPeakHour,
      quietHour: quietHour,
      weekdayPeakHour: indexOfMax(byHour.weekday),
      weekendPeakHour: indexOfMax(byHour.weekend),
    };
  }

  function overnightBaseload(values, times, count) {
    const nonNegative = [];
    const all = [];
    for (let i = 0; i < count; i++) {
      if (times[i].hour > 4) continue;
      all.push(values[i]);
      if (values[i] >= 0) nonNegative.push(values[i]);
    }
    // Prefer hours that are still importing. A battery exporting overnight would otherwise
    // pull the always-on estimate below zero.
    if (nonNegative.length >= 100) return median(nonNegative);
    return median(all);
  }

  function assessSolar(values, times, count, baseloadKwh) {
    let negativeHours = 0;
    let daytimeNegativeHours = 0;
    let overnightNegativeHours = 0;
    let exportKwh = 0;
    let middayTotal = 0;
    let middayCount = 0;
    let summerTotal = 0;
    let summerCount = 0;
    let winterTotal = 0;
    let winterCount = 0;

    for (let i = 0; i < count; i++) {
      const hour = times[i].hour;
      const value = values[i];
      if (value < -EXPORT_FLOOR_KWH) {
        negativeHours += 1;
        exportKwh += -value;
        if (hour >= SOLAR_DAY_START && hour <= SOLAR_DAY_END) daytimeNegativeHours += 1;
        if (hour <= 5 || hour >= 21) overnightNegativeHours += 1;
      }
      if (hour >= MIDDAY_START && hour <= MIDDAY_END) {
        middayTotal += value;
        middayCount += 1;
        if (isSummer(times[i].monthIndex)) {
          summerTotal += value;
          summerCount += 1;
        } else if (isWinter(times[i].monthIndex)) {
          winterTotal += value;
          winterCount += 1;
        }
      }
    }

    const middayKwh = mean(middayTotal, middayCount);
    const summerMiddayKwh = mean(summerTotal, summerCount);
    const winterMiddayKwh = mean(winterTotal, winterCount);
    const daytimeShare = negativeHours ? daytimeNegativeHours / negativeHours : 0;
    const summerDip = baseloadKwh >= 0 && summerCount >= 24 && winterCount >= 24
      && summerMiddayKwh < baseloadKwh * 0.85
      && winterMiddayKwh - summerMiddayKwh >= 0.15;
    const strongExports = negativeHours >= 40 && daytimeShare >= 0.7;
    const someExports = negativeHours >= 12 && daytimeShare >= 0.6;

    let verdict = "unlikely";
    if (strongExports || (summerDip && negativeHours >= 24 && daytimeShare >= 0.65)) verdict = "likely";
    else if (someExports || summerDip) verdict = "possible";

    return {
      verdict: verdict,
      summerDip: summerDip,
      negativeHours: negativeHours,
      daytimeNegativeHours: daytimeNegativeHours,
      overnightNegativeHours: overnightNegativeHours,
      exportKwh: exportKwh,
      middayKwh: middayKwh,
      summerMiddayKwh: summerMiddayKwh,
      winterMiddayKwh: winterMiddayKwh,
      batteryPossible: overnightNegativeHours >= 15,
    };
  }

  function spikeThreshold(bucket) {
    const center = median(bucket);
    const deviations = bucket.map(function (value) { return Math.abs(value - center); });
    const spread = median(deviations);
    return Math.max(center + SPIKE_ROBUST_Z * ROBUST_SIGMA * spread, center * SPIKE_MIN_RATIO, center + SPIKE_MIN_EXCESS_KWH);
  }

  function causeScores(event) {
    const hours = event.hours;
    const average = event.totalKwh / hours;
    const peak = event.peakKwh;
    const flatness = peak / Math.max(average, 1e-9);
    const startHour = event.startTime.hour;
    const monthIndex = event.startTime.monthIndex;
    const flat = flatness <= 1.4;
    const scores = { ev: 0, "water-heater": 0, cooling: 0, heating: 0 };

    // Level 2: a few fairly flat hours at several kW, most often in the evening.
    if (hours >= 2 && hours <= 6 && average >= 3 && average <= 12 && flat) {
      scores.ev += 2;
      if (startHour >= 17 || startHour <= 1) scores.ev += 2;
      if (average >= 5) scores.ev += 1;
      if (hours <= 5) scores.ev += 1;
    }
    // Level 1: a long, low, flat overnight run.
    if (hours >= 6 && hours <= 12 && average >= 1.1 && average <= 1.9 && flatness <= 1.3 && (startHour >= 20 || startHour <= 5)) {
      scores.ev += 4;
    }
    if (hours <= 2 && average >= 2.5 && peak >= 3 && peak <= 6.5) {
      scores["water-heater"] += 3;
      if ((startHour >= 5 && startHour <= 9) || (startHour >= 17 && startHour <= 21)) scores["water-heater"] += 1;
    }
    if (hours >= 3 && average >= 1.5) {
      if (isSummer(monthIndex) && startHour >= 11 && startHour <= 19) scores.cooling += 4;
      if (isWinter(monthIndex) && (startHour <= 9 || startHour >= 16)) scores.heating += 4;
    }
    return { scores: scores, average: average, flatness: flatness };
  }

  function pickCause(event) {
    const scored = causeScores(event);
    const names = ["ev", "water-heater", "cooling", "heating"];
    let best = 0;
    const tied = [];
    for (let i = 0; i < names.length; i++) best = Math.max(best, scored.scores[names[i]]);
    if (best >= 3) {
      for (let i = 0; i < names.length; i++) {
        if (scored.scores[names[i]] === best) tied.push(names[i]);
      }
    }
    let cause = "other";
    if (tied.length === 1) cause = tied[0];
    else if (tied.length > 1) cause = breakCauseTie(tied, scored.average, scored.flatness);
    return {
      cause: cause,
      causeLabel: CAUSE_LABELS[cause],
      causeDetail: causeDetail(cause, event, scored.average),
    };
  }

  function breakCauseTie(tied, average, flatness) {
    const flatHigh = average >= 5 && flatness <= 1.25;
    if (flatHigh && tied.indexOf("ev") !== -1) return "ev";
    if (tied.indexOf("cooling") !== -1) return "cooling";
    if (tied.indexOf("heating") !== -1) return "heating";
    if (tied.indexOf("ev") !== -1) return "ev";
    return tied[0];
  }

  function causeDetail(cause, event, average) {
    const hours = event.hours;
    const level = formatKwh(average, average >= 10 ? 1 : 2);
    const peak = formatKwh(event.peakKwh, event.peakKwh >= 10 ? 1 : 2);
    if (cause === "ev" && average >= 3) {
      return "The run averages " + level + " an hour for " + countPhrase(hours, "hour", "hours") + ", and the hours stay near that level. That fits a Level 2 charge.";
    }
    if (cause === "ev") {
      return "The run averages " + level + " an hour across " + countPhrase(hours, "hour", "hours") + " overnight. That fits a Level 1 charge.";
    }
    if (cause === "water-heater") {
      return "The run is " + countPhrase(hours, "hour", "hours") + " and peaks at " + peak + ". That fits an electric water heater cycle.";
    }
    if (cause === "cooling") {
      return "The run lasts " + countPhrase(hours, "hour", "hours") + ", starting at " + formatClock(event.startTime.hour) + ", in the cooling season. That fits air conditioning.";
    }
    if (cause === "heating") {
      return "The run lasts " + countPhrase(hours, "hour", "hours") + ", starting at " + formatClock(event.startTime.hour) + ", in the heating season. That fits electric heat.";
    }
    return "The length, level, and start hour leave this run unnamed. It does not line up with an EV charge, a water heater cycle, or seasonal heating and cooling.";
  }

  function findSpikes(values, times, count) {
    const buckets = [];
    for (let i = 0; i < 168; i++) buckets.push([]);
    for (let i = 0; i < count; i++) {
      const hour = times[i].hour;
      if (hour < 0 || hour > 23) continue;
      buckets[weekdayIndex(times[i]) * 24 + hour].push(values[i]);
    }
    const thresholds = buckets.map(spikeThreshold);
    const centers = buckets.map(median);
    const flagged = [];
    for (let i = 0; i < count; i++) {
      const hour = times[i].hour;
      const bucket = hour >= 0 && hour <= 23 ? weekdayIndex(times[i]) * 24 + hour : -1;
      flagged.push(bucket >= 0 && values[i] > thresholds[bucket]);
    }

    const events = [];
    let index = 0;
    while (index < count) {
      if (!flagged[index]) {
        index += 1;
        continue;
      }
      const start = index;
      let total = 0;
      let typical = 0;
      let peakKwh = values[index];
      let peakIndex = index;
      while (index < count && flagged[index]) {
        total += values[index];
        const hour = times[index].hour;
        typical += centers[weekdayIndex(times[index]) * 24 + hour];
        if (values[index] > peakKwh) {
          peakKwh = values[index];
          peakIndex = index;
        }
        index += 1;
      }
      const event = {
        startIndex: start,
        endIndex: index,
        hours: index - start,
        totalKwh: total,
        typicalKwh: typical,
        excessKwh: total - typical,
        peakKwh: peakKwh,
        peakIndex: peakIndex,
        startTime: times[start],
      };
      const cause = pickCause(event);
      event.cause = cause.cause;
      event.causeLabel = cause.causeLabel;
      event.causeDetail = cause.causeDetail;
      events.push(event);
    }

    events.sort(function (a, b) {
      if (b.excessKwh !== a.excessKwh) return b.excessKwh - a.excessKwh;
      return a.startIndex - b.startIndex;
    });
    let hourCount = 0;
    let excessKwh = 0;
    for (let i = 0; i < events.length; i++) {
      hourCount += events[i].hours;
      excessKwh += events[i].excessKwh;
    }
    return { hourCount: hourCount, eventCount: events.length, excessKwh: excessKwh, events: events };
  }

  function analyzeUsage(series) {
    const values = series.values;
    const times = series.times;
    const count = Math.min(values.length, times.length);
    if (!count) return null;

    let annualKwh = 0;
    let peakIndex = 0;
    for (let i = 0; i < count; i++) {
      annualKwh += values[i];
      if (values[i] > values[peakIndex]) peakIndex = i;
    }
    const months = buildMonths(values, times, count);
    const winter = seasonOf(months, isWinter);
    const summer = seasonOf(months, isSummer);
    const byHour = buildProfiles(values, times, count);
    const peakKwh = values[peakIndex];
    const averageHourKwh = annualKwh / count;
    const baseloadKwh = overnightBaseload(values, times, count);
    const dayCount = months.reduce(function (sum, month) { return sum + month.days; }, 0);

    return {
      annualKwh: annualKwh,
      hourCount: count,
      dayCount: dayCount,
      averageDailyKwh: mean(annualKwh, dayCount),
      averageHourKwh: averageHourKwh,
      baseloadKwh: baseloadKwh,
      peakKwh: peakKwh,
      peakIndex: peakIndex,
      peakTime: times[peakIndex],
      loadFactor: peakKwh > 0 ? averageHourKwh / peakKwh : 0,
      days: summarizeDays(values, times, count),
      months: months,
      busiestMonth: extremeMonth(months, true),
      quietestMonth: extremeMonth(months, false),
      seasons: {
        winter: winter,
        summer: summer,
        dominant: dominantSeason(winter, summer),
      },
      byHour: byHour,
      shape: dailyShape(byHour),
      solar: assessSolar(values, times, count, baseloadKwh),
      spikes: findSpikes(values, times, count),
    };
  }

  function monthDaily(month) {
    const year = month.year == null ? "" : " " + month.year;
    return MONTH_NAMES[month.monthIndex] + year + " at " + formatKwh(month.averageDailyKwh, 1) + " a day";
  }

  function weekdaySentence(weekday, weekend) {
    const percent = percentMore(Math.max(weekday, weekend), Math.min(weekday, weekend));
    if (percent < 5) return "Weekdays and weekends use about the same amount per day.";
    if (weekend >= weekday) return "Weekends use about " + percent + "% more per day than weekdays.";
    return "Weekdays use about " + percent + "% more per day than weekends.";
  }

  function comparisonSentence(higherLabel, higher, lowerLabel, lower, similarText, minPercent) {
    const percent = percentMore(Math.max(higher, lower), Math.min(higher, lower));
    const smallest = minPercent == null ? 1 : minPercent;
    if (percent < smallest) return similarText;
    if (higher >= lower) return "A " + higherLabel + " uses about " + percent + "% more than a " + lowerLabel + ".";
    return "A " + lowerLabel + " uses about " + percent + "% more than a " + higherLabel + ".";
  }

  function shapeSentence(analysis) {
    const shape = analysis.shape;
    const means = analysis.byHour.all;
    if (shape.pattern === "afternoon") {
      return "On a typical day, use peaks in the afternoon, around " + formatClock(shape.afternoonPeakHour) + " (" + formatKwh(means[shape.afternoonPeakHour], 2) + ").";
    }
    if (shape.pattern === "morning") {
      return "On a typical day, use peaks in the morning, around " + formatClock(shape.morningPeakHour) + " (" + formatKwh(means[shape.morningPeakHour], 2) + ").";
    }
    if (shape.pattern === "morning-and-evening") {
      return "On a typical day, use rises around " + formatClock(shape.morningPeakHour) + " (" + formatKwh(means[shape.morningPeakHour], 2) + ") and again around " + formatClock(shape.eveningPeakHour) + " (" + formatKwh(means[shape.eveningPeakHour], 2) + ").";
    }
    return "On a typical day, use peaks in the evening, around " + formatClock(shape.eveningPeakHour) + " (" + formatKwh(means[shape.eveningPeakHour], 2) + ").";
  }

  function seasonSentence(seasons) {
    if (seasons.dominant === "balanced") return "Summer and winter days use a similar amount.";
    return comparisonSentence(
      "summer day",
      seasons.summer.averageDailyKwh,
      "winter day",
      seasons.winter.averageDailyKwh,
      "Summer and winter days use a similar amount."
    );
  }

  function describeParagraphs(analysis, assumedCalendar) {
    const busiest = analysis.busiestMonth;
    const quietest = analysis.quietestMonth;
    const monthSpread = quietest.averageDailyKwh > 0
      ? (busiest.averageDailyKwh - quietest.averageDailyKwh) / quietest.averageDailyKwh
      : 0;
    let months = "Each month lands near " + formatKwh(analysis.averageDailyKwh, 1) + " a day.";
    if (monthSpread >= 0.02) {
      months = "The heaviest month is " + monthDaily(busiest) + ", and the lightest is " + monthDaily(quietest) + ".";
    }
    let first = "This home used " + formatKwh(analysis.annualKwh, 0) + " across " + countPhrase(analysis.dayCount, "day", "days") + ", about " + formatKwh(analysis.averageDailyKwh, 1) + " a day. " + months;
    if (assumedCalendar) first += " The file has no timestamps, so this calendar starts on January 1.";

    const weekday = analysis.days.weekday.averageKwh;
    const weekend = analysis.days.weekend.averageKwh;
    const second = shapeSentence(analysis)
      + " The quietest hour is " + formatClock(analysis.shape.quietHour) + ", and the overnight baseload is " + formatKwh(analysis.baseloadKwh, 2) + "."
      + " " + weekdaySentence(weekday, weekend)
      + " " + seasonSentence(analysis.seasons);
    return [first, second];
  }

  function exportSentence(solar) {
    const daytime = solar.daytimeNegativeHours === solar.negativeHours
      ? "All of them fall between 08:00 and 16:00."
      : countPhrase(solar.daytimeNegativeHours, "of them falls", "of them fall") + " between 08:00 and 16:00.";
    return countPhrase(solar.negativeHours, "hour exports", "hours export") + " energy, " + formatKwh(solar.exportKwh, 0) + " in total. " + daytime;
  }

  function describeSolar(analysis) {
    const solar = analysis.solar;
    const paragraphs = [];
    if (solar.verdict === "likely") {
      paragraphs.push("Solar is likely. " + exportSentence(solar) + " Daytime exports of that scale point to rooftop solar.");
    } else if (solar.verdict === "possible" && solar.summerDip) {
      paragraphs.push(
        "Solar is possible. Summer middays average " + formatKwh(solar.summerMiddayKwh, 2)
        + ", below the overnight baseload of " + formatKwh(analysis.baseloadKwh, 2)
        + " and below winter middays at " + formatKwh(solar.winterMiddayKwh, 2)
        + ". Generation that covers part of the daytime load leaves that shape."
      );
      if (solar.negativeHours) paragraphs.push(exportSentence(solar));
    } else if (solar.verdict === "possible") {
      paragraphs.push("Solar is possible. " + exportSentence(solar));
    } else if (solar.negativeHours === 0) {
      paragraphs.push(
        "Solar is unlikely. Every hour is net positive. Midday averages " + formatKwh(solar.middayKwh, 2)
        + ", and the overnight baseload is " + formatKwh(analysis.baseloadKwh, 2) + "."
      );
    } else {
      const placed = solar.daytimeNegativeHours
        ? countPhrase(solar.daytimeNegativeHours, "of them falls", "of them fall") + " between 08:00 and 16:00."
        : "None of them fall between 08:00 and 16:00.";
      paragraphs.push("Solar is unlikely. " + countPhrase(solar.negativeHours, "hour is", "hours are") + " negative. " + placed);
    }
    if (solar.batteryPossible) {
      paragraphs.push(countPhrase(solar.overnightNegativeHours, "overnight hour is", "overnight hours are") + " negative. That can mean a battery is discharging to the grid.");
    }
    return {
      verdict: solar.verdict,
      verdictLabel: solar.verdict === "likely" ? "Likely" : solar.verdict === "possible" ? "Possible" : "Unlikely",
      paragraphs: paragraphs,
    };
  }

  function describeSpikes(spikes) {
    if (!spikes.eventCount) {
      return {
        summary: "No hour rises far enough above the usual level for that hour of the week to count as a spike.",
        items: [],
      };
    }
    const listed = Math.min(SHOWN_RUNS, spikes.events.length);
    let summary = countPhrase(spikes.eventCount, "run covers", "runs cover") + " "
      + countPhrase(spikes.hourCount, "hour", "hours") + ", "
      + formatKwh(spikes.excessKwh, digitsFor(spikes.excessKwh)) + " above the usual level for those hours.";
    if (spikes.eventCount > listed) summary += " The largest " + listed + " are listed.";
    const items = [];
    for (let i = 0; i < listed; i++) {
      const event = spikes.events[i];
      items.push({
        title: formatStamp(event.startTime) + ", " + countPhrase(event.hours, "hour", "hours"),
        meta: "Peak " + formatKwh(event.peakKwh, 2) + ", " + formatKwh(event.excessKwh, 2) + " above the usual " + formatKwh(event.typicalKwh, 2) + " for these hours",
        cause: "Possible cause: " + event.causeLabel + ". " + event.causeDetail,
      });
    }
    return { summary: summary, items: items };
  }

  function describeProfile(analysis) {
    const shape = analysis.shape;
    const weekday = analysis.byHour.weekday;
    const weekend = analysis.byHour.weekend;
    const caption = "Weekdays average their highest hour at " + formatClock(shape.weekdayPeakHour)
      + " (" + formatKwh(weekday[shape.weekdayPeakHour], 2) + "). Weekends average their highest hour at "
      + formatClock(shape.weekendPeakHour) + " (" + formatKwh(weekend[shape.weekendPeakHour], 2) + ").";
    return {
      caption: caption,
      ariaLabel: "Average hourly use by hour of day. " + caption,
    };
  }

  function describeUsage(analysis, options) {
    const assumedCalendar = Boolean(options && options.assumedCalendar);
    const loadPercent = Math.round(analysis.loadFactor * 100);
    return {
      paragraphs: describeParagraphs(analysis, assumedCalendar),
      stats: [
        { label: "Typical day", value: formatKwh(analysis.averageDailyKwh, 1) },
        { label: "Overnight baseload", value: formatKwh(analysis.baseloadKwh, 2) },
        { label: "Peak hour", value: formatKwh(analysis.peakKwh, 2) },
        { label: "Average vs peak", value: loadPercent + "% of peak" },
        { label: "Weekday", value: formatKwh(analysis.days.weekday.averageKwh, 1) },
        { label: "Weekend day", value: formatKwh(analysis.days.weekend.averageKwh, 1) },
        { label: "Heaviest month", value: MONTH_NAMES[analysis.busiestMonth.monthIndex] + " " + analysis.busiestMonth.year },
        { label: "Lightest month", value: MONTH_NAMES[analysis.quietestMonth.monthIndex] + " " + analysis.quietestMonth.year },
      ],
      profile: describeProfile(analysis),
      solar: describeSolar(analysis),
      spikes: describeSpikes(analysis.spikes),
    };
  }

  return {
    analyzeUsage: analyzeUsage,
    describeUsage: describeUsage,
    MONTH_NAMES: MONTH_NAMES,
    MONTH_SHORT: MONTH_SHORT,
  };
});
