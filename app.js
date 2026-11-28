// 台北 YouBike 即時地圖
// 流程：① 向 API 要資料 → ② 解析 JSON → ③ 把每一站畫到地圖上

// ===== 重點一：資料從哪裡來 =====
// 臺北市政府公開的 YouBike 2.0 即時資料，不需要帳號或金鑰
const API_URL = "https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json";

// 每 2 分鐘自動重新抓一次
const AUTO_REFRESH_MS = 2 * 60 * 1000;

// 建立地圖，中心點設在台北市，縮放等級 13
const map = L.map("map", { preferCanvas: true }).setView([25.04, 121.54], 13);

// 底圖：預設用內政部國土測繪中心的「臺灣通用電子地圖」（免費、不需金鑰、中文地名）
const nlscMap = L.tileLayer("https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}", {
  maxZoom: 19,
  attribution: "底圖 © 內政部國土測繪中心",
});

// 備用底圖：Esri 淺灰底圖（萬一上面那張打不開，可在地圖右上角切換）
const grayMap = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
  maxZoom: 16,
  attribution: "底圖 © Esri",
});

nlscMap.addTo(map);
L.control.layers({ "臺灣通用電子地圖": nlscMap, "淺灰底圖（備用）": grayMap }).addTo(map);

// 存放站點圖層和所有站點資料
const stationLayer = L.layerGroup().addTo(map);
let stations = [];

// ===== 重點二：網頁怎麼抓資料（HTTP GET） =====
async function loadData() {
  setStatus("正在向 API 抓取最新資料…");
  $("refresh").disabled = true;
  const start = performance.now();

  try {
    // fetch 會送出一個 HTTP GET 請求到 API_URL
    const response = await fetch(API_URL);
    const ms = Math.round(performance.now() - start);

    if (!response.ok) {
      throw new Error(`伺服器回應 ${response.status}`);
    }

    // 把收到的文字解析成 JSON（一個陣列，每一格是一站）
    const data = await response.json();

    // 整理成我們要用的格式
    stations = data.map((s) => ({
      id: s.sno,
      name: s.sna.replace("YouBike2.0_", ""),
      district: s.sarea,
      address: s.ar,
      total: Number(s.Quantity),
      rent: Number(s.available_rent_bikes),
      ret: Number(s.available_return_bikes),
      lat: Number(s.latitude),
      lng: Number(s.longitude),
      active: s.act === "1",
      updated: s.mday,
    }));

    renderApiLog({ ok: true, status: response.status, ms, count: data.length, sample: data[0] });
    fillDistricts();
    render();

    const now = new Date().toLocaleTimeString("zh-TW", { hour12: false });
    setStatus(`已載入 ${stations.length} 站，${now} 更新。每 2 分鐘自動更新一次。`);
  } catch (err) {
    renderApiLog({ ok: false, message: err.message });
    setStatus(`抓取失敗：${err.message}。請檢查網路，或按「重新抓取資料」。`, true);
  } finally {
    $("refresh").disabled = false;
  }
}

// ===== 重點三：怎麼把資料放到地圖上 =====
function render() {
  const keyword = $("search").value.trim();
  const district = $("district").value;
  const onlyAvailable = $("onlyAvailable").checked;

  // 依搜尋與篩選條件挑出要顯示的站
  const shown = stations.filter((s) =>
    (!keyword || s.name.includes(keyword) || s.address.includes(keyword)) &&
    (!district || s.district === district) &&
    (!onlyAvailable || (s.active && s.rent > 0))
  );

  // 先清掉舊的點，再一站一站畫上去
  stationLayer.clearLayers();
  shown.forEach((s) => {
    // 用經緯度決定位置，用可借車數決定顏色
    const marker = L.circleMarker([s.lat, s.lng], {
      radius: 7,
      color: "#ffffff",
      weight: 1,
      fillColor: colorFor(s),
      fillOpacity: 0.9,
    });

    // 點一下站點會跳出的資訊
    marker.bindPopup(`
      <div class="popup">
        <h3>${s.name}</h3>
        <p>${s.district}・${s.address}</p>
        <p>可借 <span class="big">${s.rent}</span> 台　可還 <span class="big">${s.ret}</span> 位</p>
        <p>總車位 ${s.total}${s.active ? "" : "・暫停營運"}</p>
        <p>資料時間 ${s.updated}</p>
      </div>`);

    marker.addTo(stationLayer);
  });

  // 篩選後地圖自動移到這些站的範圍
  if ((keyword || district) && shown.length) {
    map.fitBounds(L.latLngBounds(shown.map((s) => [s.lat, s.lng])), { padding: [30, 30], maxZoom: 16 });
  }

  renderStats(shown);
}

// 可借車數 → 顏色
function colorFor(s) {
  if (!s.active) return "#9aa0a6";   // 灰：暫停營運
  if (s.rent === 0) return "#c0392b"; // 紅：沒車
  if (s.rent <= 3) return "#e0a43a";  // 黃：快沒車
  return "#2e8b57";                   // 綠：車很多
}

// 左側統計數字
function renderStats(list) {
  const sum = (key) => list.reduce((total, s) => total + s[key], 0);
  const empty = list.filter((s) => s.active && s.rent === 0).length;
  const items = [
    ["顯示站數", list.length.toLocaleString()],
    ["可借車總數", sum("rent").toLocaleString()],
    ["可還空位總數", sum("ret").toLocaleString()],
    ["沒車可借的站", empty.toLocaleString()],
  ];
  $("stats").innerHTML = items.map(([label, value]) =>
    `<div class="stat"><div class="label">${label}</div><div class="value">${value}</div></div>`
  ).join("");
}

// 行政區下拉選單（從資料裡自動整理出來）
function fillDistricts() {
  const select = $("district");
  const current = select.value;
  const list = [...new Set(stations.map((s) => s.district))].sort((a, b) => a.localeCompare(b, "zh-TW"));
  select.innerHTML = `<option value="">全部行政區</option>` +
    list.map((d) => `<option value="${d}">${d}</option>`).join("");
  select.value = current;
}

// 頁面下方的 API 請求紀錄
function renderApiLog(r) {
  if (r.ok) {
    $("apiLog").innerHTML = `
      <div>GET ・ <span class="ok">${r.status} 成功</span> ・ 花費 ${r.ms} 毫秒 ・ 收到 ${r.count} 筆站點資料</div>
      <code>${API_URL}</code>
      <details><summary>查看第一筆原始 JSON 資料</summary><pre>${escapeHtml(JSON.stringify(r.sample, null, 2))}</pre></details>`;
  } else {
    $("apiLog").innerHTML = `
      <div>GET ・ <span class="fail">失敗</span> ・ ${escapeHtml(r.message)}</div>
      <code>${API_URL}</code>`;
  }
}

// ===== 小工具 =====
function $(id) { return document.getElementById(id); }

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", isError);
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

// ===== 綁定操作 =====
$("search").addEventListener("input", render);
$("district").addEventListener("change", render);
$("onlyAvailable").addEventListener("change", render);
$("refresh").addEventListener("click", loadData);

// 打開網頁就先抓一次，之後定時更新
loadData();
setInterval(loadData, AUTO_REFRESH_MS);
