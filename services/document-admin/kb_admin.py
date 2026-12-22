"""Knowledge base v2 routes for the Web Admin document service (kb_ tables). Called only after the role check."""
import base64
import binascii
from concurrent.futures import ThreadPoolExecutor

MAX_BYTES = 20 * 1024 * 1024
ALLOWED = ('.pdf', '.txt')


class KbError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


READING = {}  # {'title', 'stage', 'percent'} of the upload running now; one at a time, because uploads hold the service lock


def _together(database, connect, *jobs):
    """Run independent database jobs side by side, each on its own connection; in turn when there is only one."""
    if connect is None:
        return [job(database) for job in jobs]

    def run(job):
        with connect() as own:
            return job(own)
    with ThreadPoolExecutor(max_workers=len(jobs)) as workers:
        return list(workers.map(run, jobs))


def handle(path, payload, database, models, connect=None):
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
        READING.update(title=title or filename, stage='parse', percent=0)
        try:
            return 200, publish.index_document(database, models, filename, data, title=title, doc_type=(payload.get('doc_type') or None),
                                               progress=lambda stage, percent: READING.update(stage=stage, percent=percent))
        except ValueError as error:
            raise KbError(422, str(error))
        finally:
            READING.clear()
    if path == '/kb/documents':
        # Taken before the query: a version must not look unread after its progress has already been cleared.
        reading = dict(READING) or None

        def close_stuck(db):
            # An upload that crashed (power cut, closed window) must not sit as "Processing" forever.
            try:
                from datetime import datetime, timedelta, timezone
                stale = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()
                db.table('kb_document_versions').update({'status': 'failed'}).eq('status', 'processing').lt('created_at', stale).execute()
            except Exception:
                pass  # cleaning up must never stop the list from loading
        _, docs, versions = _together(database, connect, close_stuck,
            lambda db: db.table('kb_documents').select('id,title,doc_type,is_sample,status,current_version_id,updated_at').order('updated_at', desc=True).execute().data,
            lambda db: db.table('kb_document_versions').select('id,document_id,version_no,status,health_score,page_count,created_at,published_at,parse_report').order('version_no', desc=True).execute().data)
        by_doc = {}
        for v in versions:
            # The list only shows the warnings; the rest of the report belongs to the review.
            by_doc.setdefault(v['document_id'], []).append({**v, 'parse_report': {'warnings': (v.get('parse_report') or {}).get('warnings') or []}})
        # The screen asks for the list first and the review counts after, so the names are not kept waiting.
        progress = {} if payload.get('progress') is False else _review_progress(database, [v['id'] for v in versions if v['status'] in ('ready', 'published')], connect)
        return 200, {'documents': [{**d, 'versions': [{**v, 'review': progress.get(v['id'])} for v in by_doc.get(d['id'], [])]} for d in docs], 'reading': reading}
    if path == '/kb/progress':
        ids = payload.get('version_ids')
        if not isinstance(ids, list) or len(ids) > 200 or any(not isinstance(item, str) for item in ids):
            raise KbError(400, 'Choose the versions.')
        return 200, {'progress': _review_progress(database, ids, connect)}
    if path == '/kb/review':
        version_id = payload.get('version_id')
        if not isinstance(version_id, str):
            raise KbError(400, 'Choose a version.')
        sections, cards, tagalog, asked, reports = _together(database, connect,
            lambda db: db.table('kb_sections').select('id,ord,heading,content,context_header,summary,is_boilerplate,page_start').eq('version_id', version_id).order('ord').execute().data,
            lambda db: db.table('kb_cards').select('id,section_id,service_name,fee_amount,fee_note,office_hours,processing_time,requirements,steps,office,status').eq('version_id', version_id).execute().data,
            lambda db: db.table('kb_search_units').select('id,section_id,content,is_live,review_state').eq('version_id', version_id).eq('kind', 'summary').eq('language', 'tl').execute().data,
            lambda db: db.table('kb_search_units').select('section_id,content').eq('version_id', version_id).eq('kind', 'question').order('id').execute().data,
            lambda db: db.table('kb_document_versions').select('parse_report').eq('id', version_id).limit(1).execute().data)
        questions = {}
        for row in asked:
            questions.setdefault(row['section_id'], []).append(row['content'])
        report = (reports or [{}])[0].get('parse_report') or {}
        return 200, {'sections': sections, 'cards': cards, 'tagalog': tagalog, 'tagalog_warnings': report.get('tagalog') or {}, 'enrich_errors': report.get('enrich_errors') or {},
                     'facts': report.get('facts') or {}, 'uncovered': report.get('uncovered') or {}, 'questions': questions}
    if path == '/kb/file':
        # A short-lived link to the file exactly as it was uploaded.
        if not isinstance(payload.get('version_id'), str):
            raise KbError(400, 'Choose a version.')
        rows = database.table('kb_document_versions').select('storage_path').eq('id', payload['version_id']).limit(1).execute().data
        try:
            signed = database.storage.from_('kb-originals').create_signed_url(rows[0]['storage_path'], 300)
            return 200, {'url': signed.get('signedURL') or signed['signedUrl']}
        except Exception:
            raise KbError(404, 'The original file is not available.') from None
    if path == '/kb/card':
        card_id, approve = payload.get('card_id'), payload.get('approve')
        if not isinstance(card_id, str) or not isinstance(approve, bool):
            raise KbError(400, 'Choose a card and a decision.')
        change = {'status': 'approved' if approve else 'retired'}
        if payload.get('fields') is not None:
            change.update(_card_correction(card_id, payload['fields'], database, models))
        database.table('kb_cards').update(change).eq('id', card_id).execute()
        return 200, {'card_id': card_id, 'status': change['status']}
    if path == '/kb/tagalog':
        return _tagalog_edit(payload, database, models)
    if path == '/kb/tagalog-fill':
        return _tagalog_fill(payload, database, models)
    if path == '/kb/card-all':
        version_id = payload.get('version_id')
        if not isinstance(version_id, str):
            raise KbError(400, 'Choose a version.')
        # Every draft card was already checked against its section text by code at upload; this is the staff approval for all of them at once.
        drafts = database.table('kb_cards').select('id').eq('version_id', version_id).eq('status', 'draft').execute().data
        if drafts:
            database.table('kb_cards').update({'status': 'approved'}).eq('version_id', version_id).eq('status', 'draft').execute()
        return 200, {'approved': len(drafts)}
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
        import kb_preview
        places = kb_preview.locate_sections(database, [p.source_id for p in found])
        return 200, {'results': [{'document': p.source, 'page': p.page, 'similarity': round(float(p.similarity), 3),
                                  'passes': float(p.similarity) >= config.SIMILARITY_THRESHOLD, 'text': p.content[:600], **places.get(p.source_id, {})} for p in found]}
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
            query = database.table('kb_search_units').update({'is_live': live}).eq('version_id', version_id)
            if live:
                query = query.neq('review_state', 'hidden')  # restoring never brings back what staff hid
            query.execute()
        # A document that was never published goes back to being a draft, not to "published" with nothing live.
        status = 'archived' if not live else 'published' if version_id else 'draft'
        database.table('kb_documents').update({'status': status}).eq('id', doc_id).execute()
        return 200, {'document_id': doc_id, 'status': status}
    raise KbError(404, 'Unknown knowledge base action.')


