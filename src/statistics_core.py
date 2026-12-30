"""七大統計方法核心運算模組（純 Python 標準函式庫，全部依據課堂 z 分佈體系設計）。

包含：
1. 平均數（Mean）與中位數（Median）
2. 標準差（Standard Deviation）、變異數與變異係數（CV）
3. 經驗機率（Empirical Probability）與條件機率
4. 二項分佈（Binomial Distribution: X ~ B(n, p)）
5. 常態分佈（Normal Distribution: Z 分數、常態 PDF/CDF、經驗法則與 Q-Q Plot 分位點）
6. 抽樣分佈（Sampling Distribution: 重複抽樣、中央極限定理 CLT、標準誤 SE）
7. 信賴區間（Confidence Interval: 僅使用 z 分佈區間估計）
"""

from __future__ import annotations

import math
import random
from statistics import NormalDist

STD_NORMAL = NormalDist(0.0, 1.0)

Z_CRITICAL_MAP = {
    0.90: 1.6448536269514722,
    0.95: 1.959963984540054,
    0.99: 2.5758293035489004,
}


def mean(values: list[float]) -> float:
    if not values:
        raise ValueError("values 不可為空")
    return sum(values) / len(values)


def variance(values: list[float], ddof: int = 1) -> float:
    """變異數。ddof=0 為母體變異數（如 2025 全年 365 天完整母體）；ddof=1 為樣本變異數。"""
    n = len(values)
    if n <= ddof:
        raise ValueError("資料筆數不足以計算變異數")
    mu = mean(values)
    return sum((x - mu) ** 2 for x in values) / (n - ddof)


def std(values: list[float], ddof: int = 1) -> float:
    return math.sqrt(variance(values, ddof=ddof))


def quantile(sorted_vals: list[float], q: float) -> float:
    """線性內插分位數（輸入需已排序）。"""
    if not sorted_vals:
        raise ValueError("sorted_vals 不可為空")
    if len(sorted_vals) == 1:
        return float(sorted_vals[0])
    pos = (len(sorted_vals) - 1) * q
    lo = int(math.floor(pos))
    hi = min(lo + 1, len(sorted_vals) - 1)
    frac = pos - lo
    return float(sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac)


def skewness(values: list[float]) -> float:
    """母體偏態係數 g1。"""
    n = len(values)
    if n < 3:
        return 0.0
    mu = mean(values)
    s = std(values, ddof=0)
    if s == 0:
        return 0.0
    return sum(((x - mu) / s) ** 3 for x in values) / n


def excess_kurtosis(values: list[float]) -> float:
    """超額峰度（常態分佈為 0）。"""
    n = len(values)
    if n < 4:
        return 0.0
    mu = mean(values)
    s = std(values, ddof=0)
    if s == 0:
        return 0.0
    return sum(((x - mu) / s) ** 4 for x in values) / n - 3.0


def descriptive_summary(values: list[float], ddof: int = 0) -> dict:
    """1 & 2：描述統計（平均數、中位數、標準差、四分位數、CV、偏態、峰度）。"""
    s_vals = sorted(values)
    mu = mean(s_vals)
    sd = std(s_vals, ddof=ddof)
    var = sd * sd
    q1 = quantile(s_vals, 0.25)
    med = quantile(s_vals, 0.50)
    q3 = quantile(s_vals, 0.75)
    return {
        "n": len(s_vals),
        "ddof": ddof,
        "mean": round(mu, 2),
        "median": round(med, 2),
        "std": round(sd, 2),
        "variance": round(var, 2),
        "cv_pct": round((sd / mu) * 100.0, 2) if mu else 0.0,
        "min": round(float(s_vals[0]), 2),
        "q1": round(q1, 2),
        "q3": round(q3, 2),
        "iqr": round(q3 - q1, 2),
        "max": round(float(s_vals[-1]), 2),
        "skewness": round(skewness(s_vals), 3),
        "excess_kurtosis": round(excess_kurtosis(s_vals), 3),
    }


