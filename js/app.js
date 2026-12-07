/*
 * Page wiring for the Energy Usage Report: CSV upload, the loaded-file summary, and the usage chart.
 */
(function () {
  "use strict";

  const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MIN_ZOOM_HOURS = 6;

  const elements = {
    dropzone: document.getElementById("dropzone"),
    csvFile: document.getElementById("csvFile"),
    loadSample: document.getElementById("loadSample"),
    loadMessages: document.getElementById("loadMessages"),
    summary: document.getElementById("summary"),
    summaryStats: document.getElementById("summaryStats"),
    rangeSelect: document.getElementById("rangeSelect"),
    chart: document.getElementById("usageChart"),
    chartCaption: document.getElementById("chartCaption"),
    chartReadout: document.getElementById("chartReadout"),
  };

  let data = null;
  let fileName = "";
  let ranges = [{ start: 0, end: 0, label: "Full year" }];
  let view = { start: 0, end: 0, hoverIndex: null, brushStart: null, brushEnd: null };
  let geometry = null;
  let dragStartX = null;

  function formatKwh(value, digits) {
    return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + " kWh";
  }

  function formatHour(time, withWeekday) {
    const weekday = withWeekday ? WEEKDAY_SHORT[new Date(time.ms).getUTCDay()] + " " : "";
    return weekday + EnergyIntervals.formatTime(time);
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
    const zoomOption = document.createElement("option");
    zoomOption.value = "zoom";
    zoomOption.textContent = "Custom zoom";
    zoomOption.hidden = true;
    elements.rangeSelect.appendChild(zoomOption);
  }

  function setView(start, end, selectValue) {
    view.start = start;
    view.end = end;
    view.hoverIndex = null;
    elements.rangeSelect.value = selectValue;
    renderChart();
  }

  function renderChart() {
    geometry = UsageChart.draw(elements.chart, data, view);
    if (!data) {
      elements.chartCaption.textContent = "Upload a CSV to see every hour of the year.";
      elements.chartReadout.textContent = "";
      return;
    }
    const hours = view.end - view.start;
    const from = formatHour(data.times[view.start], false);
    const through = formatHour(data.times[view.end - 1], false);
    elements.chartCaption.textContent = hours.toLocaleString("en-US") + " hours, " + from + " through " + through + ". The orange dot is the peak hour of the year. Drag across the chart to zoom in, or double-click to go back to the full year.";
    elements.chart.setAttribute("aria-label", "Hourly usage, " + hours.toLocaleString("en-US") + " hours from " + from + " through " + through + ".");
    if (view.hoverIndex == null) {
      elements.chartReadout.textContent = "Point at the chart to read an hour.";
    } else {
      elements.chartReadout.textContent = formatHour(data.times[view.hoverIndex], true) + ": " + formatKwh(data.values[view.hoverIndex], 3);
    }
  }

  function loadText(text, name) {
    const parsed = EnergyIntervals.parseIntervalsCsv(text);
    if (parsed.error) {
      const kept = data ? " The chart still shows " + fileName + "." : "";
      showMessages([{ kind: "error", text: name + ": " + parsed.error + kept }]);
      return;
    }
    data = parsed;
    fileName = name;
    showMessages(parsed.notes.map((note) => ({ kind: "warning", text: note })));
    renderSummary();
    buildRanges();
    setView(0, data.count, "0");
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
    if (!data || elements.rangeSelect.value === "zoom") return;
    const range = ranges[Number(elements.rangeSelect.value)];
    setView(range.start, range.end, elements.rangeSelect.value);
  });

  function pointerX(event) {
    return event.clientX - elements.chart.getBoundingClientRect().left;
  }

  elements.chart.addEventListener("pointerdown", (event) => {
    if (!data || event.button !== 0) return;
    dragStartX = pointerX(event);
    elements.chart.setPointerCapture(event.pointerId);
  });

  elements.chart.addEventListener("pointermove", (event) => {
    if (!data) return;
    const index = UsageChart.indexAtX(geometry, pointerX(event));
    if (dragStartX != null) {
      view.brushStart = UsageChart.indexAtX(geometry, dragStartX);
      view.brushEnd = index;
    }
    view.hoverIndex = index;
    renderChart();
  });

  function finishDrag(event) {
    if (dragStartX == null) return;
    const startIndex = UsageChart.indexAtX(geometry, dragStartX);
    const endIndex = UsageChart.indexAtX(geometry, pointerX(event));
    dragStartX = null;
    view.brushStart = null;
    view.brushEnd = null;
    if (startIndex == null || endIndex == null || Math.abs(endIndex - startIndex) < MIN_ZOOM_HOURS) {
      renderChart();
      return;
    }
    const start = Math.min(startIndex, endIndex);
    const end = Math.max(startIndex, endIndex) + 1;
    const matchingRange = ranges.findIndex((range) => range.start === start && range.end === end);
    setView(start, end, matchingRange >= 0 ? String(matchingRange) : "zoom");
  }

  elements.chart.addEventListener("pointerup", finishDrag);
  elements.chart.addEventListener("pointercancel", () => {
    dragStartX = null;
    view.brushStart = null;
    view.brushEnd = null;
    renderChart();
  });

  elements.chart.addEventListener("pointerleave", () => {
    if (dragStartX != null) return;
    view.hoverIndex = null;
    renderChart();
  });

  elements.chart.addEventListener("dblclick", () => {
    if (data) setView(0, data.count, "0");
  });

  elements.chart.addEventListener("keydown", (event) => {
    if (!data) return;
    const stepSize = event.shiftKey ? 24 : 1;
    let index = view.hoverIndex == null ? view.start : view.hoverIndex;
    if (event.key === "ArrowRight") index += stepSize;
    else if (event.key === "ArrowLeft") index -= stepSize;
    else if (event.key === "Escape") {
      setView(0, data.count, "0");
      return;
    } else return;
    event.preventDefault();
    view.hoverIndex = Math.min(Math.max(index, view.start), view.end - 1);
    renderChart();
  });

  window.addEventListener("resize", renderChart);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", renderChart);

  renderChart();
})();
