/**
 * MetroFlow Analytics — 主控制器（極簡黑灰白 Liquid Glass · 六大路線分析 · 先選線再選站 · 完整單位與解讀）
 */

import { initStatsLab } from "./stats_lab.js?v=obsidian-gel-6";

const fmt = (n) => Math.round(n).toLocaleString("zh-Hant");
const fmtYi = (n) => `${(n / 1e8).toFixed(2)} 億`;
const fmtWan = (n) => `${(n / 10000).toFixed(1)} 萬`;
const WEEKDAY_ZH = ["一", "二", "三", "四", "五", "六", "日"];

// 黑曜 · 玫瑰 · 珍珠 圖表主題：未指定顏色的系列與圖例沿用此色盤
echarts.registerTheme("obsidianGel", {
  color: ["#ff8fc0", "#f2e8ee", "#e9cfdc", "#ffc4de", "#8c2d57", "#7d7380"],
  backgroundColor: "transparent",
});

// 凝膠漸層：長條由淡粉高光流向深玫瑰，取代灰階填色
const gelBar = (horizontal = false, alt = false) => new echarts.graphic.LinearGradient(
  0, 0, horizontal ? 1 : 0, horizontal ? 0 : 1,
  alt
    ? [{ offset: 0, color: "rgba(231,190,240,0.85)" }, { offset: 1, color: "rgba(128,64,140,0.55)" }]
    : (horizontal
      ? [{ offset: 0, color: "#b8336e" }, { offset: 0.65, color: "#ff8fbf" }, { offset: 1, color: "#ffd9ea" }]
      : [{ offset: 0, color: "#ffd9ea" }, { offset: 0.35, color: "#ff8fbf" }, { offset: 1, color: "#a82a62" }])
);
const gelArea = (rgb) => new echarts.graphic.LinearGradient(0, 0, 0, 1, [
  { offset: 0, color: `rgba(${rgb},0.38)` },
  { offset: 1, color: `rgba(${rgb},0)` },
]);

function tooltipBase() {
  return {
    backgroundColor: "rgba(34, 8, 21, 0.94)",
    borderColor: "rgba(255, 170, 208, 0.38)",
    borderWidth: 1,
    textStyle: { color: "#f6edf2", fontSize: 12 },
    extraCssText: "backdrop-filter: blur(16px); border-radius: 14px; box-shadow: 0 18px 40px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.18);",
  };
}

function downloadChartPNG(chart, filename) {
  if (!chart) return;
  const url = chart.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: "#14040c" });
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
}

