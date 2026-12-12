# Energy Usage Report

A utility analytics report that runs in the browser on GitHub Pages.

## Planned features

- **Usage spike detection**: flag intervals where consumption jumps well above normal. Built.
- **Solar detection**: tell whether a home likely has solar from its usage pattern. Built.
- **Likely causes**: suggest possible reasons behind each spike, such as HVAC, EV charging, or a water heater. Built.
- **Habit simulator**: change consumption habits and see how usage and spikes would change. Not built yet.

## Status

The page reads an interval CSV, summarizes the file, and charts net usage for the year, a month, or a day.

Below the chart, the usage analysis reads that same year:

- Daily shape for weekdays and weekends, plus overnight baseload, the heaviest and lightest months, and how the average hour compares with the peak hour.
- A solar check. Daytime exports are the strong signal. A weaker signal is a summer midday that falls below both the overnight baseload and the winter midday.
- Spikes. An hour has to sit well above the usual value for that same hour of the week. Back-to-back spike hours are one run. Each run gets a possible cause: EV charging, a water heater, air conditioning, or electric heat. Overnight exports can also suggest a battery.

These are pattern estimates from the hourly totals. The habit simulator is not built yet.

## Run it locally

Open `index.html`, or serve the folder with any static server. There is no build step and no dependencies.

## Interval CSV

- One kWh value per hour, or a timestamp column plus a kWh column, with or without a header row.
- Timestamps can be ISO (`2025-01-01 00:00`), US (`1/1/2025 12:00 AM`), or split into separate date and time columns. Utility interval exports with a start time, a duration, and incoming usage work too.
- Comma, semicolon, and tab delimiters are accepted.
- The file should have 8,760 hourly rows. 8,784 rows are accepted as a leap year and flagged with a note.
- `scenarios/sample-8760.csv` is a synthetic year, and the **Load sample** button loads it.

## Code

`js/intervals.js` parses the CSV and has no DOM, so the Node tests load it directly. `js/analysis.js` turns that year into the usage narrative, the solar check, and the spikes. `js/chart.js` draws the canvas charts, and `js/app.js` is the page.

## Tests

```bash
node --test tests
```

or `npm test`.

## License

[MIT](LICENSE)