def empirical_probability(values: list[float], threshold: float, op: str = "gt") -> dict:
    """3：經驗機率 P(X > threshold) 或 P(X >= / < / <= threshold)。"""
    n = len(values)
    if op == "gt":
        hit = sum(1 for x in values if x > threshold)
    elif op == "ge":
        hit = sum(1 for x in values if x >= threshold)
    elif op == "lt":
        hit = sum(1 for x in values if x < threshold)
    elif op == "le":
        hit = sum(1 for x in values if x <= threshold)
    else:
        raise ValueError(f"不支援的運算子: {op}")
    return {
        "threshold": round(threshold, 2),
        "count": hit,
        "total": n,
        "probability": round(hit / n, 6) if n else 0.0,
    }


def binomial_pmf(n: int, k: int, p: float) -> float:
    """4：二項分佈機率質量函數 P(X = k) = C(n, k) p^k (1-p)^(n-k)。"""
    if k < 0 or k > n:
        return 0.0
    if p <= 0.0:
        return 1.0 if k == 0 else 0.0
    if p >= 1.0:
        return 1.0 if k == n else 0.0
    return math.comb(n, k) * (p ** k) * ((1.0 - p) ** (n - k))


def binomial_analysis(
    n: int,
    p: float,
    observed_counts: list[int] | None = None,
) -> dict:
    """二項分佈完整輸出（期望值、標準差、PMF 序列與選擇性實測對照）。"""
    mu = n * p
    var = n * p * (1.0 - p)
    sd = math.sqrt(var)
    pmf = [
        {"k": k, "prob": round(binomial_pmf(n, k, p), 6)}
        for k in range(n + 1)
    ]
    out = {
        "n": n,
        "p": round(p, 6),
        "expected_value": round(mu, 4),
        "variance": round(var, 4),
        "std": round(sd, 4),
        "pmf": pmf,
    }
    if observed_counts:
        total_obs = len(observed_counts)
        freq = {}
        for c in observed_counts:
            freq[c] = freq.get(c, 0) + 1
        out["observed_total"] = total_obs
        out["observed_mean"] = round(mean([float(x) for x in observed_counts]), 4)
        out["observed_std"] = round(std([float(x) for x in observed_counts], ddof=0), 4)
        out["observed_dist"] = [
            {"k": k, "prob": round(freq.get(k, 0) / total_obs, 6), "days": freq.get(k, 0)}
            for k in range(n + 1)
        ]
    return out


def normal_distribution_analysis(values: list[float], bins: int = 20) -> dict:
    """5：常態分佈檢視（直方圖密度、理論常態曲線、經驗法則 68-95-99.7% 對照、Q-Q Plot）。"""
    mu = mean(values)
    sd = std(values, ddof=0)
    n = len(values)
    vmin, vmax = min(values), max(values)
    span = vmax - vmin if vmax > vmin else 1.0
    width = span / bins

    hist = []
    for i in range(bins):
        lo = vmin + i * width
        hi = lo + width if i < bins - 1 else vmax + 1e-9
        cnt = sum(1 for x in values if lo <= x < hi)
        center = (lo + (vmin + (i + 1) * width)) / 2.0
        z_c = (center - mu) / sd if sd > 0 else 0.0
        theo_pdf = STD_NORMAL.pdf(z_c) / sd if sd > 0 else 0.0
        hist.append({
            "lo": round(lo, 1),
            "hi": round(vmin + (i + 1) * width, 1),
            "center": round(center, 1),
            "count": cnt,
            "density": round(cnt / (n * width), 10),
            "normal_density": round(theo_pdf, 10),
            "normal_expected_count": round(theo_pdf * n * width, 3),
        })

    # 經驗法則 68% / 95% / 99.7% 對照
    within_1 = sum(1 for x in values if abs(x - mu) <= sd) / n
    within_2 = sum(1 for x in values if abs(x - mu) <= 2 * sd) / n
    within_3 = sum(1 for x in values if abs(x - mu) <= 3 * sd) / n

    # Q-Q Plot（取 60 個等距分位點，避免前端點過密且完整呈現尾部偏移）
    s_vals = sorted(values)
    qq_count = min(60, n)
    qq_points = []
    for i in range(qq_count):
        prob = (i + 0.5) / qq_count
        z_theo = STD_NORMAL.inv_cdf(prob)
        val_obs = quantile(s_vals, prob)
        z_obs = (val_obs - mu) / sd if sd > 0 else 0.0
        qq_points.append([round(z_theo, 4), round(z_obs, 4), round(val_obs, 1)])

    # 平滑常態理論曲線取樣點
    curve_x_min = mu - 3.6 * sd
    curve_x_max = mu + 3.6 * sd
    curve = []
    for i in range(81):
        xv = curve_x_min + (curve_x_max - curve_x_min) * (i / 80.0)
        z = (xv - mu) / sd if sd > 0 else 0.0
        curve.append([round(xv, 1), round(STD_NORMAL.pdf(z) / sd, 10)])

    return {
        "n": n,
        "mean": round(mu, 2),
        "std": round(sd, 2),
        "skewness": round(skewness(values), 3),
        "excess_kurtosis": round(excess_kurtosis(values), 3),
        "empirical_rule": {
            "within_1sd": round(within_1, 4),
            "within_2sd": round(within_2, 4),
            "within_3sd": round(within_3, 4),
            "normal_1sd": 0.6827,
            "normal_2sd": 0.9545,
            "normal_3sd": 0.9973,
        },
        "histogram": hist,
        "normal_curve": curve,
        "qq_points": qq_points,
    }