function computeBoxplotValues(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const q = (p) => {
    const pos = (s.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.min(lo + 1, s.length - 1);
    return s[lo] * (1 - (pos - lo)) + s[hi] * (pos - lo);
  };
  return [s[0], q(0.25), q(0.5), q(0.75), s[s.length - 1]];
}

// 輔助：填入路線→車站兩層連動下拉選單
function wireLineStationSelect(lineSel, stSel, lines, stationRankMap, onChange) {
  lineSel.innerHTML = lines.map((ln) => `<option value="${ln.code}">${ln.code} ${ln.name}（${ln.station_count}站）</option>`).join("");

  function fillStations(code, preferStation = null) {
    const ln = lines.find((l) => l.code === code) || lines[0];
    const sortedSt = [...ln.stations].sort((a, b) => (stationRankMap.get(a)?.rank || 999) - (stationRankMap.get(b)?.rank || 999));
    stSel.innerHTML = sortedSt.map((s) => `<option value="${s}">${s}</option>`).join("");
    if (preferStation && ln.stations.includes(preferStation)) {
      stSel.value = preferStation;
    }
  }

  fillStations(lines[0].code);
  lineSel.addEventListener("change", () => {
    fillStations(lineSel.value);
    onChange(stSel.value);
  });
  stSel.addEventListener("change", () => onChange(stSel.value));

  return {
    selectStation(stName) {
      const info = stationRankMap.get(stName);
      if (!info) return;
      const lineCode = info.lines[0];
      lineSel.value = lineCode;
      fillStations(lineCode, stName);
    },
  };
}

async function boot() {
  initScrollSpy();

  const [overview, stats, dailyHourly, stationsDetail] = await Promise.all([
    fetch("./data/overview.json").then((r) => r.json()),
    fetch("./data/stats.json").then((r) => r.json()),
    fetch("./data/daily_hourly.json").then((r) => r.json()),
    fetch("./data/stations_detail.json").then((r) => r.json()),
  ]);

  document.getElementById("loadingOverlay").classList.add("hidden");

  const charts = {};
  const initChart = (id) => {
    const el = document.getElementById(id);
    if (!el) return null;
    charts[id] = echarts.init(el, "obsidianGel");
    return charts[id];
  };

  const meta = overview.meta;
  const k = overview.kpis;
  const lines = overview.lines_summary;
  const opHours = meta.operating_hours_order; // [6..23, 0]
  const opLabels = opHours.map((h) => `${String(h).padStart(2, "0")}時`);
  const opShort = opHours.map((h) => `${String(h).padStart(2, "0")}`);

  const stationRankMap = new Map();
  overview.station_ranking.forEach((s, idx) => stationRankMap.set(s.station, { ...s, rank: idx + 1 }));

  // ==================== 1. Hero & KPI ====================
  document.getElementById("metaSize").textContent = `${meta.total_size_mb.toLocaleString()} MB · ${(meta.total_raw_rows / 1e6).toFixed(1)}M 列`;
  document.getElementById("metaDaysStations").textContent = `${meta.days_in_year} 天（平 ${meta.workday_count}／假 ${meta.holiday_count}）· ${meta.station_count} 筆站名`;

  document.getElementById("kpiTotal").innerHTML = `${fmtYi(k.total_trips)}<span class="kpi-unit">人次</span>`;
  document.getElementById("kpiTotalSub").textContent = `精確總量：${fmt(k.total_trips)} 人次（含特殊營運候選日保留資料）`;

  document.getElementById("kpiAvg").innerHTML = `${fmtWan(k.avg_daily)}<span class="kpi-unit">人次／日</span>`;
  document.getElementById("kpiStdSub").textContent = `± ${fmt(k.std_daily)} 人次／日（母體 σ）`;

  const gapPct = (((k.avg_workday - k.avg_holiday) / k.avg_holiday) * 100).toFixed(1);
  document.getElementById("kpiGap").innerHTML = `+${gapPct}<span class="kpi-unit">%</span>`;
  document.getElementById("kpiGapSub").textContent = `平日 ${fmtWan(k.avg_workday)} vs 假日 ${fmtWan(k.avg_holiday)} 人次／日`;

  document.getElementById("kpiPeak").innerHTML = `${k.peak_day.d.slice(5).replace("-", "/")}`;
  document.getElementById("kpiPeakSub").textContent = `${fmt(k.peak_day.t)} 人次／日（${k.peak_day.l}）`;

  // ==================== 2. 年度日曆熱力圖（修正重疊） ====================
  const dayMap = new Map(overview.daily_system.map((d) => [d.d, d]));
  const cCal = initChart("chartCalendar");
  const cDay = initChart("chartDayHourly");
  let calMetric = "total";
  let selectedDate = k.peak_day.d;
  let extremeKind = "high";

  const calLineSel = document.getElementById("calLineSelect");
  const calStSel = document.getElementById("calStationSelect");
  wireLineStationSelect(calLineSel, calStSel, lines, stationRankMap, () => renderCalendar());

  function renderDayInspector(dateStr) {
    selectedDate = dateStr;
    const d = dayMap.get(dateStr);
    if (!d) return;
    const regularHours = dailyHourly.regular?.[dateStr] || Array(opHours.length).fill(0);
    const extendedHours = dailyHourly.extended?.[dateStr] || {};
    const extraHourKeys = Object.keys(extendedHours).sort((a, b) => Number(a) - Number(b));
    const chartHours = [...opHours, ...extraHourKeys.map(Number)];
    const chartLabels = [...opShort, ...extraHourKeys.map((h) => `${String(h).padStart(2, "0")}*`)];
    const hours = [...regularHours, ...extraHourKeys.map((h) => extendedHours[h])];
    const z = (d.t - k.avg_daily) / k.std_daily;
    const diff = d.t - k.avg_daily;
    const peakShare = d.t ? ((d.p / d.t) * 100).toFixed(1) : "0.0";

    document.getElementById("dayInspectorTitle").textContent = `${dateStr}（週${WEEKDAY_ZH[d.w]}）營運時段旅運剖析`;
    document.getElementById("dayInspectorSub").textContent = `${d.h ? "非上班日／假日" : "平日／上班日"} · 例行時段 06:00–00:59${extraHourKeys.length ? ` · * 特殊時段 ${extraHourKeys.map((h) => `${h}:00`).join("、")}` : ""}`;
    document.getElementById("dayInspectorBadge").textContent = d.l;
    document.getElementById("diTotal").textContent = `${fmt(d.t)} 人次`;
    document.getElementById("diPeakShare").textContent = `${peakShare}%`;
    document.getElementById("diDiff").textContent = `${diff >= 0 ? "+" : ""}${fmt(diff)} 人次`;
    document.getElementById("diZScore").textContent = `${z >= 0 ? "+" : ""}${z.toFixed(2)}`;

    cDay.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => `${fmt(v)} 人次／時` },
      grid: { left: 56, right: 16, top: 24, bottom: 38 },
      xAxis: {
        type: "category",
        name: "營運時段（時）",
        nameLocation: "middle",
        nameGap: 24,
        nameTextStyle: { color: "rgba(250,240,246,0.78)", fontSize: 10 },
        data: chartLabels,
        axisLabel: { color: "rgba(248,238,244,0.92)", fontSize: 10 },
      },
      yAxis: {
        type: "value",
        name: "萬人次／時",
        nameTextStyle: { color: "rgba(250,240,246,0.78)", fontSize: 10 },
        axisLabel: { color: "rgba(250,240,246,0.93)", formatter: (v) => (v / 10000).toFixed(0) },
        splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } },
      },
      series: [{
        type: "bar",
        barMaxWidth: 20,
        data: hours.map((v, idx) => ({
          value: v,
          itemStyle: {
            borderRadius: [5, 5, 0, 0],
            color: idx >= opHours.length
              ? "rgba(255, 143, 192, 0.95)"
              : ([7, 8, 9, 17, 18, 19].includes(chartHours[idx])
                ? "rgba(255, 196, 222, 0.92)"
                : "rgba(205, 104, 156, 0.62)"),
          },
        })),
      }],
    }, true);

    document.querySelectorAll(".extreme-item").forEach((el) => {
      el.classList.toggle("active", el.dataset.date === dateStr);
    });
  }

  function renderCalendar() {
    let data = [];
    let metricName = "當日總旅次";
    if (calMetric === "total") {
      data = overview.daily_system.map((d) => [d.d, d.t]);
      metricName = "全系統總旅次";
    } else if (calMetric === "peak") {
      data = overview.daily_system.map((d) => [d.d, d.p]);
      metricName = "尖峰時段旅次（07–09, 17–19）";
    } else if (calMetric === "offpeak") {
      data = overview.daily_system.map((d) => [d.d, d.o]);
      metricName = "離峰時段旅次";
    } else {
      const stName = calStSel.value || overview.station_ranking[0].station;
      const key = calMetric === "station_in" ? "in" : "out";
      const arr = stationsDetail.daily[stName][key];
      data = stationsDetail.dates.map((d, i) => [d, arr[i]]);
      metricName = `${stName} ${key === "in" ? "進站" : "出站"}量`;
    }

    const vals = data.map((x) => x[1]).sort((a, b) => a - b);
    const minV = vals[0];
    const maxV = vals[vals.length - 1];

    cCal.setOption({
      tooltip: {
        ...tooltipBase(),
        formatter: (p) => {
          const dStr = p.data[0];
          const val = p.data[1];
          const d = dayMap.get(dStr);
          const extra = d ? `（週${WEEKDAY_ZH[d.w]}｜${d.l}）` : "";
          return `<strong>${dStr}</strong> ${extra}<br/>${metricName}：<strong>${fmt(val)}</strong> 人次／日<br/><span style="color:#b9a8b3;font-size:11px">點擊查看該日 19 小時營運曲線</span>`;
        },
      },
      visualMap: {
        min: minV,
        max: maxV,
        orient: "horizontal",
        left: "center",
        bottom: 12,
        itemWidth: 12,
        itemHeight: 220,
        text: [`高 ${fmtWan(maxV)}`, `低 ${fmtWan(minV)}`],
        textGap: 14,
        textStyle: { color: "rgba(250,240,246,0.96)", fontSize: 11 },
        calculable: true,
        inRange: {
          color: ["#16050d", "#3b0d25", "#6f1a44", "#aa2a66", "#e2548f", "#ff8fbf", "#ffd6e8"],
        },
      },
      calendar: {
        top: 46,
        left: 50,
        right: 26,
        bottom: 92,
        range: "2025",
        cellSize: ["auto", 21],
        itemStyle: {
          borderWidth: 2.5,
          borderColor: "rgba(16, 3, 10, 0.9)",
          borderRadius: 4,
          color: "rgba(255,143,192,0.08)",
        },
        splitLine: { show: false },
        yearLabel: { show: false },
        monthLabel: { nameMap: ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"], color: "rgba(250,240,246,0.96)", fontSize: 11, margin: 14 },
        dayLabel: { firstDay: 1, nameMap: ["日", "一", "二", "三", "四", "五", "六"], color: "rgba(250,240,246,0.86)", fontSize: 10, margin: 10 },
      },
      series: [{
        type: "heatmap",
        coordinateSystem: "calendar",
        data,
        emphasis: { itemStyle: { borderColor: "#fff", borderWidth: 1.5 } },
      }],
    }, true);
  }

  cCal.on("click", (params) => {
    if (params.data && params.data[0]) renderDayInspector(params.data[0]);
  });

  document.querySelectorAll("#calMetricToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      calMetric = btn.dataset.metric;
      document.querySelectorAll("#calMetricToggle .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      document.getElementById("calStationPickers").classList.toggle("hidden", !calMetric.startsWith("station_"));
      renderCalendar();
    });
  });
  document.getElementById("btnDownloadCal").addEventListener("click", () => downloadChartPNG(cCal, "metroflow_2025_calendar.png"));

  function renderExtremes() {
    const list = extremeKind === "high" ? overview.peak_days : overview.lowest_days;
    const el = document.getElementById("extremeList");
    el.innerHTML = list.map((d) => `
      <button class="extreme-item ${d.d === selectedDate ? "active" : ""}" data-date="${d.d}">
        <div><span class="extreme-date">${d.d}</span><span class="extreme-label">週${WEEKDAY_ZH[d.w]} · ${d.l}</span></div>
        <span class="extreme-val">${fmt(d.t)} 人次</span>
      </button>
    `).join("");
    el.querySelectorAll(".extreme-item").forEach((b) => {
      b.addEventListener("click", () => renderDayInspector(b.dataset.date));
    });
  }
  document.querySelectorAll("#extremeToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      extremeKind = btn.dataset.kind;
      document.querySelectorAll("#extremeToggle .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderExtremes();
    });
  });

  renderCalendar();
  renderDayInspector(selectedDate);
  renderExtremes();

  document.getElementById("calendarAnalysis").innerHTML =
    `<span class="analysis-box-title">圖表分析與解讀</span><br/>從 2025 年度日曆可清晰辨識三種結構：<strong>① 穩定的每週節律</strong>（週一至週五呈現亮白帶狀，週六與週日明顯轉暗）；<strong>② 節慶與長假低谷</strong>（1 月底農曆春節連假出現全年最深色帶，最低日為 <strong>${k.lowest_day.d}（${k.lowest_day.l}），僅 ${fmt(k.lowest_day.t)} 人次／日</strong>）；<strong>③ 特殊高峰日</strong>（最高日為 <strong>${k.peak_day.d}（${k.peak_day.l}），達 ${fmt(k.peak_day.t)} 人次／日</strong>，高出全年平均 <strong>${(((k.peak_day.t - k.avg_daily) / k.avg_daily) * 100).toFixed(1)}%</strong>）。此外，<strong>2/8 週六補行上班日</strong>明顯亮於一般週末，印證本報告將其歸類為平日的合理性。`;

  // ==================== 3. 時段分布與平假日比較（修正重疊） ====================
  const cHourHeat = initChart("chartHourlyHeatmap");
  const hwData = overview.hourly_weekday_avg.map(([wd, hi, val]) => [hi, 6 - wd, val]);
  const hwMax = Math.max(...hwData.map((x) => x[2]));
  cHourHeat.setOption({
    tooltip: {
      ...tooltipBase(),
      formatter: (p) => {
        const hi = p.data[0];
        const wd = 6 - p.data[1];
        const hStr = String(opHours[hi]).padStart(2, "0");
        return `<strong>週${WEEKDAY_ZH[wd]} ${hStr}:00–${hStr}:59</strong><br/>平均旅次：<strong>${fmt(p.data[2])}</strong> 人次／時`;
      },
    },
    grid: { left: 58, right: 24, top: 24, bottom: 112 },
    xAxis: {
      type: "category",
      name: "正常營運時段（時）",
      nameLocation: "middle",
      nameGap: 32,
      nameTextStyle: { color: "rgba(250,240,246,0.86)", fontSize: 11 },
      data: opLabels,
      axisLabel: { color: "rgba(250,240,246,0.96)", fontSize: 11 },
    },
    yAxis: {
      type: "category",
      data: ["週日", "週六", "週五", "週四", "週三", "週二", "週一"],
      axisLabel: { color: "rgba(250,240,246,0.96)", fontSize: 11 },
    },
    visualMap: {
      min: 0,
      max: hwMax,
      orient: "horizontal",
      left: "center",
      bottom: 10,
      itemWidth: 12,
      itemHeight: 220,
      text: [`高 ${fmtWan(hwMax)}`, "低 0"],
      textGap: 14,
      textStyle: { color: "rgba(250,240,246,0.96)", fontSize: 11 },
      calculable: true,
      inRange: { color: ["#16050d", "#4a1030", "#8a2153", "#cf3f7c", "#ff7fb5", "#ffd6e8"] },
    },
    series: [{
      type: "heatmap",
      data: hwData,
      itemStyle: { borderRadius: 4, borderWidth: 2, borderColor: "rgba(16, 3, 10, 0.85)" },
    }],
  }, true);
  document.getElementById("btnDownloadHourlyHeat").addEventListener("click", () => downloadChartPNG(cHourHeat, "metroflow_2025_hourly_heatmap.png"));

  const wdShare = (stats.descriptive.peak_hour_share_workday * 100).toFixed(1);
  const holShare = (stats.descriptive.peak_hour_share_holiday * 100).toFixed(1);
  document.getElementById("hourlyHeatAnalysis").innerHTML =
    `<span class="analysis-box-title">圖表分析與解讀</span><br/>依例行營運時段呈現（特殊營運候選日另行保留），平日（週一至週五）呈現極為鮮明的<strong>「08 時早尖峰」與「18 時晚尖峰」雙亮帶</strong>，週五晚間（19–22 時）明顯較週一至週四延長，反映週末前夕社交活動；週六與週日則從 10 時後平緩爬升、於 16–17 時達到溫和單峰。`;

  const cHourCmp = initChart("chartHourlyCompare");
  cHourCmp.setOption({
    tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => `${fmt(v)} 人次／時` },
    legend: { top: 4, textStyle: { color: "rgba(250,240,246,0.96)" } },
    grid: { left: 56, right: 16, top: 42, bottom: 42 },
    xAxis: { type: "category", name: "營運時段（時）", nameLocation: "middle", nameGap: 26, nameTextStyle: { color: "rgba(250,240,246,0.78)", fontSize: 11 }, data: opShort, axisLabel: { color: "rgba(250,240,246,0.96)" } },
    yAxis: { type: "value", name: "萬人次／時", nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, axisLabel: { color: "rgba(250,240,246,0.94)", formatter: (v) => (v / 10000).toFixed(0) }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
    series: [
      {
        name: "平日平均",
        type: "line",
        smooth: true,
        symbol: "none",
        itemStyle: { color: "#ff8fc0" },
        lineStyle: { width: 2.8, color: "#ff8fc0" },
        areaStyle: { color: gelArea("255,143,192") },
        data: overview.hourly_compare.map((x) => x.workday_avg),
      },
      {
        name: "假日平均",
        type: "line",
        smooth: true,
        symbol: "none",
        itemStyle: { color: "#ffc4de" },
        lineStyle: { width: 2.4, type: "dashed", color: "#ffc4de" },
        areaStyle: { color: gelArea("231,190,240") },
        data: overview.hourly_compare.map((x) => x.holiday_avg),
      },
    ],
  }, true);
  document.getElementById("hourlyCompareAnalysis").innerHTML =
    `<span class="analysis-box-title">分析重點</span><br/>平日六小時通勤尖峰（07–09、17–19 時）共貢獻全天 <strong>${wdShare}%</strong> 的旅運量；假日同樣六個時段僅佔 <strong>${holShare}%</strong>。平日清晨 08 時均值是假日的兩倍以上，但 13–15 時離峰段假日反而高於平日。`;

  const cBox = initChart("chartWeekdayBoxplot");
  const bpAll = computeBoxplotValues(stats.raw_daily_values.all);
  const bpWork = computeBoxplotValues(stats.raw_daily_values.workday);
  const bpHol = computeBoxplotValues(stats.raw_daily_values.holiday);
  cBox.setOption({
    tooltip: {
      ...tooltipBase(),
      formatter: (p) => {
        const [min, q1, med, q3, max] = p.data.slice(1);
        return `<strong>${p.name}</strong><br/>最大值：${fmt(max)} 人次／日<br/>Q3：${fmt(q3)} 人次／日<br/>中位數：${fmt(med)} 人次／日<br/>Q1：${fmt(q1)} 人次／日<br/>最小值：${fmt(min)} 人次／日`;
      },
    },
    grid: { left: 58, right: 20, top: 36, bottom: 40 },
    xAxis: { type: "category", data: ["全年 365 天", "平日", "假日"], axisLabel: { color: "rgba(250,240,246,0.96)", fontSize: 12 } },
    yAxis: { type: "value", name: "萬人次／日", nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, scale: true, axisLabel: { color: "rgba(250,240,246,0.94)", formatter: (v) => (v / 10000).toFixed(0) }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
    series: [{
      type: "boxplot",
      boxWidth: [28, 52],
      itemStyle: { color: "rgba(255,143,192,0.22)", borderColor: "#ff8fc0", borderWidth: 1.8 },
      data: [bpAll, bpWork, bpHol],
    }],
  }, true);
  document.getElementById("boxplotAnalysis").innerHTML =
    `<span class="analysis-box-title">分析重點</span><br/>平日箱體極為緊湊（中位數 <strong>${fmtWan(bpWork[2])} 人次／日</strong>，IQR 僅 <strong>${fmtWan(bpWork[3] - bpWork[1])} 人次／日</strong>），展現高度穩定的通勤基礎；假日則向下拖曳出明顯長尾（最小值 <strong>${fmtWan(bpHol[0])} 人次／日</strong>），反映春節與特殊連假離城效應。`;

  const cMonth = initChart("chartMonthlyTrend");
  const ms = overview.monthly_summary;
  const maxMonth = [...ms].sort((a, b) => b.avg_daily - a.avg_daily)[0];
  const minMonth = [...ms].sort((a, b) => a.avg_daily - b.avg_daily)[0];
  cMonth.setOption({
    tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => `${fmt(v)} 人次／日` },
    legend: { top: 4, textStyle: { color: "rgba(250,240,246,0.96)" } },
    grid: { left: 58, right: 20, top: 42, bottom: 40 },
    xAxis: { type: "category", name: "月份", nameLocation: "middle", nameGap: 24, nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, data: ms.map((m) => `${Number(m.month.slice(5))}月`), axisLabel: { color: "rgba(250,240,246,0.96)" } },
    yAxis: { type: "value", name: "萬人次／日", nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, scale: true, axisLabel: { color: "rgba(250,240,246,0.94)", formatter: (v) => (v / 10000).toFixed(0) }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
    series: [
      { name: "平日日均", type: "line", smooth: true, symbolSize: 7, itemStyle: { color: "#ff8fc0" }, lineStyle: { width: 2.8, color: "#ff8fc0" }, data: ms.map((m) => m.avg_workday) },
      { name: "全月日均", type: "line", smooth: true, symbolSize: 6, itemStyle: { color: "#ffd6e8" }, lineStyle: { width: 2, type: "dashed", color: "#ffd6e8" }, data: ms.map((m) => m.avg_daily) },
      { name: "假日日均", type: "line", smooth: true, symbolSize: 6, itemStyle: { color: "#d3a6e6" }, lineStyle: { width: 2.2, type: "dotted", color: "#d3a6e6" }, data: ms.map((m) => m.avg_holiday) },
    ],
  }, true);
  document.getElementById("monthlyAnalysis").innerHTML =
    `<span class="analysis-box-title">圖表分析與解讀</span><br/>2025 年全月日均最高月份為 <strong>${Number(maxMonth.month.slice(5))} 月（${fmt(maxMonth.avg_daily)} 人次／日）</strong>，受年底活動、購物季與跨年人潮帶動；最低月份則為 <strong>${Number(minMonth.month.slice(5))} 月（${fmt(minMonth.avg_daily)} 人次／日）</strong>。整體而言，開學與商業旺季（3 月、11–12 月）平日日均穩定攀高，寒假（1 月春節）與暑假（7–8 月）則稍有回落。`;

  // ==================== 4. 六大捷運路線分析 ====================
  let selectedLineCode = lines.reduce((best, l) => (l.total_both > best.total_both ? l : best), lines[0]).code;
  const cLineCmp = initChart("chartLineCompare");
  const cLineHr = initChart("chartLineHourly");
  const cLineMo = initChart("chartLineMonthly");

  function renderLineCards() {
    const grid = document.getElementById("lineCardsGrid");
    grid.innerHTML = lines.map((ln) => `
      <button class="line-card ${ln.code === selectedLineCode ? "active" : ""}" data-line="${ln.code}">
        <div class="line-card-top">
          <span class="line-code-pill">${ln.code}</span>
          <span style="font-size:0.75rem;color:rgba(250,240,246,0.82)">${ln.station_count} 站（轉乘 ${ln.transfer_count} 站）</span>
        </div>
        <h4>${ln.name}</h4>
        <p class="line-card-desc">${ln.desc}</p>
        <div class="line-card-stats">
          <div><span>日均進出總量</span><br/><strong>${fmtWan(ln.avg_daily_both)} 人次</strong></div>
          <div><span>純單線站日均</span><br/><strong>${fmtWan(ln.pure_avg_daily_per_station)} 人次</strong></div>
        </div>
      </button>
    `).join("");

    grid.querySelectorAll(".line-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedLineCode = btn.dataset.line;
        renderLineCards();
        renderLineDetail(selectedLineCode);
      });
    });
  }

  function renderLineCompare() {
    const sorted = [...lines].sort((a, b) => b.avg_daily_both - a.avg_daily_both);
    cLineCmp.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis" },
      legend: { top: 4, textStyle: { color: "rgba(250,240,246,0.96)" } },
      grid: { left: 60, right: 60, top: 46, bottom: 40 },
      xAxis: { type: "category", data: sorted.map((l) => `${l.code} ${l.name}`), axisLabel: { color: "rgba(250,240,246,0.96)", fontSize: 11 } },
      yAxis: [
        {
          type: "value",
          name: "萬人次／日",
          nameTextStyle: { color: "rgba(250,240,246,0.83)", fontSize: 11 },
          axisLabel: { color: "rgba(250,240,246,0.96)", formatter: (v) => (v / 10000).toFixed(0) },
          splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } },
        },
        {
          type: "value",
          name: "萬人次／站·日",
          nameTextStyle: { color: "rgba(250,240,246,0.83)", fontSize: 11 },
          axisLabel: { color: "#f2dbe7", formatter: (v) => (v / 10000).toFixed(1) },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "全線站點日均總和（人次／日）",
          type: "bar",
          barMaxWidth: 38,
          itemStyle: { borderRadius: [8, 8, 0, 0], color: gelBar() },
          data: sorted.map((l) => l.avg_daily_both),
        },
        {
          name: "純非轉乘單線站日均（人次／站·日）",
          type: "line",
          yAxisIndex: 1,
          symbolSize: 9,
          itemStyle: { color: "#ff8fc0" },
          lineStyle: { width: 2.2, type: "dashed", color: "#ffd6e8" },
          data: sorted.map((l) => l.pure_avg_daily_per_station),
        },
      ],
    }, true);

    const topL = sorted[0];
    const secL = sorted[1];
    const bestPure = [...lines].sort((a, b) => b.pure_avg_daily_per_station - a.pure_avg_daily_per_station)[0];
    const lowestL = sorted[sorted.length - 1];
    document.getElementById("lineCompareAnalysis").innerHTML =
      `<span class="analysis-box-title">路線比較分析</span><br/><strong>${topL.name}（${topL.code}）</strong>以日均 <strong>${fmtWan(topL.avg_daily_both)} 人次／日</strong>穩居系統之冠，其次為 <strong>${secL.name}（${fmtWan(secL.avg_daily_both)} 人次／日）</strong>。若剔除共構轉乘站重複計算、改看「<strong>純非轉乘單線站日均</strong>」，最高仍為 <strong>${bestPure.name}（${fmtWan(bestPure.pure_avg_daily_per_station)} 人次／站·日）</strong>，而站數較少且具獨立閘門設計的 <strong>${lowestL.name}（${lowestL.code}）</strong> 總量相對較低。此對照能避免單看站數或轉乘站造成判讀偏差。`;
  }

  function renderLineDetail(code) {
    const ln = lines.find((l) => l.code === code) || lines[0];
    document.getElementById("lineDetailTitle").textContent = `${ln.code} ${ln.name} 詳細剖析`;
    document.getElementById("lineDetailSub").textContent = `${ln.desc}｜共 ${ln.station_count} 站（含共構轉乘 ${ln.transfer_count} 站）`;
    document.getElementById("lineDetailBadge").textContent = `平日高出假日 ${ln.workday_gap_pct >= 0 ? "+" : ""}${ln.workday_gap_pct}%`;
    document.getElementById("lnTotBoth").textContent = `${fmtYi(ln.total_both)} 人次`;
    document.getElementById("lnPeakShare").textContent = `平 ${(ln.peak_share_workday * 100).toFixed(1)}% ／ 假 ${(ln.peak_share_holiday * 100).toFixed(1)}%`;
    document.getElementById("lnStd").textContent = `${fmt(ln.std_daily_both)} 人次／日`;
    document.getElementById("lnCV").textContent = `${ln.cv_pct}%`;

    cLineHr.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => `${fmt(v)} 人次／時` },
      legend: { top: 2, textStyle: { color: "rgba(250,240,246,0.96)", fontSize: 11 } },
      grid: { left: 54, right: 12, top: 38, bottom: 38 },
      xAxis: { type: "category", name: "營運時段（時）", nameLocation: "middle", nameGap: 23, nameTextStyle: { color: "rgba(250,240,246,0.76)", fontSize: 10 }, data: opShort, axisLabel: { color: "rgba(250,240,246,0.92)", fontSize: 10 } },
      yAxis: { type: "value", name: "萬人次／時", nameTextStyle: { color: "rgba(250,240,246,0.76)", fontSize: 10 }, axisLabel: { color: "rgba(250,240,246,0.90)", fontSize: 10, formatter: (v) => (v / 10000).toFixed(1) }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
      series: [
        { name: "平日進出均值", type: "line", smooth: true, symbol: "none", itemStyle: { color: "#ff8fc0" }, lineStyle: { width: 2.5, color: "#ff8fc0" }, areaStyle: { color: gelArea("255,143,192") }, data: ln.workday_hourly },
        { name: "假日進出均值", type: "line", smooth: true, symbol: "none", itemStyle: { color: "#ffc4de" }, lineStyle: { width: 2, type: "dashed", color: "#ffc4de" }, data: ln.holiday_hourly },
      ],
    }, true);

    cLineMo.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => `${fmt(v)} 人次／月` },
      grid: { left: 56, right: 12, top: 32, bottom: 38 },
      xAxis: { type: "category", name: "月份", nameLocation: "middle", nameGap: 23, nameTextStyle: { color: "rgba(250,240,246,0.76)", fontSize: 10 }, data: Array.from({ length: 12 }, (_, m) => `${m + 1}月`), axisLabel: { color: "rgba(250,240,246,0.92)", fontSize: 10 } },
      yAxis: { type: "value", name: "萬人次／月", nameTextStyle: { color: "rgba(250,240,246,0.76)", fontSize: 10 }, axisLabel: { color: "rgba(250,240,246,0.90)", fontSize: 10, formatter: (v) => (v / 10000).toFixed(0) }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
      series: [{
        name: "月進出總量",
        type: "bar",
        barMaxWidth: 22,
        itemStyle: { borderRadius: [6, 6, 0, 0], color: gelBar() },
        data: ln.monthly_both,
      }],
    }, true);

    const top3Text = ln.top_stations.map((s) => `${s.station}（${fmtWan(s.total_both)} 人次${s.is_transfer ? "，共構" : ""}）`).join("、");
    document.getElementById("lineDetailAnalysis").innerHTML =
      `<span class="analysis-box-title">${ln.name} 觀察摘要</span><br/>該線最繁忙前三站為：<strong>${top3Text}</strong>。平日早晚尖峰集中度為 <strong>${(ln.peak_share_workday * 100).toFixed(1)}%</strong>（假日 <strong>${(ln.peak_share_holiday * 100).toFixed(1)}%</strong>），全年日均波動變異係數 CV 為 <strong>${ln.cv_pct}%</strong>，反映該走廊在平日通勤與假日觀光之間的平衡程度。`;
  }

  renderLineCards();
  renderLineCompare();
  renderLineDetail(selectedLineCode);

  // ==================== 5. 車站（先選線再選站）與 OD ====================
  const stLineSel = document.getElementById("stationLineSelect");
  const stSel = document.getElementById("stationSelect");
  const cStHour = initChart("chartStationHourly");
  const cStMonth = initChart("chartStationMonthly");
  const cStRank = initChart("chartStationRank");
  let rankMode = "total_both";
  let odMode = "total";

  const stPickerCtrl = wireLineStationSelect(stLineSel, stSel, lines, stationRankMap, (s) => renderStationDetail(s));

  function renderStationDetail(stName) {
    const info = stationRankMap.get(stName);
    const hr = stationsDetail.hourly[stName];
    const mo = stationsDetail.monthly[stName];
    if (!info || !hr || !mo) return;

    const lineNames = info.lines.map((code) => `${code} ${lines.find((l) => l.code === code)?.name || ""}`).join(" ／ ");
    document.getElementById("stDetailName").textContent = `${stName}${info.is_transfer ? "（轉乘共構站）" : ""}`;
    document.getElementById("stDetailSub").textContent = `所屬路線：${lineNames}｜僅含正常營運時段 06:00–00:59`;
    document.getElementById("stDetailRank").textContent = `全系統第 ${info.rank} 名`;
    document.getElementById("stTotIn").textContent = `${fmtWan(info.total_in)} 人次`;
    document.getElementById("stTotOut").textContent = `${fmtWan(info.total_out)} 人次`;
    document.getElementById("stAvgIn").textContent = `${fmt(info.avg_daily_in)} ± ${fmt(info.in_std)}`;
    document.getElementById("stAvgOut").textContent = `${fmt(info.avg_daily_out)} ± ${fmt(info.out_std)}`;

    cStHour.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => `${fmt(v)} 人次／時` },
      legend: { top: 2, textStyle: { color: "rgba(250,240,246,0.96)", fontSize: 10.5 } },
      grid: { left: 50, right: 12, top: 38, bottom: 38 },
      xAxis: { type: "category", name: "營運時段（時）", nameLocation: "middle", nameGap: 23, nameTextStyle: { color: "rgba(250,240,246,0.76)", fontSize: 10 }, data: opShort, axisLabel: { color: "rgba(250,240,246,0.92)", fontSize: 10 } },
      yAxis: { type: "value", name: "人次／時", nameTextStyle: { color: "rgba(250,240,246,0.76)", fontSize: 10 }, axisLabel: { color: "rgba(250,240,246,0.90)", fontSize: 10 }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
      series: [
        { name: "平日進站", type: "line", smooth: true, symbol: "none", itemStyle: { color: "#ff8fc0" }, lineStyle: { width: 2.4, color: "#ff8fc0" }, data: hr.w_in },
        { name: "平日出站", type: "line", smooth: true, symbol: "none", itemStyle: { color: "#f7a8cb" }, lineStyle: { width: 2.2, color: "#f7a8cb" }, data: hr.w_out },
        { name: "假日進站", type: "line", smooth: true, symbol: "none", itemStyle: { color: "#ffd6e8" }, lineStyle: { width: 1.7, type: "dashed", color: "#ffd6e8" }, data: hr.h_in },
        { name: "假日出站", type: "line", smooth: true, symbol: "none", itemStyle: { color: "#c08ad8" }, lineStyle: { width: 1.6, type: "dotted", color: "#c08ad8" }, data: hr.h_out },
      ],
    }, true);

    cStMonth.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => `${fmt(v)} 人次／月` },
      legend: { top: 2, textStyle: { color: "rgba(250,240,246,0.96)", fontSize: 10.5 } },
      grid: { left: 52, right: 12, top: 38, bottom: 38 },
      xAxis: { type: "category", name: "月份", nameLocation: "middle", nameGap: 23, nameTextStyle: { color: "rgba(250,240,246,0.76)", fontSize: 10 }, data: Array.from({ length: 12 }, (_, m) => `${m + 1}月`), axisLabel: { color: "rgba(250,240,246,0.92)", fontSize: 10 } },
      yAxis: { type: "value", name: "萬人次／月", nameTextStyle: { color: "rgba(250,240,246,0.76)", fontSize: 10 }, axisLabel: { color: "rgba(250,240,246,0.90)", fontSize: 10, formatter: (v) => (v / 10000).toFixed(0) }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
      series: [
        { name: "月進站", type: "bar", barMaxWidth: 13, itemStyle: { borderRadius: [4, 4, 0, 0], color: gelBar() }, data: mo.in },
        { name: "月出站", type: "bar", barMaxWidth: 13, itemStyle: { borderRadius: [4, 4, 0, 0], color: gelBar(false, true) }, data: mo.out },
      ],
    }, true);

    const morningIn = hr.w_in[opHours.indexOf(8)] || 0;
    const morningOut = hr.w_out[opHours.indexOf(8)] || 0;
    let role = "平衡型樞紐站";
    if (morningOut > morningIn * 1.35) role = "典型「商辦／就學目的地型」車站（平日早上出站明顯多於進站）";
    else if (morningIn > morningOut * 1.35) role = "典型「居住／通勤出發型」車站（平日早上進站明顯多於出站）";
    const cvIn = info.avg_daily_in ? ((info.in_std / info.avg_daily_in) * 100).toFixed(1) : "0.0";
    document.getElementById("stationDetailAnalysis").innerHTML =
      `<span class="analysis-box-title">車站潮汐判讀</span><br/>平日 08:00 該站平均進站 <strong>${fmt(morningIn)} 人次／時</strong>、出站 <strong>${fmt(morningOut)} 人次／時</strong>，屬於 <strong>${role}</strong>；全年日均進站變異係數 CV 為 <strong>${cvIn}%</strong>。`;
  }

  function renderRank() {
    const sorted = [...overview.station_ranking].sort((a, b) => b[rankMode] - a[rankMode]).slice(0, 15).reverse();
    cStRank.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => `${fmt(v)} 人次／年` },
      grid: { left: 86, right: 24, top: 14, bottom: 38 },
      xAxis: { type: "value", name: "千萬人次／年", nameLocation: "middle", nameGap: 24, nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 10 }, axisLabel: { color: "rgba(250,240,246,0.92)", formatter: (v) => (v / 1e7).toFixed(1) }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
      yAxis: { type: "category", data: sorted.map((s) => s.station), axisLabel: { color: "rgba(250,240,246,0.96)", fontSize: 11 } },
      series: [{
        type: "bar",
        barMaxWidth: 18,
        itemStyle: { borderRadius: [0, 7, 7, 0], color: gelBar(true) },
        data: sorted.map((s) => s[rankMode]),
      }],
    }, true);
    const top1 = sorted[sorted.length - 1];
    document.getElementById("stationRankAnalysis").innerHTML =
      `<span class="analysis-box-title">排行解讀</span><br/>目前視角第一名為 <strong>${top1.station}</strong>（${fmtWan(top1[rankMode])} 人次／年），明顯集中於板南線、淡水信義線與多線交會轉乘節點。`;
  }

  cStRank.on("click", (p) => {
    if (p.name) {
      stPickerCtrl.selectStation(p.name);
      renderStationDetail(p.name);
    }
  });

  function renderOD() {
    const sorted = [...overview.top_od].sort((a, b) => b[odMode] - a[odMode]).slice(0, 15);
    const maxV = sorted[0][odMode] || 1;
    document.getElementById("odList").innerHTML = sorted.map((r, i) => `
      <div class="od-item">
        <div class="od-rank">${i + 1}</div>
        <div class="od-route-wrap">
          <div class="od-route">${r.origin} → ${r.destination}</div>
          <div class="od-bar-bg"><div class="od-bar-fill" style="width:${((r[odMode] / maxV) * 100).toFixed(1)}%"></div></div>
        </div>
        <div class="od-val">${fmtWan(r[odMode])} 人次</div>
      </div>
    `).join("");
    document.getElementById("odAnalysis").innerHTML =
      `<span class="analysis-box-title">熱門配對觀察</span><br/>最高頻率起訖配對為 <strong>${sorted[0].origin} → ${sorted[0].destination}</strong>（${fmtWan(sorted[0][odMode])} 人次／年）。切換「平日／假日」可見通勤走廊與休閒熱門景點配對之排名變化。`;
  }

  document.querySelectorAll("#rankModeToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      rankMode = btn.dataset.mode;
      document.querySelectorAll("#rankModeToggle .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderRank();
    });
  });
  document.querySelectorAll("#odModeToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      odMode = btn.dataset.mode;
      document.querySelectorAll("#odModeToggle .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderOD();
    });
  });

  stPickerCtrl.selectStation(overview.station_ranking[0].station);
  renderStationDetail(overview.station_ranking[0].station);
  renderRank();
  renderOD();

  // ==================== 6. 七大統計方法 ====================
  initStatsLab({ overview, stats, charts });

  // ==================== 7. 結論與資料審計表 ====================
  const dAll = stats.descriptive.all;
  const dWork = stats.descriptive.workday;
  const dHol = stats.descriptive.holiday;
  const topSt = overview.station_ranking[0];
  const binSt = stats.binomial.station_above_mean;
  const cov = stats.confidence_interval.coverage_40_trials;
  const topLine = [...lines].sort((a, b) => b.total_both - a.total_both)[0];

  document.getElementById("conclusionList").innerHTML = [
    `<li><strong>規模與營運週期</strong>：2025 例行時段及特殊營運候選日保留資料共計 <strong>${fmt(k.total_trips)} 人次</strong>，平日日均 <strong>${fmt(dWork.mean)} 人次／日</strong>，高出假日（<strong>${fmt(dHol.mean)} 人次／日</strong>）達 <strong>+${gapPct}%</strong>。</li>`,
    `<li><strong>雙峰結構與穩定度</strong>：平日六小時尖峰貢獻 <strong>${wdShare}%</strong> 運量（假日僅 <strong>${holShare}%</strong>）；平日變異係數 CV 僅 <strong>${dWork.cv_pct}%</strong>，通勤節奏遠較假日（${dHol.cv_pct}%）穩定。</li>`,
    `<li><strong>路線與車站集中</strong>：六大路線以 <strong>${topLine.name}（${topLine.code}）</strong> 運量最高；單站以 <strong>${topSt.station}</strong>（${fmtWan(topSt.total_both)} 人次／年）居首，且呈現明顯的商辦／居住潮汐差異。</li>`,
    `<li><strong>統計方法核心發現</strong>：全年資料偏態 <strong>${dAll.skewness}</strong> 非屬常態，但經 CLT 重複抽樣 1,000 次後收斂成鐘形，驗證大樣本 <strong>z 信賴區間</strong>（40 次模擬命中 <strong>${cov.hits}/40</strong>）；二項分佈實測 σ（${binSt.observed_std.toFixed(2)} 站）高於理論值（${binSt.std.toFixed(2)} 站），證實站間正相關效應。</li>`,
  ].join("");

  document.getElementById("auditSummaryText").textContent =
    `共掃描 ${meta.file_count} 檔（${meta.total_size_mb.toLocaleString()} MB、${fmt(meta.total_raw_rows)} 列）｜非例行 01–05 排除：${fmt(meta.total_non_op_rows)} 列（${fmt(meta.total_non_op_trips)} 人次）｜特殊營運候選日保留：${fmt(meta.extended_service_trips || 0)} 人次（${meta.extended_candidate_date_count || 0} 天；門檻偵測非官方證明）｜跨年資料另存：${fmt(meta.total_out_of_year_rows)} 列（官方跨年 42 小時營運 02–05 時另存 ${fmt(meta.cross_year_special_service?.rows_preserved || 0)} 列／${fmt(meta.cross_year_special_service?.trips_preserved || 0)} 人次）｜異常負值：${meta.total_negative_rows} 列｜缺失日期：${meta.missing_dates.length} 天`;

  document.getElementById("auditTableBody").innerHTML = meta.files.map((f) => `
    <tr>
      <td>${f.filename}</td>
      <td>${f.size_mb.toFixed(1)}</td>
      <td>${fmt(f.row_count)}</td>
      <td>${f.min_date} ～ ${f.max_date}</td>
      <td>${fmt(f.total_2025_trips)}</td>
      <td>${fmt(f.non_op_rows)} ／ ${fmt(f.non_op_trips)}</td>
      <td>${fmt(f.extended_kept_rows || 0)} ／ ${fmt(f.extended_kept_trips || 0)}</td>
      <td>${f.out_of_year_rows > 0 ? `<strong>${fmt(f.out_of_year_rows)}（已另存）</strong>` : "0"}</td>
    </tr>
  `).join("");

  window.addEventListener("resize", () => {
    Object.values(charts).forEach((ch) => ch && ch.resize());
  });
}

function initScrollSpy() {
  const pills = [...document.querySelectorAll(".nav-pill")];
  const sections = pills.map((p) => document.querySelector(p.getAttribute("href"))).filter(Boolean);
  const io = new IntersectionObserver(
    (entries) => {
      const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (!visible) return;
      const id = "#" + visible.target.id;
      pills.forEach((p) => p.classList.toggle("active", p.getAttribute("href") === id));
    },
    { rootMargin: "-25% 0px -55% 0px", threshold: [0.1, 0.35, 0.6] }
  );
  sections.forEach((s) => io.observe(s));
}

boot().catch((err) => {
  console.error(err);
  const el = document.getElementById("loadingOverlay");
  if (el) {
    el.innerHTML = `<div style="color:#f6edf2"><strong>載入失敗：</strong>請透過本機伺服器（<code>python -m http.server 8080 --directory docs</code>）或 GitHub Pages 開啟本頁面。<br/><small>${err.message}</small></div>`;
  }
});