def _review_progress(database, version_ids, connect=None):
    """{version id: {'total', 'done'}}: sections with something to approve, and how many have nothing left to approve."""
    from kb_preview import all_rows
    if not version_ids:
        return {}
    try:
        cards, wording = _together(database, connect,
            lambda db: all_rows(lambda: db.table('kb_cards').select('id,version_id,section_id,status').in_('version_id', version_ids).order('id')),
            lambda db: all_rows(lambda: db.table('kb_search_units').select('id,version_id,section_id,review_state').in_('version_id', version_ids)
                                .eq('kind', 'summary').eq('language', 'tl').order('id')))
    except Exception:
        return {}  # progress is a convenience; the list must load without it
    waiting = {}
    for row in cards + wording:
        sections = waiting.setdefault(row['version_id'], {})
        sections[row['section_id']] = sections.get(row['section_id'], False) or row.get('status') == 'draft' or row.get('review_state') == 'auto'
    return {version: {'total': len(sections), 'done': sum(not open_ for open_ in sections.values())} for version, sections in waiting.items()}


CARD_TEXT = {'service_name': 180, 'fee': 300, 'office_hours': 200, 'processing_time': 200, 'office': 200}
CARD_LISTS = ('requirements', 'steps')
FIELD_NAMES = {'fee': 'fee', 'office_hours': 'office hours', 'processing_time': 'processing time', 'office': 'office', 'requirements': 'requirement', 'steps': 'step'}


def _card_correction(card_id, fields, database, models):
    """Staff corrections to a card, held to the same rule as the AI: every value must be in the document's own text."""
    from ingestion.index_local import embed, PREFIX_DOC
    from ingestion.publish import _fee
    from ingestion.verify import claim_supported
    if not isinstance(fields, dict) or set(fields) - set(CARD_TEXT) - set(CARD_LISTS) \
            or any(not isinstance(fields.get(key, ''), str) or len(fields.get(key, '')) > limit for key, limit in CARD_TEXT.items()) \
            or any(not isinstance(fields.get(key, []), list) or len(fields.get(key, [])) > 30 or any(not isinstance(item, str) or len(item) > 300 for item in fields.get(key, [])) for key in CARD_LISTS):
        raise KbError(400, 'Check the details and try again.')
    text = {key: ' '.join(fields.get(key, '').split()) for key in CARD_TEXT}
    lists = {key: [' '.join(item.split()) for item in fields.get(key, []) if item.strip()] for key in CARD_LISTS}
    if not text['service_name']:
        raise KbError(422, 'Enter the name of the service.')
    if not any(text[key] for key in CARD_TEXT if key != 'service_name') and not any(lists.values()):
        raise KbError(422, 'Enter at least one detail, or choose Do not use.')
    cards = database.table('kb_cards').select('id,section_id,service_name').eq('id', card_id).limit(1).execute().data
    if not cards:
        raise KbError(404, 'These details no longer exist. Refresh the page.')
    section = (database.table('kb_sections').select('heading,content').eq('id', cards[0]['section_id']).limit(1).execute().data or [{}])[0]
    source = f"{section.get('heading') or ''}\n{section.get('content') or ''}"
    for key, value in [(k, text[k]) for k in CARD_TEXT if k != 'service_name' and text[k]] + [(k, item) for k in CARD_LISTS for item in lists[k]]:
        if not claim_supported(value, source):
            raise KbError(422, f'The {FIELD_NAMES[key]} "{value[:80]}" is not in this section of the document.')
    change = {'service_name': text['service_name'], 'fee_note': text['fee'] or None, 'fee_amount': _fee(text['fee']),
              **{key: text[key] or None for key in ('office_hours', 'processing_time', 'office')}, **lists}
    if text['service_name'] != cards[0]['service_name']:
        change['embedding'] = [float(x) for x in embed(models, [text['service_name']], PREFIX_DOC)[0]]
    return change


