import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from server import ConnectionPool  # noqa: E402


class PoolTests(unittest.TestCase):
    def test_a_connection_is_reused_unless_the_request_using_it_failed(self):
        made = []
        pool = ConnectionPool(lambda: made.append(object()) or made[-1])
        with pool.use() as first, pool.use() as second:
            self.assertIsNot(first, second)  # two requests at once never share one
        with pool.use() as again:
            self.assertIn(again, (first, second))
        with self.assertRaises(ValueError):
            with pool.use() as broken:
                raise ValueError('network')
        with pool.use() as after:
            self.assertIsNot(after, broken)
        self.assertEqual(len(made), 2)


if __name__ == '__main__':
    unittest.main()
