import os
import shutil
import subprocess
import unittest

JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'test_price_tools.js')


@unittest.skipUnless(shutil.which('node'), 'cần node để chạy test JS')
class PriceToolsJsTest(unittest.TestCase):
    def test_price_tools(self):
        r = subprocess.run(['node', JS], capture_output=True, text=True, encoding='utf-8')
        self.assertEqual(r.returncode, 0, r.stderr or r.stdout)


if __name__ == '__main__':
    unittest.main()
