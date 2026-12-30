"""將彙整 CSV、六大路線統計與七大統計方法運算結果匯出為輕量 JSON（僅含正常營運時段 06–23, 00）。"""

from __future__ import annotations

import csv
import json
import random
import shutil
from collections import defaultdict

from .config import (
    METADATA_DIR,
    METRO_LINES,
    OPERATING_HOURS_ORDER,
    PROCESSED_DIR,
    SHARED_TRANSFER_STATIONS,
    SPLIT_INTERCHANGE_PAIRS,
    TRANSFER_STATION_MAP,
    WEB_DATA_DIR,
    WEEKDAY_NAMES_ZH,
)
from .statistics_core import (
    binomial_analysis,
    descriptive_summary,
    empirical_probability,
    normal_distribution_analysis,
    quantile,
    sampling_distribution_simulation,
    z_confidence_interval,
)


def _read_csv(path) -> list[dict]:
    with path.open("r", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def export_all() -> None:
    WEB_DATA_DIR.mkdir(parents=True, exist_ok=True)
    cross_year_csv = PROCESSED_DIR / "cross_year_special_service.csv"
    if cross_year_csv.exists():
        shutil.copyfile(cross_year_csv, WEB_DATA_DIR / "cross_year_special_service.csv")

    validation = json.loads((METADATA_DIR / "validation_report.json").read_text(encoding="utf-8"))
    daily_rows = _read_csv(PROCESSED_DIR / "daily_system.csv")
    daily_hourly_rows = _read_csv(PROCESSED_DIR / "daily_hourly_system.csv")
    station_daily_rows = _read_csv(PROCESSED_DIR / "station_daily.csv")
    station_monthly_rows = _read_csv(PROCESSED_DIR / "station_monthly.csv")
    hourly_wd_rows = _read_csv(PROCESSED_DIR / "hourly_weekday.csv")
    station_hourly_rows = _read_csv(PROCESSED_DIR / "station_hourly.csv")
    top_od_rows = _read_csv(PROCESSED_DIR / "top_od.csv")

    # 驗證 6 條路線站名與資料集 122 筆車站紀錄完全吻合
    mapped_all = {s for ln in METRO_LINES for s in ln["stations"]}
    actual_all = set(validation["stations"])
    if mapped_all != actual_all:
        missing = actual_all - mapped_all
        extra = mapped_all - actual_all
        raise ValueError(f"路線對應表不一致！遺漏: {missing}, 多出: {extra}")

    hour_idx_map = {h: idx for idx, h in enumerate(OPERATING_HOURS_ORDER)}
    n_hours = len(OPERATING_HOURS_ORDER)  # 19 (06..23, 00)

    # 1. 系統每日資料
    daily_system = []
    all_totals = []
    workday_totals = []
    holiday_totals = []
    monthly_agg = defaultdict(lambda: {"days": 0, "workdays": 0, "holidays": 0, "total": 0, "workday_total": 0, "holiday_total": 0})
    weekday_counts = defaultdict(int)
    weekday_hour_sum = defaultdict(int)

    for r in daily_rows:
        d_s = r["date"]
        wd = int(r["weekday"])
        is_hol = int(r["is_holiday"]) == 1
        tot = int(r["total_trips"])
        peak = int(r["peak_trips"])
        offp = int(r["offpeak_trips"])
        same_st = int(r["same_station_trips"])
        m_s = d_s[:7]

        daily_system.append({
            "d": d_s,
            "w": wd,
            "h": 1 if is_hol else 0,
            "l": r["day_type_label"],
            "t": tot,
            "p": peak,
            "o": offp,
            "s": same_st,
        })
        all_totals.append(float(tot))
        if is_hol:
            holiday_totals.append(float(tot))
            monthly_agg[m_s]["holidays"] += 1
            monthly_agg[m_s]["holiday_total"] += tot
        else:
            workday_totals.append(float(tot))
            monthly_agg[m_s]["workdays"] += 1
            monthly_agg[m_s]["workday_total"] += tot
        monthly_agg[m_s]["days"] += 1
        monthly_agg[m_s]["total"] += tot
        weekday_counts[wd] += 1

    # 每日 × 19 例行營運小時陣列（順序 06→23→00），另存該日加開時段明細 extended_hourly
    daily_hourly_map: dict[str, list[int]] = defaultdict(lambda: [0] * n_hours)
    daily_extended_map: dict[str, dict[str, int]] = defaultdict(dict)
    for r in daily_hourly_rows:
        hr = int(r["hour"])
        val = int(r["trips"])
        if hr in hour_idx_map:
            daily_hourly_map[r["date"]][hour_idx_map[hr]] = val
        elif val > 0:
            daily_extended_map[r["date"]][str(hr)] = val

    for r in hourly_wd_rows:
        wd = int(r["weekday"])
        hr = int(r["hour"])
        if hr in hour_idx_map:
            weekday_hour_sum[(wd, hr)] += int(r["trips"])

    # [weekday, hour_order_idx, avg_trips]
    hourly_weekday_avg = []
    for wd in range(7):
        cnt = weekday_counts[wd] or 1
        for hi, hr in enumerate(OPERATING_HOURS_ORDER):
            hourly_weekday_avg.append([wd, hi, round(weekday_hour_sum[(wd, hr)] / cnt)])

    workday_hr_sum = defaultdict(int)
    holiday_hr_sum = defaultdict(int)
    for r in hourly_wd_rows:
        if int(r["is_holiday"]) == 1:
            holiday_hr_sum[int(r["hour"])] += int(r["trips"])
        else:
            workday_hr_sum[int(r["hour"])] += int(r["trips"])

    workday_count = len(workday_totals)
    holiday_count = len(holiday_totals)
    hourly_compare = [
        {
            "hour": h,
            "workday_avg": round(workday_hr_sum[h] / workday_count),
            "holiday_avg": round(holiday_hr_sum[h] / holiday_count),
        }
        for h in OPERATING_HOURS_ORDER
    ]

    monthly_summary = []
    for m_s in sorted(monthly_agg.keys()):
        mg = monthly_agg[m_s]
        monthly_summary.append({
            "month": m_s,
            "days": mg["days"],
            "total": mg["total"],
            "avg_daily": round(mg["total"] / mg["days"]),
            "avg_workday": round(mg["workday_total"] / mg["workdays"]) if mg["workdays"] else 0,
            "avg_holiday": round(mg["holiday_total"] / mg["holidays"]) if mg["holidays"] else 0,
        })

    # 2. 車站層級資料（19 營運小時）
    station_tot_in = defaultdict(int)
    station_tot_out = defaultdict(int)
    dates_ordered = [r["date"] for r in daily_rows]
    date_idx_map = {d: i for i, d in enumerate(dates_ordered)}
    stations = validation["stations"]
    st_daily_in_arr = {s: [0] * 365 for s in stations}
    st_daily_out_arr = {s: [0] * 365 for s in stations}

    for r in station_daily_rows:
        s = r["station"]
        di = date_idx_map[r["date"]]
        ein = int(r["entries"])
        eout = int(r["exits"])
        st_daily_in_arr[s][di] = ein
        st_daily_out_arr[s][di] = eout
        station_tot_in[s] += ein
        station_tot_out[s] += eout

    station_monthly_map: dict[str, dict] = {s: {"in": [0] * 12, "out": [0] * 12} for s in stations}
    for r in station_monthly_rows:
        s = r["station"]
        mi = int(r["month"][5:7]) - 1
        station_monthly_map[s]["in"][mi] = int(r["entries"])
        station_monthly_out = int(r["exits"])
        station_monthly_map[s]["out"][mi] = station_monthly_out

    station_hourly_map: dict[str, dict] = {
        s: {"w_in": [0] * n_hours, "w_out": [0] * n_hours, "h_in": [0] * n_hours, "h_out": [0] * n_hours}
        for s in stations
    }
    for r in station_hourly_rows:
        s = r["station"]
        hr = int(r["hour"])
        if hr not in hour_idx_map:
            continue
        hi = hour_idx_map[hr]
        if int(r["is_holiday"]) == 1:
            station_hourly_map[s]["h_in"][hi] = round(int(r["entries"]) / holiday_count)
            station_hourly_map[s]["h_out"][hi] = round(int(r["exits"]) / holiday_count)
        else:
            station_hourly_map[s]["w_in"][hi] = round(int(r["entries"]) / workday_count)
            station_hourly_map[s]["w_out"][hi] = round(int(r["exits"]) / workday_count)

    station_ranking = []
    for s in stations:
        tot_in = station_tot_in[s]
        tot_out = station_tot_out[s]
        station_ranking.append({
            "station": s,
            "lines": TRANSFER_STATION_MAP[s],
            "is_transfer": s in SHARED_TRANSFER_STATIONS,
            "total_in": tot_in,
            "total_out": tot_out,
            "total_both": tot_in + tot_out,
            "avg_daily_in": round(tot_in / 365),
            "avg_daily_out": round(tot_out / 365),
            "avg_daily_both": round((tot_in + tot_out) / 365),
            "in_std": round(descriptive_summary([float(x) for x in st_daily_in_arr[s]], ddof=0)["std"]),
            "out_std": round(descriptive_summary([float(x) for x in st_daily_out_arr[s]], ddof=0)["std"]),
        })
    station_ranking.sort(key=lambda x: x["total_both"], reverse=True)

    # 3. 六大路線統計分析（含全部站點歸屬統計 ＋ 非轉乘純單線站對照！）
    lines_summary = []
    peak_indices = [hour_idx_map[h] for h in (7, 8, 9, 17, 18, 19) if h in hour_idx_map]

    for ln in METRO_LINES:
        sts = ln["stations"]
        non_transfer_sts = [s for s in sts if s not in SHARED_TRANSFER_STATIONS]

        tot_in = sum(station_tot_in[s] for s in sts)
        tot_out = sum(station_tot_out[s] for s in sts)
        tot_both = tot_in + tot_out

        # 純非轉乘單線站統計（排除共構轉乘站重複計算的影響）
        pure_tot_both = sum(station_tot_in[s] + station_tot_out[s] for s in non_transfer_sts)
        pure_avg_per_st_day = round(pure_tot_both / (len(non_transfer_sts) * 365)) if non_transfer_sts else 0

        # 路線每日進出總量
        daily_both = [
            sum(st_daily_in_arr[s][di] + st_daily_out_arr[s][di] for s in sts)
            for di in range(365)
        ]
        daily_work = [daily_both[i] for i, r in enumerate(daily_system) if r["h"] == 0]
        daily_hol = [daily_both[i] for i, r in enumerate(daily_system) if r["h"] == 1]

        d_desc = descriptive_summary([float(x) for x in daily_both], ddof=0)
        w_mean = sum(daily_work) / len(daily_work)
        h_mean = sum(daily_hol) / len(daily_hol)

        # 月總量
        monthly_both = [
            sum(station_monthly_map[s]["in"][mi] + station_monthly_map[s]["out"][mi] for s in sts)
            for mi in range(12)
        ]

        # 平日 / 假日 19 小時均值（進＋出合計）
        w_hourly = [
            sum(station_hourly_map[s]["w_in"][hi] + station_hourly_map[s]["w_out"][hi] for s in sts)
            for hi in range(n_hours)
        ]
        h_hourly = [
            sum(station_hourly_map[s]["h_in"][hi] + station_hourly_map[s]["h_out"][hi] for s in sts)
            for hi in range(n_hours)
        ]
        w_peak_share = sum(w_hourly[i] for i in peak_indices) / sum(w_hourly) if sum(w_hourly) else 0.0
        h_peak_share = sum(h_hourly[i] for i in peak_indices) / sum(h_hourly) if sum(h_hourly) else 0.0

        # 該路線最繁忙前 3 站
        st_sorted = sorted(
            [
                {
                    "station": s,
                    "total_both": station_tot_in[s] + station_tot_out[s],
                    "is_transfer": s in SHARED_TRANSFER_STATIONS,
                }
                for s in sts
            ],
            key=lambda x: x["total_both"],
            reverse=True,
        )

        lines_summary.append({
            "code": ln["code"],
            "name": ln["name"],
            "desc": ln["desc"],
            "station_count": len(sts),
            "transfer_count": len(sts) - len(non_transfer_sts),
            "non_transfer_count": len(non_transfer_sts),
            "stations": sts,
            "total_in": tot_in,
            "total_out": tot_out,
            "total_both": tot_both,
            "avg_daily_both": round(d_desc["mean"]),
            "avg_daily_per_station": round(tot_both / (len(sts) * 365)),
            "pure_avg_daily_per_station": pure_avg_per_st_day,
            "std_daily_both": round(d_desc["std"]),
            "cv_pct": d_desc["cv_pct"],
            "avg_workday_both": round(w_mean),
            "avg_holiday_both": round(h_mean),
            "workday_gap_pct": round(((w_mean - h_mean) / h_mean) * 100.0, 1) if h_mean else 0.0,
            "peak_share_workday": round(w_peak_share, 4),
            "peak_share_holiday": round(h_peak_share, 4),
            "monthly_both": monthly_both,
            "workday_hourly": w_hourly,
            "holiday_hourly": h_hourly,
            "top_stations": st_sorted[:3],
        })

    # 4. Top OD
    top_od = [
        {
            "rank": int(r["rank"]),
            "origin": r["origin"],
            "destination": r["destination"],
            "total": int(r["total_trips"]),
            "workday": int(r["workday_trips"]),
            "holiday": int(r["holiday_trips"]),
        }
        for r in top_od_rows[:50]
    ]

    # 5. 七大統計方法（基於排除非營運時段後的乾淨 2025 資料）
    sorted_all = sorted(all_totals)
    q75_all = quantile(sorted_all, 0.75)
    q90_all = quantile(sorted_all, 0.90)
    q25_all = quantile(sorted_all, 0.25)

    st_mean_in = {s: station_tot_in[s] / 365.0 for s in stations}
    total_station_day_above = sum(
        1 for di in range(365) for s in stations if st_daily_in_arr[s][di] > st_mean_in[s]
    )
    p_station_above = total_station_day_above / (365 * len(stations))

    rng_b = random.Random(2025)
    n_trial = 10
    obs_k_days = [
        sum(1 for s in rng_b.sample(stations, n_trial) if st_daily_in_arr[s][di] > st_mean_in[s])
        for di in range(365)
    ]
    binomial_station = binomial_analysis(n=n_trial, p=p_station_above, observed_counts=obs_k_days)
    binomial_station["context"] = "每日隨機抽取 10 個車站，觀察「當日進站人次高於該站全年平均」的車站數 X"

    p_high_day = empirical_probability(all_totals, q75_all, "gt")["probability"]
    binomial_high_day = binomial_analysis(n=14, p=p_high_day)
    binomial_high_day["context"] = "未來兩週（14 天）若視為獨立試驗，出現高運量日（> 全年 Q75）的天數 X"

    sampling_all = {
        "n5": sampling_distribution_simulation(all_totals, sample_size=5, trials=1000, seed=2025),
        "n15": sampling_distribution_simulation(all_totals, sample_size=15, trials=1000, seed=2025),
        "n30": sampling_distribution_simulation(all_totals, sample_size=30, trials=1000, seed=2025),
        "n60": sampling_distribution_simulation(all_totals, sample_size=60, trials=1000, seed=2025),
    }

    rng_ci = random.Random(202501)
    sample_50_all = rng_ci.sample(all_totals, 50)
    sample_50_work = rng_ci.sample(workday_totals, 50)
    sample_40_hol = rng_ci.sample(holiday_totals, 40)

    ci_demo = {
        "all_sample50": {
            "90": z_confidence_interval(sample_50_all, 0.90),
            "95": z_confidence_interval(sample_50_all, 0.95),
            "99": z_confidence_interval(sample_50_all, 0.99),
            "population_mean": round(sum(all_totals) / len(all_totals), 2),
        },
        "workday_sample50": {
            "90": z_confidence_interval(sample_50_work, 0.90),
            "95": z_confidence_interval(sample_50_work, 0.95),
            "99": z_confidence_interval(sample_50_work, 0.99),
            "population_mean": round(sum(workday_totals) / len(workday_totals), 2),
        },
        "holiday_sample40": {
            "90": z_confidence_interval(sample_40_hol, 0.90),
            "95": z_confidence_interval(sample_40_hol, 0.95),
            "99": z_confidence_interval(sample_40_hol, 0.99),
            "population_mean": round(sum(holiday_totals) / len(holiday_totals), 2),
        },
    }

    pop_mu = sum(all_totals) / len(all_totals)
    coverage_runs = []
    hits = 0
    for i in range(40):
        samp = rng_ci.sample(all_totals, 30)
        ci = z_confidence_interval(samp, 0.95)
        covers = ci["lower"] <= pop_mu <= ci["upper"]
        if covers:
            hits += 1
        coverage_runs.append({
            "trial": i + 1,
            "mean": ci["sample_mean"],
            "lower": ci["lower"],
            "upper": ci["upper"],
            "covers": covers,
        })

    sorted_days_desc = sorted(daily_system, key=lambda x: x["t"], reverse=True)
    peak_days = sorted_days_desc[:8]
    lowest_days = sorted_days_desc[-8:][::-1]

    overview_data = {
        "meta": {
            "title": "MetroFlow Analytics",
            "subtitle": "臺北捷運 2025 年度旅運量統計與互動式分析報告",
            "year": validation["year"],
            "source_name": validation["source_name"],
            "source_url": validation["source_url"],
            "provider": validation["provider"],
            "license": validation["license"],
            "operating_hours_rule": validation["operating_hours_rule"],
            "operating_hours_order": OPERATING_HOURS_ORDER,
            "non_routine_hours": validation.get("non_routine_hours", validation["excluded_hours"]),
            "excluded_hours": validation["excluded_hours"],
            "file_count": validation["file_count"],
            "total_size_mb": validation["total_size_mb"],
            "total_raw_rows": validation["total_raw_rows"],
            "total_out_of_year_rows": validation["total_out_of_year_rows"],
            "total_out_of_year_trips": validation["total_out_of_year_trips"],
            "cross_year_special_service": validation.get("cross_year_special_service", {}),
            "total_non_op_rows": validation["total_non_op_rows"],
            "total_non_op_trips": validation["total_non_op_trips"],
            "total_non_routine_rows": validation.get("total_non_routine_rows", 0),
            "total_non_routine_trips": validation.get("total_non_routine_trips", 0),
            "non_op_trips_share_pct": validation["non_op_trips_share_pct"],
            "extended_service_count": validation.get("extended_service_count", 0),
            "extended_candidate_date_count": validation.get("extended_candidate_date_count", 0),
            "extended_service_trips": validation.get("extended_service_trips", 0),
            "extended_detection_note": validation.get("extended_detection_note", ""),
            "extended_service_events": validation.get("extended_service_events", []),
            "total_negative_rows": validation["total_negative_rows"],
            "total_malformed_rows": validation["total_malformed_rows"],
            "total_missing_field_rows": validation["total_missing_field_rows"],
            "missing_dates": validation["missing_dates"],
            "days_in_year": validation["days_in_year"],
            "workday_count": workday_count,
            "holiday_count": holiday_count,
            "station_count": len(stations),
            "physical_station_note": "含 4 組環狀線獨立閘門拆分站名（BL板橋/Y板橋、G大坪林/大坪林、O景安/景安、O頭前庄/頭前庄）",
            "split_pairs": SPLIT_INTERCHANGE_PAIRS,
            "shared_transfer_count": len(SHARED_TRANSFER_STATIONS),
            "total_2025_trips": validation["total_2025_trips"],
            "unique_nonzero_od_pairs": validation["unique_nonzero_od_pairs"],
            "weekday_names": WEEKDAY_NAMES_ZH,
            "files": [
                {
                    "filename": f["filename"],
                    "size_mb": round(f["size_bytes"] / (1024 * 1024), 1),
                    "row_count": f["row_count"],
                    "total_2025_trips": f["total_2025_trips"],
                    "non_op_rows": f["non_op_rows"],
                    "non_op_trips": f["non_op_trips"],
                    "extended_kept_trips": f.get("extended_kept_trips", 0),
                    "extended_kept_rows": f.get("extended_kept_rows", 0),
                    "out_of_year_rows": f["out_of_year_rows"],
                    "out_of_year_trips": f["out_of_year_trips"],
                    "min_date": f["min_date"],
                    "max_date": f["max_date"],
                }
                for f in validation["files"]
            ],
        },
        "kpis": {
            "total_trips": validation["total_2025_trips"],
            "avg_daily": round(sum(all_totals) / len(all_totals)),
            "std_daily": round(descriptive_summary(all_totals, ddof=0)["std"]),
            "avg_workday": round(sum(workday_totals) / len(workday_totals)),
            "avg_holiday": round(sum(holiday_totals) / len(holiday_totals)),
            "peak_day": peak_days[0],
            "lowest_day": lowest_days[0],
        },
        "daily_system": daily_system,
        "monthly_summary": monthly_summary,
        "hourly_weekday_avg": hourly_weekday_avg,
        "hourly_compare": hourly_compare,
        "lines_summary": lines_summary,
        "station_ranking": station_ranking,
        "top_od": top_od,
        "peak_days": peak_days,
        "lowest_days": lowest_days,
    }

    stats_data = {
        "descriptive": {
            "all": descriptive_summary(all_totals, ddof=0),
            "workday": descriptive_summary(workday_totals, ddof=0),
            "holiday": descriptive_summary(holiday_totals, ddof=0),
            "peak_hour_share_workday": round(
                sum(r["p"] for r in daily_system if r["h"] == 0)
                / sum(r["t"] for r in daily_system if r["h"] == 0),
                4,
            ),
            "peak_hour_share_holiday": round(
                sum(r["p"] for r in daily_system if r["h"] == 1)
                / sum(r["t"] for r in daily_system if r["h"] == 1),
                4,
            ),
        },
        "raw_daily_values": {
            "all": [int(x) for x in all_totals],
            "workday": [int(x) for x in workday_totals],
            "holiday": [int(x) for x in holiday_totals],
        },
        "probability": {
            "q25": round(q25_all),
            "q75": round(q75_all),
            "q90": round(q90_all),
            "p_gt_q75_all": empirical_probability(all_totals, q75_all, "gt"),
            "p_gt_q75_workday": empirical_probability(workday_totals, q75_all, "gt"),
            "p_gt_q75_holiday": empirical_probability(holiday_totals, q75_all, "gt"),
            "p_gt_q90_all": empirical_probability(all_totals, q90_all, "gt"),
            "p_lt_q25_all": empirical_probability(all_totals, q25_all, "lt"),
            "p_gt_2m_all": empirical_probability(all_totals, 2_000_000, "gt"),
        },
        "binomial": {
            "station_above_mean": binomial_station,
            "high_volume_fortnight": binomial_high_day,
        },
        "normal": {
            "all": normal_distribution_analysis(all_totals, bins=22),
            "workday": normal_distribution_analysis(workday_totals, bins=18),
            "holiday": normal_distribution_analysis(holiday_totals, bins=16),
        },
        "sampling": {
            "all": sampling_all,
        },
        "confidence_interval": {
            "demo": ci_demo,
            "coverage_40_trials": {
                "population_mean": round(pop_mu, 2),
                "hits": hits,
                "total": 40,
                "rate": round(hits / 40.0, 3),
                "runs": coverage_runs,
            },
        },
    }

    stations_bundle = {
        "dates": dates_ordered,
        "operating_hours_order": OPERATING_HOURS_ORDER,
        "daily": {
            s: {"in": st_daily_in_arr[s], "out": st_daily_out_arr[s]}
            for s in stations
        },
        "monthly": station_monthly_map,
        "hourly": station_hourly_map,
    }

    (WEB_DATA_DIR / "overview.json").write_text(
        json.dumps(overview_data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (WEB_DATA_DIR / "stats.json").write_text(
        json.dumps(stats_data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (WEB_DATA_DIR / "daily_hourly.json").write_text(
        json.dumps({"regular": daily_hourly_map, "extended": daily_extended_map}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (WEB_DATA_DIR / "stations_detail.json").write_text(
        json.dumps(stations_bundle, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    for p in sorted(WEB_DATA_DIR.glob("*.json")):
        print(f"  ✓ 匯出 {p.name}: {p.stat().st_size / 1024:.1f} KB")
    print(f"  ✓ 六大路線映射驗證通過（總站名紀錄 {len(mapped_all)} 筆，含 {len(SHARED_TRANSFER_STATIONS)} 處站內共構轉乘站）")


if __name__ == "__main__":
    export_all()
