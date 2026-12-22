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
            def neq(self, *a): calls.append(('neq',) + a); return self
            def limit(self, *a): return self
            def update(self, row): calls.append((self.name, row)); return self
            def execute(self): return type('R', (), {'data': [{'current_version_id': 'v1'}]})()

        class Db:
            def table(self, name): return T(name)

        self.assertEqual(kb_admin.handle('/kb/archive', {'document_id': 'd'}, Db(), None)[1]['status'], 'archived')
        self.assertEqual(kb_admin.handle('/kb/restore', {'document_id': 'd'}, Db(), None)[1]['status'], 'published')
        self.assertIn(('kb_search_units', {'is_live': False}), calls)
        self.assertIn(('kb_search_units', {'is_live': True}), calls)
        self.assertEqual(calls.count(('neq', 'review_state', 'hidden')), 1)  # restore skips hidden units; archive hides all
        with self.assertRaises(kb_admin.KbError):
            kb_admin.handle('/kb/archive', {}, Db(), None)


    def test_listing_marks_old_stuck_uploads_as_failed(self):
        calls = []

        class T:
            def __init__(self, name): self.name = name
            def select(self, *a): return self
            def order(self, *a, **k): return self
            def update(self, row): calls.append((self.name, row)); return self
            def eq(self, *a): calls.append(('eq',) + a); return self
            def lt(self, *a): calls.append(('lt', a[0])); return self
            def execute(self): return type('R', (), {'data': []})()

        class Db:
            def table(self, name): return T(name)

        status, body = kb_admin.handle('/kb/documents', {}, Db(), None)
        self.assertEqual(status, 200)
        self.assertIn(('kb_document_versions', {'status': 'failed'}), calls)
        self.assertIn(('eq', 'status', 'processing'), calls)
        self.assertIn(('lt', 'created_at'), calls)


    def test_try_a_question_validates_input_and_uses_the_live_search(self):
        for bad in ({}, {'question': ''}, {'question': 'x' * 501}):
            with self.assertRaises(kb_admin.KbError) as ctx:
                kb_admin.handle('/kb/try', bad, None, None)
            self.assertEqual(ctx.exception.status, 400)
        from types import SimpleNamespace
        models = SimpleNamespace(embed=lambda **k: SimpleNamespace(embeddings=[[0.1] * 768]))

        class Rpc:
            def execute(self): return SimpleNamespace(data=[{'section_id': 's1', 'document_title': 'Ordinance', 'content': 'Fee is PHP 50', 'page_start': 1, 'best_similarity': 0.8, 'heading': 'Fees'}])

        class Db:
            def rpc(self, name, args): self.name = name; return Rpc()

        db = Db()
        status, body = kb_admin.handle('/kb/try', {'question': 'How much is a clearance?'}, db, models)
        self.assertEqual((status, db.name), (200, 'kb_search'))
        self.assertEqual(body['results'][0]['document'], 'Ordinance')
        self.assertTrue(body['results'][0]['passes'])


    def test_unanswered_questions_are_grouped_and_counted(self):
        rows = [{'created_at': '2026-12-20T01:00:00Z', 'question_text': 'Moon permit?', 'language': 'english'},
                {'created_at': '2026-12-20T02:00:00Z', 'question_text': 'moon  permit?', 'language': 'english'},
                {'created_at': '2026-12-20T03:00:00Z', 'question_text': 'Pet registration', 'language': 'english'}]

        class Q:
            not_ = property(lambda self: self)
            def select(self, *a): return self
            def eq(self, *a): return self
            def is_(self, *a): return self
            def order(self, *a, **k): return self
            def limit(self, *a): return self
            def execute(self): return type('R', (), {'data': rows})()

        class Db:
            def table(self, name): return Q()

        status, body = kb_admin.handle('/kb/unanswered', {}, Db(), None)
        self.assertEqual(status, 200)
        self.assertEqual(body['questions'][0]['times'], 2)  # most asked first
        self.assertEqual(body['questions'][0]['question'].lower().split(), ['moon', 'permit?'])
        self.assertEqual(sorted(q['times'] for q in body['questions']), [1, 2])


    def test_approve_all_draft_cards_only_touches_drafts_of_that_version(self):
        calls = []

        class Q:
            def __init__(self, name): self.name = name
            def select(self, *a): calls.append(('select', self.name)); return self
            def update(self, values): calls.append(('update', values)); return self
            def eq(self, key, value): calls.append((key, value)); return self
            def execute(self): return type('R', (), {'data': [{'id': 'c1'}, {'id': 'c2'}]})()

        class Db:
            def table(self, name): return Q(name)

        status, body = kb_admin.handle('/kb/card-all', {'version_id': 'v1'}, Db(), None)
        self.assertEqual((status, body), (200, {'approved': 2}))
        self.assertIn(('update', {'status': 'approved'}), calls)
        self.assertIn(('version_id', 'v1'), calls)
        self.assertIn(('status', 'draft'), calls)
        with self.assertRaises(kb_admin.KbError):
            kb_admin.handle('/kb/card-all', {}, Db(), None)


    def test_tagalog_approve_and_hide_set_a_durable_review_state(self):
        from unittest import mock
        updates = []

        class Q:
            def __init__(self, name): self.name = name
            def select(self, *a): return self
            def eq(self, *a): return self
            def limit(self, *a): return self
            def update(self, row): updates.append(row); return self
            def execute(self):
                rows = {'kb_search_units': [{'id': 'u', 'section_id': 's', 'version_id': 'v', 'content': 'PHP 50 po ang bayad.'}],
                        'kb_sections': [{'content': 'Fee: PHP 50.', 'summary': 'The fee is PHP 50.'}],
                        'kb_document_versions': [{'id': 'v', 'document_id': 'd', 'status': 'published', 'parse_report': {}}]}
                return type('R', (), {'data': rows[self.name]})()

        class Db:
            def table(self, name): return Q(name)

        with mock.patch('ingestion.index_local.embed', return_value=[[0.0]]):
            ok = kb_admin.handle('/kb/tagalog', {'unit_id': 'u', 'text': 'PHP 50 po ang bayad.', 'approve': True}, Db(), None)[1]
            hidden = kb_admin.handle('/kb/tagalog', {'unit_id': 'u', 'text': 'PHP 50 po ang bayad.', 'approve': False}, Db(), None)[1]
        self.assertEqual((ok['review_state'], ok['is_live']), ('approved', True))
        self.assertEqual((hidden['review_state'], hidden['is_live']), ('hidden', False))
        self.assertEqual([u['review_state'] for u in updates], ['approved', 'hidden'])


    def _tables(self, rows, updates):
        class Q:
            def __init__(self, name): self.name = name
            def select(self, *a): return self
            def eq(self, *a): return self
            def neq(self, *a): return self
            def in_(self, *a): return self
            def order(self, *a, **k): return self
            def limit(self, *a): return self
            def lt(self, *a): return self
            def range(self, start, end): self.start = start; return self
            def update(self, row): updates.append((self.name, row)); return self
            def execute(self): return type('R', (), {'data': rows.get(self.name, [])})()

        class Db:
            def table(self, name): return Q(name)
        return Db()

    def test_card_corrections_must_be_in_the_document(self):
        updates = []
        db = self._tables({'kb_cards': [{'id': 'c', 'section_id': 's', 'service_name': 'Barangay Clearance'}],
                           'kb_sections': [{'heading': 'Section 4. Barangay Clearance', 'content': 'Fee: PHP 50 for residents. Bring a valid ID.'}]}, updates)
        good = {'service_name': 'Barangay Clearance', 'fee': 'PHP 50 for residents', 'requirements': ['Valid ID', ' ']}
        self.assertEqual(kb_admin.handle('/kb/card', {'card_id': 'c', 'approve': True, 'fields': good}, db, None)[1]['status'], 'approved')
        row = updates[0][1]
        self.assertEqual((row['fee_note'], row['fee_amount'], row['requirements'], row['office_hours'], row['status']), ('PHP 50 for residents', 50.0, ['Valid ID'], None, 'approved'))
        for bad, status in [({**good, 'fee': 'PHP 75'}, 422), ({**good, 'service_name': ' '}, 422), ({'service_name': 'X'}, 422), ({**good, 'status': 'approved'}, 400), ({**good, 'fee': 5}, 400), ('x', 400)]:
            with self.assertRaises(kb_admin.KbError) as ctx:
                kb_admin.handle('/kb/card', {'card_id': 'c', 'approve': True, 'fields': bad}, db, None)
            self.assertEqual(ctx.exception.status, status, bad)
        self.assertEqual(len(updates), 1)  # a refused correction saves nothing

    def test_the_list_says_how_much_of_each_version_is_reviewed(self):
        db = self._tables({'kb_documents': [{'id': 'd', 'title': 'T'}], 'kb_document_versions': [{'id': 'v', 'document_id': 'd', 'status': 'ready'}, {'id': 'old', 'document_id': 'd', 'status': 'superseded'}],
                           'kb_cards': [{'id': '1', 'version_id': 'v', 'section_id': 'a', 'status': 'approved'}, {'id': '2', 'version_id': 'v', 'section_id': 'b', 'status': 'draft'}],
                           'kb_search_units': [{'id': '3', 'version_id': 'v', 'section_id': 'a', 'review_state': 'auto'}, {'id': '4', 'version_id': 'v', 'section_id': 'c', 'review_state': 'hidden'}]}, [])
        versions = kb_admin.handle('/kb/documents', {}, db, None)[1]['documents'][0]['versions']
        self.assertEqual([v['review'] for v in versions], [{'total': 3, 'done': 1}, None])

    def test_restoring_a_never_published_document_makes_it_a_draft_again(self):
        updates = []
        db = self._tables({'kb_documents': [{'current_version_id': None}]}, updates)
        self.assertEqual(kb_admin.handle('/kb/restore', {'document_id': 'd'}, db, None)[1]['status'], 'draft')
        self.assertEqual(updates, [('kb_documents', {'status': 'draft'})])

    def test_review_includes_example_questions_and_the_original_file_can_be_opened(self):
        from types import SimpleNamespace as NS
        db = self._tables({'kb_search_units': [{'section_id': 's', 'content': 'Magkano?'}, {'section_id': 's', 'content': 'How much?'}], 'kb_document_versions': [{'storage_path': 'd/1/x.pdf'}]}, [])
        self.assertEqual(kb_admin.handle('/kb/review', {'version_id': 'v'}, db, None)[1]['questions'], {'s': ['Magkano?', 'How much?']})
        asked = []
        db.storage = NS(from_=lambda bucket: NS(create_signed_url=lambda path, seconds: asked.append((bucket, path, seconds)) or {'signedURL': 'https://file'}))
        self.assertEqual(kb_admin.handle('/kb/file', {'version_id': 'v'}, db, None)[1], {'url': 'https://file'})
        self.assertEqual(asked, [('kb-originals', 'd/1/x.pdf', 300)])
        db.storage = NS(from_=lambda bucket: None)
        with self.assertRaises(kb_admin.KbError) as ctx:
            kb_admin.handle('/kb/file', {'version_id': 'v'}, db, None)
        self.assertEqual(ctx.exception.status, 404)

    def test_the_list_reports_the_upload_being_read(self):
        import base64
        from unittest import mock
        db, seen = self._tables({}, []), []

        def index(*args, progress=None, **kwargs):
            progress('enrich', 40)
            seen.append(kb_admin.handle('/kb/documents', {}, db, None)[1]['reading'])
            raise ValueError('stop')
        from ingestion import publish
        with mock.patch.object(publish, 'index_document', index), self.assertRaises(kb_admin.KbError):
            kb_admin.handle('/kb/index', {'filename': 'a.txt', 'data': base64.b64encode(b'x').decode(), 'title': 'Guide'}, db, None)
        self.assertEqual(seen, [{'title': 'Guide', 'stage': 'enrich', 'percent': 40}])
        self.assertIsNone(kb_admin.handle('/kb/documents', {}, db, None)[1]['reading'])  # cleared even when the upload fails

    def test_progress_can_be_asked_for_after_the_list(self):
        from contextlib import contextmanager
        rows = {'kb_documents': [{'id': 'd', 'title': 'T'}], 'kb_document_versions': [{'id': 'v', 'document_id': 'd', 'status': 'ready', 'parse_report': {'warnings': ['w'], 'facts': {'s': []}}}],
                'kb_cards': [{'id': '1', 'version_id': 'v', 'section_id': 'a', 'status': 'draft'}]}
        db, used = self._tables(rows, []), []

        @contextmanager
        def connect():
            used.append(1)
            yield db
        version = kb_admin.handle('/kb/documents', {'progress': False}, db, None, connect=connect)[1]['documents'][0]['versions'][0]
        self.assertEqual((version['review'], version['parse_report'], len(used)), (None, {'warnings': ['w']}, 3))  # three jobs, each on its own connection
        self.assertEqual(kb_admin.handle('/kb/progress', {'version_ids': ['v']}, db, None, connect=connect)[1], {'progress': {'v': {'total': 1, 'done': 0}}})
        for bad in (None, 'v', [1], ['v'] * 201):
            with self.assertRaises(kb_admin.KbError):
                kb_admin.handle('/kb/progress', {'version_ids': bad}, db, None)


if __name__ == '__main__':
    unittest.main()
