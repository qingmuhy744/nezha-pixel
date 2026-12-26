import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { gpuModel, longName, mockDashboard } from "./visual-fixtures.mjs";

const baseURL = process.env.VISUAL_BASE_URL || "http://localhost:4321";
const screenshots = "artifacts/screenshots";
const busiest = "GPU · 最忙";
const card = (page, id) => page.locator(`.server-card[href="/server/${id}"]`);
const chart = (page, label) => page.locator(".chart").filter({ has: page.getByText(label, { exact: true }) });

async function capture(page, name) {
  await page.screenshot({ path: `${screenshots}/${name}.png`, fullPage: true });
  const overflow = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".gpu-device, .server-card, .server-card header, .gpu-badge, .gpu-tooltip, .meters")]
    .filter(el => el.scrollWidth > el.clientWidth + (el === document.documentElement ? 0 : 1))
    .map(el => el.className || el.tagName));
  expect(overflow, `${name} horizontal overflow`).toEqual([]);
}

async function checkHeaders(page) {
  await expect(page.locator(".gpu-meter, .meters.has-gpu")).toHaveCount(0);
  await expect(page.locator(".server-card header strong + .country + .gpu-badge + .card-state")).toHaveCount(5);
  await expect(page.locator(".gpu-badge:visible")).toHaveText(["GPU 0.0%", "GPU 87.5%", "GPU 46.0%", "GPU —", "GPU"]);
  await expect(card(page, 4).locator("header strong + .country + .card-state")).toHaveCount(1);
  await expect(card(page, 6).locator("header strong")).toHaveAttribute("title", longName);
  const wrapped = await page.locator(".server-card header").evaluateAll(headers => headers.filter(header => {
    const { top, height } = header.getBoundingClientRect();
    return [...header.children].some(child => {
      const box = child.getBoundingClientRect();
      return box.width && (box.top > top + height / 2 || box.bottom < top + height / 2);
    });
  }).map(header => header.innerText));
  expect(wrapped, "Server header wrapped").toEqual([]);
}

async function checkHome(page) {
  await expect(page.locator('[data-action="theme"]')).toBeVisible();
  await expect(page.locator('footer a[href="https://nezha.wiki"]')).toHaveText("Docs");
  await expect(page.locator(".card-transfer")).toHaveCount(0);
  await capture(page, "home-compact-desktop");

  const tip = page.getByRole("tooltip");
  const devices = tip.locator(".gpu-tooltip-device");
  await card(page, 2).locator(".gpu-badge").hover();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText(busiest);
  await expect(devices).toHaveCount(2);
  await expect(devices).toContainText([gpuModel, gpuModel]);
  await expect(devices).toContainText(["0.0%", "87.5%"]);
  await expect(devices).toContainText(["0 / 16384 MiB", "6144 / 16384 MiB"]);
  await expect(devices.first()).not.toContainText(/°C|\d W/);
  await expect(devices.last()).toContainText("65°C");
  await expect(devices.last()).toContainText("130 W");
  await card(page, 3).locator(".gpu-badge").hover();
  await expect(tip).toContainText("NVIDIA A100");
  await expect(tip).not.toContainText(/%|°C|\d W|4096/);
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();

  await page.locator('[data-view="detail"]').click();
  await expect(card(page, 1).locator(".card-transfer")).toBeVisible();
  await checkHeaders(page);
  await expect(card(page, 1).locator(".meter:first-child i.on")).toHaveCount(1);
  await expect(card(page, 4).locator(".meter:not(:first-child) i.on")).toHaveCount(0);
  await page.locator('select[data-control="sort"]').selectOption("gpu");
  await expect(page.locator(".server-card header strong")).toHaveText([
    "Tokyo Compute-02", "Seattle Compute", "Shanghai Edge / Alpha", "Singapore Relay", longName, "Frankfurt Archive",
  ]);
  // GPU sorting pairs Shanghai (idle GPU) with Singapore (no GPU) in the second row.
  const baselines = id => card(page, id).evaluate(el =>
    [el, ...el.querySelectorAll(".meter b, .card-facts b")].map(node => node.getBoundingClientRect().top));
  await expect(card(page, 1).locator(".meter > span")).toHaveText(["CPU", "MEM", "DISK"]);
  expect(await baselines(1)).toEqual(await baselines(4));

  const status = page.locator('select[data-control="status"]');
  await status.focus();
  await page.evaluate(() => window.__pushServers(67));
  await expect(card(page, 2).locator(".meter b").first()).toHaveText("67.0%");
  await expect(status).toBeFocused();
  await status.blur();
  await capture(page, "home-desktop");
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 850, height: 1050 });
  expect(await baselines(1)).toEqual(await baselines(4));
  await capture(page, "home-tablet");
  await page.setViewportSize(desktop);
}

