import { fetchMonitor, fetchServerGroup, fetchServerMetrics, fetchService, fetchSetting } from "./api";
import { billingInfo, esc, formatBytes, formatSpeed, formatTime, formatUptime, gpuPercent, level, parsePublicNote, serverInfo } from "./format";
import { bindCharts, chart, refreshCharts } from "./charts";
import { locale, t, toggleLocale, useBackendLocale } from "./i18n";
import { countryPoint, worldBorders, worldLand } from "./world-map";
import { applyThemeSettings, defaultThemeSettings, installCustomCode, readThemeSettings } from "./theme-settings";
import type { CycleTransferData, MetricDataPoint, MetricPeriod, MetricType, NezhaMonitor, NezhaWebsocketResponse, ServerGroup, ServiceData } from "./types";

type ServerInfo = ReturnType<typeof serverInfo>;
const root = document.querySelector<HTMLDivElement>("#app")!;
const state = {
  siteName: "Nezha Pocket Console", version: "", connected: false, attempts: 0, now: 0, servers: [] as ServerInfo[], groups: [] as ServerGroup[],
  group: sessionStorage.getItem("nezha-pocket-group") || "__ALL__", status: "all", sort: "default", view: localStorage.getItem("nezha-pocket-view") || "compact",
  serviceLoading: false, serviceError: "", services: {} as Record<string,ServiceData>, cycles: {} as Record<string,CycleTransferData>,
  detailPeriod: "realtime" as "realtime"|MetricPeriod, detailId: 0, metrics: {} as Partial<Record<MetricType,MetricDataPoint[]>> | null, monitors: [] as NezhaMonitor[], tsdb: true,
  mapCountry: sessionStorage.getItem("nezha-pocket-map-country") || "", mapRoutes: localStorage.getItem("nezha-pocket-map-routes")!=="off",
  theme: defaultThemeSettings(),
  realtime: new Map<number, Array<{ts:number;cpu:number;gpu?:number;memory:number;disk:number;net_in_speed:number;net_out_speed:number}>>(),
};
let socket: WebSocket | null=null, reconnectTimer=0, serviceTimer=0, routeToken=0;

function icon(name:string) { const icons:Record<string,string>={grid:"▦",list:"▤",sun:"☀",moon:"☾",globe:"文",map:"◉",gear:"⚙",refresh:"↻",back:"←",server:"▣",signal:"⌁",up:"↑",down:"↓"}; return `<span class="icon" aria-hidden="true">${icons[name]||"·"}</span>`; }
function button(label:string, action:string, options="") { return `<button class="pixel-button ${options}" data-action="${action}">${label}</button>`; }
function statusBadge() { const label=state.connected?t("online"):state.attempts?`${t("reconnect")} ${state.attempts}/30`:t("offline"); return `<span class="link-status ${state.connected?"ok":"danger"}"><i></i>${label}</span>`; }
function shell(content:string) {
  const path=location.pathname;
  const logo=state.theme.logo?`<img class="brand-logo" src="${esc(state.theme.logo)}" alt="">`:`<span class="brand-sprite"><i></i><i></i></span>`;
  const nav=`<a href="/" data-link class="${path==="/"?"active":""}">${icon("server")}${t("servers")}</a>${state.theme.showMap?`<a href="/map" data-link class="${path==="/map"?"active":""}">${icon("map")}${t("worldMap")}</a>`:""}${state.theme.showServices?`<a href="/services" data-link class="${path==="/services"?"active":""}">${icon("signal")}${t("services")}</a>`:""}`;
  const links=state.theme.links.map(x=>`<a class="footer-project" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">${esc(x.name)}</a>`).join(" · ");
  const footer=state.theme.footerText?esc(state.theme.footerText):`${t("powered")}${state.version?` · v${esc(state.version)}`:""} · <a class="footer-project" href="https://github.com/karllao/nezha-pixel" target="_blank" rel="noopener noreferrer">GitHub / Nezha-Pixel</a>`;
  return `<div class="app-shell"><header class="topbar"><div class="topbar-inner"><a href="/" data-link class="brand" aria-label="Home">${logo}<span><b>${esc(state.siteName)}</b><small>${esc(state.theme.description)}</small></span></a><nav aria-label="Main navigation">${nav}</nav><div class="top-actions">${statusBadge()}<button class="icon-button" data-action="locale" title="${t("language")}" aria-label="${t("language")}">${locale==="zh-CN"?"EN":"中"}</button><button class="icon-button" data-action="theme" title="${t("theme")}" aria-label="${t("theme")}">${icon(document.documentElement.dataset.theme==="dark"?"sun":"moon")}</button>${state.theme.showAdmin?`<a class="pixel-button admin-button" href="/dashboard">${icon("gear")}<span>${t("admin")}</span></a>`:""}</div></div></header><main class="main-wrap">${content}</main><footer><span>${footer}${links?` · ${links}`:""}</span><span class="footer-pixels" aria-hidden="true">● ◆ ●</span></footer></div>`;
}

