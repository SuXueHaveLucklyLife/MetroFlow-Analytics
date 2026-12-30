"""臺北捷運 2025 年度 OD 原始 CSV 平行串流匯入、驗證與彙整管線。

更新重點：
- 例行營運時段（06:00–23:59 及末班收班 00:00–00:59）100% 保留。
- 非例行時段（01:00–05:59）改採「加開／延長營運偵測機制」：
  * 單一 (日期, 時段) 總旅次達門檻者（01／05 時 ≥ 1,000 人次，或 02–04 時 ≥ 100 人次）
    判定為當日確有加開／提早開站／延長營運（如跨年延時、臺北馬拉松 05:00 開站、大型活動散場），
    **完整保留該時段所有旅次、絕不刪除**，並紀錄於加開事件審計表！
  * 低於門檻之極微量跨夜殘留刷卡與空白列才予以排除並透明揭露。
"""

from __future__ import annotations

import csv
import datetime as dt
import json
import os
import time
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from .config import (
    EXPECTED_HEADER,
    METADATA_DIR,
    NON_OPERATING_HOURS_SET,
    OPERATING_HOURS_ORDER,
    PEAK_HOURS,
    PROCESSED_DIR,
    RAW_DATA_DIR,
    RAW_FILE_GLOB,
    YEAR,
    classify_day,
)

# 加開／延長營運偵測門檻（全系統單日單小時總人次）
EXTENDED_THRESHOLD_01_05 = 1000
EXTENDED_THRESHOLD_02_04 = 100


def _is_extended_service(hour: int, day_hour_trips: int) -> bool:
    if hour in (1, 5):
        return day_hour_trips >= EXTENDED_THRESHOLD_01_05
    if hour in (2, 3, 4):
        return day_hour_trips >= EXTENDED_THRESHOLD_02_04
    return False


def _candidate_service_dates(off_hour_trips: dict[tuple[str, int], int]) -> set[str]:
    """回傳特殊營運候選日期；當日任一 01–05 時達門檻即列為候選日。"""
    return {
        date_s for (date_s, hour), trips in off_hour_trips.items()
        if _is_extended_service(hour, trips)
    }


