import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { extname } from "node:path";
import { WebSocketServer } from "ws";
import { gpuModel, longName, monitor, server, services } from "./visual-fixtures.mjs";

const singapore = server(1, "新加坡", "sg", 0.3);
const ubuntu = server(2, "ubuntu-server", "us", 0.7, {
  models: ["NVIDIA GeForce RTX 5060 Laptop GPU"],
  gpus: [{ utilization: 0, memory_used: 256, memory_total: 8192, temperature: 39, power: 8 }],
});
Object.assign(ubuntu.host, { platform: "ubuntu", platform_version: "24.04" });
const tokyo = server(3, "Tokyo Compute-02", "jp", 72, {
  models: [gpuModel, gpuModel],
  gpus: [
    { utilization: 24, memory_used: 2048, memory_total: 16384, temperature: 49, power: 60 },
    { utilization: 87.5, memory_used: 12288, memory_total: 16384, temperature: 65, power: 130 },
  ],
});
const offline = server(6, "Frankfurt Archive", "de", 0, { online: false, models: ["NVIDIA A100"] });
const servers = [
  singapore, ubuntu, tokyo,
  server(4, longName, "gb", 15, { models: ["AMD Radeon Pro"] }),
  server(5, "Seattle Compute", "us", 21, { gpu: [46] }),
  offline,
];
for (const node of servers) node.public_note = "";

const setting = {
  config: {
    site_name: "Nezha 模拟预览", language: "zh-CN",
    custom_code: '<script>window.NezhaPocketConfig={showAdmin:false,description:"MOCK DATA",footerText:"模拟数据"}</script>',
  },
  version: "1.12.0", tsdb_enabled: true,
};
const groups = [
  { group: { id: 1, name: "卡片对比" }, servers: [1, 2] },
  { group: { id: 2, name: "GPU" }, servers: [2, 3, 4, 5, 6] },
];

function api(path, query) {
  if (path === "/api/v1/setting") return setting;
  if (path === "/api/v1/server-group") return groups;
  if (path === "/api/v1/service") return { services: services.services, cycle_transfer_stats: {} };
  const match = path.match(/^\/api\/v1\/server\/(\d+)\/(service|metrics)$/);
  if (!match) return;
  const node = servers.find(s => s.id === Number(match[1]));
  if (!node) return;
  const now = Date.now();
  if (match[2] === "service") return monitor(node, now);

  const params = new URLSearchParams(query);
  const metric = params.get("metric"), period = params.get("period");
  const { cpu, mem_used, disk_used, net_in_speed, net_out_speed, gpu, gpus } = node.state;
  const values = { cpu, memory: mem_used, disk: disk_used, net_in_speed, net_out_speed,
    gpu: gpus ? Math.max(...gpus.map(g => g.utilization)) : gpu?.[0] };
  if (!Object.hasOwn(values, metric) || !["1d", "7d", "30d"].includes(period)) return;
  const step = parseInt(period, 10) * 86400000 / 48;
  const data_points = values[metric] === undefined ? [] : Array.from({ length: 49 }, (_, i) => ({
    ts: now - (48 - i) * step, value: values[metric] * (0.8 + 0.2 * Math.cos((48 - i) / 3)),
  }));
  return { server_id: node.id, server_name: node.name, metric, data_points };
}

// Keep this build available even when another build replaces dist.
const index = readFileSync("dist/index.html", "utf8").replace("<head>",
  '<head><script>localStorage["nezha-pocket-view"] ||= "detail"</script>');
const assets = new Map([["/favicon.svg", ["image/svg+xml", readFileSync("dist/favicon.svg")]]]);
const types = { ".js": "text/javascript", ".css": "text/css", ".woff": "font/woff", ".woff2": "font/woff2" };
for (const file of readdirSync("dist/assets", { withFileTypes: true })) {
  const type = types[extname(file.name)];
  if (type && file.isFile()) assets.set(`/assets/${file.name}`, [type, readFileSync(`dist/assets/${file.name}`)]);
}

function respond(req, res) {
  const [path, query] = req.url.split("?");
  res.setHeader("Cache-Control", "no-store");
  if (/^\/(?:index\.html|map|services|server\/\d+\/?)?$/.test(path)) {
    return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(index);
  }
  const asset = assets.get(path);
  if (asset) return res.writeHead(200, { "Content-Type": asset[0] }).end(asset[1]);
  const data = api(path, query);
  if (data === undefined) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ success: true, data }));
}

function stream(socket) {
  function push() {
    const now = Date.now();
    for (const node of servers) {
      if (node === offline) continue;
      node.last_active = new Date(now).toISOString();
      node.state.uptime = Math.floor(now / 1000) - node.host.boot_time;
      node.state.net_in_speed = Math.round(4587520 + 524288 * Math.sin(now / 5000 + node.id));
    }
    tokyo.state.cpu = 72 + 11 * Math.sin(now / 9000);
    tokyo.state.gpus[1].utilization = 87.5 + 8 * Math.sin(now / 4000);
    socket.send(JSON.stringify({ now, servers }));
  }
  push();
  const timer = setInterval(push, 2000);
  socket.on("close", () => clearInterval(timer));
  socket.on("error", error => console.error(error.message));
}

const tailscale = networkInterfaces().tailscale0?.find(ip => ip.address.startsWith("100."))?.address;
const port = Number(process.env.PASEO_PORT || 17471);
const hosts = [tailscale ?? "127.0.0.1"];
// Paseo checks service health on the loopback interface.
if (tailscale && process.env.PASEO_PORT) hosts.push("127.0.0.1");
for (const host of hosts) {
  const http = createServer(respond);
  const sockets = new WebSocketServer({ server: http, path: "/api/v1/ws/server" });
  sockets.on("connection", stream);
  http.listen(port, host, () => console.log(`Mock preview: http://${host}:${http.address().port}/`));
}