def sampling_distribution_simulation(
    population: list[float],
    sample_size: int = 30,
    trials: int = 1000,
    seed: int = 2025,
) -> dict:
    """6：抽樣分佈模擬（重複隨機抽取 sample_size 筆，觀察樣本平均數分布與標準誤 SE）。"""
    rng = random.Random(seed)
    mu = mean(population)
    sigma = std(population, ddof=0)
    theoretical_se = sigma / math.sqrt(sample_size)

    sample_means = [
        sum(rng.choices(population, k=sample_size)) / sample_size
        for _ in range(trials)
    ]
    sim_mu = mean(sample_means)
    sim_se = std(sample_means, ddof=1)

    return {
        "sample_size": sample_size,
        "trials": trials,
        "seed": seed,
        "population_mean": round(mu, 2),
        "population_std": round(sigma, 2),
        "theoretical_se": round(theoretical_se, 2),
        "simulated_mean": round(sim_mu, 2),
        "simulated_se": round(sim_se, 2),
        "sample_means_histogram": normal_distribution_analysis(sample_means, bins=22),
    }


def z_confidence_interval(
    values: list[float],
    confidence: float = 0.95,
    population_sigma: float | None = None,
) -> dict:
    """7：z 分佈信賴區間 x̄ ± z_(α/2) * (s / √n)。

    註：本課程僅學過 z 分佈；當 n ≥ 30 時依中央極限定理（CLT）以樣本標準差 s 近似母體 σ
    進行大樣本 z 區間估計。若傳入已知母體 σ 則直接使用該值。
    """
    n = len(values)
    if n < 2:
        raise ValueError("信賴區間至少需要 2 筆觀測值")
    x_bar = mean(values)
    if population_sigma is not None:
        sigma_used = population_sigma
        sigma_source = "已知母體標準差 σ"
    else:
        if n < 30:
            raise ValueError("未提供母體標準差 σ 時，本專案僅在 n ≥ 30 的大樣本條件下使用 z 區間；小樣本不應直接套用此近似。")
        sigma_used = std(values, ddof=1)
        sigma_source = "樣本標準差 s（大樣本 n ≥ 30 近似 σ）"

    if not 0 < confidence < 1:
        raise ValueError("confidence 必須介於 0 與 1 之間")
    if sigma_used < 0:
        raise ValueError("標準差不可為負數")
    z_crit = Z_CRITICAL_MAP.get(confidence)
    if z_crit is None:
        z_crit = STD_NORMAL.inv_cdf(0.5 + confidence / 2.0)

    se = sigma_used / math.sqrt(n)
    margin = z_crit * se
    return {
        "n": n,
        "confidence": confidence,
        "z_critical": round(z_crit, 4),
        "sample_mean": round(x_bar, 2),
        "sigma_used": round(sigma_used, 2),
        "sigma_source": sigma_source,
        "standard_error": round(se, 2),
        "margin_of_error": round(margin, 2),
        "lower": round(x_bar - margin, 2),
        "upper": round(x_bar + margin, 2),
    }