def _process_one_file(file_path_str: str) -> dict:
    """處理單一月份原始 CSV，暫存 01–05 時段非零明細以便判定加開日並完整保留。"""
    path = Path(file_path_str)
    t0 = time.perf_counter()

    daily_total: dict[str, int] = defaultdict(int)
    daily_peak: dict[str, int] = defaultdict(int)
    daily_offpeak: dict[str, int] = defaultdict(int)
    daily_same_station: dict[str, int] = defaultdict(int)
    daily_hourly: dict[tuple[str, int], int] = defaultdict(int)

    station_daily_in: dict[tuple[str, str], int] = defaultdict(int)
    station_daily_out: dict[tuple[str, str], int] = defaultdict(int)
    station_monthly_in: dict[tuple[str, str], int] = defaultdict(int)
    station_monthly_out: dict[tuple[str, str], int] = defaultdict(int)

    hourly_weekday: dict[tuple[int, int, int], int] = defaultdict(int)
    station_hourly_in: dict[tuple[str, int, int], int] = defaultdict(int)
    station_hourly_out: dict[tuple[str, int, int], int] = defaultdict(int)

    od_total: dict[tuple[str, str], int] = defaultdict(int)
    od_workday: dict[tuple[str, str], int] = defaultdict(int)
    od_holiday: dict[tuple[str, str], int] = defaultdict(int)

    # 暫存 01–05 時段明細（先算總量，若屬加開則併入主統計，絕不漏刪！）
    off_dh_trips: dict[tuple[str, int], int] = defaultdict(int)
    off_dh_rows: dict[tuple[str, int], int] = defaultdict(int)
    off_dh_nonzero_rows: list[tuple[str, int, str, str, int]] = []

    row_count = 0
    valid_2025_rows = 0
    zero_count_rows = 0
    negative_rows = 0
    malformed_rows = 0
    missing_field_rows = 0
    out_of_year_rows = 0
    out_of_year_trips = 0
    out_of_year_dates: dict[str, int] = defaultdict(int)
    out_of_year_special_rows: list[tuple[str, int, str, str, int]] = []
    out_of_year_special_trips = 0
    min_date = None
    max_date = None
    hours_seen: set[int] = set()
    stations_seen: set[str] = set()
    header_ok = False
    header_actual: list[str] = []

    date_meta: dict[str, tuple[str, int, int, bool]] = {}

    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f)
        header_actual = next(reader, [])
        header_ok = header_actual == EXPECTED_HEADER

        for parts in reader:
            row_count += 1
            if not parts or (len(parts) == 1 and not parts[0].strip()):
                malformed_rows += 1
                continue
            if len(parts) != 5:
                malformed_rows += 1
                continue

            date_s, hour_s, orig, dest, cnt_s = parts
            if not date_s or not hour_s or not orig or not dest or not cnt_s:
                missing_field_rows += 1
                continue

            try:
                cnt = int(cnt_s)
                hour = int(hour_s)
            except ValueError:
                malformed_rows += 1
                continue

            if min_date is None or date_s < min_date:
                min_date = date_s
            if max_date is None or date_s > max_date:
                max_date = date_s

            if cnt < 0:
                negative_rows += 1
                continue

            if not date_s.startswith(f"{YEAR}-"):
                out_of_year_rows += 1
                out_of_year_trips += cnt
                out_of_year_dates[date_s] += 1
                # 2025 跨年 42 小時營運延伸至 2026-01-01；將 02–05 時完整另存，
                # 不混入 2025 曆年統計，但也不從資料成果中丟棄。
                if date_s == "2026-01-01" and hour in {2, 3, 4, 5}:
                    out_of_year_special_rows.append((date_s, hour, orig, dest, cnt))
                    out_of_year_special_trips += cnt
                continue

            valid_2025_rows += 1
            hours_seen.add(hour)
            stations_seen.add(orig)
            stations_seen.add(dest)
            if cnt == 0:
                zero_count_rows += 1

            # 01–05 時先彙總；是否保留將以「整日」判斷，不逐小時切割。
            if hour in NON_OPERATING_HOURS_SET:
                off_dh_rows[(date_s, hour)] += 1
                if cnt > 0:
                    off_dh_trips[(date_s, hour)] += cnt
                continue

            if cnt == 0:
                continue

            meta = date_meta.get(date_s)
            if meta is None:
                d_obj = dt.date.fromisoformat(date_s)
                wd = d_obj.weekday()
                is_hol, _ = classify_day(date_s, wd)
                month_s = date_s[:7]
                meta = (month_s, wd, 1 if is_hol else 0, is_hol)
                date_meta[date_s] = meta

            month_s, wd, is_hol_int, is_hol = meta

            daily_total[date_s] += cnt
            if hour in PEAK_HOURS:
                daily_peak[date_s] += cnt
            else:
                daily_offpeak[date_s] += cnt
            if orig == dest:
                daily_same_station[date_s] += cnt
            daily_hourly[(date_s, hour)] += cnt
            hourly_weekday[(is_hol_int, wd, hour)] += cnt

            station_daily_in[(date_s, orig)] += cnt
            station_daily_out[(date_s, dest)] += cnt
            station_monthly_in[(month_s, orig)] += cnt
            station_monthly_out[(month_s, dest)] += cnt
            station_hourly_in[(orig, is_hol_int, hour)] += cnt
            station_hourly_out[(dest, is_hol_int, hour)] += cnt

            key_od = (orig, dest)
            od_total[key_od] += cnt
            if is_hol:
                od_holiday[key_od] += cnt
            else:
                od_workday[key_od] += cnt

    # 第一遍只統計每個 (日期, 小時) 的非例行人次；若當日任一小時達候選門檻，
    # 第二遍才讀取該日全部 01–05 時明細。這避免把全年數百萬筆待排除列留在記憶體。
    candidate_dates = _candidate_service_dates(off_dh_trips)
    if candidate_dates:
        with path.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.reader(f)
            next(reader, None)
            for parts in reader:
                if len(parts) != 5:
                    continue
                date_s, hour_s, orig, dest, cnt_s = parts
                if date_s not in candidate_dates:
                    continue
                try:
                    hour, cnt = int(hour_s), int(cnt_s)
                except ValueError:
                    continue
                if hour in NON_OPERATING_HOURS_SET and cnt > 0:
                    off_dh_nonzero_rows.append((date_s, hour, orig, dest, cnt))

    elapsed = time.perf_counter() - t0

    return {
        "stats": {
            "filename": path.name,
            "size_bytes": path.stat().st_size,
            "elapsed_sec": round(elapsed, 2),
            "header_ok": header_ok,
            "header_actual": header_actual,
            "row_count": row_count,
            "valid_2025_rows": valid_2025_rows,
            "zero_count_rows": zero_count_rows,
            "nonzero_2025_rows": valid_2025_rows - zero_count_rows,
            "negative_rows": negative_rows,
            "malformed_rows": malformed_rows,
            "missing_field_rows": missing_field_rows,
            "out_of_year_rows": out_of_year_rows,
            "out_of_year_trips": out_of_year_trips,
            "out_of_year_dates": dict(sorted(out_of_year_dates.items())),
            "out_of_year_special_rows": len(out_of_year_special_rows),
            "out_of_year_special_trips": out_of_year_special_trips,
            "min_date": min_date,
            "max_date": max_date,
            "hours_seen": sorted(hours_seen),
            "station_count": len(stations_seen),
            "stations_seen": sorted(stations_seen),
            "routine_2025_trips": sum(daily_total.values()),
        },
        "off_dh_trips": dict(off_dh_trips),
        "off_dh_rows": dict(off_dh_rows),
        "off_dh_nonzero_rows": off_dh_nonzero_rows,
        "out_of_year_special_rows": out_of_year_special_rows,
        "daily_total": dict(daily_total),
        "daily_peak": dict(daily_peak),
        "daily_offpeak": dict(daily_offpeak),
        "daily_same_station": dict(daily_same_station),
        "daily_hourly": dict(daily_hourly),
        "station_daily_in": dict(station_daily_in),
        "station_daily_out": dict(station_daily_out),
        "station_monthly_in": dict(station_monthly_in),
        "station_monthly_out": dict(station_monthly_out),
        "hourly_weekday": dict(hourly_weekday),
        "station_hourly_in": dict(station_hourly_in),
        "station_hourly_out": dict(station_hourly_out),
        "od_total": dict(od_total),
        "od_workday": dict(od_workday),
        "od_holiday": dict(od_holiday),
    }


