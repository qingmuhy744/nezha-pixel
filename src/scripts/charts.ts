import { esc } from "./format";
import type { MetricDataPoint } from "./types";

function chartPath(points: MetricDataPoint[], yMax?: number) {
  const values = points.map(p => p.value);
  const min = Math.min(...values, 0);
  const range = (yMax || Math.max(...values, 1)) - min;
  const y = (value: number) => (112 - (value - min) / range * 104).toFixed(1);
  if (points.length === 1) return `M0,${y(points[0].value)} L600,${y(points[0].value)}`;
  return points.map((p, i) => `${i ? "L" : "M"}${(i / (points.length - 1) * 600).toFixed(1)},${y(p.value)}`).join(" ");
}

function lastValue(points: MetricDataPoint[], format: string) {
  const last = points.at(-1);
  return last ? formatValue(last.value, format) : "—";
}

export function chart(points: MetricDataPoint[], label: string, format: "percent"|"bytes"|"ms"|"raw"="raw", color="cyan", yMax?:number): string {
  const path = chartPath(points, yMax);
  return `<article class="pixel-panel chart" data-chart='${esc(JSON.stringify(points))}' data-format="${format}">
    <header><span>${esc(label)}</span><strong style="color:var(--${color})">${lastValue(points, format)}</strong></header>
    <div class="chart-stage" tabindex="${points.length ? 0 : -1}" role="group" aria-label="${esc(label)}" aria-keyshortcuts="ArrowLeft ArrowRight Home End Escape">
      <svg viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden="true">
        <path class="chart-grid" d="M0 30H600M0 60H600M0 90H600M150 0V120M300 0V120M450 0V120"/>
        <path class="chart-fill" style="fill:var(--${color})" d="${path ? path + " L600,120 L0,120Z" : ""}"/>
        <path class="chart-line" style="stroke:var(--${color})" d="${path}"/>
      </svg>
      <div class="chart-cursor" hidden></div>
      <output class="chart-tip" hidden><b></b><small></small></output>
    </div>
  </article>`;
}

const redraw = new WeakMap<Element, (points: MetricDataPoint[], yMax?: number) => void>();

function bindChart(el: HTMLElement) {
  const stage = el.querySelector<HTMLElement>(".chart-stage")!;
  const cursor = el.querySelector<HTMLElement>(".chart-cursor")!;
  const tip = el.querySelector<HTMLOutputElement>(".chart-tip")!;
  const value = tip.querySelector("b")!;
  const time = tip.querySelector("small")!;
  const format = el.dataset.format!;
  let points: MetricDataPoint[] = JSON.parse(el.dataset.chart!);
  el.dataset.chart = "";
  let index = -1;
  let pointer: number | undefined;

  function hide() {
    cursor.hidden = tip.hidden = true;
    index = -1;
    pointer = undefined;
  }

  function show(next: number) {
    if (!points.length) return hide();
    index = Math.max(0, Math.min(next, points.length - 1));
    const point = points[index];
    const position = pointer ?? (points.length === 1 ? 1 : index / (points.length - 1));
    cursor.hidden = tip.hidden = false;
    cursor.style.left = `${position * 100}%`;
    value.textContent = formatValue(point.value, format);
    time.textContent = new Date(point.ts).toLocaleString();
    const width = stage.clientWidth, x = position * width, tipWidth = tip.offsetWidth;
    tip.style.left = `${x + 8 + tipWidth <= width ? x + 8 : Math.max(0, x - 8 - tipWidth)}px`;
  }

  stage.onpointermove = stage.onpointerdown = event => {
    const rect = stage.getBoundingClientRect();
    pointer = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    show(Math.round(pointer * (points.length - 1)));
  };
  stage.onpointerleave = stage.onblur = hide;
  stage.onfocus = () => { if (index < 0) show(points.length - 1); };
  stage.onkeydown = event => {
    if (event.key === "Escape") return hide();
    const next: Record<string, number> = {
      ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: points.length - 1,
    };
    if (!(event.key in next)) return;
    event.preventDefault();
    pointer = undefined;
    show(next[event.key]);
  };

  redraw.set(el, (next, yMax) => {
    const selectedTime = points[index]?.ts;
    points = next;
    const path = chartPath(points, yMax);
    el.querySelector("header strong")!.textContent = lastValue(points, format);
    el.querySelector(".chart-line")!.setAttribute("d", path);
    el.querySelector(".chart-fill")!.setAttribute("d", path ? path + " L600,120 L0,120Z" : "");
    stage.tabIndex = points.length ? 0 : -1;
    // A pointer tracks its position, while a keyboard selection follows the same sample.
    if (pointer !== undefined) show(Math.round(pointer * (points.length - 1)));
    else if (index >= 0) show(points.findIndex(point => point.ts === selectedTime));
  });
}

export function bindCharts(root: ParentNode) {
  root.querySelectorAll<HTMLElement>("[data-chart]").forEach(bindChart);
}

export function refreshCharts(grid: Element, series: Parameters<typeof chart>[]) {
  // GPU availability may change without disturbing the surrounding charts.
  const labels = new Set(series.map(([, label]) => label));
  for (const el of Array.from(grid.children)) {
    if (!labels.has(el.querySelector("header span")!.textContent!)) el.remove();
  }
  series.forEach((args, index) => {
    const current = grid.children[index];
    if (current?.querySelector("header span")!.textContent === args[1]) {
      redraw.get(current)!(args[0], args[4]);
    } else {
      if (current) current.insertAdjacentHTML("beforebegin", chart(...args));
      else grid.insertAdjacentHTML("beforeend", chart(...args));
      bindChart(grid.children[index] as HTMLElement);
    }
  });
}

export function formatValue(v:number, format:string) { if(format==="percent")return `${v.toFixed(1)}%`; if(format==="ms")return `${v.toFixed(1)} ms`; if(format==="bytes") { const u=["B/s","KB/s","MB/s","GB/s"]; let i=0; while(Math.abs(v)>=1024&&i<3){v/=1024;i++;} return `${v.toFixed(i?2:0)} ${u[i]}`; } return v.toFixed(2); }