function stats() {
  let online=0,up=0,down=0,out=0,inc=0;
  state.servers.forEach(i=>{if(i.online){online++;up+=i.up;down+=i.down;out+=i.net_out_transfer;inc+=i.net_in_transfer;}});
  return `<section class="overview" aria-label="${t("overview")}"><div class="overview-title"><span class="eyebrow">✦ ${t("overview")}</span><strong>${online}<small> / ${state.servers.length}</small></strong><span>${online} ${t("online")} · ${state.servers.length-online} ${t("offline")}</span></div><div class="stat upload-stat"><span>${icon("up")}${t("netUp")}</span><strong>${formatSpeed(up)}</strong><small>${t("traffic")} ${formatBytes(out)}</small></div><div class="stat download-stat"><span>${icon("down")}${t("netDown")}</span><strong>${formatSpeed(down)}</strong><small>${t("traffic")} ${formatBytes(inc)}</small></div><div class="stat clock"><span>${t("time")}</span><strong>${state.now?new Date(state.now).toLocaleTimeString():"--:--:--"}</strong><small><i></i>${t("live")}</small></div></section>`;
}
function percentText(value:number|undefined) { return value===undefined?"—":`${value.toFixed(1)}%`; }
function bar(value:number|undefined,label:string,segments=12,kind="") {
  const filled=value!==undefined&&value>0?Math.max(1,Math.round(Math.min(100,value)/100*segments)):0;
  const text=percentText(value);
  return `<div class="meter ${kind||(value===undefined?"":level(value))}"><span>${label}</span><div class="meter-track" aria-label="${label} ${text}">${Array.from({length:segments},(_,i)=>`<i class="${i<filled?"on":""}"></i>`).join("")}</div><b>${text}</b></div>`;
}
type GpuDevice = ServerInfo["gpus"][number];
function gpuLabel(server:ServerInfo) { return server.gpus.length>1?t("gpuBusiest"):"GPU"; }
function gpuMemory({memoryUsed,memoryTotal}:GpuDevice) {
  return memoryUsed===undefined&&memoryTotal===undefined?"":`${memoryUsed??"—"} / ${memoryTotal??"—"} MiB`;
}
function gpuSensors({temperature,power}:GpuDevice) {
  const values=[];
  if(temperature!==undefined)values.push(`${t("temperature")} ${temperature}°C`);
  if(power!==undefined)values.push(`${t("gpuPower")} ${power} W`);
  return values.length?`<div class="gpu-sensors">${values.join(" · ")}</div>`:"";
}
function gpuTooltip(s:ServerInfo) {
  const summary=s.online?`${gpuLabel(s)} ${percentText(s.gpu)}`:t("offline");
  const devices=s.gpus.map(device=>{
    const memory=gpuMemory(device);
    return `<div class="gpu-tooltip-device"><b>GPU #${device.index}</b> ${esc(device.model)}
      ${s.online?`<div>${t("gpuUsage")} ${percentText(device.utilization)}${memory?` · ${t("gpuMemory")} ${memory}`:""}</div>${gpuSensors(device)}`:""}
    </div>`;
  }).join("");
  // Named probes have no reliable mapping to a device index.
  const sensors=s.temperatures.filter(x=>/(^|[^a-z])([di]?gpu|amdgpu)([^a-z]|$)/i.test(x.Name))
    .map(x=>`<div>${esc(x.Name)} ${x.Temperature}°C</div>`).join("");
  return `<div class="gpu-tooltip-title"><strong>${esc(s.name)}</strong><b>${summary}</b></div>${devices}${sensors}`;
}
function noteTags(s:ServerInfo) {
  const note=parsePublicNote(s.public_note), p=note?.planDataMod, b=note?.billingDataMod, tags:string[]=[];
  if(p){ if(p.bandwidth)tags.push(p.bandwidth);if(p.trafficVol)tags.push(p.trafficVol);if(p.IPv4==="1")tags.push("IPv4");if(p.IPv6==="1")tags.push("IPv6");tags.push(...(p.networkRoute||"").split(",").filter(Boolean));tags.push(...(p.extra||"").split(",").filter(Boolean)); }
  if(b?.amount) tags.push(b.amount==="0"?t("free"):b.amount==="-1"?t("usage"):`${b.amount}/${b.cycle||""}`);
  const bill=billingInfo(b); if(bill) tags.push(bill.never?`∞ ${t("forever")}`:bill.expired?`${t("expired")} ${Math.abs(bill.days)}${t("days")}`:`${bill.days}${t("days")}`);
  return tags.length?`<div class="tag-row">${tags.map(x=>`<span>${esc(x)}</span>`).join("")}</div>`:"";
}
function serverCard(s:ServerInfo) {
  const compact=state.view==="compact", segments=compact?10:16;
  const badge=s.gpus.length?`<span class="gpu-badge${s.gpu!==undefined&&level(s.gpu)==="danger"?" busy":""}">GPU${s.online?` ${percentText(s.gpu)}`:""}</span>`:"";
  const header=`<header>
    <strong title="${esc(s.name)}">${esc(s.name)}</strong>
    ${s.country_code?`<span class="country">${esc(s.country_code.toUpperCase())}</span>`:""}
    ${badge}<span class="card-state">${t(s.online?"online":"offline")}</span>
  </header>`;
  if(!s.online)return `${header}<div class="offline-message">${t("lastSeen")}: ${esc(s.last_active_text||"-")}</div>`;
  return `${header}
    <div class="meters">${bar(s.cpu,"CPU",segments)}${bar(s.mem,"MEM",segments)}${bar(s.disk,"DISK",segments)}</div>
    <div class="card-facts"><span>${icon("up")}<b>${formatSpeed(s.up)}</b></span><span>${icon("down")}<b>${formatSpeed(s.down)}</b></span><span>${t("load")} <b>${Number(s.load_1).toFixed(2)}</b></span><span>${t("uptime")} <b>${formatUptime(s.uptime)}</b></span></div>
    ${state.theme.showNetTransfer&&!compact?`<div class="card-transfer"><span>${icon("up")}${formatBytes(s.net_out_transfer)}</span><span>${icon("down")}${formatBytes(s.net_in_transfer)}</span></div>`:""}
    ${compact?"":noteTags(s)}`;
}
function homeList() {
  let list=[...state.servers];
  if(state.group!=="__ALL__"){
    const ids=new Set(state.groups.find(g=>g.group.name===state.group)?.servers||[]);
    list=list.filter(s=>ids.has(s.id));
  }
  if(state.status!=="all")list=list.filter(s=>s.online===(state.status==="online"));
  return list.sort((a,b)=>{
    if(state.sort==="name")return a.name.localeCompare(b.name);
    if(a.online!==b.online)return a.online?-1:1;
    const map:Record<string,number>={cpu:b.cpu-a.cpu,gpu:(b.gpu??-1)-(a.gpu??-1),memory:b.mem-a.mem,disk:b.disk-a.disk,up:b.up-a.up,down:b.down-a.down};
    return map[state.sort]||0;
  });
}
function homeTabs() {
  const tabs=[{name:"__ALL__",label:t("all")},...state.groups.filter(g=>g.servers?.some(id=>state.servers.some(s=>s.id===id))).map(g=>({name:g.group.name,label:g.group.name}))];
  return tabs.map(x=>`<button role="tab" aria-selected="${state.group===x.name}" class="${state.group===x.name?"active":""}" data-group="${esc(x.name)}">${esc(x.label)}</button>`).join("");
}
function sortOptions() {
  const options=[["default",t("default")],["name",t("name")],["cpu","CPU"],["memory",t("memory")],["disk",t("disk")],["up",t("up")],["down",t("down")]];
  if(state.servers.some(s=>s.gpus.length))options.splice(3,0,["gpu","GPU"]);
  return options.map(([v,l])=>`<option value="${v}" ${state.sort===v?"selected":""}>${l}</option>`).join("");
}
function homeEmpty() {return `<div class="empty-state pixel-panel"><span>□</span><p>${t("noServers")}</p></div>`;}
function homePage() {
  if(!state.now&&!state.connected) return shell(`<section class="terminal-message pixel-panel"><span>&gt;</span> ${t("connecting")}</section>`);
  const controls=`<section class="control-deck"><div class="group-tabs" role="tablist"></div><div class="filters"><label>${t("status")}<select data-control="status"><option value="all" ${state.status==="all"?"selected":""}>${t("all")}</option><option value="online" ${state.status==="online"?"selected":""}>${t("online")}</option><option value="offline" ${state.status==="offline"?"selected":""}>${t("offline")}</option></select></label><label>${t("sort")}<select data-control="sort">${sortOptions()}</select></label><div class="segmented" aria-label="View mode"><button data-view="compact" class="${state.view==="compact"?"active":""}" title="${t("compact")}">${icon("list")}</button><button data-view="detail" class="${state.view==="detail"?"active":""}" title="${t("detail")}">${icon("grid")}</button></div></div></section>`;
  return shell(`${stats()}${controls}<section class="server-grid ${state.view}"></section><div class="gpu-tooltip" id="gpu-tooltip" role="tooltip" hidden></div>`);
}

