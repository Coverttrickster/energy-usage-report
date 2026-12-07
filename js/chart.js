/*
 * Canvas chart of hourly usage for the Energy Usage Report. No dependencies.
 * Colors are read from CSS variables so light and dark themes match.
 */
const UsageChart = (function () {
  "use strict";

  const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MONTHS = EnergyIntervals.MONTH_SHORT;

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function palette() {
    return {
      ink: cssVar("--ink"),
      muted: cssVar("--muted"),
      line: cssVar("--line"),
      solar: cssVar("--solar"),
      battery: cssVar("--battery"),
      load: cssVar("--load"),
      grid: cssVar("--grid"),
      paper: cssVar("--paper"),
      sans: cssVar("--sans") || "sans-serif",
    };
  }

  function setup(canvas) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 20 || height < 20) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width, height };
  }

  function niceStep(span, targetTicks) {
    const rough = span / targetTicks;
    const pow = Math.pow(10, Math.floor(Math.log10(rough)));
    const candidates = [1, 2, 2.5, 5, 10];
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i] * pow >= rough) return candidates[i] * pow;
    }
    return 10 * pow;
  }

  function formatTick(value, step) {
    const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
    return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function hourLabel(hour) {
    if (hour === 0) return "12a";
    if (hour === 12) return "12p";
    return hour < 12 ? hour + "a" : hour - 12 + "p";
  }

  function weekdayOf(time) {
    return new Date(time.ms).getUTCDay();
  }

  // X-axis ticks for the visible hours: month starts for the year, day starts for a month, clock hours for a week or less.
  function xTicks(data, start, end, plotW) {
    const span = end - start;
    const ticks = [];
    if (span > 24 * 70) {
      data.monthStarts.forEach((month) => {
        if (month.index >= start && month.index < end) ticks.push({ index: month.index, label: MONTHS[month.monthIndex] });
      });
      // Center each month label in its stretch of hours, and thin the labels when a month is narrower than a label.
      const labelStep = plotW / Math.max(1, ticks.length) < 34 ? 2 : 1;
      ticks.forEach((tick, i) => {
        const next = i + 1 < ticks.length ? ticks[i + 1].index : end;
        tick.labelIndex = (Math.max(tick.index, start) + next) / 2;
        tick.boundary = tick.index > start;
        if (i % labelStep !== 0) tick.label = "";
      });
      return ticks;
    }
    if (span > 24 * 3) {
      const weeklyTicks = plotW / (span / 24) < 30;
      for (let i = start; i < end; i++) {
        const time = data.times[i];
        if (time.hour !== 0 && i !== start) continue;
        if (weeklyTicks && weekdayOf(time) !== 1 && i !== start) continue;
        ticks.push({ index: i, labelIndex: i + 12, label: MONTHS[time.monthIndex] + " " + time.day, boundary: i > start });
      }
      return ticks;
    }
    const hourStep = span > 24 * 1.5 ? 6 : span > 30 ? 3 : 1;
    for (let i = start; i < end; i++) {
      const time = data.times[i];
      if (time.hour % hourStep !== 0) continue;
      const dayStart = time.hour === 0;
      const label = dayStart && span > 24 ? WEEKDAY_SHORT[weekdayOf(time)] + " " + time.day : hourLabel(time.hour);
      ticks.push({ index: i, labelIndex: i, label, boundary: dayStart && i > start });
    }
    return ticks;
  }

  // Draws the visible hours [start, end) and returns the plot geometry so the app can map pointer positions to hours.
  function draw(canvas, data, view) {
    const surface = setup(canvas);
    if (!surface) return null;
    const { ctx, width, height } = surface;
    const colors = palette();
    ctx.clearRect(0, 0, width, height);
    const pad = { left: 52, right: 14, top: 14, bottom: 30 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    if (!data) {
      ctx.fillStyle = colors.muted;
      ctx.font = "15px " + colors.sans;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("No intervals loaded yet.", width / 2, height / 2);
      return null;
    }

    const start = view.start;
    const end = view.end;
    let maxValue = 0;
    let minValue = 0;
    for (let i = start; i < end; i++) {
      if (data.values[i] > maxValue) maxValue = data.values[i];
      if (data.values[i] < minValue) minValue = data.values[i];
    }
    const step = niceStep(Math.max(maxValue - minValue, 0.001), 4);
    const yMax = Math.ceil((maxValue + step * 0.05) / step) * step || step;
    const yMin = minValue < 0 ? Math.floor(minValue / step) * step : 0;

    const xAt = (index) => pad.left + ((index - start) / Math.max(1, end - start - 1)) * plotW;
    const yAt = (value) => pad.top + (1 - (value - yMin) / (yMax - yMin)) * plotH;

    ctx.font = "12px " + colors.sans;
    ctx.lineWidth = 1;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let value = yMin; value <= yMax + step / 2; value += step) {
      const y = yAt(value);
      ctx.strokeStyle = colors.line;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillStyle = colors.muted;
      ctx.fillText(formatTick(value, step), pad.left - 8, y);
    }

    const ticks = xTicks(data, start, end, plotW);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ticks.forEach((tick) => {
      if (tick.boundary) {
        ctx.strokeStyle = colors.line;
        ctx.beginPath();
        ctx.moveTo(xAt(tick.index), pad.top);
        ctx.lineTo(xAt(tick.index), pad.top + plotH);
        ctx.stroke();
      }
      ctx.fillStyle = colors.muted;
      ctx.fillText(tick.label, Math.min(Math.max(xAt(tick.labelIndex), pad.left + 10), pad.left + plotW - 10), pad.top + plotH + 8);
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top - 4, plotW, plotH + 4);
    ctx.clip();

    const zeroY = yAt(0);
    ctx.beginPath();
    for (let i = start; i < end; i++) {
      const x = xAt(i);
      const y = yAt(data.values[i]);
      if (i === start) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.lineTo(xAt(end - 1), zeroY);
    ctx.lineTo(xAt(start), zeroY);
    ctx.closePath();
    ctx.fillStyle = colors.load;
    ctx.globalAlpha = end - start > 24 * 70 ? 0.08 : 0.16;
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.beginPath();
    for (let i = start; i < end; i++) {
      const x = xAt(i);
      const y = yAt(data.values[i]);
      if (i === start) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = colors.load;
    ctx.lineWidth = end - start > 24 * 70 ? 0.8 : 1.6;
    ctx.stroke();

    if (data.summary.peakIndex >= start && data.summary.peakIndex < end) {
      const peak = data.summary.peakIndex;
      ctx.beginPath();
      ctx.arc(xAt(peak), yAt(data.values[peak]), 4.5, 0, Math.PI * 2);
      ctx.fillStyle = colors.solar;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = colors.paper;
      ctx.stroke();
    }

    if (view.hoverIndex != null && view.hoverIndex >= start && view.hoverIndex < end) {
      const x = xAt(view.hoverIndex);
      ctx.strokeStyle = colors.muted;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(x, yAt(data.values[view.hoverIndex]), 4, 0, Math.PI * 2);
      ctx.fillStyle = colors.battery;
      ctx.fill();
    }

    if (view.brushStart != null && view.brushEnd != null) {
      const x1 = xAt(Math.min(view.brushStart, view.brushEnd));
      const x2 = xAt(Math.max(view.brushStart, view.brushEnd));
      ctx.fillStyle = colors.battery;
      ctx.globalAlpha = 0.14;
      ctx.fillRect(x1, pad.top, Math.max(1, x2 - x1), plotH);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    return { pad, plotW, plotH, start, end };
  }

  function indexAtX(geometry, x) {
    if (!geometry) return null;
    const { pad, plotW, start, end } = geometry;
    const clamped = Math.min(Math.max(x, pad.left), pad.left + plotW);
    return Math.round(start + ((clamped - pad.left) / plotW) * (end - start - 1));
  }

  return { draw, indexAtX };
})();
