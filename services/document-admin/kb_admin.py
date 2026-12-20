"""Knowledge base v2 routes for the Web Admin document service (kb_ tables). Called only after the role check."""
import base64
import binascii

MAX_BYTES = 20 * 1024 * 1024
ALLOWED = ('.pdf', '.txt')


class KbError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


def handle(path, payload, database, models):
    """Return (status, body). `database` must be able to write (server-side credentials)."""
    from ingestion import publish
    if path == '/kb/index':
        filename = payload.get('filename')
        if not isinstance(filename, str) or not filename.lower().endswith(ALLOWED):
            raise KbError(400, 'Upload a PDF or TXT file.')
        try:
            data = base64.b64decode(payload.get('data', ''), validate=True)
        except (binascii.Error, ValueError):
            raise KbError(400, 'The file could not be read.')
        if not data or len(data) > MAX_BYTES:
            raise KbError(413, 'Upload a PDF or TXT file up to 20 MB.')
        title = (payload.get('title') or '').strip()[:180] or None
        try:
            return 200, publish.index_document(database, models, filename, data, title=title, doc_type=(payload.get('doc_type') or None))
        except ValueError as error:
            raise KbError(422, str(error))
    if path == '/kb/documents':
        # An upload that crashed (power cut, closed window) must not sit as "Processing" forever.
        try:
            from datetime import datetime, timedelta, timezone
            stale = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()
            database.table('kb_document_versions').update({'status': 'failed'}).eq('status', 'processing').lt('created_at', stale).execute()
        except Exception:
            pass  # cleaning up must never stop the list from loading
        docs = database.table('kb_documents').select('id,title,doc_type,is_sample,status,current_version_id,updated_at').order('updated_at', desc=True).execute().data
        versions = database.table('kb_document_versions').select('id,document_id,version_no,status,health_score,page_count,created_at,published_at,parse_report').order('version_no', desc=True).execute().data
        by_doc = {}
        for v in versions:
            by_doc.setdefault(v['document_id'], []).append(v)
        return 200, {'documents': [{**d, 'versions': by_doc.get(d['id'], [])} for d in docs]}
    if path == '/kb/review':
        version_id = payload.get('version_id')
        if not isinstance(version_id, str):
            raise KbError(400, 'Choose a version.')
        sections = database.table('kb_sections').select('id,ord,heading,content,context_header,summary,is_boilerplate,page_start').eq('version_id', version_id).order('ord').execute().data
        cards = database.table('kb_cards').select('id,section_id,service_name,fee_amount,fee_note,office_hours,processing_time,requirements,steps,office,status').eq('version_id', version_id).execute().data
        return 200, {'sections': sections, 'cards': cards}
    if path == '/kb/card':
        card_id, approve = payload.get('card_id'), payload.get('approve')
        if not isinstance(card_id, str) or not isinstance(approve, bool):
            raise KbError(400, 'Choose a card and a decision.')
        database.table('kb_cards').update({'status': 'approved' if approve else 'retired'}).eq('id', card_id).execute()
        return 200, {'card_id': card_id, 'status': 'approved' if approve else 'retired'}
    if path == '/kb/publish':
        if not isinstance(payload.get('version_id'), str):
            raise KbError(400, 'Choose a version.')
        publish.publish(database, payload['version_id'])
        return 200, {'published': payload['version_id']}
    if path == '/kb/rollback':
        if not isinstance(payload.get('document_id'), str):
            raise KbError(400, 'Choose a document.')
        publish.rollback(database, payload['document_id'])
        return 200, {'rolled_back': payload['document_id']}
    if path == '/kb/unanswered':
        rows = database.table('kb_query_log').select('created_at,question_text,language').eq('outcome', 'not_documented') \
            .not_.is_('question_text', 'null').order('created_at', desc=True).limit(200).execute().data
        counts = {}
        for row in rows:
            key = ' '.join(str(row.get('question_text') or '').lower().split())
            if key:
                item = counts.setdefault(key, {'question': row['question_text'].strip(), 'times': 0, 'last_asked': row['created_at']})
                item['times'] += 1
        return 200, {'questions': sorted(counts.values(), key=lambda item: (-item['times'], item['last_asked']), reverse=False)[:50]}
    if path == '/kb/try':
        question = payload.get('question')
        if not isinstance(question, str) or not question.strip() or len(question) > 500:
            raise KbError(400, 'Type a question of up to 500 characters.')
        import config
        import kb_retrieval
        try:
            # The same search residents use: only published, live content is found.
            found = kb_retrieval.retrieve_v2(question.strip(), database, models, 4, 0.0, log=False)
        except Exception:
            raise KbError(502, 'The search could not run. Check that the AI server and the database are running.') from None
        return 200, {'results': [{'document': p.source, 'page': p.page, 'similarity': round(float(p.similarity), 3),
                                  'passes': float(p.similarity) >= config.SIMILARITY_THRESHOLD, 'text': p.content[:600]} for p in found]}
    if path in {'/kb/archive', '/kb/restore'}:
        doc_id = payload.get('document_id')
        if not isinstance(doc_id, str):
            raise KbError(400, 'Choose a document.')
        current = database.table('kb_documents').select('current_version_id').eq('id', doc_id).limit(1).execute().data
        if not current:
            raise KbError(404, 'This document no longer exists. Refresh the list.')
        version_id = current[0].get('current_version_id')
        live = path == '/kb/restore'
        if version_id:
            database.table('kb_search_units').update({'is_live': live}).eq('version_id', version_id).execute()
        database.table('kb_documents').update({'status': 'published' if live else 'archived'}).eq('id', doc_id).execute()
        return 200, {'document_id': doc_id, 'status': 'published' if live else 'archived'}
    raise KbError(404, 'Unknown knowledge base action.')
