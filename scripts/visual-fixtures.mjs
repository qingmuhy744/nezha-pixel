const now = Date.now();
const GiB = 1024 ** 3;
export const gpuModel = "NVIDIA RTX PRO 6000 Blackwell Workstation Edition (PCIe-GPU-00000000-0000-0000-0000-000000000000)";
export const longName = "London Render / Dedicated Inference Cluster / eu-west-2 / Worker 008";

export function server(id, name, country, cpu, { online = true, omitZeroUsage = false, models, gpu, gpus } = {}) {
  return {
    id, name, country_code: country,
    public_note: JSON.stringify({
      billingDataMod: { startDate: "2026-01-01", endDate: "2027-01-01", autoRenewal: "0", cycle: "年", amount: "$24" },
      planDataMod: { bandwidth: "1 Gbps", trafficVol: "2 TB", IPv4: "1", IPv6: "1", networkRoute: "CN2" },
    }),
    last_active: new Date(now - (online ? 4000 : 600000)).toISOString(),
    host: {
      platform: "debian", platform_version: "12", cpu: ["AMD EPYC 7B13 4-Core"], gpu: models,
      mem_total: 8 * GiB, disk_total: 100 * GiB, swap_total: 2 * GiB,
      arch: "x86_64", boot_time: Math.floor((now - 864000000) / 1000), version: "1.12.0",
    },
    state: {
      cpu, gpu, gpus,
      ...(omitZeroUsage ? {} : { mem_used: 3 * GiB, swap_used: 0, disk_used: 36 * GiB }),
      net_in_transfer: 120 * GiB, net_out_transfer: 60 * GiB, net_in_speed: 4587520, net_out_speed: 1572864,
      uptime: 864000, load_1: 0.42, load_5: 0.37, load_15: 0.31,
      tcp_conn_count: 83, udp_conn_count: 12, process_count: 146, temperatures: [{ Name: "CPU", Temperature: 51.5 }],
    },
  };
}

const servers = [
  server(1, "Shanghai Edge / Alpha", "cn", 0.4, { models: ["NVIDIA T4"], gpu: [0] }),
  server(2, "Tokyo Compute-02", "jp", 72, {
    models: [gpuModel, gpuModel], gpu: [7, 11],
    gpus: [
      { utilization: 0, memory_total: 16384 },
      { utilization: 87.5, memory_total: 16384, memory_used: 6144, temperature: 65, power: 130 },
    ],
  }),
  server(3, "Frankfurt Archive", "de", 8, {
    online: false, models: ["NVIDIA A100"], gpus: [{ utilization: 99, memory_used: 4096, memory_total: 8192, temperature: 81, power: 280 }],
  }),
  server(4, "Singapore Relay", "sg", 46, { omitZeroUsage: true }),
  server(5, "Seattle Compute", "us", 21, { gpus: [{ utilization: 46 }] }),
  server(6, longName, "gb", 15, { models: ["AMD Radeon Pro"] }),
];

const setting = {
  config: {
    site_name: "Nezha Pocket Lab", language: "zh-CN",
    custom_code: `<style>.overview{--custom-check:1}</style>
      <script>
        window.CustomDesc="CUSTOM CONSOLE";
        window.CustomLinks=JSON.stringify([{name:"Docs",link:"https://nezha.wiki"}]);
        window.ForceTheme="dark";
        window.ShowNetTransfer=true;
        window.NezhaPocketConfig={accentColor:"#8b7cf6"};
      </script>`,
  },
  version: "1.12.0", tsdb_enabled: true,
};
const groups = [
  { group: { id: 1, name: "亚洲节点" }, servers: [1, 2, 4] },
  { group: { id: 2, name: "归档" }, servers: [3] },
];
export const services = {
  services: {
    ping: {
      service_name: "Global HTTPS", current_up: 4, current_down: 0, total_up: 1398, total_down: 2,
      delay: [35, 39, 31], up: Array(40).fill(1), down: Array(40).fill(0),
    },
  },
  cycle_transfer_stats: {
    monthly: {
      name: "Monthly Transfer", from: "2026-07-01", to: "2026-08-01", max: 1024 * GiB, min: 0,
      server_name: { 1: "Shanghai Edge" }, transfer: { 1: 408 * GiB }, next_update: { 1: "2026-08-01" },
    },
  },
};

export function monitor(server, timestamp = now) {
  return [{
    monitor_id: 1, monitor_name: "ICMP Ping", server_id: server.id, server_name: server.name,
    created_at: Array.from({ length: 48 }, (_, i) => timestamp - (47 - i) * 1800000),
    avg_delay: Array.from({ length: 48 }, (_, i) => 26 + Math.sin(i / 3) * 4),
  }];
}

function historyMetrics(server, metric, period) {
  if (server.id === 4 && period === "30d") return { success: false };
  if (metric === "gpu" && period === "30d") return { success: false, error: "unsupported metric" };
  const [memory, disk] = { "1d": [4, 60], "7d": [5, 70], "30d": [6, 80] }[period];
  const samples = {
    cpu: [0, 25, 42],
    gpu: period === "1d" ? [0, 32.5, 61] : [],
    memory: [0, 2 * GiB, memory * GiB],
    disk: [0, 40 * GiB, disk * GiB],
    net_in_speed: [0, 1024, 2 * 1024 ** 2],
    net_out_speed: [0, 1024, 512 * 1024],
  };
  const data_points = samples[metric].map((value, i) => ({ ts: now - (2 - i) * 1800000, value }));
  return { success: true, data: { server_id: server.id, server_name: server.name, metric, data_points } };
}

export async function mockDashboard(page) {
  await page.addInitScript(({ servers, now }) => {
    const NativeSocket = window.WebSocket;
    window.WebSocket = class {
      static OPEN = 1;
      readyState = 1;
      constructor(url, protocols) {
        if (!String(url).includes("/api/v1/ws/server")) return new NativeSocket(url, protocols);
        const tokyo = servers.find(server => server.id === 2).state;
        window.__pushServers = (cpu = tokyo.cpu, gpu = tokyo.gpus[0].utilization) => {
          tokyo.cpu = cpu;
          tokyo.gpus[0].utilization = gpu;
          this.onmessage({ data: JSON.stringify({ now, servers }) });
          now += 1000;
        };
        queueMicrotask(() => {
          this.onopen();
          window.__pushServers();
        });
      }
      close() {}
    };
  }, { servers, now });

  const gpuRequests = [];
  await page.route("**/api/v1/**", route => {
    const { pathname, searchParams } = new URL(route.request().url());
    const server = servers.find(s => s.id === Number(pathname.split("/")[4]));
    if (pathname.endsWith("/metrics")) {
      const metric = searchParams.get("metric"), period = searchParams.get("period");
      if (metric === "gpu") gpuRequests.push([server.id, period]);
      return route.fulfill({ json: historyMetrics(server, metric, period) });
    }
    let data;
    if (pathname.endsWith("/setting")) data = setting;
    else if (pathname.endsWith("/server-group")) data = groups;
    else if (pathname.endsWith("/service")) data = server ? monitor(server) : services;
    return route.fulfill({ json: { success: true, data } });
  });
  return gpuRequests;
}
