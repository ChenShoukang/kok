const palette = ['#315d88', '#388377', '#ad7141', '#7d5f92', '#839fc2', '#b67c72'];

function drawPie(context, data) {
  const values = data.series[0].values;
  const scale = Math.max(...values);
  const total = values.reduce((sum, value) => sum + value / scale, 0);
  let start = -Math.PI / 2;
  for (let index = 0; index < values.length; index++) {
    const angle = values[index] / scale / total * Math.PI * 2;
    context.beginPath();
    context.moveTo(285, 180);
    context.arc(285, 180, 145, start, start + angle);
    context.closePath();
    context.fillStyle = palette[index % palette.length];
    context.fill();
    start += angle;
  }
  const visible = data.labels.slice(0, 12);
  for (const [index, label] of visible.entries()) {
    const top = 36 + index * 24;
    context.fillStyle = palette[index % palette.length];
    context.fillRect(485, top, 13, 13);
    context.fillStyle = '#243246';
    context.fillText(label + '  ' + compact(values[index]), 508, top + 12, 402);
  }
  if (data.labels.length > visible.length) context.fillText('…', 508, 36 + visible.length * 24);
}

const compact = value => new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 }).format(value);

function drawAxes(context, data) {
  const values = data.series.flatMap(series => series.values);
  const scale = Math.max(1, ...values.map(Math.abs));
  const low = Math.min(0, ...values.map(value => value / scale));
  const high = Math.max(0, ...values.map(value => value / scale));
  const span = high - low || 1;
  const top = 20, left = 76, width = 862, height = 266;
  const ordinate = value => top + height * (high - value / scale) / span;
  const spacing = width / data.labels.length;
  for (let tick = 0; tick <= 4; tick++) {
    const y = top + height * tick / 4;
    context.strokeStyle = '#dfe6ec';
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(left + width, y);
    context.stroke();
    context.fillStyle = '#43536a';
    context.textAlign = 'right';
    context.fillText(compact((high - span * tick / 4) * scale), left - 8, y + 5);
  }
  const columns = data.type === 'column';
  const baseline = ordinate(0);
  const barWidth = spacing * 0.72 / data.series.length;
  for (const [seriesIndex, series] of data.series.entries()) {
    const color = palette[seriesIndex];
    context.fillStyle = context.strokeStyle = color;
    if (columns) {
      series.values.forEach((value, index) => {
        const x = left + spacing * (index + 0.5) + (seriesIndex - data.series.length / 2) * barWidth;
        const y = ordinate(value);
        context.fillRect(x + 1, Math.min(baseline, y), Math.max(1, barWidth - 2), Math.abs(baseline - y));
      });
    } else {
      context.beginPath();
      context.lineWidth = 3;
      series.values.forEach((value, index) => context.lineTo(left + spacing * (index + 0.5), ordinate(value)));
      context.stroke();
      for (const [index, value] of series.values.entries()) {
        context.beginPath();
        context.arc(left + spacing * (index + 0.5), ordinate(value), 4, 0, Math.PI * 2);
        context.fill();
      }
    }
  }
  context.fillStyle = '#243246';
  context.textAlign = 'center';
  const stride = Math.max(1, Math.ceil(data.labels.length / 12));
  data.labels.forEach((label, index) => {
    if (index % stride === 0) context.fillText(label, left + spacing * (index + 0.5), 310, spacing * stride - 6);
  });
  if (data.series.length > 1) {
    context.textAlign = 'left';
    const step = width / data.series.length;
    for (const [index, series] of data.series.entries()) {
      const x = left + step * index;
      context.fillStyle = palette[index];
      context.fillRect(x, 328, 13, 13);
      context.fillStyle = '#243246';
      context.fillText(series.name, x + 20, 340, step - 24);
    }
  }
}

class SpreadsheetChart extends HTMLElement {
  connectedCallback() {
    if (this.childNodes.length) return;
    const data = JSON.parse(this.getAttribute('data-chart'));
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 360;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', data.series.map(series => series.name + ' · ' + series.values.join(', ')).join(' | '));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 960, 360);
    context.font = '16px "Segoe UI", "Microsoft YaHei", sans-serif';
    if (data.type === 'pie') drawPie(context, data);
    else drawAxes(context, data);
    this.append(canvas);
  }
}
customElements.define('kok-spreadsheet-chart', SpreadsheetChart);

export function chartPreview(chart) {
  return `<kok-spreadsheet-chart data-chart="${esc(JSON.stringify(chart))}"></kok-spreadsheet-chart>`;
}
