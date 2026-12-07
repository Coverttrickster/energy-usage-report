# Energy Usage Report

A utility analytics report that runs in the browser on GitHub Pages.

## Planned features

- **Usage spike detection**: flag intervals where consumption jumps well above normal.
- **Solar detection**: tell whether a home likely has solar from its usage pattern.
- **Likely causes**: suggest possible reasons behind each spike, such as HVAC, EV charging, or a water heater.
- **Habit simulator**: change consumption habits and see how usage and spikes would change.

## Status

Early stage. The page has the CSV input and a chart of the hourly usage. The planned features above are not built yet.

## Run it locally

Open `index.html`, or serve the folder with any static server. There is no build step and no dependencies.

## Interval CSV

- One kWh value per hour, or a timestamp column plus a kWh column, with or without a header row.
- Timestamps can be ISO (`2025-01-01 00:00`), US (`1/1/2025 12:00 AM`), or split into separate date and time columns. Utility interval exports with a start time, a duration, and incoming usage work too.
- Comma, semicolon, and tab delimiters are accepted.
- The file should have 8,760 hourly rows. 8,784 rows are accepted as a leap year and flagged with a note.
- `scenarios/sample-8760.csv` is a synthetic year, and the **Load sample** button loads it.

## Code

`js/intervals.js` parses the CSV and has no DOM, so the Node tests load it directly. `js/chart.js` draws the canvas chart, and `js/app.js` is the page.

## Tests

```bash
node --test tests/intervals.test.cjs
```

or `npm test`.

## License

[MIT](LICENSE)
