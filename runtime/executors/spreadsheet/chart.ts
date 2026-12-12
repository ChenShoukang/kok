import PptxGenJS from 'pptxgenjs';

export const chartTypes = ['column', 'line', 'pie'] as const;
export type ChartType = typeof chartTypes[number];
export type ChartData = {
  type: ChartType;
  labels: string[];
  series: { name: string; values: number[] }[];
};

export async function nativeChart(data: ChartData) {
  const deck = new PptxGenJS();
  deck.layout = 'LAYOUT_WIDE';
  const slide = deck.addSlide();
  const series = data.series.map(series => ({ ...series, labels: data.labels }));
  const type = data.type === 'column' ? deck.ChartType.bar : deck.ChartType[data.type];
  slide.addChart(type, series, {
    x: 0.82, y: 2.34, w: 11.68, h: 4.4, barDir: 'col', barGrouping: 'clustered',
    chartColors: ['315D88', '388377', 'AD7141', '7D5F92', '839FC2', 'B67C72'],
    showLegend: data.type === 'pie' || data.series.length > 1, legendPos: 'b',
    showTitle: false, catAxisLabelFontSize: 11, valAxisLabelFontSize: 11, legendFontSize: 11,
    showPercent: data.type === 'pie', showValue: false
  });
  const bytes = await deck.write({ outputType: 'nodebuffer', compression: true });
  if (!Buffer.isBuffer(bytes)) throw new Error('Could not generate native PowerPoint chart data.');
  return bytes.toString('base64');
}