def _merge_add(target: dict, source: dict) -> None:
    for k, v in source.items():
        target[k] = target.get(k, 0) + v


def run_pipeline(raw_dir: Path = RAW_DATA_DIR, max_workers: int | None = None) -> dict:
    """執行平行讀取與彙整；特殊營運候選日整日保留 01–05 時資料並留下審計紀錄。"""
    t_start = time.perf_counter()
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    METADATA_DIR.mkdir(parents=True, exist_ok=True)

    files = sorted(raw_dir.glob(RAW_FILE_GLOB))
    if not files:
        raise FileNotFoundError(f"找不到原始資料 CSV：{raw_dir / RAW_FILE_GLOB}")

    # 每個 worker 會暫存當月彙總字典；限制預設併行數，避免 3.4GB 原始資料造成記憶體尖峰。
    workers = max_workers or min(len(files), max(1, min(4, (os.cpu_count() or 4))))
    print(f"[Pipeline] 偵測到 {len(files)} 個 CSV 檔案，使用 {workers} 核心平行處理（智慧保留加開／延長營運時段）...")

    daily_total: dict[str, int] = {}
    daily_peak: dict[str, int] = {}
    daily_offpeak: dict[str, int] = {}
    daily_same_station: dict[str, int] = {}
    daily_hourly: dict[tuple[str, int], int] = {}
    station_daily_in: dict[tuple[str, str], int] = {}
    station_daily_out: dict[tuple[str, str], int] = {}
    station_monthly_in: dict[tuple[str, str], int] = {}
    station_monthly_out: dict[tuple[str, str], int] = {}
    hourly_weekday: dict[tuple[int, int, int], int] = {}
    station_hourly_in: dict[tuple[str, int, int], int] = {}
    station_hourly_out: dict[tuple[str, int, int], int] = {}
    od_total: dict[tuple[str, str], int] = {}
    od_workday: dict[tuple[str, str], int] = {}
    od_holiday: dict[tuple[str, str], int] = {}

    off_dh_trips_all: dict[tuple[str, int], int] = {}
    off_dh_rows_all: dict[tuple[str, int], int] = {}
    off_dh_nonzero_all: list[tuple[str, int, str, str, int]] = []
    cross_year_special_rows_all: list[tuple[str, int, str, str, int]] = []

    file_reports = []
    all_stations: set[str] = set()
    all_hours: set[int] = set()

    with ProcessPoolExecutor(max_workers=workers) as ex:
        for res in ex.map(_process_one_file, [str(p) for p in files]):
            st = res["stats"]
            print(
                f"  ✓ {st['filename']}: {st['row_count']:,} 列 | "
                f"例行旅次 {st['routine_2025_trips']:,} | "
                f"跨年排除 {st['out_of_year_rows']:,} 列 | {st['elapsed_sec']}s"
            )
            all_stations.update(st.pop("stations_seen"))
            all_hours.update(st["hours_seen"])
            file_reports.append(st)

            _merge_add(off_dh_trips_all, res["off_dh_trips"])
            _merge_add(off_dh_rows_all, res["off_dh_rows"])
            off_dh_nonzero_all.extend(res["off_dh_nonzero_rows"])
            cross_year_special_rows_all.extend(res["out_of_year_special_rows"])

            _merge_add(daily_total, res["daily_total"])
            _merge_add(daily_peak, res["daily_peak"])
            _merge_add(daily_offpeak, res["daily_offpeak"])
            _merge_add(daily_same_station, res["daily_same_station"])
            _merge_add(daily_hourly, res["daily_hourly"])
            _merge_add(station_daily_in, res["station_daily_in"])
            _merge_add(station_daily_out, res["station_daily_out"])
            _merge_add(station_monthly_in, res["station_monthly_in"])
            _merge_add(station_monthly_out, res["station_monthly_out"])
            _merge_add(hourly_weekday, res["hourly_weekday"])
            _merge_add(station_hourly_in, res["station_hourly_in"])
            _merge_add(station_hourly_out, res["station_hourly_out"])
            _merge_add(od_total, res["od_total"])
            _merge_add(od_workday, res["od_workday"])
            _merge_add(od_holiday, res["od_holiday"])

    # 以「日期」為單位判斷：當日任一非例行小時達候選門檻，即保留該日全部 01–05 時資料。
    candidate_dates = _candidate_service_dates(off_dh_trips_all)
    extended_keys: set[tuple[str, int]] = {
        (d_s, hr) for (d_s, hr) in off_dh_rows_all if d_s in candidate_dates
    }
    extended_events = []
    excluded_non_op_rows = 0
    excluded_non_op_trips = 0
    excluded_by_hour: dict[int, int] = defaultdict(int)
    per_file_non_op_excl_rows: dict[str, int] = defaultdict(int)
    per_file_non_op_excl_trips: dict[str, int] = defaultdict(int)
    per_file_ext_trips: dict[str, int] = defaultdict(int)
    per_file_ext_rows: dict[str, int] = defaultdict(int)

    for (d_s, hr), rows_cnt in sorted(off_dh_rows_all.items()):
        trips_cnt = off_dh_trips_all.get((d_s, hr), 0)
        ym = d_s[:4] + d_s[5:7]
        if d_s in candidate_dates:
            d_obj = dt.date.fromisoformat(d_s)
            _, day_label = classify_day(d_s, d_obj.weekday())
            extended_events.append({
                "date": d_s,
                "hour": hr,
                "trips": trips_cnt,
                "rows": rows_cnt,
                "day_label": day_label,
                "kind": "特殊營運候選日（整日保留 01–05 時資料；待官方紀錄核對）",
                "triggered_threshold": _is_extended_service(hr, trips_cnt),
            })
            per_file_ext_trips[ym] += trips_cnt
            per_file_ext_rows[ym] += rows_cnt
        else:
            excluded_non_op_rows += rows_cnt
            excluded_non_op_trips += trips_cnt
            excluded_by_hour[hr] += trips_cnt
            per_file_non_op_excl_rows[ym] += rows_cnt
            per_file_non_op_excl_trips[ym] += trips_cnt

    extended_events.sort(key=lambda x: (x["date"], x["hour"]))
    total_ext_trips = sum(e["trips"] for e in extended_events)
    print(f"[特殊營運候選日] 共 {len(candidate_dates)} 天；保留其全部 01–05 時資料 {total_ext_trips:,} 人次。此為資料特徵偵測，非官方加開證明。")

    # 將保留之加開時段明細完整併回系統、車站、路線與 OD 統計！
    date_meta_cache: dict[str, tuple[str, int, int, bool]] = {}
    for d_s, hr, orig, dest, cnt in off_dh_nonzero_all:
        if (d_s, hr) not in extended_keys:
            continue
        meta = date_meta_cache.get(d_s)
        if meta is None:
            d_obj = dt.date.fromisoformat(d_s)
            wd = d_obj.weekday()
            is_hol, _ = classify_day(d_s, wd)
            meta = (d_s[:7], wd, 1 if is_hol else 0, is_hol)
            date_meta_cache[d_s] = meta
        month_s, wd, is_hol_int, is_hol = meta

        daily_total[d_s] = daily_total.get(d_s, 0) + cnt
        daily_offpeak[d_s] = daily_offpeak.get(d_s, 0) + cnt
        if orig == dest:
            daily_same_station[d_s] = daily_same_station.get(d_s, 0) + cnt
        daily_hourly[(d_s, hr)] = daily_hourly.get((d_s, hr), 0) + cnt
        hourly_weekday[(is_hol_int, wd, hr)] = hourly_weekday.get((is_hol_int, wd, hr), 0) + cnt

        station_daily_in[(d_s, orig)] = station_daily_in.get((d_s, orig), 0) + cnt
        station_daily_out[(d_s, dest)] = station_daily_out.get((d_s, dest), 0) + cnt
        station_monthly_in[(month_s, orig)] = station_monthly_in.get((month_s, orig), 0) + cnt
        station_monthly_out[(month_s, dest)] = station_monthly_out.get((month_s, dest), 0) + cnt
        station_hourly_in[(orig, is_hol_int, hr)] = station_hourly_in.get((orig, is_hol_int, hr), 0) + cnt
        station_hourly_out[(dest, is_hol_int, hr)] = station_hourly_out.get((dest, is_hol_int, hr), 0) + cnt

        key_od = (orig, dest)
        od_total[key_od] = od_total.get(key_od, 0) + cnt
        if is_hol:
            od_holiday[key_od] = od_holiday.get(key_od, 0) + cnt
        else:
            od_workday[key_od] = od_workday.get(key_od, 0) + cnt

    # 回填各月報表之排除／加開指標
    for r in file_reports:
        ym = r["min_date"][:4] + r["min_date"][5:7]
        r["extended_kept_trips"] = per_file_ext_trips.get(ym, 0)
        r["extended_kept_rows"] = per_file_ext_rows.get(ym, 0)
        r["total_2025_trips"] = r["routine_2025_trips"] + r["extended_kept_trips"]
        r["non_op_rows"] = per_file_non_op_excl_rows.get(ym, 0)
        r["non_op_trips"] = per_file_non_op_excl_trips.get(ym, 0)

    expected_dates = [
        (dt.date(YEAR, 1, 1) + dt.timedelta(days=i)).isoformat() for i in range(365)
    ]
    missing_dates = [d for d in expected_dates if d not in daily_total]

    workday_count = 0
    holiday_count = 0
    for d_s in expected_dates:
        wd = dt.date.fromisoformat(d_s).weekday()
        is_hol, _ = classify_day(d_s, wd)
        if is_hol:
            holiday_count += 1
        else:
            workday_count += 1

    # 1. daily_system.csv
    with (PROCESSED_DIR / "daily_system.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["date", "weekday", "is_holiday", "day_type_label", "total_trips", "peak_trips", "offpeak_trips", "same_station_trips"])
        for d_s in expected_dates:
            wd = dt.date.fromisoformat(d_s).weekday()
            is_hol, label = classify_day(d_s, wd)
            w.writerow([
                d_s, wd, int(is_hol), label,
                daily_total.get(d_s, 0),
                daily_peak.get(d_s, 0),
                daily_offpeak.get(d_s, 0),
                daily_same_station.get(d_s, 0),
            ])

    # 2. daily_hourly_system.csv（例行 19 小時 + 若該日有加開亦寫入）
    with (PROCESSED_DIR / "daily_hourly_system.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["date", "hour", "trips"])
        for d_s in expected_dates:
            for h in OPERATING_HOURS_ORDER:
                w.writerow([d_s, h, daily_hourly.get((d_s, h), 0)])
            for h in sorted(NON_OPERATING_HOURS_SET):
                if (d_s, h) in extended_keys:
                    w.writerow([d_s, h, daily_hourly.get((d_s, h), 0)])

    # 3. station_daily.csv
    stations_sorted = sorted(all_stations)
    with (PROCESSED_DIR / "station_daily.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["date", "station", "entries", "exits"])
        for d_s in expected_dates:
            for s in stations_sorted:
                ein = station_daily_in.get((d_s, s), 0)
                eout = station_daily_out.get((d_s, s), 0)
                if ein or eout:
                    w.writerow([d_s, s, ein, eout])

    # 4. station_monthly.csv
    months_sorted = [f"{YEAR}-{m:02d}" for m in range(1, 13)]
    with (PROCESSED_DIR / "station_monthly.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["month", "station", "entries", "exits"])
        for m_s in months_sorted:
            for s in stations_sorted:
                w.writerow([
                    m_s, s,
                    station_monthly_in.get((m_s, s), 0),
                    station_monthly_out.get((m_s, s), 0),
                ])

    # 5. hourly_weekday.csv
    with (PROCESSED_DIR / "hourly_weekday.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["is_holiday", "weekday", "hour", "trips"])
        for (is_hol_int, wd, h), trips in sorted(hourly_weekday.items()):
            w.writerow([is_hol_int, wd, h, trips])

    # 6. station_hourly.csv
    with (PROCESSED_DIR / "station_hourly.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["station", "is_holiday", "hour", "entries", "exits"])
        keys_sh = sorted(set(station_hourly_in.keys()) | set(station_hourly_out.keys()))
        for s, is_hol_int, h in keys_sh:
            w.writerow([
                s, is_hol_int, h,
                station_hourly_in.get((s, is_hol_int, h), 0),
                station_hourly_out.get((s, is_hol_int, h), 0),
            ])

    # 7. top_od.csv
    top_od_pairs = sorted(od_total.items(), key=lambda x: x[1], reverse=True)[:150]
    with (PROCESSED_DIR / "top_od.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["rank", "origin", "destination", "total_trips", "workday_trips", "holiday_trips"])
        for idx, ((orig, dest), tot) in enumerate(top_od_pairs, start=1):
            w.writerow([idx, orig, dest, tot, od_workday.get((orig, dest), 0), od_holiday.get((orig, dest), 0)])

    # 跨年官方延長營運資料獨立保存：不併入 2025 曆年 KPI，但保留可追溯的 OD 明細。
    cross_year_path = PROCESSED_DIR / "cross_year_special_service.csv"
    with cross_year_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["date", "hour", "origin", "destination", "trips", "service_context"])
        for date_s, hr, orig, dest, cnt in cross_year_special_rows_all:
            w.writerow([date_s, hr, orig, dest, cnt, "2025-12-31 跨年 42 小時延長營運（跨年資料，獨立保存）"])

    total_raw_rows = sum(r["row_count"] for r in file_reports)
    total_out_of_year_rows = sum(r["out_of_year_rows"] for r in file_reports)
    total_out_of_year_trips = sum(r["out_of_year_trips"] for r in file_reports)
    total_trips = sum(daily_total.values())

    report = {
        "generated_at": dt.datetime.now().isoformat(timespec="seconds"),
        "source_name": "政府資料開放平臺 — 臺北捷運各站分時進出量統計（OD 流量）",
        "source_url": "https://data.gov.tw/dataset/128506",
        "provider": "臺北大眾捷運股份有限公司",
        "license": "政府資料開放授權條款－第 1 版",
        "year": YEAR,
        "operating_hours_rule": (
            f"例行時段保留 06:00–00:59；非例行 01:00–05:59 以日期判斷：當日任一小時達候選門檻"
            f"（01／05 時 ≥ {EXTENDED_THRESHOLD_01_05:,} 人次，02–04 時 ≥ {EXTENDED_THRESHOLD_02_04:,} 人次），"
            f"即保留該日全部 01–05 時資料。此門檻僅為資料特徵偵測，非官方加開證明；其餘資料列於審計表標記排除。"
        ),
        "operating_hours_order": OPERATING_HOURS_ORDER,
        "non_routine_hours": sorted(NON_OPERATING_HOURS_SET),
        # 舊欄位保留相容性；此欄代表非例行時段範圍，不表示候選日期的資料也遭刪除。
        "excluded_hours": sorted(NON_OPERATING_HOURS_SET),
        "file_count": len(file_reports),
        "total_size_mb": round(sum(r["size_bytes"] for r in file_reports) / (1024 * 1024), 2),
        "total_raw_rows": total_raw_rows,
        "total_negative_rows": sum(r["negative_rows"] for r in file_reports),
        "total_malformed_rows": sum(r["malformed_rows"] for r in file_reports),
        "total_missing_field_rows": sum(r["missing_field_rows"] for r in file_reports),
        "total_out_of_year_rows": total_out_of_year_rows,
        "total_out_of_year_trips": total_out_of_year_trips,
        "cross_year_special_service": {
            "date": "2026-01-01",
            "hours": [2, 3, 4, 5],
            "rows_preserved": len(cross_year_special_rows_all),
            "trips_preserved": sum(r[4] for r in cross_year_special_rows_all),
            "counted_in_2025_total": False,
            "context": "臺北捷運 2025-12-31 起連續 42 小時跨年營運；跨年後資料獨立保存，不併入 2025 曆年 KPI。",
            "official_source_url": "https://www.metro.taipei/News_Content.aspx?n=30CCEFD2A45592BF&s=E6D5A22BFF4E64B6&sms=72544237BBE4C5F6",
        },
        "total_non_op_rows": excluded_non_op_rows,
        "total_non_op_trips": excluded_non_op_trips,
        "total_non_routine_rows": excluded_non_op_rows + sum(per_file_ext_rows.values()),
        "total_non_routine_trips": excluded_non_op_trips + total_ext_trips,
        "non_op_trips_share_pct": round((excluded_non_op_trips / (total_trips + excluded_non_op_trips)) * 100.0, 4) if (total_trips + excluded_non_op_trips) else 0.0,
        "excluded_by_hour": {str(h): excluded_by_hour.get(h, 0) for h in sorted(NON_OPERATING_HOURS_SET)},
        "extended_service_count": len(extended_events),
        "extended_candidate_date_count": len(candidate_dates),
        "extended_service_trips": total_ext_trips,
        "extended_detection_note": "候選日依全系統分時人次門檻偵測；保留候選日全部 01–05 時資料，但不代表已取得官方加開班次證明。",
        "extended_service_events": extended_events,
        "days_in_year": len(expected_dates),
        "missing_dates": missing_dates,
        "workday_count": workday_count,
        "holiday_count": holiday_count,
        "station_count": len(stations_sorted),
        "stations": stations_sorted,
        "hours_available": sorted(all_hours),
        "total_2025_trips": total_trips,
        "unique_nonzero_od_pairs": len(od_total),
        "elapsed_total_sec": round(time.perf_counter() - t_start, 2),
        "files": file_reports,
    }

    (METADATA_DIR / "validation_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(
        f"[Pipeline 完成] 總耗時 {report['elapsed_total_sec']}s | "
        f"2025 有效旅次 {total_trips:,}（含保留加開 {total_ext_trips:,} 人次）| "
        f"排除微量殘留 {excluded_non_op_rows:,} 列 ({excluded_non_op_trips:,} 人次)"
    )
    return report


if __name__ == "__main__":
    run_pipeline()
