/**
 * 七大統計方法互動實驗室（黑灰白極簡視覺 · 全 z 分佈體系 · 完整單位標示）
 */

const fmt = (n) => Math.round(n).toLocaleString("zh-Hant");
const fmtWan = (n) => `${(n / 10000).toFixed(1)} 萬`;
const fmtPct = (r) => `${(r * 100).toFixed(1)}%`;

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
    extraCssText: "backdrop-filter: blur(14px); border-radius: 14px; box-shadow: 0 12px 30px rgba(0,0,0,0.45);",
  };
}

function normalCDF(z) {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

function logFact(n) {
  let s = 0;
  for (let i = 2; i <= n; i++) s += Math.log(i);
  return s;
}

function binomPMF(n, k, p) {
  if (p <= 0) return k === 0 ? 1 : 0;
  if (p >= 1) return k === n ? 1 : 0;
  const logC = logFact(n) - logFact(k) - logFact(n - k);
  return Math.exp(logC + k * Math.log(p) + (n - k) * Math.log(1 - p));
}

function pillHtml(label, value) {
  return `<div class="stat-metric-pill"><span>${label}</span><strong>${value}</strong></div>`;
}

export function initStatsLab({ overview, stats, charts }) {
  const desc = stats.descriptive;
  const rawAll = stats.raw_daily_values.all;
  const rawWork = stats.raw_daily_values.workday;
  const rawHol = stats.raw_daily_values.holiday;

  const ensureChart = (id) => {
    const el = document.getElementById(id);
    if (!el) return null;
    if (!charts[id]) charts[id] = echarts.init(el, "obsidianGel");
    return charts[id];
  };

  let activeTab = "mean";
  let binomScenario = "station";
  let normalGroup = "all";
  let samplingN = 30;
  let customSamplingData = null;
  let ciGroup = "all_sample50";
  let ciLevel = "95";

  // 1. 平均數
  function renderMean() {
    document.getElementById("meanMetricsRow").innerHTML = [
      pillHtml("全年母體平均 μ（人次／日）", `${fmt(desc.all.mean)}`),
      pillHtml("全年中位數 Median（人次／日）", `${fmt(desc.all.median)}`),
      pillHtml("平日平均 μ_平日（人次／日）", `${fmt(desc.workday.mean)}`),
      pillHtml("假日平均 μ_假日（人次／日）", `${fmt(desc.holiday.mean)}`),
      pillHtml("平日較假日高出（%）", `+${(((desc.workday.mean - desc.holiday.mean) / desc.holiday.mean) * 100).toFixed(1)}%`),
    ].join("");

    const c = ensureChart("chartStatMean");
    const months = overview.monthly_summary;
    c.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => `${fmt(v)} 人次／日` },
      legend: { top: 4, textStyle: { color: "rgba(250,240,246,0.96)" } },
      grid: { left: 60, right: 20, top: 44, bottom: 36 },
      xAxis: {
        type: "category",
        name: "月份",
        nameLocation: "middle",
        nameGap: 24,
        nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 },
        data: months.map((m) => `${Number(m.month.slice(5))}月`),
        axisLabel: { color: "rgba(250,240,246,0.96)" },
      },
      yAxis: {
        type: "value",
        name: "萬人次／日",
        nameTextStyle: { color: "rgba(250,240,246,0.83)", fontSize: 11 },
        axisLabel: { color: "rgba(250,240,246,0.96)", formatter: (v) => (v / 10000).toFixed(0) },
        splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } },
      },
      series: [
        {
          name: "平日日均",
          type: "bar",
          barMaxWidth: 22,
          itemStyle: { borderRadius: [7, 7, 0, 0], color: gelBar() },
          data: months.map((m) => m.avg_workday),
        },
        {
          name: "假日日均",
          type: "bar",
          barMaxWidth: 22,
          itemStyle: { borderRadius: [7, 7, 0, 0], color: gelBar(false, true) },
          data: months.map((m) => m.avg_holiday),
        },
        {
          name: "全年總平均 μ",
          type: "line",
          symbol: "none",
          lineStyle: { type: "dashed", width: 2, color: "#ffd6e8" },
          data: months.map(() => Math.round(desc.all.mean)),
        },
      ],
    }, true);

    const gap = Math.abs(desc.all.mean - desc.all.median);
    const dir = desc.all.mean < desc.all.median ? "左偏（低谷拉低平均數）" : "右偏（高峰拉高平均數）";
    document.getElementById("meanInsight").innerHTML =
      `<strong>分析結果與說明：</strong>排除非營運時段後，2025 全年每日平均旅運量為 <strong>${fmt(desc.all.mean)} 人次／日</strong>，中位數為 <strong>${fmt(desc.all.median)} 人次／日</strong>，相差 <strong>${fmt(gap)} 人次／日</strong>，呈現 <strong>${dir}</strong>。這是因為週末假日與農曆春節連假大幅拉低整體水準；一旦依平假日分組，平日平均 <strong>${fmt(desc.workday.mean)} 人次／日</strong> 較假日多出 <strong>${fmt(desc.workday.mean - desc.holiday.mean)} 人次／日</strong>，更能反映實際通勤需求。`;
  }

  // 2. 標準差
  function renderStd() {
    document.getElementById("stdMetricsRow").innerHTML = [
      pillHtml("全年標準差 σ（人次／日）", fmt(desc.all.std)),
      pillHtml("全年變異係數 CV（%）", `${desc.all.cv_pct}%`),
      pillHtml("平日 σ / CV", `${fmt(desc.workday.std)} / ${desc.workday.cv_pct}%`),
      pillHtml("假日 σ / CV", `${fmt(desc.holiday.std)} / ${desc.holiday.cv_pct}%`),
      pillHtml("全年 IQR（人次／日）", fmt(desc.all.iqr)),
    ].join("");

    const c = ensureChart("chartStatStd");
    const top12 = overview.station_ranking.slice(0, 12);
    c.setOption({
      tooltip: {
        ...tooltipBase(),
        trigger: "axis",
        formatter: (params) => {
          const st = top12[params[0].dataIndex];
          const cv = st.avg_daily_in ? ((st.in_std / st.avg_daily_in) * 100).toFixed(1) : 0;
          return `<strong>${st.station}</strong><br/>日均進站：${fmt(st.avg_daily_in)} 人次／日<br/>進站標準差 σ：${fmt(st.in_std)} 人次／日<br/>變異係數 CV：${cv}%`;
        },
      },
      legend: { top: 4, textStyle: { color: "rgba(250,240,246,0.96)" } },
      grid: { left: 60, right: 56, top: 44, bottom: 52 },
      xAxis: {
        type: "category",
        name: "車站名稱",
        nameLocation: "middle",
        nameGap: 38,
        nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 },
        data: top12.map((s) => s.station),
        axisLabel: { color: "rgba(250,240,246,0.96)", rotate: 24 },
      },
      yAxis: [
        {
          type: "value",
          name: "人次／日",
          nameTextStyle: { color: "rgba(250,240,246,0.83)", fontSize: 11 },
          axisLabel: { color: "rgba(250,240,246,0.96)", formatter: (v) => (v / 1000).toFixed(0) + "k" },
          splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } },
        },
        {
          type: "value",
          name: "CV（%）",
          nameTextStyle: { color: "rgba(250,240,246,0.83)", fontSize: 11 },
          axisLabel: { color: "#ffe3ef", formatter: (v) => v + "%" },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "進站日均標準差 σ（人次／日）",
          type: "bar",
          barMaxWidth: 26,
          itemStyle: { borderRadius: [7, 7, 0, 0], color: gelBar() },
          data: top12.map((s) => s.in_std),
        },
        {
          name: "變異係數 CV（%）",
          type: "line",
          yAxisIndex: 1,
          symbolSize: 8,
          itemStyle: { color: "#ff8fc0" },
          lineStyle: { width: 2.2, type: "dashed", color: "#ffd6e8" },
          data: top12.map((s) => Number(((s.in_std / s.avg_daily_in) * 100).toFixed(1))),
        },
      ],
    }, true);

    document.getElementById("stdInsight").innerHTML =
      `<strong>分析結果與說明：</strong>平日變異係數 CV 僅 <strong>${desc.workday.cv_pct}%</strong>，顯著低於全年（<strong>${desc.all.cv_pct}%</strong>）與假日（<strong>${desc.holiday.cv_pct}%</strong>），代表平日通勤需求高度穩定、利於班距排程；假日同時包含熱鬧的週末出遊與春節低谷，離散程度較大。觀察前 12 大車站時，也應併看 <strong>CV（%）</strong>，以免把絕對量體大、但相對穩定的轉乘樞紐誤判為最不穩定車站。`;
  }

  // 3. 經驗機率
  function renderProb() {
    const slider = document.getElementById("probSlider");
    const thresh = Number(slider.value);
    document.getElementById("probThresholdLabel").textContent = fmt(thresh);

    const cntAll = rawAll.filter((v) => v > thresh).length;
    const cntWork = rawWork.filter((v) => v > thresh).length;
    const cntHol = rawHol.filter((v) => v > thresh).length;
    const pAll = cntAll / rawAll.length;
    const pWork = cntWork / rawWork.length;
    const pHol = cntHol / rawHol.length;

    document.getElementById("probSliderResult").innerHTML =
      `全年 ${fmtPct(pAll)}（${cntAll}/365 天）｜平日 ${fmtPct(pWork)}（${cntWork}/${rawWork.length} 天）｜假日 ${fmtPct(pHol)}（${cntHol}/${rawHol.length} 天）`;

    const c = ensureChart("chartStatProb");
    const xs = [], sAll = [], sWork = [], sHol = [];
    for (let t = 1000000; t <= 2600000; t += 40000) {
      xs.push((t / 10000).toFixed(0));
      sAll.push(Number(((rawAll.filter((v) => v > t).length / rawAll.length) * 100).toFixed(1)));
      sWork.push(Number(((rawWork.filter((v) => v > t).length / rawWork.length) * 100).toFixed(1)));
      sHol.push(Number(((rawHol.filter((v) => v > t).length / rawHol.length) * 100).toFixed(1)));
    }
    const markerIdx = Math.min(xs.length - 1, Math.max(0, Math.round((thresh - 1000000) / 40000)));
    c.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => v + "%" },
      legend: { top: 4, textStyle: { color: "rgba(250,240,246,0.96)" } },
      grid: { left: 56, right: 20, top: 44, bottom: 42 },
      xAxis: {
        type: "category",
        name: "門檻 c（萬人次／日）",
        nameLocation: "middle",
        nameGap: 26,
        nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 },
        data: xs,
        axisLabel: { color: "rgba(250,240,246,0.92)", interval: 4 },
      },
      yAxis: {
        type: "value",
        name: "機率（%）",
        nameTextStyle: { color: "rgba(250,240,246,0.83)", fontSize: 11 },
        min: 0,
        max: 100,
        axisLabel: { color: "rgba(250,240,246,0.94)", formatter: "{value}%" },
        splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } },
      },
      series: [
        {
          name: "平日條件機率",
          type: "line",
          smooth: true,
          symbol: "none",
          itemStyle: { color: "#ff8fc0" },
          lineStyle: { width: 2.8, color: "#ff8fc0" },
          data: sWork,
        },
        {
          name: "全年 P(X > c)",
          type: "line",
          smooth: true,
          symbol: "none",
          itemStyle: { color: "#ffc4de" },
          lineStyle: { width: 2.2, color: "#ffc4de" },
          data: sAll,
          markLine: {
            symbol: "none",
            lineStyle: { color: "#ff8fc0", type: "dashed", width: 1.6 },
            label: { formatter: `目前 ${fmtWan(thresh)}`, color: "#f6edf2", fontSize: 11 },
            data: [{ xAxis: markerIdx }],
          },
        },
        {
          name: "假日條件機率",
          type: "line",
          smooth: true,
          symbol: "none",
          itemStyle: { color: "#d3a6e6" },
          lineStyle: { width: 2.2, type: "dotted", color: "#d3a6e6" },
          data: sHol,
        },
      ],
    }, true);

    const pb = stats.probability;
    document.getElementById("probInsight").innerHTML =
      `<strong>分析結果與說明：</strong>若以全年 Q75（<strong>${fmt(pb.q75)} 人次／日</strong>）定義高運量日，隨機選取一天超過此門檻的經驗機率為 <strong>${fmtPct(pb.p_gt_q75_all.probability)}</strong>；但在「已知為平日」條件下，超過此門檻的機率為 <strong>${fmtPct(pb.p_gt_q75_workday.probability)}</strong>，假日則僅 <strong>${fmtPct(pb.p_gt_q75_holiday.probability)}</strong>。這說明實務預測必須納入平假日條件，不能只用單一全年機率估計。`;
  }

  // 4. 二項分佈
  function renderBinomial() {
    document.getElementById("customBinomControls").classList.toggle("hidden", binomScenario !== "custom");
    let n, p, mu, sd, labels, theoData, obsData = null, insight = "";

    if (binomScenario === "station") {
      const b = stats.binomial.station_above_mean;
      n = b.n; p = b.p; mu = b.expected_value; sd = b.std;
      labels = b.pmf.map((x) => String(x.k));
      theoData = b.pmf.map((x) => Number((x.prob * 100).toFixed(2)));
      obsData = b.observed_dist.map((x) => Number((x.prob * 100).toFixed(2)));
      document.getElementById("binomMetricsRow").innerHTML = [
        pillHtml("試驗次數 n（站）", `${n}`),
        pillHtml("單站超均機率 p（無單位）", fmtPct(p)),
        pillHtml("理論期望值 E(X)（站）", mu.toFixed(2)),
        pillHtml("理論標準差 σ（站）", sd.toFixed(2)),
        pillHtml("實測平均 / 標準差（站）", `${b.observed_mean.toFixed(2)} / ${b.observed_std.toFixed(2)}`),
      ].join("");
      insight = `<strong>分析結果與限制反思（過度分散 Overdispersion）：</strong>在「各站彼此獨立」假設下，二項理論標準差僅 <strong>${sd.toFixed(2)} 站</strong>，但實測 365 天的標準差高達 <strong>${b.observed_std.toFixed(2)} 站</strong>！原因在於<strong>同一天的所有捷運站會同時受平日／假日、天候與連假影響（彼此高度正相關）</strong>，因此常出現「幾乎全數低於均值」或「幾乎全數高於均值」的雙尾現象，驗證二項獨立假設在此情境不成立。`;
    } else if (binomScenario === "fortnight") {
      const b = stats.binomial.high_volume_fortnight;
      n = b.n; p = b.p; mu = b.expected_value; sd = b.std;
      labels = b.pmf.map((x) => String(x.k));
      theoData = b.pmf.map((x) => Number((x.prob * 100).toFixed(2)));
      document.getElementById("binomMetricsRow").innerHTML = [
        pillHtml("觀察天數 n（天）", `${n}`),
        pillHtml("高運量機率 p（無單位）", fmtPct(p)),
        pillHtml("理論期望天數 E(X)（天）", mu.toFixed(2)),
        pillHtml("理論標準差 σ（天）", sd.toFixed(2)),
      ].join("");
      insight = `<strong>分析結果與說明：</strong>若將未來 14 天簡化視為獨立試驗（成功＝當日旅次超過全年 Q75 門檻 ${fmt(stats.probability.q75)} 人次／日），期望值為 <strong>${mu.toFixed(2)} 天</strong>。仍需注意真實工作日具有「週一～週五連續出現」的週期相關性，模型結果應視為近似參考。`;
    } else {
      n = Number(document.getElementById("bnSlider").value);
      p = Number(document.getElementById("bpSlider").value);
      document.getElementById("bnLabel").textContent = n;
      document.getElementById("bpLabel").textContent = p.toFixed(2);
      mu = n * p;
      sd = Math.sqrt(n * p * (1 - p));
      labels = []; theoData = [];
      for (let k = 0; k <= n; k++) {
        labels.push(String(k));
        theoData.push(Number((binomPMF(n, k, p) * 100).toFixed(2)));
      }
      document.getElementById("binomMetricsRow").innerHTML = [
        pillHtml("試驗次數 n（次）", n),
        pillHtml("成功機率 p（無單位）", p.toFixed(2)),
        pillHtml("期望值 np（次）", mu.toFixed(2)),
        pillHtml("變異數 np(1−p)", (n * p * (1 - p)).toFixed(2)),
        pillHtml("標準差 √np(1−p)（次）", sd.toFixed(2)),
      ].join("");
      insight = `<strong>互動實驗說明：</strong>將 n 調大且讓 p 接近 0.50，可見離散的二項長條圖越來越對稱並逼近<strong>常態分佈鐘形曲線</strong>，呈現大樣本下常態近似二項的直覺。`;
    }

    const c = ensureChart("chartStatBinom");
    const series = [
      {
        name: "理論二項分佈 B(n, p)",
        type: "bar",
        barMaxWidth: 26,
        itemStyle: { borderRadius: [7, 7, 0, 0], color: gelBar() },
        data: theoData,
      },
    ];
    if (obsData) {
      series.push({
        name: "2025 實測比例",
        type: "line",
        smooth: true,
        symbolSize: 8,
        itemStyle: { color: "#ff8fc0" },
        lineStyle: { width: 2.4, type: "dashed", color: "#ffc4de" },
        data: obsData,
      });
    }
    c.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis", valueFormatter: (v) => v + "%" },
      legend: { top: 4, textStyle: { color: "rgba(250,240,246,0.96)" } },
      grid: { left: 56, right: 20, top: 44, bottom: 42 },
      xAxis: { type: "category", name: "成功次數 k（次／站）", nameLocation: "middle", nameGap: 26, nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, data: labels, axisLabel: { color: "rgba(250,240,246,0.96)" } },
      yAxis: { type: "value", name: "機率（%）", nameTextStyle: { color: "rgba(250,240,246,0.83)", fontSize: 11 }, axisLabel: { color: "rgba(250,240,246,0.94)", formatter: "{value}%" }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
      series,
    }, true);
    document.getElementById("binomInsight").innerHTML = insight;
  }

  // 5. 常態分佈
  function updateZCalc() {
    const nm = stats.normal[normalGroup];
    const x = Number(document.getElementById("zInputVal").value);
    if (Number.isNaN(x)) return;
    const z = (x - nm.mean) / nm.std;
    const cdf = normalCDF(z);
    document.getElementById("zCalcOut").textContent = `Z = ${z.toFixed(2)}（無單位）｜理論 P(≤X) = ${(cdf * 100).toFixed(1)}%`;
  }

  function renderNormal() {
    const nm = stats.normal[normalGroup];
    const er = nm.empirical_rule;
    document.getElementById("empRuleStrip").innerHTML = `
      <div class="emp-pill"><span>μ ± 1σ（理論 68.3%）</span><strong>實測 ${fmtPct(er.within_1sd)}</strong></div>
      <div class="emp-pill"><span>μ ± 2σ（理論 95.5%）</span><strong>實測 ${fmtPct(er.within_2sd)}</strong></div>
      <div class="emp-pill"><span>μ ± 3σ（理論 99.7%）</span><strong>實測 ${fmtPct(er.within_3sd)}</strong></div>
    `;
    updateZCalc();

    const cHist = ensureChart("chartStatNormalHist");
    cHist.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis" },
      legend: { top: 4, textStyle: { color: "rgba(250,240,246,0.96)" } },
      grid: { left: 52, right: 16, top: 42, bottom: 48 },
      xAxis: { type: "category", name: "萬人次／日", nameLocation: "middle", nameGap: 32, nameTextStyle: { color: "rgba(250,240,246,0.78)", fontSize: 11 }, data: nm.histogram.map((b) => (b.center / 10000).toFixed(0)), axisLabel: { color: "rgba(250,240,246,0.92)", interval: 2 } },
      yAxis: { type: "value", name: "天數（天）", nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, axisLabel: { color: "rgba(250,240,246,0.92)" }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
      series: [
        {
          name: "實測天數（天）",
          type: "bar",
          barWidth: "82%",
          itemStyle: { borderRadius: [5, 5, 0, 0], color: gelBar(false, true), borderColor: "rgba(255,214,232,0.7)", borderWidth: 1 },
          data: nm.histogram.map((b) => b.count),
        },
        {
          name: "理論常態期望天數（天）",
          type: "line",
          smooth: true,
          symbol: "none",
          itemStyle: { color: "#ff8fc0" },
          lineStyle: { width: 2.6, color: "#ff8fc0" },
          data: nm.histogram.map((b) => Number(b.normal_expected_count.toFixed(2))),
        },
      ],
    }, true);

    const cQQ = ensureChart("chartStatQQ");
    cQQ.setOption({
      tooltip: {
        ...tooltipBase(),
        formatter: (p) => `理論 Z：${p.data[0].toFixed(2)}（無單位）<br/>實測 Z：${p.data[1].toFixed(2)}（無單位）<br/>對應運量：${fmt(p.data[2])} 人次／日`,
      },
      grid: { left: 52, right: 20, top: 30, bottom: 44 },
      xAxis: { type: "value", name: "理論 Z（無單位）", nameLocation: "middle", nameGap: 26, nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, axisLabel: { color: "rgba(250,240,246,0.93)" }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
      yAxis: { type: "value", name: "實測 Z（無單位）", nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, axisLabel: { color: "rgba(250,240,246,0.93)" }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
      series: [
        { name: "Q-Q 散點", type: "scatter", symbolSize: 7, itemStyle: { color: "#ff8fc0", opacity: 0.9 }, data: nm.qq_points },
        { name: "理想常態線", type: "line", symbol: "none", itemStyle: { color: "#ffc4de" }, lineStyle: { color: "#ffc4de", type: "dashed", width: 2 }, data: [[-2.6, -2.6], [2.6, 2.6]] },
      ],
    }, true);

    const groupName = normalGroup === "all" ? "全年 365 天" : normalGroup === "workday" ? "平日" : "假日";
    document.getElementById("normalInsight").innerHTML =
      `<strong>${groupName}常態性檢視結果：</strong>偏態係數為 <strong>${nm.skewness}</strong>，超額峰度為 <strong>${nm.excess_kurtosis}</strong>（理想常態皆為 0，無單位）。全年混合資料因平日與假日兩群重疊而呈現雙峰與明顯左偏，Q-Q Plot 兩端顯著偏離理想直線；分組檢視「僅平日／僅假日」後，可看出除春節連假與跨年等極端尾值外，單一群體較接近鐘形分佈。`;
  }

  // 6. 抽樣分佈 (CLT)
  function runBrowserResample(n) {
    const trials = 1000;
    const pop = rawAll;
    const N = pop.length;
    const mu = desc.all.mean;
    const sigma = desc.all.std;
    const means = [];
    for (let t = 0; t < trials; t++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += pop[Math.floor(Math.random() * N)];
      means.push(s / n);
    }
    const simMu = means.reduce((a, b) => a + b, 0) / trials;
    const simVar = means.reduce((a, b) => a + (b - simMu) ** 2, 0) / (trials - 1);
    const simSE = Math.sqrt(simVar);
    const vmin = Math.min(...means);
    const vmax = Math.max(...means);
    const bins = 22;
    const step = ((vmax - vmin) || 1) / bins;
    const hist = Array.from({ length: bins }, (_, i) => {
      const lo = vmin + i * step;
      const hi = i === bins - 1 ? vmax + 1 : lo + step;
      const cnt = means.filter((x) => x >= lo && x < hi).length;
      const center = lo + step / 2;
      const z = (center - simMu) / simSE;
      const theoCnt = (Math.exp(-0.5 * z * z) / (Math.sqrt(2 * Math.PI) * simSE)) * trials * step;
      return { center, count: cnt, normal_expected_count: theoCnt };
    });
    return { sample_size: n, trials, population_mean: mu, population_std: sigma, theoretical_se: sigma / Math.sqrt(n), simulated_mean: simMu, simulated_se: simSE, sample_means_histogram: { histogram: hist } };
  }

  function renderSampling() {
    const sim = customSamplingData || stats.sampling.all[`n${samplingN}`];
    document.getElementById("samplingMetricsRow").innerHTML = [
      pillHtml("每次樣本數 n（天）", `${sim.sample_size}`),
      pillHtml("母體平均 μ（人次／日）", fmt(sim.population_mean)),
      pillHtml("模擬 X̄ 之均值（人次／日）", fmt(sim.simulated_mean)),
      pillHtml("理論標準誤 σ/√n（人次／日）", fmt(sim.theoretical_se)),
      pillHtml("模擬標準誤 SE（人次／日）", fmt(sim.simulated_se)),
    ].join("");

    const hist = sim.sample_means_histogram.histogram;
    const c = ensureChart("chartStatSampling");
    c.setOption({
      tooltip: { ...tooltipBase(), trigger: "axis" },
      legend: { top: 4, textStyle: { color: "rgba(250,240,246,0.96)" } },
      grid: { left: 56, right: 20, top: 44, bottom: 48 },
      xAxis: { type: "category", name: "樣本平均數 X̄（萬人次／日）", nameLocation: "middle", nameGap: 32, nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, data: hist.map((b) => (b.center / 10000).toFixed(0)), axisLabel: { color: "rgba(250,240,246,0.93)", interval: 2 } },
      yAxis: { type: "value", name: "出現次數（次）", nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, axisLabel: { color: "rgba(250,240,246,0.93)" }, splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } } },
      series: [
        { name: "樣本平均數 X̄ 分佈（次）", type: "bar", barWidth: "82%", itemStyle: { borderRadius: [5, 5, 0, 0], color: gelBar(false, true), borderColor: "rgba(255,214,232,0.7)", borderWidth: 1 }, data: hist.map((b) => b.count) },
        { name: "常態理論曲線（次）", type: "line", smooth: true, symbol: "none", itemStyle: { color: "#ff8fc0" }, lineStyle: { width: 2.6, color: "#ff8fc0" }, data: hist.map((b) => Number(b.normal_expected_count.toFixed(2))) },
      ],
    }, true);

    document.getElementById("samplingInsight").innerHTML =
      `<strong>中央極限定理（CLT）驗證結果：</strong>即使原始 365 天運量明顯非屬常態，當樣本數拉升至 <strong>n = ${sim.sample_size} 天</strong>並重複抽樣 1,000 次後，樣本平均數 X̄ 之分佈已高度貼合鐘形常態，且模擬標準誤 <strong>${fmt(sim.simulated_se)} 人次／日</strong> 與理論公式 σ/√n = <strong>${fmt(sim.theoretical_se)} 人次／日</strong> 極為接近。此結果展示中央極限定理的抽樣平均數概念。<strong>模擬限制：</strong>程式採有放回抽樣，並未保留日期順序；實際捷運日運量具有星期循環、季節性與相鄰日期相關，因此這是課堂概念示範，不是完整時間序列抽樣模型。`;
  }

  // 7. 信賴區間 (僅用 z 分佈)
  function renderCI() {
    const grp = stats.confidence_interval.demo[ciGroup];
    const ci = grp[ciLevel];
    const cov = stats.confidence_interval.coverage_40_trials;
    const coversPop = ci.lower <= grp.population_mean && grp.population_mean <= ci.upper;

    document.getElementById("ciMetricsRow").innerHTML = [
      pillHtml("樣本數／信心水準", `n=${ci.n} 天 · ${ciLevel}%`),
      pillHtml("z_(α/2)（無單位）", ci.z_critical.toFixed(3)),
      pillHtml("樣本平均 x̄（人次／日）", fmt(ci.sample_mean)),
      pillHtml("誤差範圍 E（人次／日）", `± ${fmt(ci.margin_of_error)}`),
      pillHtml(`${ciLevel}% z 信賴區間（萬人次／日）`, `${(ci.lower / 10000).toFixed(1)} ～ ${(ci.upper / 10000).toFixed(1)}`),
      pillHtml("包含真實母體 μ？", coversPop ? "是（包含）" : "否（未包含）"),
    ].join("");

    const c = ensureChart("chartStatCI");
    const runs = cov.runs;
    c.setOption({
      title: {
        text: `40 次隨機抽樣（每次 n=30 天）之 95% z 信賴區間覆蓋率：${cov.hits} / ${cov.total} 次命中（${fmtPct(cov.rate)}）`,
        left: "center",
        top: 2,
        textStyle: { color: "rgba(250,240,246,0.96)", fontSize: 12.5, fontWeight: 600 },
      },
      tooltip: {
        ...tooltipBase(),
        formatter: (p) => {
          const r = runs[p.dataIndex];
          return `第 ${r.trial} 次抽樣<br/>x̄ = ${fmt(r.mean)} 人次／日<br/>95% CI：[${fmt(r.lower)}, ${fmt(r.upper)}] 人次／日<br/>${r.covers ? "✔ 包含真實母體 μ" : "✘ 未包含真實母體 μ"}`;
        },
      },
      grid: { left: 60, right: 20, top: 46, bottom: 40 },
      xAxis: { type: "category", name: "抽樣編號（次）", nameLocation: "middle", nameGap: 24, nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 }, data: runs.map((r) => r.trial), axisLabel: { color: "rgba(250,240,246,0.92)", interval: 4 } },
      yAxis: {
        type: "value",
        name: "萬人次／日",
        nameTextStyle: { color: "rgba(250,240,246,0.80)", fontSize: 11 },
        scale: true,
        axisLabel: { color: "rgba(250,240,246,0.94)", formatter: (v) => (v / 10000).toFixed(0) },
        splitLine: { lineStyle: { color: "rgba(255,182,214,0.11)" } },
      },
      series: [
        {
          type: "custom",
          renderItem: (params, api) => {
            const idx = api.value(0);
            const lo = api.coord([idx, api.value(1)]);
            const hi = api.coord([idx, api.value(2)]);
            const ok = api.value(3) === 1;
            return {
              type: "line",
              shape: { x1: lo[0], y1: lo[1], x2: hi[0], y2: hi[1] },
              style: { stroke: ok ? "rgba(250,240,246,0.96)" : "#c08ad8", lineWidth: ok ? 3 : 3, lineDash: ok ? [] : [4, 3], lineCap: "round" },
            };
          },
          data: runs.map((r, idx) => [idx, r.lower, r.upper, r.covers ? 1 : 0]),
        },
        {
          name: "樣本平均 x̄",
          type: "scatter",
          symbolSize: (val, p) => (runs[p.dataIndex].covers ? 6 : 8),
          data: runs.map((r) => ({ value: r.mean, itemStyle: { color: r.covers ? "#ff8fc0" : "#070507", borderColor: "#ff8fc0", borderWidth: 1.5 } })),
          markLine: {
            symbol: "none",
            lineStyle: { color: "#ffe3ef", width: 1.8, type: "dashed" },
            label: { formatter: `真實母體 μ ${fmtWan(cov.population_mean)}`, color: "#f6edf2", position: "insideEndTop" },
            data: [{ yAxis: cov.population_mean }],
          },
        },
      ],
    }, true);

    document.getElementById("ciInsight").innerHTML =
      `<strong>分析結果與關鍵觀念（僅用 z 分佈）：</strong>信賴區間公式為 <strong>x̄ ± z_(α/2) · (s / √n)</strong>；在樣本數 n = ${ci.n} ≥ 30 時依 CLT 以樣本標準差 s 近似 σ。「95% 信賴」代表長期重複抽樣 100 次建立的區間中，約有 95 條會包含真實母體平均 μ（圖中實線為命中、<strong>空心點＋虛線</strong>為未命中；本輪 40 次模擬命中 <strong>${cov.hits}/40 = ${fmtPct(cov.rate)}</strong>）。<strong>限制：</strong>此處以隨機抽樣示範；實際每日旅運量具有星期週期、季節性與時間相關，故 z 區間是課堂模型下的近似，不應解讀為已處理時間序列相依性的嚴格推論。`;
  }

  function renderActive() {
    if (activeTab === "mean") renderMean();
    else if (activeTab === "std") renderStd();
    else if (activeTab === "prob") renderProb();
    else if (activeTab === "binomial") renderBinomial();
    else if (activeTab === "normal") renderNormal();
    else if (activeTab === "sampling") renderSampling();
    else if (activeTab === "ci") renderCI();
    setTimeout(() => Object.values(charts).forEach((ch) => ch && ch.resize()), 30);
  }

  document.querySelectorAll("[data-stat-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.statTab;
      document.querySelectorAll("[data-stat-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      document.querySelectorAll(".stat-pane").forEach((p) => p.classList.toggle("active", p.dataset.pane === activeTab));
      renderActive();
    });
  });

  document.getElementById("probSlider").addEventListener("input", renderProb);
  document.querySelectorAll("#binomScenarioToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      binomScenario = btn.dataset.sc;
      document.querySelectorAll("#binomScenarioToggle .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderBinomial();
    });
  });
  document.getElementById("bnSlider").addEventListener("input", renderBinomial);
  document.getElementById("bpSlider").addEventListener("input", renderBinomial);

  document.querySelectorAll("#normalGroupToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      normalGroup = btn.dataset.group;
      document.querySelectorAll("#normalGroupToggle .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderNormal();
    });
  });
  document.getElementById("zInputVal").addEventListener("input", updateZCalc);

  document.querySelectorAll("#samplingNToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      samplingN = Number(btn.dataset.n);
      customSamplingData = null;
      document.querySelectorAll("#samplingNToggle .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderSampling();
    });
  });
  document.getElementById("btnResample").addEventListener("click", () => {
    customSamplingData = runBrowserResample(samplingN);
    renderSampling();
  });

  document.querySelectorAll("#ciGroupToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      ciGroup = btn.dataset.group;
      document.querySelectorAll("#ciGroupToggle .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderCI();
    });
  });
  document.querySelectorAll("#ciLevelToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      ciLevel = btn.dataset.lvl;
      document.querySelectorAll("#ciLevelToggle .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderCI();
    });
  });

  renderMean();
}