def _version(database, version_id):
    rows = database.table('kb_document_versions').select('id,document_id,status,parse_report').eq('id', version_id).limit(1).execute().data
    if not rows:
        raise KbError(404, 'That version was not found.')
    return rows[0]


def _tagalog_edit(payload, database, models):
    """Save staff wording for a section's Tagalog summary and decide whether residents may see it."""
    from ingestion.verify import check_tagalog
    from ingestion.index_local import embed, PREFIX_DOC
    unit_id, text, approve = payload.get('unit_id'), payload.get('text'), payload.get('approve')
    if not isinstance(unit_id, str) or not isinstance(approve, bool) or not isinstance(text, str) or not text.strip() or len(text) > 600:
        raise KbError(400, 'Write the Tagalog summary (up to 600 characters) and choose approve or hide.')
    units = database.table('kb_search_units').select('id,section_id,version_id,content').eq('id', unit_id).limit(1).execute().data
    if not units:
        raise KbError(404, 'That summary was not found.')
    unit = units[0]
    section = database.table('kb_sections').select('content,summary').eq('id', unit['section_id']).limit(1).execute().data[0]
    clean, warnings = check_tagalog(text, section['content'], section.get('summary') or '')
    if not clean:
        raise KbError(422, warnings[0] if warnings else 'This summary cannot be used.')
    # review_state is what publish, rollback and restore respect: a hidden summary stays hidden, and only an approved one is used as approved wording.
    change = {'is_live': approve and _version(database, unit['version_id'])['status'] == 'published', 'review_state': 'approved' if approve else 'hidden'}
    if clean != unit['content']:
        change.update(content=clean, embedding=[float(x) for x in embed(models, [clean], PREFIX_DOC)[0]])
    database.table('kb_search_units').update(change).eq('id', unit_id).execute()
    return 200, {'unit_id': unit_id, 'is_live': change['is_live'], 'review_state': change['review_state'], 'warnings': warnings}


def _tagalog_fill(payload, database, models):
    """Write Tagalog summaries for sections of an older upload that have none. They stay hidden until staff approve each one."""
    import uuid
    from ingestion import enrich
    from ingestion.index_local import embed, PREFIX_DOC
    version_id = payload.get('version_id')
    if not isinstance(version_id, str):
        raise KbError(400, 'Choose a version.')
    version = _version(database, version_id)
    title = (database.table('kb_documents').select('title').eq('id', version['document_id']).limit(1).execute().data or [{}])[0].get('title', '')
    sections = database.table('kb_sections').select('id,heading,content,summary,is_boilerplate,search_weight').eq('version_id', version_id).execute().data
    done = {u['section_id'] for u in database.table('kb_search_units').select('section_id').eq('version_id', version_id)
            .eq('kind', 'summary').eq('language', 'tl').execute().data}
    report = dict(version.get('parse_report') or {})
    warnings = dict(report.get('tagalog') or {})
    rows, texts = [], []
    for section in sections:
        if section['is_boilerplate'] or section['id'] in done:
            continue
        try:
            text, notes = enrich.tagalog_summary(section, models, title, section.get('summary') or '')
        except Exception:
            text, notes = '', ['The AI could not write this one; try again later.']
        if notes:
            warnings[section['id']] = notes
        if text:
            rows.append({'id': str(uuid.uuid4()), 'section_id': section['id'], 'version_id': version_id, 'kind': 'summary', 'language': 'tl',
                         'content': text, 'search_weight': section.get('search_weight') or 1.0, 'is_live': False, 'review_state': 'hidden'})
            texts.append(text)
    if rows:
        for row, vector in zip(rows, embed(models, texts, PREFIX_DOC)):
            row['embedding'] = [float(x) for x in vector]
        database.table('kb_search_units').insert(rows).execute()
    report['tagalog'] = warnings
    database.table('kb_document_versions').update({'parse_report': report}).eq('id', version_id).execute()
    return 200, {'written': len(rows), 'flagged': len(warnings)}
