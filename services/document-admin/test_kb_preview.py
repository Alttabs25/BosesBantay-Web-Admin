import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kb_preview  # noqa: E402

ROWS = {'kb_document_versions': [{'id': 'v2', 'document_id': 'd', 'status': 'ready'}],
        'kb_documents': [{'title': 'Guide', 'is_sample': False}],
        'kb_sections': [{'id': 's1', 'heading': 'Fees', 'context_header': 'Guide', 'content': 'PHP 75', 'page_start': 2, 'version_id': 'v2'}],
        'kb_search_units': [{'id': 'u1', 'section_id': 's1', 'kind': 'piece', 'language': None, 'content': 'PHP 75', 'review_state': 'auto', 'embedding': '[1, 0]'},
                            {'id': 'u2', 'section_id': 's1', 'kind': 'summary', 'language': 'tl', 'content': 'PHP 75 po.', 'review_state': 'auto', 'embedding': [0, 1]}],
        'kb_cards': [{'id': 'c1', 'section_id': 's1', 'service_name': 'Fees', 'embedding': '[1, 0]'}]}


class Table:
    def __init__(self, name): self.name = name
    def __getattr__(self, name): return lambda *a, **k: self
    def update(self, *a): raise AssertionError('a preview must never write')
    insert = delete = upsert = update
    def execute(self): return SimpleNamespace(data=[dict(r) for r in ROWS[self.name]])


class Database:
    def __init__(self): self.calls = []
    def table(self, name): return Table(name)
    def rpc(self, name, args):
        self.calls.append(name)
        live = [{'section_id': 'old', 'document_title': 'Guide', 'best_similarity': 0.9}, {'section_id': 'other', 'document_title': 'Ordinance', 'best_similarity': 0.5}]
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=live if name == 'kb_search' else []))


class PreviewTests(unittest.TestCase):
    def test_draft_sections_replace_the_live_version_of_the_same_document(self):
        real = Database()
        draft = kb_preview.draft_database(real, 'v2')
        found = draft.rpc('kb_search', {'query_embedding': [1, 0], 'query_text': 'fee', 'match_sections': 4}).execute().data
        self.assertEqual([r['section_id'] for r in found], ['s1', 'other'])
        self.assertEqual((found[0]['content'], found[0]['page_start'], found[0]['summary_tl']), ('PHP 75', 2, None))  # unapproved Tagalog is not used as wording
        self.assertEqual(draft.rpc('kb_match_card', {'query_embedding': [1, 0], 'query_text': 'fee'}).execute().data[0]['card_id'], 'c1')

    def test_nothing_is_logged(self):
        real = Database()
        kb_preview.draft_database(real, 'v2').rpc('kb_log_query', {'p_question': 'x'}).execute()
        self.assertEqual(real.calls, [])

    def test_versions_still_being_read_cannot_be_previewed(self):
        ROWS['kb_document_versions'][0]['status'] = 'processing'
        try: self.assertIsNone(kb_preview.draft_database(Database(), 'v2'))
        finally: ROWS['kb_document_versions'][0]['status'] = 'ready'

    def test_sources_point_to_their_section(self):
        self.assertEqual(kb_preview.locate_sections(Database(), ['sec-s1', 'chunk-9'])['sec-s1'], {'section_id': 's1', 'version_id': 'v2', 'document_id': 'd', 'heading': 'Fees'})
        self.assertEqual(kb_preview.locate_sections(Database(), []), {})


if __name__ == '__main__':
    unittest.main()