function kv(k:string,v:string){return `<div class="kv"><span>${k}</span><strong>${v}</strong></div>`;}
function detailHero(s:ServerInfo) {
  const system=kv(t("platform"),`${esc(s.platform||"-")} <small>${esc(s.platform_version)}</small>`)+kv(t("arch"),esc(s.arch||"-"))+kv(t("agent"),s.version?`v${esc(s.version)}`:"—")+kv(t("region"),esc(s.country_code?.toUpperCase()||"-"))+kv(t("boot"),formatTime(s.boot_time*1000))+kv(t("uptime"),formatUptime(s.uptime))+kv(t("lastSeen"),esc(s.last_active_text||"-"));
  const host=kv("CPU",s.cpu_info.length?s.cpu_info.map(esc).join("<br>"):"-")+kv(t("memory"),`${formatBytes(s.mem_used)} / ${formatBytes(s.mem_total)}`)+kv(t("swap"),`${formatBytes(s.swap_used)} / ${formatBytes(s.swap_total)} (${s.swap.toFixed(1)}%)`)+kv(t("disk"),`${formatBytes(s.disk_used)} / ${formatBytes(s.disk_total)}`)+(s.temperatures.length?kv(t("temperature"),s.temperatures.map(x=>`${esc(x.Name)} ${x.Temperature.toFixed(1)}°C`).join("<br>")):"");
  const network=kv(`${t("up")} / ${t("down")}`,`${formatSpeed(s.up)} / ${formatSpeed(s.down)}`)+kv(t("transfer"),`↑ ${formatBytes(s.net_out_transfer)}<br>↓ ${formatBytes(s.net_in_transfer)}`)+kv(t("connections"),`${s.tcp} / ${s.udp}`)+kv(t("processes"),String(s.process))+kv(t("load"),`${Number(s.load_1).toFixed(2)} / ${Number(s.load_5).toFixed(2)} / ${Number(s.load_15).toFixed(2)}`);
  const gpuCards=s.gpus.map(device=>{
    const {index,model,utilization,memoryUsed,memoryTotal}=device;
    const percent=memoryUsed!==undefined&&memoryTotal?Math.min(100,memoryUsed/memoryTotal*100):undefined;
    const memory=gpuMemory(device);
    return `<article class="gpu-device">
      <header><b>GPU #${index}</b><span>${esc(model)}</span></header>
      ${bar(utilization,t("gpuUsage"),16,"gpu-utilization")}
      ${memory?`<div class="gpu-memory">${bar(percent,t("gpuMemory"),16,"gpu-vram")}<small>${memory}</small></div>`:""}
      ${gpuSensors(device)}
    </article>`;
  }).join("");
  return `<section class="server-hero pixel-panel"><header><span class="status-pip ${s.online?"ok":"danger"}"></span><div><small>NODE #${s.id}</small><h1>${esc(s.name)}</h1></div>${s.country_code?`<span class="country">${esc(s.country_code.toUpperCase())}</span>`:""}<span class="hero-state ${s.online?"ok":"danger"}">${s.online?t("online"):t("offline")}</span></header>${noteTags(s)}
    <div class="hero-meters${gpuCards?" has-gpu":""}">
      ${bar(s.cpu,"CPU",20)}${gpuCards?bar(s.gpu,gpuLabel(s),20,"gpu-meter"):""}${bar(s.mem,"MEM",20)}${bar(s.disk,"DISK",20)}
    </div>
    <div class="info-grid"><article><h2>${t("system")}</h2>${system}</article><article><h2>${t("host")}</h2>${host}</article><article><h2>${t("network")}</h2>${network}</article></div>
    ${gpuCards?`<div class="gpu-list">${gpuCards}</div>`:""}
  </section>`;
}
function detailPage(id:number) {
  const s=state.servers.find(x=>x.id===id); if(!s)return shell(`${button(`${icon("back")}${t("back")}`,"back","back-button")}<div class="terminal-message pixel-panel">${state.now?`${t("serverMissing")} #${id}`:t("connecting")}</div>`);
  const periods=[["realtime",t("realtime")],["1d",t("day")],["7d",t("week")],["30d",t("month")]];
  const unavailable=state.detailPeriod!=="realtime"&&(!state.tsdb||state.metrics===null);
  const graphs=unavailable
    ? `<div class="terminal-message pixel-panel danger" role="status">${t(state.tsdb?"historyUnavailable":"tsdbOff")}</div>`
    : `<div class="chart-grid">${metricCharts(id).map(args=>chart(...args)).join("")}</div>`;
  const monitorCharts=state.monitors.map(m=>chart((m.created_at||[]).map((ts,n)=>({ts,value:m.avg_delay[n]||0})),m.monitor_name,"ms","cyan")).join("");
  return shell(`<div class="detail-page" data-server-id="${s.id}">${button(`${icon("back")}${t("back")}`,"back","back-button")}${detailHero(s)}<section class="chart-section"><header class="section-head"><div><span class="eyebrow">TELEMETRY</span><h2>${t("history")}</h2></div>${state.detailPeriod==="realtime"?`<span class="live-count"><i></i>${t("realtime")} · ${(state.realtime.get(id)||[]).length} PTS</span>`:""}<div class="period-tabs">${periods.map(([v,l]:string[])=>`<button data-period="${v}" ${v!=="realtime"&&!state.tsdb?"disabled":""} class="${state.detailPeriod===v?"active":""}">${l}</button>`).join("")}</div></header>${graphs}</section>${monitorCharts?`<section class="chart-section"><header class="section-head"><div><span class="eyebrow">24H</span><h2>${t("monitors")}</h2></div></header><div class="chart-grid">${monitorCharts}</div></section>`:""}</div>`);
}

const metricDefinitions = [
  { key:"cpu", label:"CPU", color:"cyan", format:"percent" },
  { key:"gpu", label:"GPU", color:"purple", format:"percent" },
  { key:"memory", label:"MEM", color:"yellow", format:"percent" },
  { key:"disk", label:"DISK", color:"green", format:"percent" },
  { key:"net_in_speed", label:"NET ↓", color:"orange", format:"bytes" },
  { key:"net_out_speed", label:"NET ↑", color:"red", format:"bytes" },
] as const;
function metricCharts(id:number):Parameters<typeof chart>[] {
  const server=state.servers.find(s=>s.id===id);
  const charts:Parameters<typeof chart>[]=[];
  if(!server)return charts;
  for(const {key,label,color,format} of metricDefinitions){
    const points=pointsFor(id,key);
    if(key==="gpu"&&(!server.gpus.length||!points.length||(state.detailPeriod==="realtime"&&server.gpu===undefined)))continue;
    charts.push([points,key==="gpu"?gpuLabel(server):label,format,color,format==="percent"?100:undefined]);
  }
  return charts;
}
function pointsFor(id:number,m:MetricType):MetricDataPoint[] {
  if(state.detailPeriod!=="realtime")return state.metrics?.[m]||[];
  const points:MetricDataPoint[]=[];
  for(const sample of state.realtime.get(id)||[]){
    const value=sample[m];
    // The SVG connects consecutive points. Keep only the run after the last gap.
    if(value===undefined)points.length=0;
    else points.push({ts:sample.ts,value});
  }
  return points;
}

function uptime(s:ServiceData){const up=(s.up||[]).reduce((a,b)=>a+b,0),down=(s.down||[]).reduce((a,b)=>a+b,0);return up+down?up/(up+down)*100:0;}

function countryLabel(code:string){try{return new Intl.DisplayNames([locale],{type:"region"}).of(code)||code;}catch{return code;}}
function mapPage(){
  if(!state.now&&!state.connected)return shell(`<section class="terminal-message pixel-panel"><span>&gt;</span> ${t("connecting")}</section>`);
  return shell(`<div class="map-page"><header class="page-title map-title"><div><span class="eyebrow">GLOBAL NODE EXPLORER</span><h1>${t("mapTitle")}</h1><p>${t("mapIntro")}</p></div><button class="pixel-button ${state.mapRoutes?"active":""}" data-action="map-routes">${icon("signal")}${t("signalRoutes")}</button></header><section class="map-summary"></section><div class="map-layout"><section class="world-card pixel-panel"><div class="map-toolbar"><span><i class="map-live-dot"></i>${t("liveCoordinates")}</span><small>${t("mapHint")}</small></div><div class="world-stage" data-world-stage><svg class="world-svg" viewBox="0 0 1000 500" role="img" aria-label="${t("worldMap")}"><g class="map-grid-lines"><path d="M0 125H1000M0 250H1000M0 375H1000M250 0V500M500 0V500M750 0V500"/></g><g class="map-land">${worldLand}</g><g class="map-borders">${worldBorders}</g><g class="map-routes"></g></svg><div class="radar-sweep" aria-hidden="true"></div><div class="map-nodes"></div><span class="map-coordinates" aria-hidden="true">LAT 00.00 · LNG 00.00</span></div></section><aside class="map-side pixel-panel"><header></header><div class="map-server-list"></div><div class="map-place-list"></div></aside></div></div>`);
}
function refreshMap(){
  const located=new Map<string,{code:string;servers:ServerInfo[];x:number;y:number}>(),unknown:ServerInfo[]=[];
  for(const server of state.servers){const code=(server.country_code||"").trim().toUpperCase(),point=countryPoint(code);if(!point){unknown.push(server);continue;}const group=located.get(code)||{code,servers:[],...point};group.servers.push(server);located.set(code,group);}
  const places=[...located.values()].map(p=>({...p, name:esc(countryLabel(p.code)), online:p.servers.filter(s=>s.online).length})).sort((a,b)=>b.servers.length-a.servers.length||a.code.localeCompare(b.code));
  if(state.now&&state.mapCountry&&!located.has(state.mapCountry))state.mapCountry="";
  const selected=places.find(p=>p.code===state.mapCountry)||places[0],origin=selected;
  const onlineTotal=state.servers.filter(s=>s.online).length;
  const selectedOnline=selected?.online||0;
  const routes=state.mapRoutes&&origin?places.filter(p=>p.code!==origin.code).slice(0,18).map(p=>{const x1=origin.x*10,y1=origin.y*5,x2=p.x*10,y2=p.y*5,mid=(x1+x2)/2,lift=Math.min(85,Math.abs(x2-x1)*.12+25);return `<path d="M${x1} ${y1} Q${mid} ${Math.min(y1,y2)-lift} ${x2} ${y2}"/>`;}).join(""):"";
  const nodes=places.map(p=>{const {online}=p,active=p.code===selected?.code;return `<button class="map-node ${online?"online":"offline"} ${active?"active":""}" style="--x:${p.x}%;--y:${p.y}%" data-map-country="${p.code}" aria-label="${p.name}: ${online}/${p.servers.length} ${t("online")}" aria-pressed="${active}"><i></i>${p.servers.length>1?`<b>${p.servers.length}</b>`:""}<span class="map-node-tip"><strong>${p.name}</strong><small>${online}/${p.servers.length} ${t("online")} · ${t("clickExplore")}</small></span></button>`;}).join("");
  const serverRows=selected?.servers.map(s=>{return `<a href="/server/${s.id}" data-link class="map-server-row"><span class="status-pip ${s.online?"ok":"danger"}"></span><span><strong>${esc(s.name)}</strong><small>${s.online?`${formatSpeed(s.up)} ↑ · ${formatSpeed(s.down)} ↓`:t("offline")}</small></span><b>${s.online?`${s.cpu.toFixed(0)}% CPU`:"--"}</b><span aria-hidden="true">→</span></a>`;}).join("")||"";
  const placeButtons=places.map(p=>{const {online}=p;return `<button data-map-country="${p.code}" class="map-place ${p.code===selected?.code?"active":""}"><span>${p.name}<small>${p.code}</small></span><b>${online}<small> / ${p.servers.length}</small></b></button>`;}).join("");
  updateContent(".map-summary", `<div><span>${t("mappedRegions")}</span><strong>${places.length}</strong><small>${unknown.length?`${unknown.length} ${t("unmapped")}`:t("allMapped")}</small></div><div><span>${t("globalNodes")}</span><strong>${state.servers.length}</strong><small>${onlineTotal} ${t("online")}</small></div><div><span>${t("selectedRegion")}</span><strong>${selected?esc(selected.code):"--"}</strong><small>${selected?`${selectedOnline}/${selected.servers.length} ${t("online")}`:t("noLocationData")}</small></div>`);
  updateContent(".map-routes", routes);
  updateContent(".map-side header", `<div><span class="eyebrow">${t("selectedRegion")}</span><h2>${selected?selected.name:t("noLocationData")}</h2></div>${selected?`<span class="country">${selected.code}</span>`:""}`);
  updateContent(".map-server-list", serverRows||`<p class="map-side-empty">${t("pickRegion")}</p>`);
  updateContent(".map-place-list", `<span>${t("regions")}</span>${placeButtons||`<small>${t("noLocationData")}</small>`}`);
  updateContent(".map-nodes", nodes||`<div class="map-empty">${t("noLocationData")}</div>`);
}

function servicesPage(){const list=Object.values(state.services);const services=list.map(s=>{const pct=uptime(s),offset=Math.max(0,s.up.length-50);return `<article class="service-card pixel-panel"><header><span class="status-pip ${pct>=95?"ok":"danger"}"></span><strong>${esc(s.service_name)}</strong><b class="${pct>=99?"ok":pct>=95?"warn":"danger"}">${pct.toFixed(2)}%</b></header><div class="service-facts"><span>${t("currentUp")}<b>${s.current_up}</b></span><span>${t("currentDown")}<b>${s.current_down}</b></span><span>${t("avgDelay")}<b>${((s.delay||[]).reduce((a,b)=>a+b,0)/(s.delay?.length||1)).toFixed(1)} ms</b></span></div><div class="timeline">${s.up.slice(-50).map((v,i)=>`<i class="${v>(s.down[offset+i]||0)?"ok":"danger"}"></i>`).join("")}</div></article>`;}).join("");
  const cycles=Object.entries(state.cycles).map(([key,c])=>`<article class="cycle-card pixel-panel"><header><strong>${esc(c.name||key)}</strong></header>${Object.entries(c.transfer||{}).map(([sid,val])=>{const max=typeof c.max==="number"?c.max:c.max?.[sid]||0,from=typeof c.from==="string"?c.from:c.from?.[sid]||"",to=typeof c.to==="string"?c.to:c.to?.[sid]||"";return `<div class="cycle-row"><div><b>${esc(c.server_name?.[sid]||sid)}</b><small>${esc(from)} → ${esc(to)}</small></div><div class="traffic-bar"><i style="width:${Math.min(100,val/(max||1)*100)}%"></i></div><div><span>${formatBytes(val)} / ${formatBytes(max)}</span>${c.next_update?.[sid]?`<small>${t("next")}: ${esc(c.next_update[sid])}</small>`:""}</div></div>`;}).join("")}</article>`).join("");
  const body=state.serviceLoading&&!list.length?`<div class="terminal-message pixel-panel">${t("loading")}</div>`:state.serviceError?`<div class="terminal-message pixel-panel danger">${t("error")}: ${esc(state.serviceError)}</div>`:`${services?`<section><h2 class="block-title">${t("uptimeMonitors")}</h2><div class="service-grid">${services}</div></section>`:""}${cycles?`<section><h2 class="block-title">${t("cycleTraffic")}</h2><div class="service-grid">${cycles}</div></section>`:""}${!services&&!cycles?`<div class="empty-state pixel-panel"><span>□</span><p>${t("noServices")}</p></div>`:""}`;
  return shell(`<div class="services-page"><header class="page-title"><div><span class="eyebrow">UPTIME & BANDWIDTH</span><h1>${t("serviceTitle")}</h1></div>${button(`${icon("refresh")}${t("refresh")}`,"refresh-services")}</header>${body}</div>`);
}
function notFound(){return shell(`<div class="not-found"><strong>404</strong><h1>${t("notFound")}</h1><a href="/" data-link class="pixel-button">${icon("back")}${t("home")}</a></div>`);}
function currentRoute(){const match=location.pathname.match(/^\/server\/(\d+)\/?$/);return match?{kind:"detail",id:Number(match[1])}:location.pathname==="/"?{kind:"home"}:location.pathname==="/map"?{kind:"map"}:location.pathname==="/services"?{kind:"services"}:{kind:"404"};}
// Compare the original markup so unchanged sections keep their nodes and animations.
const previousContent = new WeakMap<Element,string>();
function updateContent(selector:string | Element, html:string) {
  const target=typeof selector==="string"?root.querySelector(selector)!:selector;
  if(previousContent.get(target)===html)return;
  target.innerHTML=html;
  previousContent.set(target,html);
}
function positionGpuTooltip(){
  const tip=root.querySelector<HTMLElement>("#gpu-tooltip:not([hidden])");
  if(!tip)return;
  const badge=root.querySelector(".server-card[aria-describedby] .gpu-badge")!;
  const rect=badge.getBoundingClientRect(), above=rect.top-16, below=innerHeight-rect.bottom-16;
  tip.style.visibility=rect.bottom<0||rect.top>innerHeight?"hidden":"visible";
  tip.style.maxHeight=`${Math.max(above,below)}px`;
  // A scrollable list must touch the badge so the pointer can cross into it.
  const scrollable=tip.scrollHeight>tip.clientHeight, gap=scrollable?0:8;
  tip.classList.toggle("scrollable",scrollable);
  const width=tip.offsetWidth, height=tip.offsetHeight;
  const top=height<=below||below>=above?rect.bottom+gap:rect.top-height-gap;
  tip.style.left=`${Math.max(8,Math.min(rect.left+(rect.width-width)/2,innerWidth-width-8))}px`;
  tip.style.top=`${top}px`;
}
function showGpuTooltip(card:HTMLElement|null){
  const tip=root.querySelector<HTMLElement>("#gpu-tooltip");
  if(!tip)return;
  const previous=root.querySelector(".server-card[aria-describedby]");
  const server=card&&state.servers.find(s=>s.id===Number(card.dataset.id));
  if(!server?.gpus.length||!card){
    previous?.removeAttribute("aria-describedby");
    tip.hidden=true;
    return;
  }
  updateContent(tip,gpuTooltip(server));
  tip.hidden=false;
  if(previous!==card){
    previous?.removeAttribute("aria-describedby");
    card.setAttribute("aria-describedby",tip.id);
    tip.scrollTop=0;
  }
  positionGpuTooltip();
}
function refreshHome(){
  const list=homeList();
  updateContent(".group-tabs",homeTabs());
  const sort=root.querySelector<HTMLSelectElement>('[data-control="sort"]')!;
  if(!!sort.querySelector('[value="gpu"]')!==state.servers.some(s=>s.gpus.length))sort.innerHTML=sortOptions();
  // Keep links mounted across samples so updating a meter doesn't blur the focused card.
  const grid=root.querySelector(".server-grid")!;
  const focused=grid.querySelector<HTMLElement>(".server-card:focus");
  updateContent(grid,list.map(s=>`<a href="/server/${s.id}" data-link data-id="${s.id}" class="server-card pixel-panel ${state.view==="compact"?"compact":""}"></a>`).join(""));
  list.forEach((s,i)=>{
    const card=grid.children[i];
    card.classList.toggle("offline",!s.online);
    updateContent(card,serverCard(s));
  });
  if(focused&&!focused.isConnected)grid.querySelector<HTMLElement>(`[data-id="${focused.dataset.id}"]`)?.focus({preventScroll:true});
  if(root.querySelector("#gpu-tooltip:not([hidden])"))showGpuTooltip(grid.querySelector(".server-card[aria-describedby]"));
  const empty=root.querySelector(".empty-state");
  if(list.length)empty?.remove();
  else if(!empty)root.querySelector(".server-grid")!.insertAdjacentHTML("afterend",homeEmpty());
}
function refreshConnection(){
  if(!state.now)return render();
  root.querySelector(".link-status")!.outerHTML=statusBadge();
}
function refreshServerData(){
  const route=currentRoute();
  if(route.kind==="home"){
    const overview=root.querySelector(".overview");
    if(!overview)return render();
    overview.outerHTML=stats();
    refreshHome();
  }else if(route.kind==="map"){
    if(!root.querySelector(".map-page"))return render();
    refreshMap();
  }else if(route.kind==="detail"){
    const server=state.servers.find(s=>s.id===route.id);
    if(!server){
      const missing=root.querySelector(".main-wrap > .terminal-message");
      if(!missing)return render();
      const message=`${t("serverMissing")} #${route.id}`;
      if(missing.textContent!==message)missing.textContent=message;
      return;
    }
    const detail=root.querySelector(`.detail-page[data-server-id="${server.id}"]`);
    if(!detail)return render();
    detail.querySelector(".server-hero")!.outerHTML=detailHero(server);
    if(state.detailPeriod!=="realtime")return;
    const count=detail.querySelector(".live-count")!.lastChild!;
    const text=`${t("realtime")} · ${state.realtime.get(server.id)!.length} PTS`;
    if(count.textContent!==text)count.textContent=text;
    refreshCharts(detail.querySelector(".chart-section > .chart-grid")!,metricCharts(server.id));
  }
}
function render(){
  const radarTime=Number(root.querySelector(".radar-sweep")?.getAnimations()[0]?.currentTime||0);
  const route=currentRoute();
  root.innerHTML=route.kind==="home"?homePage():route.kind==="map"?mapPage():route.kind==="services"?servicesPage():route.kind==="detail"?detailPage(route.id!):notFound();
  if(route.kind==="home"&&root.querySelector(".server-grid"))refreshHome();
  if(route.kind==="detail")bindCharts(root);
  if(route.kind==="map"&&root.querySelector(".map-page")){
    refreshMap();
    bindMap();
    const radarAnimation=root.querySelector(".radar-sweep")!.getAnimations()[0];
    if(radarAnimation)radarAnimation.currentTime=radarTime;
  }
}
async function routeChanged(){clearInterval(serviceTimer);const token=++routeToken,route=currentRoute();if(route.kind==="services"){await loadServices();if(token===routeToken)serviceTimer=window.setInterval(loadServices,30000);}if(route.kind==="detail"&&route.id!==state.detailId){state.detailId=route.id!;state.detailPeriod="realtime";state.metrics={};state.monitors=[];try{const res=await fetchMonitor(route.id!,"1d");if(token===routeToken)state.monitors=res.data||[];}catch{} }render();}
async function loadServices(){state.serviceLoading=true;state.serviceError="";render();try{const r=await fetchService();state.services=r.data?.services||{};state.cycles=r.data?.cycle_transfer_stats||{};}catch(e){state.serviceError=(e as Error).message;}finally{state.serviceLoading=false;render();}}
async function loadHistory(period:MetricPeriod){
  state.detailPeriod=period;
  const metrics:typeof state.metrics={};
  state.metrics=metrics;
  render();
  const id=state.detailId, server=state.servers.find(s=>s.id===id), host=server?.host;
  let coreAvailable=false;
  await Promise.all(metricDefinitions.map(async ({key:m})=>{
    if(m==="gpu"&&!server?.gpus.length)return;
    const response=await fetchServerMetrics(id,m,period).catch(()=>null);
    if(!response||response.success===false)return;
    const points=response.data?.data_points;
    if(!Array.isArray(points))return;
    if(m!=="gpu")coreAvailable=true;
    if(m==="gpu"){
      metrics.gpu=points.filter(p=>Number.isFinite(p?.ts)&&gpuPercent(p.value)!==undefined);
    }else if(m==="memory"||m==="disk"){
      // Historical memory and disk samples are used bytes, unlike realtime percentages.
      const total=(m==="memory"?host?.mem_total:host?.disk_total)??0;
      if(!Number.isFinite(total)||total<=0)return;
      metrics[m]=points.filter(p=>Number.isFinite(p.value)).map(({ts,value})=>({
        ts, value:Math.max(0,Math.min(100,value/total*100))
      }));
    }else{
      metrics[m]=points;
    }
  }));
  const route=currentRoute();
  if(state.metrics===metrics&&state.detailPeriod===period&&route.kind==="detail"&&route.id===id){
    if(!coreAvailable)state.metrics=null;
    render();
  }
}

function navigate(url:string){
  history.pushState({},"",url);
  window.scrollTo(0,0);
  routeChanged();
}
root.addEventListener("pointerover",e=>{
  const target=e.target as HTMLElement;
  if(e.pointerType!=="touch"&&target.matches(".gpu-badge"))showGpuTooltip(target.closest(".server-card"));
});
root.addEventListener("pointerout",e=>{
  const target=e.target as HTMLElement;
  if(!target.closest(".gpu-badge,.gpu-tooltip"))return;
  if(e.relatedTarget instanceof Element&&e.relatedTarget.closest(".gpu-badge,.gpu-tooltip"))return;
  if(!root.querySelector(".server-card[aria-describedby]:focus-visible"))showGpuTooltip(null);
});
root.addEventListener("focusin",e=>{
  const target=e.target as HTMLElement;
  if(target.matches(".server-card:focus-visible"))showGpuTooltip(target);
});
root.addEventListener("focusout",e=>{
  if((e.target as HTMLElement).matches(".server-card[aria-describedby]"))showGpuTooltip(null);
});
window.addEventListener("keydown",e=>{if(e.key==="Escape")showGpuTooltip(null);});
window.addEventListener("resize",positionGpuTooltip);
window.addEventListener("scroll",positionGpuTooltip);
root.addEventListener("click",e=>{
  const el=(e.target as HTMLElement).closest<HTMLElement>("[data-link],[data-action],[data-group],[data-view],[data-period],[data-map-country]");
  if(!el)return;
  const {action,mapCountry,group,view,period}=el.dataset;
  if(el.hasAttribute("data-link")){
    e.preventDefault();
    navigate(el.getAttribute("href")!);
  }else if(action==="theme"){
    const theme=document.documentElement.dataset.theme==="dark"?"light":"dark";
    document.documentElement.dataset.theme=theme;
    localStorage.setItem("nezha-pocket-theme",theme);
    render();
  }else if(action==="locale"){
    toggleLocale();
    render();
  }else if(action==="back"){
    if(history.length>1)history.back();
    else navigate("/");
  }else if(action==="refresh-services"){
    loadServices();
  }else if(action==="map-routes"){
    state.mapRoutes=!state.mapRoutes;
    localStorage.setItem("nezha-pocket-map-routes",state.mapRoutes?"on":"off");
    el.classList.toggle("active",state.mapRoutes);
    refreshMap();
  }else if(mapCountry){
    state.mapCountry=mapCountry;
    sessionStorage.setItem("nezha-pocket-map-country",mapCountry);
    refreshMap();
  }else if(group){
    state.group=group;
    sessionStorage.setItem("nezha-pocket-group",group);
    refreshHome();
  }else if(view){
    state.view=view;
    localStorage.setItem("nezha-pocket-view",view);
    render();
  }else if(period){
    if(period==="realtime"){
      state.detailPeriod=period;
      render();
    }else loadHistory(period as MetricPeriod);
  }
});
root.addEventListener("change",e=>{
  const el=e.target as HTMLSelectElement;
  if(el.dataset.control==="status")state.status=el.value;
  else if(el.dataset.control==="sort")state.sort=el.value;
  else return;
  refreshHome();
});
window.addEventListener("popstate",routeChanged);

function bindMap(){const stage=document.querySelector<HTMLElement>("[data-world-stage]");if(!stage)return;stage.onpointermove=e=>{const r=stage.getBoundingClientRect(),x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;stage.style.setProperty("--tilt-x",`${(x-.5)*8}px`);stage.style.setProperty("--tilt-y",`${(y-.5)*8}px`);const label=stage.querySelector<HTMLElement>(".map-coordinates");if(label)label.textContent=`LAT ${((.5-y)*180).toFixed(2)} · LNG ${((x-.5)*360).toFixed(2)}`;};stage.onpointerleave=()=>{stage.style.setProperty("--tilt-x","0px");stage.style.setProperty("--tilt-y","0px");};}

function connect(){
  if(socket?.readyState===WebSocket.OPEN)return;
  const u=new URL("/api/v1/ws/server",location.origin);
  u.protocol=u.protocol.replace("http","ws");
  socket=new WebSocket(u);
  socket.onopen=()=>{state.connected=true;state.attempts=0;refreshConnection();};
  socket.onmessage=e=>{
    let data:NezhaWebsocketResponse;
    try{data=JSON.parse(e.data);}catch{return;}
    if(!Array.isArray(data?.servers)||!Number.isFinite(data.now))return;
    state.now=data.now;
    state.servers=data.servers.map(s=>serverInfo(state.now,s));
    if(state.sort==="gpu"&&!state.servers.some(s=>s.gpus.length))state.sort="default";
    for(const s of state.servers){
      const arr=state.realtime.get(s.id)||[];
      if(!arr.length||arr.at(-1)!.ts!==state.now){
        arr.push({ts:state.now,cpu:s.cpu,gpu:s.gpu,memory:s.mem,disk:s.disk,net_in_speed:s.down,net_out_speed:s.up});
        if(arr.length>120)arr.splice(0,arr.length-120);
        state.realtime.set(s.id,arr);
      }
    }
    refreshServerData();
  };
  socket.onclose=()=>{state.connected=false;socket=null;if(state.attempts<30){state.attempts++;reconnectTimer=window.setTimeout(connect,3000);}refreshConnection();};
  socket.onerror=()=>socket?.close();
}
async function init(){render();connect();try{const [setting,groups]=await Promise.all([fetchSetting(),fetchServerGroup()]);state.siteName=setting.data?.config?.site_name||state.siteName;state.version=setting.data?.version||"";state.tsdb=setting.data?.tsdb_enabled!==false;useBackendLocale(setting.data?.config?.language||"");installCustomCode(setting.data?.config?.custom_code||"");state.theme=readThemeSettings();applyThemeSettings(state.theme);if(state.theme.forceCardInline){state.view="compact";}state.groups=groups.data||[];document.title=state.theme.description?`${state.siteName} · ${state.theme.description}`:state.siteName;}catch{}routeChanged();}
window.addEventListener("beforeunload",()=>{clearTimeout(reconnectTimer);clearInterval(serviceTimer);socket?.close();});
init();