async function checkMap(page) {
  await page.locator('a[href="/map"]').click();
  await page.locator('.map-node[data-map-country="JP"]').click();
  await expect(page.locator(".map-side h2")).toContainText("日本");
  const radar = page.locator(".radar-sweep");
  const before = await radar.evaluate(el => {
    const animation = el.getAnimations()[0];
    animation.currentTime = 500;
    return animation.currentTime;
  });
  await page.evaluate(() => window.__pushServers(62));
  const row = page.locator('.map-server-row[href="/server/2"]');
  await expect(row).toContainText("62% CPU");
  const after = await radar.evaluate(el => el.getAnimations()[0].currentTime);
  expect(after, "Radar animation restarted on push").toBeGreaterThanOrEqual(before);
  await capture(page, "map-desktop");
  await row.click();
}

async function checkDevices(page) {
  await expect(page.locator(".gpu-device header b")).toHaveText(["GPU #0", "GPU #1"]);
  await expect(page.locator(".gpu-device header span")).toHaveText([gpuModel, gpuModel]);
  await expect(page.locator(".gpu-utilization b")).toHaveText(["0.0%", "87.5%"]);
  await expect(page.locator(".gpu-vram b")).toHaveText(["0.0%", "37.5%"]);
  await expect(page.locator(".gpu-memory small")).toHaveText(["0 / 16384 MiB", "6144 / 16384 MiB"]);
  await expect(page.locator(".hero-meters .gpu-meter b")).toHaveText("87.5%");
  await expect(chart(page, busiest).locator("header strong")).toHaveText("87.5%");
}

async function pushWithCharts(page, cpu) {
  const stages = await page.evaluateHandle(() => [...document.querySelectorAll(".chart-stage")]);
  await page.evaluate(value => window.__pushServers(value, 95), cpu);
  await expect(page.locator(".hero-meters .meter b").first()).toHaveText(`${cpu}.0%`);
  expect(await stages.evaluate(nodes => nodes.every(node => node.isConnected)), "Push replaced a chart").toBe(true);
  await stages.dispose();
}

async function checkLiveCharts(page) {
  const cpu = chart(page, "CPU");
  const stage = cpu.locator(".chart-stage"), tip = cpu.locator(".chart-tip b");
  await stage.hover({ position: { x: 5, y: 30 } });
  await expect(tip).toHaveText("72.0%");
  await pushWithCharts(page, 41);
  await expect(cpu.locator("header strong")).toHaveText("41.0%");
  await expect(chart(page, busiest).locator("header strong")).toHaveText("95.0%");
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText("72.0%");

  await page.mouse.move(0, 0);
  await stage.focus();
  await expect(tip).toHaveText("41.0%");
  for (const [key, value] of [["ArrowLeft", "62.0%"], ["Home", "72.0%"], ["ArrowRight", "67.0%"]]) {
    await page.keyboard.press(key);
    await expect(tip).toBeVisible();
    await expect(tip).toHaveText(value);
  }
  await pushWithCharts(page, 53);
  await expect(stage).toBeFocused();
  await expect(tip).toHaveText("67.0%");
  await page.keyboard.press("End");
  await expect(tip).toHaveText("53.0%");
  await expect(cpu.locator(".chart-tip small")).toHaveText(/\d/);
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
}

