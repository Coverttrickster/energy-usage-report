/*
 * Reads an 8,760-hour interval CSV for the Energy Usage Report.
 * No DOM and no dependencies. The browser and the Node tests both load this file.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.EnergyIntervals = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const HOURS_PER_YEAR = 8760;
  const HOURS_PER_LEAP_YEAR = 8784;
  const HOUR_MS = 3600 * 1000;
  const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  function splitCsvLine(line, delimiter) {
    const fields = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        fields.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    fields.push(current.trim());
    while (fields.length > 1 && fields[fields.length - 1] === "") fields.pop();
    return fields;
  }

  function detectDelimiter(line) {
    if (line.indexOf("\t") !== -1) return "\t";
    if (line.indexOf(";") !== -1 && line.indexOf(",") === -1) return ";";
    return ",";
  }

  function normalizeHeader(value) {
    return String(value || "").toLowerCase().replace(/[_\-/]+/g, " ").replace(/[()[\]]/g, " ").replace(/\s+/g, " ").trim();
  }

  // "1,234.5" and, for semicolon files, "1,5" are both numbers.
  function parseNumber(text, decimalComma) {
    let raw = String(text == null ? "" : text).trim().replace(/\s+/g, "");
    if (!raw) return null;
    if (decimalComma) raw = raw.replace(",", ".");
    else raw = raw.replace(/,(?=\d{3}(\D|$))/g, "");
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(raw)) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  const MONTH_INDEX = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  function makeTime(year, monthIndex, day, hour, minute) {
    if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    const ms = Date.UTC(year, monthIndex, day, hour, minute);
    const check = new Date(ms);
    if (check.getUTCMonth() !== monthIndex || check.getUTCDate() !== day) return null;
    return { year, monthIndex, day, hour, minute, ms };
  }

  // Wall-clock time only: a trailing zone such as Z or -08:00 is dropped, not converted.
  function parseTimestamp(text) {
    const raw = String(text || "").trim().replace(/(?:\.\d+)?\s*(?:Z|UTC|GMT|[+-]\d{2}:?\d{2})$/i, "").trim();
    if (!raw) return null;
    let match = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]+(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([AaPp]\.?[Mm]\.?)?)?$/);
    if (match) {
      return makeTime(+match[1], +match[2] - 1, +match[3], applyMeridiem(+(match[4] || 0), match[6]), +(match[5] || 0));
    }
    match = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:[ T,]+(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([AaPp]\.?[Mm]\.?)?)?$/);
    if (match) {
      const year = match[3].length === 2 ? 2000 + +match[3] : +match[3];
      return makeTime(year, +match[1] - 1, +match[2], applyMeridiem(+(match[4] || 0), match[6]), +(match[5] || 0));
    }
    match = raw.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -](\d{4})(?:[ T,]+(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([AaPp]\.?[Mm]\.?)?)?$/);
    if (match) {
      const monthIndex = MONTH_INDEX[match[2].toLowerCase()];
      if (monthIndex == null) return null;
      return makeTime(+match[3], monthIndex, +match[1], applyMeridiem(+(match[4] || 0), match[6]), +(match[5] || 0));
    }
    return null;
  }

  function applyMeridiem(hour, meridiem) {
    if (!meridiem) return hour;
    const pm = meridiem.toLowerCase().startsWith("p");
    if (hour === 12) return pm ? 12 : 0;
    return pm ? hour + 12 : hour;
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function formatTime(time) {
    return MONTH_SHORT[time.monthIndex] + " " + time.day + ", " + time.year + ", " + pad2(time.hour) + ":" + pad2(time.minute);
  }

  function isDateHeader(name) {
    return /^(date|day|interval date|start date)$/.test(name);
  }

  function isTimeHeader(name) {
    return /^(time|hour|start time|interval start|start|time start|hour ending|interval)$/.test(name);
  }

  function isDatetimeHeader(name) {
    if (/duration/.test(name)) return false;
    return /datetime|timestamp|date time|start datetime/.test(name) || (/\bdate\b/.test(name) && /\btime\b/.test(name));
  }

  // Incoming (grid import) wins over a plain usage column, then net usage. Export and cost columns are never the load.
  function usageRank(name) {
    if (/\bcost\b|\bprice\b|\$|\boutgoing\b|\bexport|\bgeneration\b|\bproduced\b|\bsent\b|\bdemand\b|\btemperature\b/.test(name)) return 0;
    if (/\bincoming\b|\bimport|\bdelivered\b|\breceived\b|\bgrid use\b/.test(name)) return 4;
    if (/\bnet\b/.test(name)) return /\busage\b|\bkwh\b|\bwh\b|\benergy\b|\bconsumption\b|\bload\b/.test(name) ? 2 : 0;
    if (/\bkwh\b|\bk wh\b|\bconsumption\b|\busage\b|\bload\b|\benergy\b|\buse\b|\bkilowatt hours?\b/.test(name)) return 3;
    return 0;
  }

  function unitScaleToKwh(name) {
    if (/\bmwh\b/.test(name)) return 1000;
    if (/\bkwh\b|\bk wh\b/.test(name)) return 1;
    if (/\bwh\b/.test(name)) return 0.001;
    return null;
  }

  function calendarHours(year, count) {
    const times = [];
    const start = Date.UTC(year, 0, 1);
    for (let i = 0; i < count; i++) {
      const date = new Date(start + i * HOUR_MS);
      times.push({
        year: date.getUTCFullYear(),
        monthIndex: date.getUTCMonth(),
        day: date.getUTCDate(),
        hour: date.getUTCHours(),
        minute: date.getUTCMinutes(),
        ms: date.getTime(),
      });
    }
    return times;
  }

  function monthStarts(times) {
    const starts = [];
    for (let i = 0; i < times.length; i++) {
      if (i === 0 || times[i].monthIndex !== times[i - 1].monthIndex || times[i].year !== times[i - 1].year) {
        starts.push({ index: i, monthIndex: times[i].monthIndex, year: times[i].year });
      }
    }
    return starts;
  }

  function sameNetBucket(a, b, bucket) {
    if (a.year !== b.year || a.monthIndex !== b.monthIndex) return false;
    if (bucket === "day" && a.day !== b.day) return false;
    return true;
  }

  // Sums hourly net kWh for the chart. bucket is "month", "day", or "hour".
  // start is inclusive and end is exclusive. Each bar covers hours [start, end) and its value is their sum.
  function aggregateNetUsage(values, times, start, end, bucket) {
    const bars = [];
    const first = Math.max(0, start);
    const last = Math.min(end, values.length);
    if (first >= last) return bars;
    if (bucket !== "month" && bucket !== "day") {
      for (let i = first; i < last; i++) bars.push({ start: i, end: i + 1, value: values[i], time: times[i] });
      return bars;
    }
    let barStart = first;
    for (let i = first + 1; i <= last; i++) {
      if (i !== last && sameNetBucket(times[i - 1], times[i], bucket)) continue;
      let value = 0;
      for (let j = barStart; j < i; j++) value += values[j];
      bars.push({ start: barStart, end: i, value: value, time: times[barStart] });
      barStart = i;
    }
    return bars;
  }

  function parseIntervalsCsv(text) {
    const lines = String(text || "").replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
    const rows = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith("#")) continue;
      rows.push({ line, lineNumber: i + 1 });
    }
    if (!rows.length) return { error: "The file is empty." };

    const delimiter = detectDelimiter(rows[0].line);
    const decimalComma = delimiter === ";";
    const cells = rows.map((row) => splitCsvLine(row.line, delimiter));

    // A first row is a header when it has text that is neither a number nor a timestamp.
    const firstRowIsHeader = cells[0].some((cell) => cell !== "" && parseNumber(cell, decimalComma) == null && !parseTimestamp(cell));
    const header = firstRowIsHeader ? cells[0].map(normalizeHeader) : null;
    const dataRows = firstRowIsHeader ? rows.slice(1) : rows;
    const dataCells = firstRowIsHeader ? cells.slice(1) : cells;
    if (!dataRows.length) return { error: "The file only has a header row." };

    const columnCount = Math.max.apply(null, dataCells.map((row) => row.length));
    let valueIndex = -1;
    let timeIndex = -1;
    let dateIndex = -1;
    let unitIndex = -1;

    if (header) {
      let bestRank = 0;
      header.forEach((name, index) => {
        const rank = usageRank(name);
        if (rank > bestRank) {
          bestRank = rank;
          valueIndex = index;
        }
        if (timeIndex === -1 && (isDatetimeHeader(name) || isTimeHeader(name))) timeIndex = index;
        if (dateIndex === -1 && isDateHeader(name)) dateIndex = index;
        if (unitIndex === -1 && /^(units?|uom)$/.test(name)) unitIndex = index;
      });
      if (dateIndex === timeIndex) dateIndex = -1;
      if (valueIndex === -1) {
        const unlabeled = header.map((name, index) => index).filter((index) => index !== timeIndex && index !== dateIndex && index !== unitIndex);
        if (unlabeled.length === 1) valueIndex = unlabeled[0];
      }
      if (valueIndex === -1) {
        return { error: "Could not find a kWh column in the header: " + rows[0].line + ". Name the usage column kWh, Usage, or Consumption." };
      }
    } else if (columnCount === 1) {
      valueIndex = 0;
    } else if (columnCount === 2) {
      if (parseTimestamp(dataCells[0][0]) && parseNumber(dataCells[0][1], decimalComma) != null) {
        timeIndex = 0;
        valueIndex = 1;
      } else if (parseTimestamp(dataCells[0][1]) && parseNumber(dataCells[0][0], decimalComma) != null) {
        timeIndex = 1;
        valueIndex = 0;
      } else {
        return { error: "Could not tell which column is the timestamp and which is kWh on line " + dataRows[0].lineNumber + ": " + dataRows[0].line };
      }
    } else {
      return { error: "This file has " + columnCount + " columns and no header row. Add a header that names the timestamp and kWh columns, or use one kWh column." };
    }

    let headerScale = null;
    const headerCells = header ? splitCsvLine(rows[0].line, delimiter) : [];
    const valueName = headerCells[valueIndex] || "";
    if (header) headerScale = unitScaleToKwh(header[valueIndex]);

    const values = [];
    const times = [];
    // A lone "hour" or "time" column that is not a full timestamp (an hour index, or a clock time with no date) is not used for the timeline.
    if (timeIndex >= 0 && dateIndex === -1 && !parseTimestamp(dataCells[0][timeIndex])) timeIndex = -1;
    let hasTimestamps = timeIndex >= 0 || dateIndex >= 0;
    const badValues = [];
    let convertedUnits = false;
    for (let i = 0; i < dataRows.length; i++) {
      const row = dataCells[i];
      const value = parseNumber(row[valueIndex], decimalComma);
      if (value == null) {
        badValues.push("line " + dataRows[i].lineNumber + ": " + dataRows[i].line);
        continue;
      }
      let rowScale = headerScale;
      if (unitIndex >= 0 && row[unitIndex]) {
        const unitScale = unitScaleToKwh(normalizeHeader(row[unitIndex]));
        if (unitScale != null) rowScale = unitScale;
      }
      if (rowScale != null && rowScale !== 1) convertedUnits = true;
      values.push(value * (rowScale == null ? 1 : rowScale));

      if (hasTimestamps) {
        const stampText = dateIndex >= 0 && timeIndex >= 0 ? (row[dateIndex] || "") + " " + (row[timeIndex] || "") : row[timeIndex >= 0 ? timeIndex : dateIndex];
        const time = parseTimestamp(stampText);
        if (!time) return { error: "Could not read the timestamp on line " + dataRows[i].lineNumber + ": " + dataRows[i].line };
        times.push(time);
      }
    }
    if (badValues.length) {
      const more = badValues.length > 3 ? " (and " + (badValues.length - 3) + " more)" : "";
      return { error: "Could not read a kWh number on " + badValues.slice(0, 3).join("; ") + more + "." };
    }

    const count = values.length;
    if (count !== HOURS_PER_YEAR && count !== HOURS_PER_LEAP_YEAR) {
      return { error: "Expected 8,760 hourly rows (one year), or 8,784 for a leap year. This file has " + count.toLocaleString("en-US") + " data " + (count === 1 ? "row" : "rows") + "." };
    }

    const notes = [];
    if (count === HOURS_PER_LEAP_YEAR) notes.push("This file has 8,784 hours, a leap year.");
    if (convertedUnits) notes.push("Values were converted to kWh from the unit column or the unit in the column name.");

    let outOfOrder = false;
    if (hasTimestamps) {
      for (let i = 1; i < times.length; i++) {
        if (times[i].ms < times[i - 1].ms) outOfOrder = true;
      }
      if (outOfOrder) {
        const order = values.map((value, index) => index).sort((a, b) => times[a].ms - times[b].ms || a - b);
        const sortedValues = order.map((index) => values[index]);
        const sortedTimes = order.map((index) => times[index]);
        for (let i = 0; i < count; i++) {
          values[i] = sortedValues[i];
          times[i] = sortedTimes[i];
        }
        notes.push("The rows were not in time order, so they were sorted by timestamp.");
      }

      let gaps = 0;
      let repeats = 0;
      for (let i = 1; i < times.length; i++) {
        const step = times[i].ms - times[i - 1].ms;
        if (step === 0) repeats += 1;
        else if (step !== HOUR_MS) gaps += 1;
      }
      if (gaps) notes.push(gaps + (gaps === 1 ? " step" : " steps") + " between timestamps " + (gaps === 1 ? "is" : "are") + " not one hour, so some hours may be missing or repeated.");
      if (repeats) notes.push(repeats + (repeats === 1 ? " timestamp repeats" : " timestamps repeat") + " the one before it. A repeated hour is common at the end of daylight saving time.");
    }

    const chartTimes = hasTimestamps ? times : calendarHours(count === HOURS_PER_LEAP_YEAR ? 2024 : 2025, count);

    let total = 0;
    let peakIndex = 0;
    let negativeCount = 0;
    for (let i = 0; i < count; i++) {
      total += values[i];
      if (values[i] > values[peakIndex]) peakIndex = i;
      if (values[i] < 0) negativeCount += 1;
    }
    if (negativeCount) notes.push(negativeCount + (negativeCount === 1 ? " hour has" : " hours have") + " a negative value, which usually means net usage with solar exports.");

    return {
      values,
      times: chartTimes,
      hasTimestamps,
      count,
      leapYear: count === HOURS_PER_LEAP_YEAR,
      monthStarts: monthStarts(chartTimes),
      valueColumn: valueName || "kWh",
      summary: {
        totalKwh: total,
        averageKwh: total / count,
        peakKwh: values[peakIndex],
        peakIndex,
        peakTime: chartTimes[peakIndex],
      },
      notes,
    };
  }

  // A synthetic year with a realistic daily and seasonal shape, used by the "Load sample" button and scenarios/sample-8760.csv.
  function sampleIntervals(year) {
    const count = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? HOURS_PER_LEAP_YEAR : HOURS_PER_YEAR;
    const times = calendarHours(year, count);
    let seed = 20250101;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    return times.map((time) => {
      const dayOfYear = Math.floor((time.ms - Date.UTC(year, 0, 1)) / (24 * HOUR_MS));
      const weekday = new Date(time.ms).getUTCDay();
      const weekend = weekday === 0 || weekday === 6;
      const winter = (1 + Math.cos((2 * Math.PI * (dayOfYear - 15)) / 365)) / 2;
      const summer = (1 + Math.cos((2 * Math.PI * (dayOfYear - 197)) / 365)) / 2;
      const hour = time.hour;
      let kwh = 0.35 + 0.25 * winter;
      kwh += 0.9 * Math.exp(-Math.pow((hour - (weekend ? 9 : 7)) / 1.6, 2));
      kwh += (1.3 + 0.3 * weekend) * Math.exp(-Math.pow((hour - 19) / 2.2, 2));
      kwh += (0.3 + 1.6 * Math.pow(summer, 1.5)) * Math.exp(-Math.pow((hour - 16) / 3, 2));
      kwh += 0.5 * winter * Math.exp(-Math.pow((hour - 6) / 2, 2));
      kwh *= 0.9 + 0.2 * random();
      return { time, kwh: Math.round(kwh * 1000) / 1000 };
    });
  }

  function sampleCsv(year) {
    const rows = sampleIntervals(year).map((row) => {
      const t = row.time;
      return t.year + "-" + pad2(t.monthIndex + 1) + "-" + pad2(t.day) + " " + pad2(t.hour) + ":00," + row.kwh.toFixed(3);
    });
    return "timestamp,kwh\n" + rows.join("\n") + "\n";
  }

  return { parseIntervalsCsv, aggregateNetUsage, sampleIntervals, sampleCsv, formatTime, MONTH_SHORT, MONTH_NAMES };
});
