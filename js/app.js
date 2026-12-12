/*
 * Page wiring for the Energy Usage Report: CSV upload, the loaded-file summary, the net usage chart,
 * and the usage analysis. The chart has three modes: the full year (one summed month per bar), a month
 * (one summed day per bar), and a day (one hour per bar).
 */
(function () {
  "use strict";

  const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  const elements = {
    dropzone: document.getElementById("dropzone"),
    csvFile: document.getElementById("csvFile"),
    loadSample: document.getElementById("loadSample"),
    loadMessages: document.getElementById("loadMessages"),
    summary: document.getElementById("summary"),
    summaryStats: document.getElementById("summaryStats"),
    rangeSelect: document.getElementById("rangeSelect"),
    chartBack: document.getElementById("chartBack"),
    chart: document.getElementById("usageChart"),
    chartCaption: document.getElementById("chartCaption"),
    chartReadout: document.getElementById("chartReadout"),
    analysis: document.getElementById("analysis"),
    analysisNarrative: document.getElementById("analysisNarrative"),
    analysisStats: document.getElementById("analysisStats"),
    profileCaption: document.getElementById("profileCaption"),
    profileChart: document.getElementById("profileChart"),
    profileReadout: document.getElementById("profileReadout"),
    solarVerdict: document.getElementById("solarVerdict"),
    solarText: document.getElementById("solarText"),
    spikeSummary: document.getElementById("spikeSummary"),
    spikeList: document.getElementById("spikeList"),
  };

  let data = null;
  let fileName = "";
  let ranges = [{ start: 0, end: 0, label: "Full year" }];
  let dayOption = null;
  let view = { mode: "year", start: 0, end: 0, hoverIndex: null };
  let geometry = null;
  let analysis = null;
  let profileGeometry = null;
  let profileHover = null;

  function formatKwh(value, digits) {
    return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + " kWh";
  }

  function netPhrase(value) {
    if (value > 1e-6) return "net positive";
    if (value < -1e-6) return "net negative";
    return "net zero";
  }

  function formatNetKwh(value) {
    const abs = Math.abs(value);
    const shown = abs < 1e-9 ? 0 : value;
    let digits = 2;
    if (view.mode === "day") digits = 3;
    else if (abs >= 100) digits = 0;
    else if (abs >= 10) digits = 1;
    return formatKwh(shown, digits) + ", " + netPhrase(value);
  }

  function formatHour(time, withWeekday) {
    const weekday = withWeekday ? WEEKDAY_SHORT[new Date(time.ms).getUTCDay()] + " " : "";
    return weekday + EnergyIntervals.formatTime(time);
  }

  function monthName(index) {
    const time = data.times[index];
    const year = data.hasTimestamps ? " " + time.year : "";
    return EnergyIntervals.MONTH_NAMES[time.monthIndex] + year;
  }

  function dayName(index) {
    const time = data.times[index];
    const year = data.hasTimestamps ? ", " + time.year : "";
    return EnergyIntervals.MONTH_NAMES[time.monthIndex] + " " + time.day + year;
  }

  function formatDay(time) {
    const weekday = WEEKDAY_SHORT[new Date(time.ms).getUTCDay()];
    const year = data.hasTimestamps ? ", " + time.year : "";
    return weekday + " " + EnergyIntervals.MONTH_SHORT[time.monthIndex] + " " + time.day + year;
  }

  function showMessages(items) {
    elements.loadMessages.replaceChildren();
    items.forEach((item) => {
      const box = document.createElement("div");
      box.className = item.kind;
      const paragraph = document.createElement("p");
      paragraph.textContent = item.text;
      box.appendChild(paragraph);
      elements.loadMessages.appendChild(box);
    });
  }

  function addStat(label, value, wide) {
    const wrapper = document.createElement("div");
    if (wide) wrapper.className = "wide";
    const term = document.createElement("dt");
    term.textContent = label;
    const detail = document.createElement("dd");
    detail.textContent = value;
    wrapper.append(term, detail);
    elements.summaryStats.appendChild(wrapper);
  }

  function renderSummary() {
    elements.summaryStats.replaceChildren();
    if (!data) {
      elements.summary.hidden = true;
      return;
    }
    elements.summary.hidden = false;
    const summary = data.summary;
    addStat("File", fileName, true);
    addStat("Hourly rows", data.count.toLocaleString("en-US") + (data.leapYear ? " (leap year)" : ""));
    addStat("Total use", formatKwh(summary.totalKwh, 0));
    addStat("Average hour", formatKwh(summary.averageKwh, 2));
    addStat("Peak hour", formatKwh(summary.peakKwh, 2));
    addStat("Peak at", formatHour(summary.peakTime, true) + (data.hasTimestamps ? "" : " (assumed calendar)"), true);
    addStat("From", formatHour(data.times[0], false));
    addStat("Through", formatHour(data.times[data.count - 1], false));
  }

  // "Full year" plus one entry per calendar month present in the data.
  function buildRanges() {
    ranges = [{ start: 0, end: data.count, label: "Full year" }];
    data.monthStarts.forEach((month, i) => {
      const next = i + 1 < data.monthStarts.length ? data.monthStarts[i + 1].index : data.count;
      const yearLabel = data.hasTimestamps ? " " + month.year : "";
      ranges.push({ start: month.index, end: next, label: EnergyIntervals.MONTH_NAMES[month.monthIndex] + yearLabel });
    });
    elements.rangeSelect.replaceChildren();
    ranges.forEach((range, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = range.label;
      elements.rangeSelect.appendChild(option);
    });
    dayOption = document.createElement("option");
    dayOption.value = "day";
    dayOption.hidden = true;
    dayOption.textContent = "Day";
    elements.rangeSelect.appendChild(dayOption);
  }

  function parentMonthIndex() {
    return ranges.findIndex((range, index) => index > 0 && range.start <= view.start && view.end <= range.end);
  }

  function updateBackButton() {
    if (!data || view.mode === "year") {
      elements.chartBack.hidden = true;
      return;
    }
    elements.chartBack.hidden = false;
    if (view.mode === "month") {
      elements.chartBack.textContent = "Back to year";
      return;
    }
    const month = ranges[parentMonthIndex()];
    elements.chartBack.textContent = "Back to " + (month ? month.label : "month");
  }

  function setView(mode, start, end, selectValue) {
    view.mode = mode;
    view.start = start;
    view.end = end;
    view.hoverIndex = null;
    if (selectValue === "day" && dayOption) dayOption.hidden = false;
    elements.rangeSelect.value = selectValue;
    if (selectValue !== "day" && dayOption) dayOption.hidden = true;
    renderChart();
  }

  function showYear() {
    if (!data) return;
    setView("year", 0, data.count, "0");
  }

  function showMonth(index) {
    const range = ranges[index];
    setView("month", range.start, range.end, String(index));
  }

  function showDay(start, end) {
    dayOption.textContent = dayName(start);
    setView("day", start, end, "day");
  }

  function goUp() {
    if (!data || view.mode === "year") return;
    if (view.mode === "day") {
      const index = parentMonthIndex();
      if (index > 0) showMonth(index);
      else showYear();
      return;
    }
    showYear();
  }

  function drill(index) {
    if (!geometry || index == null || index < 0) return;
    const bar = geometry.bars[index];
    if (!bar) return;
    if (view.mode === "year") {
      const month = ranges.findIndex((range, i) => i > 0 && range.start === bar.start && range.end === bar.end);
      if (month > 0) showMonth(month);
    } else if (view.mode === "month") {
      showDay(bar.start, bar.end);
    }
  }

  function netOf(bars) {
    let net = 0;
    for (let i = 0; i < bars.length; i++) net += bars[i].value;
    return net;
  }

  function describeBar(bar) {
    const value = formatNetKwh(bar.value);
    if (view.mode === "year") {
      const year = data.hasTimestamps ? " " + bar.time.year : "";
      return EnergyIntervals.MONTH_NAMES[bar.time.monthIndex] + year + ": " + value;
    }
    if (view.mode === "month") return formatDay(bar.time) + ": " + value;
    return formatHour(bar.time, true) + ": " + value;
  }

  function renderChart() {
    geometry = UsageChart.draw(elements.chart, data, view);
    updateBackButton();
    elements.chart.style.cursor = data && view.mode !== "day" ? "pointer" : "default";
    if (!data) {
      elements.chartCaption.textContent = "Upload a CSV to see net usage across the year.";
      elements.chartReadout.textContent = "";
      elements.chart.setAttribute("aria-label", "Net usage chart");
      return;
    }
    const bars = geometry ? geometry.bars : [];
    const netText = formatNetKwh(netOf(bars));
    if (view.mode === "year") {
      elements.chartCaption.textContent = bars.length + " months, " + netText + ". Each bar sums the hours in that month. Click a month to see its days.";
      elements.chart.setAttribute("aria-label", "Net usage by month, " + netText + " for the year.");
    } else if (view.mode === "month") {
      const name = monthName(view.start);
      elements.chartCaption.textContent = name + ", " + bars.length + " days, " + netText + ". Each bar sums the hours in that day. Click a day to see its hours.";
      elements.chart.setAttribute("aria-label", "Net usage by day for " + name + ", " + netText + ".");
    } else {
      const name = dayName(view.start);
      elements.chartCaption.textContent = name + ", " + bars.length + " hours, " + netText + ". Each bar is the net usage of that hour.";
      elements.chart.setAttribute("aria-label", "Net usage by hour on " + name + ", " + netText + ".");
    }
    if (view.hoverIndex == null || !geometry || !geometry.bars[view.hoverIndex]) {
      const hint = view.mode === "year" ? "Point at a month to read its net usage."
        : view.mode === "month" ? "Point at a day to read its net usage."
        : "Point at an hour to read its net usage.";
      elements.chartReadout.textContent = hint;
    } else {
      elements.chartReadout.textContent = describeBar(geometry.bars[view.hoverIndex]);
    }
  }

  function fillParagraphs(container, paragraphs) {
    container.replaceChildren();
    paragraphs.forEach((text) => {
      const paragraph = document.createElement("p");
      paragraph.textContent = text;
      container.appendChild(paragraph);
    });
  }

  function fillStats(container, stats) {
    container.replaceChildren();
    stats.forEach((stat) => {
      const wrapper = document.createElement("div");
      const term = document.createElement("dt");
      term.textContent = stat.label;
      const detail = document.createElement("dd");
      detail.textContent = stat.value;
      wrapper.append(term, detail);
      container.appendChild(wrapper);
    });
  }

  function renderProfile() {
    profileGeometry = UsageChart.drawProfile(elements.profileChart, analysis ? analysis.byHour : null, profileHover);
    if (!analysis) {
      elements.profileReadout.textContent = "";
      return;
    }
    if (profileHover == null) {
      elements.profileReadout.textContent = "Point at an hour to compare weekdays and weekends.";
      return;
    }
    const hour = String(profileHover).padStart(2, "0") + ":00";
    elements.profileReadout.textContent = hour
      + ": weekdays " + formatKwh(analysis.byHour.weekday[profileHover], 2)
      + ", weekends " + formatKwh(analysis.byHour.weekend[profileHover], 2);
  }

  function renderAnalysis() {
    if (!data) {
      analysis = null;
      profileHover = null;
      elements.analysis.hidden = true;
      return;
    }
    profileHover = null;
    analysis = EnergyAnalysis.analyzeUsage(data);
    const report = EnergyAnalysis.describeUsage(analysis, { assumedCalendar: !data.hasTimestamps });
    elements.analysis.hidden = false;
    fillParagraphs(elements.analysisNarrative, report.paragraphs);
    fillStats(elements.analysisStats, report.stats);
    elements.profileCaption.textContent = report.profile.caption;
    elements.profileChart.setAttribute("aria-label", report.profile.ariaLabel);
    elements.solarVerdict.className = "verdict verdict-" + report.solar.verdict;
    elements.solarVerdict.textContent = report.solar.verdictLabel;
    fillParagraphs(elements.solarText, report.solar.paragraphs);
    elements.spikeSummary.textContent = report.spikes.summary;
    elements.spikeList.replaceChildren();
    report.spikes.items.forEach((item) => {
      const row = document.createElement("li");
      const title = document.createElement("p");
      title.className = "spike-title";
      title.textContent = item.title;
      const meta = document.createElement("p");
      meta.className = "spike-meta";
      meta.textContent = item.meta;
      const cause = document.createElement("p");
      cause.className = "cause";
      cause.textContent = item.cause;
      row.append(title, meta, cause);
      elements.spikeList.appendChild(row);
    });
    renderProfile();
  }

  function loadText(text, name) {
    const parsed = EnergyIntervals.parseIntervalsCsv(text);
    if (parsed.error) {
      const kept = data ? " The report still shows " + fileName + "." : "";
      showMessages([{ kind: "error", text: name + ": " + parsed.error + kept }]);
      return;
    }
    data = parsed;
    fileName = name;
    showMessages(parsed.notes.map((note) => ({ kind: "warning", text: note })));
    renderSummary();
    buildRanges();
    showYear();
    renderAnalysis();
  }

  function loadFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => loadText(String(reader.result || ""), file.name);
    reader.onerror = () => showMessages([{ kind: "error", text: "Could not read " + file.name + "." }]);
    reader.readAsText(file);
  }

  elements.csvFile.addEventListener("change", () => {
    loadFile(elements.csvFile.files && elements.csvFile.files[0]);
    elements.csvFile.value = "";
  });

  ["dragenter", "dragover"].forEach((type) => {
    elements.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      elements.dropzone.classList.add("is-dragover");
    });
  });
  ["dragleave", "drop"].forEach((type) => {
    elements.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      elements.dropzone.classList.remove("is-dragover");
    });
  });
  elements.dropzone.addEventListener("drop", (event) => {
    const files = event.dataTransfer && event.dataTransfer.files;
    loadFile(files && files[0]);
  });
  window.addEventListener("dragover", (event) => event.preventDefault());
  window.addEventListener("drop", (event) => event.preventDefault());

  elements.loadSample.addEventListener("click", () => {
    loadText(EnergyIntervals.sampleCsv(2025), "sample-8760.csv");
  });

  elements.rangeSelect.addEventListener("change", () => {
    if (!data || elements.rangeSelect.value === "day") return;
    const index = Number(elements.rangeSelect.value);
    if (index === 0) showYear();
    else showMonth(index);
  });

  elements.chartBack.addEventListener("click", goUp);

  function pointerX(event) {
    return event.clientX - elements.chart.getBoundingClientRect().left;
  }

  elements.chart.addEventListener("pointermove", (event) => {
    if (!data || !geometry) return;
    const index = UsageChart.indexAtX(geometry, pointerX(event));
    if (index === view.hoverIndex) return;
    view.hoverIndex = index;
    renderChart();
  });

  elements.chart.addEventListener("pointerleave", () => {
    if (view.hoverIndex == null) return;
    view.hoverIndex = null;
    renderChart();
  });

  elements.chart.addEventListener("click", (event) => {
    if (!data || !geometry) return;
    drill(UsageChart.indexAtX(geometry, pointerX(event)));
  });

  elements.chart.addEventListener("keydown", (event) => {
    if (!data || !geometry || !geometry.bars.length) return;
    const last = geometry.bars.length - 1;
    if (event.key === "Enter") {
      event.preventDefault();
      drill(view.hoverIndex);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      goUp();
      return;
    }
    let index = view.hoverIndex;
    if (event.key === "ArrowRight") index = index == null ? 0 : index + 1;
    else if (event.key === "ArrowLeft") index = index == null ? last : index - 1;
    else if (event.key === "Home") index = 0;
    else if (event.key === "End") index = last;
    else return;
    event.preventDefault();
    view.hoverIndex = Math.min(Math.max(index, 0), last);
    renderChart();
  });

  function profilePointerX(event) {
    return event.clientX - elements.profileChart.getBoundingClientRect().left;
  }

  elements.profileChart.addEventListener("pointermove", (event) => {
    if (!analysis || !profileGeometry) return;
    const index = UsageChart.indexAtX(profileGeometry, profilePointerX(event));
    if (index === profileHover) return;
    profileHover = index;
    renderProfile();
  });

  elements.profileChart.addEventListener("pointerleave", () => {
    if (profileHover == null) return;
    profileHover = null;
    renderProfile();
  });

  elements.profileChart.addEventListener("keydown", (event) => {
    if (!analysis || !profileGeometry) return;
    const last = 23;
    let index = profileHover;
    if (event.key === "ArrowRight") index = index == null ? 0 : index + 1;
    else if (event.key === "ArrowLeft") index = index == null ? last : index - 1;
    else if (event.key === "Home") index = 0;
    else if (event.key === "End") index = last;
    else return;
    event.preventDefault();
    profileHover = Math.min(Math.max(index, 0), last);
    renderProfile();
  });

  window.addEventListener("resize", () => {
    renderChart();
    renderProfile();
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    renderChart();
    renderProfile();
  });

  renderChart();
  renderAnalysis();
})();
