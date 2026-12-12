import importlib.util
import io
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('usage', Path(__file__).with_name('usage.py'))
usage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(usage)

DAY = 1765551600  # 2025-12-13 00:00 JST


def sample(t, app, req, sent, db=None):
    return {'t': t, 'cpu': {'app': app, 'jobs': 0, 'tunnel': 0, 'db': db, 'rest': 0, 'auth': 0},
            'req': req, 'sent': sent, 'recv': 0, 'images': 10_000_000, 'db': 80_000_000}


class UsageTest(unittest.TestCase):
    def test_delta_counts_from_zero_after_restart(self):
        self.assertEqual(usage.delta(100, 150), 50)
        self.assertEqual(usage.delta(100, 30), 30)
        self.assertEqual(usage.delta(None, 30), 0)
        self.assertEqual(usage.delta(30, None), 0)

    def test_per_day_splits_by_japan_date_and_survives_restart(self):
        s = [sample(DAY + 3600, 0, 0, 0), sample(DAY + 7200, 60e9, 100, 1000),
             sample(DAY + 10800, 30e9, 40, 500),  # app and tunnel restarted
             sample(DAY + 86400 + 60, 90e9, 90, 900)]
        days = usage.per_day(s)
        self.assertEqual(sorted(days), ['2025-12-13', '2025-12-14'])
        first = days['2025-12-13']
        self.assertEqual((first['req'], first['sent'], first['cpu']['app']), (140, 1500, 90e9))
        self.assertEqual(days['2025-12-14']['req'], 50)

    def test_report_estimates_month_only_from_full_days(self):
        s = [sample(DAY + i * 900, i * 1e9, i * 10, i * 1000) for i in range(97)]
        out = io.StringIO()
        usage.report(s, out)
        text = out.getvalue()
        self.assertIn('30日の見込み', text)
        self.assertIn('28,500', text)  # 95 intervals * 10 requests on the full day, * 30

        out = io.StringIO()
        usage.report(s[:10], out)
        self.assertIn('丸1日分の記録がまだない', out.getvalue())


if __name__ == '__main__':
    unittest.main()
