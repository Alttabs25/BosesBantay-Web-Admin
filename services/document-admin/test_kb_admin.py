import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
RAG = Path.home() / 'Downloads' / 'BOSES_BANTAY' / 'Boses_Bantay_App' / 'services' / 'chatbot' / 'rag-bot'
sys.path.insert(0, str(RAG))
import kb_admin  # noqa: E402


class KbAdminTests(unittest.TestCase):
    def test_bad_requests_are_rejected_before_any_database_use(self):
        for path, payload, status in [('/kb/index', {'filename': 'x.exe', 'data': ''}, 400), ('/kb/index', {'filename': 'a.txt', 'data': '!!'}, 400),
                                      ('/kb/index', {'filename': 'a.txt', 'data': ''}, 413), ('/kb/card', {'card_id': 1, 'approve': True}, 400),
                                      ('/kb/publish', {}, 400), ('/kb/rollback', {}, 400), ('/kb/nope', {}, 404)]:
            with self.assertRaises(kb_admin.KbError) as ctx:
                kb_admin.handle(path, payload, None, None)
            self.assertEqual(ctx.exception.status, status, path)


    def test_archive_hides_the_live_version_and_restore_brings_it_back(self):
        calls = []

        class T:
            def __init__(self, name): self.name = name
            def select(self, *a): return self
            def eq(self, *a): return self
            def limit(self, *a): return self
            def update(self, row): calls.append((self.name, row)); return self
            def execute(self): return type('R', (), {'data': [{'current_version_id': 'v1'}]})()

        class Db:
            def table(self, name): return T(name)

        self.assertEqual(kb_admin.handle('/kb/archive', {'document_id': 'd'}, Db(), None)[1]['status'], 'archived')
        self.assertEqual(kb_admin.handle('/kb/restore', {'document_id': 'd'}, Db(), None)[1]['status'], 'published')
        self.assertIn(('kb_search_units', {'is_live': False}), calls)
        self.assertIn(('kb_search_units', {'is_live': True}), calls)
        with self.assertRaises(kb_admin.KbError):
            kb_admin.handle('/kb/archive', {}, Db(), None)


if __name__ == '__main__':
    unittest.main()