async function checkPeriods(page) {
  for (const [period, memory, disk, gpu] of [
    ["1d", "50.0%", "60.0%", "61.0%"],
    ["7d", "62.5%", "70.0%", null],
    ["30d", "75.0%", "80.0%", null],
    ["realtime", "37.5%", "36.0%", "95.0%"],
  ]) {
    const live = period === "realtime";
    await page.locator(`[data-period="${period}"]`).click();
    await expect(chart(page, "MEM").locator("header strong")).toHaveText(memory);
    if (period === "1d") await pushWithCharts(page, 55);
    await expect(chart(page, "CPU").locator("header strong")).toHaveText(live ? "55.0%" : "42.0%");
    await expect(chart(page, "NET ↓").locator("header strong")).toHaveText(live ? "4.38 MB/s" : "2.00 MB/s");
    await expect(chart(page, "NET ↑").locator("header strong")).toHaveText(live ? "1.50 MB/s" : "512.00 KB/s");
    for (const [label, last, middle] of [["MEM", memory, "25.0%"], ["DISK", disk, "40.0%"], [busiest, gpu, "32.5%"]]) {
      const graph = chart(page, label);
      if (last === null) {
        await expect(graph).toHaveCount(0);
        continue;
      }
      await expect(graph.locator("header strong")).toHaveText(last);
      const fits = await graph.locator("svg").evaluate(svg => {
        const box = svg.getBBox();
        return box.y >= 0 && box.y + box.height <= svg.viewBox.baseVal.height;
      });
      expect(fits, `${period} ${label} outside SVG viewBox`).toBe(true);
      // An even number of live samples puts the midpoint between two different GPU readings.
      await graph.locator(".chart-stage").hover(live ? { position: { x: 5, y: 30 } } : {});
      const tip = graph.locator(".chart-tip b");
      await expect(tip).toBeVisible();
      const first = label === busiest ? "87.5%" : last;
      await expect(tip).toHaveText(live ? first : middle);
    }
  }
}

async function checkOtherServers(page) {
  for (const [id, model, usage] of [
    [1, "NVIDIA T4", "0.0%"],
    [5, "", "46.0%"],
    [6, "AMD Radeon Pro", "—"],
    [3, "NVIDIA A100", "—"],
  ]) {
    await page.locator('nav a[href="/"]').click();
    await card(page, id).click();
    await expect(page.locator(".gpu-device header b")).toHaveText("GPU #0");
    await expect(page.locator(".gpu-device header span")).toHaveText(model);
    await expect(page.locator(".gpu-utilization b")).toHaveText(usage);
    if (usage === "—") await expect(chart(page, "GPU")).toHaveCount(0);
    else await expect(chart(page, "GPU").locator("header strong")).toHaveText(usage);
  }
  await expect(page.locator(".gpu-memory small")).toHaveText("— / 8192 MiB");

  await page.locator('nav a[href="/"]').click();
  await card(page, 4).click();
  await expect(page.locator(".server-hero")).toBeVisible();
  await expect(page.locator(".gpu-meter, .gpu-device")).toHaveCount(0);
  await expect(chart(page, "MEM").locator("header strong")).toHaveText("0.0%");
  await expect(chart(page, "DISK").locator("header strong")).toHaveText("0.0%");

  // Deliver the old memory request only after the next period is on screen.
  const url = "**/server/4/metrics?metric=memory&period=1d";
  const gate = Promise.withResolvers();
  await page.route(url, async route => {
    await gate.promise;
    await route.fallback();
  }, { times: 1 });
  await page.locator('[data-period="1d"]').click();
  await page.locator('[data-period="7d"]').click();
  const memory = chart(page, "MEM");
  await expect(memory.locator("header strong")).toHaveText("62.5%");
  const delayed = page.waitForResponse(url);
  gate.resolve();
  await (await delayed).finished();
  await memory.locator(".chart-stage").hover();
  await expect(memory.locator("header strong")).toHaveText("62.5%");
  await expect(chart(page, "CPU").locator("header strong")).toHaveText("42.0%");
  await expect(chart(page, "GPU")).toHaveCount(0);

  await page.locator('[data-period="30d"]').click();
  const notice = page.locator('.chart-section .terminal-message[role="status"]');
  await expect(notice).toContainText("该时段的历史数据暂不可用");
  await expect(notice).toBeVisible();
  await page.locator('[data-period="1d"]').click();
  await expect(memory.locator("header strong")).toHaveText("50.0%");
  await expect(notice).toBeHidden();
}

