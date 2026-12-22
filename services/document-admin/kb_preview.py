"""Answer a staff test question as if an unpublished version were live. Read-only: nothing is published, logged or changed.

The chatbot reaches the knowledge base through a few database calls. This wrapper answers those calls with the chosen
version's sections mixed into the live ones, so the normal answer path (search, writing, checks, sources) runs unchanged.
Ranking is close to the live search, not identical: the live search ranks inside the database, this one ranks by closeness here.
"""
import json
import math
from types import SimpleNamespace

PAGE = 1000


class _Result:
    def __init__(self, data): self._data = data
    def execute(self): return SimpleNamespace(data=self._data)


def all_rows(query):
    """Every row of a select, past the database's 1,000-row page. `query` builds a fresh query each time."""
    rows, start = [], 0
    while True:
        page = query().range(start, start + PAGE - 1).execute().data or []
        rows += page
        if len(page) < PAGE:
            return rows
        start += PAGE


def _vector(value):
    return json.loads(value) if isinstance(value, str) else value


def _closeness(a, b):
    size = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return sum(x * y for x, y in zip(a, b)) / size if size else 0.0


class DraftDatabase:
    def __init__(self, database, version):
        self._db, self._version, self._loaded = database, version, None

    def table(self, name):
        return self._db.table(name)

    def _load(self):
        if self._loaded is None:
            version_id = self._version['id']
            document = self._db.table('kb_documents').select('title,is_sample').eq('id', self._version['document_id']).limit(1).execute().data[0]
            sections = all_rows(lambda: self._db.table('kb_sections').select('id,heading,context_header,content,page_start').eq('version_id', version_id).order('id'))
            units = all_rows(lambda: self._db.table('kb_search_units').select('id,section_id,kind,language,content,review_state,embedding')
                             .eq('version_id', version_id).neq('review_state', 'hidden').order('id'))
            cards = self._db.table('kb_cards').select('id,section_id,service_name,fee_amount,fee_note,office_hours,processing_time,requirements,steps,office,embedding') \
                .eq('version_id', version_id).eq('status', 'approved').execute().data or []
            for row in units + cards:
                row['embedding'] = _vector(row.get('embedding'))
            self._loaded = document, {s['id']: s for s in sections}, units, cards
        return self._loaded

    def rpc(self, name, args):
        if name == 'kb_log_query':
            return _Result(None)  # a staff preview is not a resident question
        if name == 'kb_search':
            return _Result(self._search(args))
        if name == 'kb_match_card':
            return _Result(self._card(args))
        return self._db.rpc(name, args)

    def _search(self, args):
        document, sections, units, _ = self._load()
        # The live version of this same document would be replaced on publishing, so its sections are left out.
        live = [row for row in self._db.rpc('kb_search', {**args, 'match_sections': 8}).execute().data or [] if row.get('document_title') != document['title']]
        best = {}
        for unit in units:
            if unit['embedding']:
                best[unit['section_id']] = max(best.get(unit['section_id'], -1.0), _closeness(args['query_embedding'], unit['embedding']))
        wording = {u['section_id']: u['content'] for u in units if u['kind'] == 'summary' and u['language'] == 'tl' and u['review_state'] == 'approved'}
        draft = [{'section_id': key, 'document_title': document['title'], 'heading': sections[key]['heading'], 'context_header': sections[key]['context_header'],
                  'content': sections[key]['content'], 'is_sample': document['is_sample'], 'page_start': sections[key]['page_start'],
                  'score': score, 'best_similarity': score, 'summary_tl': wording.get(key)} for key, score in best.items() if key in sections]
        return sorted(live + draft, key=lambda row: -float(row.get('best_similarity') or 0))[:args.get('match_sections', 4)]

    def _card(self, args):
        _, _, _, cards = self._load()
        scored = [({k: v for k, v in card.items() if k not in ('embedding', 'id')} | {'card_id': card['id'], 'similarity': _closeness(args['query_embedding'], card['embedding'])})
                  for card in cards if card['embedding']]
        close = sorted((c for c in scored if c['similarity'] >= 0.78), key=lambda c: -c['similarity'])
        return close[:1] or (self._db.rpc('kb_match_card', args).execute().data or [])


def draft_database(database, version_id):
    """The wrapper for a version that is ready or was replaced; None when that version cannot be previewed."""
    rows = database.table('kb_document_versions').select('id,document_id,status').eq('id', version_id).limit(1).execute().data
    return DraftDatabase(database, rows[0]) if rows and rows[0]['status'] in ('ready', 'superseded', 'published') else None


def locate_sections(database, source_ids):
    """{source id: where it lives} so a source under an answer can open its own section. Best effort."""
    ids = [value.removeprefix('sec-') for value in source_ids if isinstance(value, str) and value.startswith('sec-')]
    if not ids:
        return {}
    try:
        sections = database.table('kb_sections').select('id,heading,version_id').in_('id', ids).execute().data or []
        versions = {v['id']: v['document_id'] for v in database.table('kb_document_versions').select('id,document_id')
                    .in_('id', list({s['version_id'] for s in sections})).execute().data or []}
        return {'sec-' + s['id']: {'section_id': s['id'], 'version_id': s['version_id'], 'document_id': versions.get(s['version_id']), 'heading': s['heading']} for s in sections}
    except Exception:
        return {}
