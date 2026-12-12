/*
 * Canvas chart of net usage for the Energy Usage Report. No dependencies.
 * Full year draws one bar per month, a month draws one bar per day, and a day draws one bar per hour.
 * Each bar is the sum of the hourly net kWh in that interval. Positive is red and negative is green.
 * Colors are read from CSS variables so light and dark themes match.
 */
const UsageChart = (function () {
  "use strict";

  const MONTHS = EnergyIntervals.MONTH_SHORT;

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function palette() {
    return {
      ink: cssVar("--ink"),
      muted: cssVar("--muted"),
      line: cssVar("--line"),
      netPositive: cssVar("--net-positive") || "#c23b32",
      netNegative: cssVar("--net-negative") || "#1f7a45",
      load: cssVar("--load") || "#24344d",
      battery: cssVar("--battery") || "#0e6e68",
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
    const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
    return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function hourLabel(hour) {
    if (hour === 0) return "12a";
    if (hour === 12) return "12p";
    return hour < 12 ? hour + "a" : hour - 12 + "p";
  }

  function barsFor(data, view) {
    const bucket = view.mode === "year" ? "month" : view.mode === "month" ? "day" : "hour";
    return EnergyIntervals.aggregateNetUsage(data.values, data.times, view.start, view.end, bucket);
  }

  function yScale(bars) {
    let maxValue = 0;
    let minValue = 0;
    bars.forEach((bar) => {
      if (bar.value > maxValue) maxValue = bar.value;
      if (bar.value < minValue) minValue = bar.value;
    });
    const paddedMax = maxValue > 0 ? maxValue * 1.08 : 0;
    const paddedMin = minValue < 0 ? minValue * 1.08 : 0;
    const step = niceStep(Math.max(paddedMax - paddedMin, 0.001), 4);
    let yMax = maxValue > 0 ? Math.ceil(paddedMax / step) * step : 0;
    let yMin = minValue < 0 ? Math.floor(paddedMin / step) * step : 0;
    if (yMax <= yMin) yMax = yMin + step;
    return { yMin, yMax, step };
  }

  function axisLabel(bar, index, count, mode, slot) {
    if (mode === "year") {
      if (slot >= 26) return MONTHS[bar.time.monthIndex];
      const last = count - 1;
      // Keep the first and last month, and drop the neighbor of December when the labels would touch.
      if (index === last) return MONTHS[bar.time.monthIndex];
      if (last % 2 !== 0 && index === last - 1) return "";
      if (index % 2 !== 0) return "";
      return MONTHS[bar.time.monthIndex];
    }
    if (mode === "month") {
      const day = bar.time.day;
      const step = slot >= 18 ? 1 : slot >= 10 ? 2 : 5;
      // Day 1 is labeled when the next labeled day is far enough away that the two do not collide.
      if (day % step === 0 || (day === 1 && step > 2)) return String(day);
      return "";
    }
    const step = slot >= 26 ? 1 : slot >= 16 ? 2 : slot >= 11 ? 3 : 6;
    if (index !== 0 && bar.time.hour % step !== 0) return "";
    return hourLabel(bar.time.hour);
  }

  function barSign(value) {
    if (value > 1e-6) return 1;
    if (value < -1e-6) return -1;
    return 0;
  }

  // Draws the current mode and returns the plot geometry so the app can map pointer positions to bars.
  function draw(canvas, data, view) {
    const surface = setup(canvas);
    if (!surface) return null;
    const { ctx, width, height } = surface;
    const colors = palette();
    ctx.clearRect(0, 0, width, height);

    if (!data) {
      ctx.fillStyle = colors.muted;
      ctx.font = "15px " + colors.sans;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("No intervals loaded yet.", width / 2, height / 2);
      return null;
    }

    const bars = barsFor(data, view);
    const scale = yScale(bars);
    ctx.font = "12px " + colors.sans;
    const yTicks = [];
    const tickCount = Math.max(1, Math.round((scale.yMax - scale.yMin) / scale.step));
    for (let i = 0; i <= tickCount; i++) yTicks.push(scale.yMin + i * scale.step);
    let widest = 0;
    yTicks.forEach((value) => {
      widest = Math.max(widest, ctx.measureText(formatTick(value, scale.step)).width);
    });

    const pad = { left: Math.max(48, Math.ceil(widest) + 14), right: 14, top: 16, bottom: 32 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const yAt = (value) => pad.top + (1 - (value - scale.yMin) / (scale.yMax - scale.yMin)) * plotH;
    const slot = plotW / Math.max(1, bars.length);

    ctx.lineWidth = 1;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    yTicks.forEach((value) => {
      const y = yAt(value);
      ctx.strokeStyle = colors.line;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillStyle = colors.muted;
      ctx.fillText(formatTick(value, scale.step), pad.left - 8, y);
    });

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    bars.forEach((bar, i) => {
      const label = axisLabel(bar, i, bars.length, view.mode, slot);
      if (!label) return;
      ctx.fillStyle = colors.muted;
      ctx.fillText(label, pad.left + (i + 0.5) * slot, pad.top + plotH + 8);
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top, plotW, plotH);
    ctx.clip();

    const gap = Math.min(12, slot * (view.mode === "year" ? 0.28 : 0.22));
    const barW = Math.max(1, slot - gap);
    const zeroY = yAt(0);
    bars.forEach((bar, i) => {
      const x = pad.left + (i + 0.5) * slot - barW / 2;
      const sign = barSign(bar.value);
      let top = zeroY;
      let barH = 2;
      if (sign === 0) {
        top = zeroY - 1;
      } else {
        const y = yAt(bar.value);
        barH = Math.max(2, Math.abs(y - zeroY));
        top = sign > 0 ? zeroY - barH : zeroY;
      }
      ctx.fillStyle = sign > 0 ? colors.netPositive : sign < 0 ? colors.netNegative : colors.line;
      ctx.fillRect(x, top, barW, barH);
      if (i === view.hoverIndex) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = colors.ink;
        ctx.strokeRect(x + 0.75, top + 0.75, Math.max(0, barW - 1.5), Math.max(0, barH - 1.5));
      }
    });

    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, zeroY);
    ctx.lineTo(pad.left + plotW, zeroY);
    ctx.stroke();
    ctx.restore();

    return { pad, plotW, plotH, bars };
  }

  // Weekday averages are bars. Weekend averages are a line on the same hours.
  function drawProfile(canvas, profile, hoverIndex) {
    const surface = setup(canvas);
    if (!surface) return null;
    const { ctx, width, height } = surface;
    const colors = palette();
    ctx.clearRect(0, 0, width, height);

    if (!profile || !profile.weekday || profile.weekday.length !== 24 || !profile.weekend || profile.weekend.length !== 24) {
      ctx.fillStyle = colors.muted;
      ctx.font = "15px " + colors.sans;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("No intervals loaded yet.", width / 2, height / 2);
      return null;
    }

    const bars = [];
    const scaleBars = [];
    for (let hour = 0; hour < 24; hour++) {
      bars.push({ value: profile.weekday[hour], weekend: profile.weekend[hour], hour: hour });
      scaleBars.push({ value: profile.weekday[hour] });
      scaleBars.push({ value: profile.weekend[hour] });
    }
    const scale = yScale(scaleBars);
    ctx.font = "12px " + colors.sans;
    const yTicks = [];
    const tickCount = Math.max(1, Math.round((scale.yMax - scale.yMin) / scale.step));
    for (let i = 0; i <= tickCount; i++) yTicks.push(scale.yMin + i * scale.step);
    let widest = 0;
    yTicks.forEach((value) => {
      widest = Math.max(widest, ctx.measureText(formatTick(value, scale.step)).width);
    });

    const pad = { left: Math.max(48, Math.ceil(widest) + 14), right: 14, top: 16, bottom: 32 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const yAt = (value) => pad.top + (1 - (value - scale.yMin) / (scale.yMax - scale.yMin)) * plotH;
    const slot = plotW / 24;

    ctx.lineWidth = 1;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    yTicks.forEach((value) => {
      const y = yAt(value);
      ctx.strokeStyle = colors.line;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillStyle = colors.muted;
      ctx.fillText(formatTick(value, scale.step), pad.left - 8, y);
    });

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    bars.forEach((bar, hour) => {
      if (hour % 3 !== 0) return;
      ctx.fillStyle = colors.muted;
      ctx.fillText(hourLabel(hour), pad.left + (hour + 0.5) * slot, pad.top + plotH + 8);
    });

    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top, plotW, plotH);
    ctx.clip();

    const gap = Math.min(8, slot * 0.28);
    const barW = Math.max(1, slot - gap);
    const zeroY = yAt(0);
    bars.forEach((bar, hour) => {
      const x = pad.left + (hour + 0.5) * slot - barW / 2;
      const sign = barSign(bar.value);
      let top = zeroY;
      let barH = 2;
      if (sign === 0) {
        top = zeroY - 1;
      } else {
        const y = yAt(bar.value);
        barH = Math.max(2, Math.abs(y - zeroY));
        top = sign > 0 ? zeroY - barH : zeroY;
      }
      ctx.fillStyle = colors.load;
      ctx.fillRect(x, top, barW, barH);
      if (hour === hoverIndex) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = colors.ink;
        ctx.strokeRect(x + 0.75, top + 0.75, Math.max(0, barW - 1.5), Math.max(0, barH - 1.5));
      }
    });

    ctx.beginPath();
    ctx.lineWidth = 2;
    ctx.strokeStyle = colors.battery;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    bars.forEach((bar, hour) => {
      const x = pad.left + (hour + 0.5) * slot;
      const y = yAt(bar.weekend);
      if (hour === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    if (hoverIndex != null && hoverIndex >= 0 && hoverIndex < 24) {
      const x = pad.left + (hoverIndex + 0.5) * slot;
      const y = yAt(bars[hoverIndex].weekend);
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = colors.battery;
      ctx.fill();
    }

    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, zeroY);
    ctx.lineTo(pad.left + plotW, zeroY);
    ctx.stroke();
    ctx.restore();

    return { pad, plotW, plotH, bars };
  }

  function indexAtX(geometry, x) {
    if (!geometry || !geometry.bars.length) return null;
    const { pad, plotW, bars } = geometry;
    if (x < pad.left || x > pad.left + plotW) return null;
    const index = Math.floor(((x - pad.left) / plotW) * bars.length);
    return Math.min(Math.max(index, 0), bars.length - 1);
  }

  return { draw, drawProfile, indexAtX };
})();