async function checkMobileMeters(page, gpuLabel) {
  await expect(page.locator(".hero-meters .gpu-meter > span")).toHaveText(gpuLabel);
  const edges = await page.locator(".hero-meters .meter-track").evaluateAll(tracks => tracks.map(track => {
    const { left, right } = track.getBoundingClientRect();
    const label = document.createRange();
    label.selectNodeContents(track.previousElementSibling);
    return { left, right, overlap: label.getBoundingClientRect().right > left };
  }));
  expect(edges, `${gpuLabel} mobile meter alignment`).toEqual(Array(4).fill({ ...edges[0], overlap: false }));
}

async function checkMobile(page) {
  await capture(page, "home-mobile");
  const theme = page.locator('[data-action="theme"]');
  await theme.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.locator('[data-view="detail"]').click();
  await checkHeaders(page);
  await card(page, 1).focus();
  await page.keyboard.press("Tab");
  const tokyo = card(page, 2), tip = page.getByRole("tooltip");
  await expect(tokyo).toBeFocused();
  await expect(tip).toContainText(busiest);
  await page.evaluate(() => window.__pushServers(67, 91.5));
  await expect(tokyo).toBeFocused();
  await expect(tokyo.locator(".gpu-badge")).toHaveText("GPU 91.5%");
  await expect(tip.locator(".gpu-tooltip-device").first()).toContainText("91.5%");
  await expect(tip).toBeInViewport({ ratio: 0.99 });
  await capture(page, "home-mobile-light");
  await page.keyboard.press("Tab");
  await expect(card(page, 4)).toBeFocused();
  await expect(tip).toBeHidden();
  await page.evaluate(() => window.__pushServers(72, 0));
  await theme.click();
  await page.locator('a[href="/map"]').click();
  await page.locator(".map-node").first().waitFor();
  await capture(page, "map-mobile");
  await page.locator('a[href="/services"]').click();
  await expect(page.locator(".service-card")).toContainText("Global HTTPS");
  await expect(page.locator(".cycle-card")).toContainText("Monthly Transfer");
  await capture(page, "services-mobile");

  await page.locator('nav a[href="/"]').click();
  await card(page, 1).click();
  await expect(page.locator(".hero-meters .gpu-meter b")).toHaveText("0.0%");
  await checkMobileMeters(page, "GPU");
  await capture(page, "detail-mobile-single-gpu");

  await page.locator('nav a[href="/"]').click();
  await card(page, 2).click();
  await checkDevices(page);
  await checkMobileMeters(page, busiest);
  await capture(page, "detail-mobile");
  await page.locator('[data-action="theme"]').click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.locator('[data-action="locale"]').click();
  await expect(chart(page, "GPU · BUSIEST")).toBeVisible();
  await checkMobileMeters(page, "GPU · BUSIEST");
  await capture(page, "detail-mobile-light");
}

await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
try {
  for (const viewport of [{ width: 1440, height: 1050 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ baseURL, viewport });
    const errors = [];
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    page.on("pageerror", error => errors.push(error.message));
    const gpuRequests = await mockDashboard(page);
    await page.goto("/");
    await expect(page.locator(".brand small")).toHaveText("CUSTOM CONSOLE");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator(".server-card")).toHaveCount(6);
    await checkHeaders(page);
    if (viewport.width === 1440) {
      await checkHome(page);
      await checkMap(page);
      await checkDevices(page);
      await capture(page, "detail-desktop");
      await checkLiveCharts(page);
      await checkPeriods(page);
      await checkOtherServers(page);
      expect(gpuRequests).toEqual([[2, "1d"], [2, "7d"], [2, "30d"]]);
    } else {
      await checkMobile(page);
    }
    expect(errors).toEqual([]);
    await page.close();
  }
} catch (error) {
  const page = browser.contexts()[0]?.pages()[0];
  if (page) await page.screenshot({ path: `${screenshots}/failure.png`, fullPage: true });
  throw error;
} finally {
  await browser.close();
}
console.log("Visual checks passed for desktop and mobile, including GPU telemetry and chart interaction.");
