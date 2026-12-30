"""單元測試：驗證七大統計方法運算公式與 z 分佈信賴區間正確性。"""

import math
import unittest

from src.data_pipeline import _candidate_service_dates
from src.statistics_core import (
    binomial_analysis,
    binomial_pmf,
    descriptive_summary,
    empirical_probability,
    mean,
    normal_distribution_analysis,
    quantile,
    sampling_distribution_simulation,
    std,
    z_confidence_interval,
)


class TestStatisticsCore(unittest.TestCase):
    def test_special_service_candidate_is_day_wide(self):
        # 01 時達門檻後，整日成為候選；02–05 時不需要各自達門檻。
        totals = {("2025-12-31", 1): 1200, ("2025-12-31", 2): 3, ("2025-12-31", 5): 0,
                  ("2025-12-30", 2): 99}
        self.assertEqual(_candidate_service_dates(totals), {"2025-12-31"})

    def test_descriptive_stats(self):
        vals = [10.0, 20.0, 30.0, 40.0, 50.0]
        self.assertAlmostEqual(mean(vals), 30.0)
        self.assertAlmostEqual(std(vals, ddof=0), math.sqrt(200.0))
        self.assertAlmostEqual(std(vals, ddof=1), math.sqrt(250.0))
        desc = descriptive_summary(vals, ddof=0)
        self.assertEqual(desc["median"], 30.0)
        self.assertEqual(desc["q1"], 20.0)
        self.assertEqual(desc["q3"], 40.0)

    def test_quantile(self):
        s = [1.0, 2.0, 3.0, 4.0]
        self.assertAlmostEqual(quantile(s, 0.5), 2.5)
        self.assertAlmostEqual(quantile(s, 0.25), 1.75)

    def test_empirical_probability(self):
        vals = [1.0, 2.0, 3.0, 4.0, 5.0]
        res = empirical_probability(vals, 3.0, "gt")
        self.assertEqual(res["count"], 2)
        self.assertAlmostEqual(res["probability"], 0.4)

    def test_binomial_pmf_sums_to_one(self):
        total = sum(binomial_pmf(10, k, 0.35) for k in range(11))
        self.assertAlmostEqual(total, 1.0, places=6)
        res = binomial_analysis(10, 0.4)
        self.assertAlmostEqual(res["expected_value"], 4.0)
        self.assertAlmostEqual(res["variance"], 2.4)

    def test_normal_distribution_analysis(self):
        vals = [float(i) for i in range(1, 101)]
        res = normal_distribution_analysis(vals, bins=10)
        self.assertEqual(sum(b["count"] for b in res["histogram"]), 100)
        self.assertEqual(len(res["qq_points"]), 60)

    def test_sampling_distribution_se(self):
        pop = [float(i) for i in range(1, 101)]
        sim = sampling_distribution_simulation(pop, sample_size=25, trials=800, seed=42)
        self.assertAlmostEqual(sim["population_mean"], 50.5)
        # 理論 SE 應接近模擬 SE
        self.assertLess(abs(sim["simulated_se"] - sim["theoretical_se"]), 1.2)

    def test_z_interval_rejects_small_sample_when_sigma_unknown(self):
        with self.assertRaises(ValueError):
            z_confidence_interval([1.0, 2.0, 3.0, 4.0], 0.95)

    def test_z_confidence_interval(self):
        vals = [100.0] * 100
        ci = z_confidence_interval(vals, 0.95, population_sigma=10.0)
        # z_0.975 * 10 / sqrt(100) = 1.95996...
        self.assertAlmostEqual(ci["sample_mean"], 100.0)
        self.assertAlmostEqual(ci["margin_of_error"], 1.96, places=2)
        self.assertAlmostEqual(ci["lower"], 98.04, places=2)
        self.assertAlmostEqual(ci["upper"], 101.96, places=2)


if __name__ == "__main__":
    unittest.main()
