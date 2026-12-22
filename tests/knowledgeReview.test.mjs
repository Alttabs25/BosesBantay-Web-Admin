import test from 'node:test'
import assert from 'node:assert/strict'
import { compareVersions, diffWords, sampleQuestions, documentState, joinWrapped, markText, nextWaiting, progressOf, reviewItems, sameTitle, titleFromFile } from '../src/lib/knowledgeReview.js'

const v = (version_no, status) => ({ id: `v${version_no}`, version_no, status })
const doc = (versions, status = 'published') => ({ id: 'd', title: 'Guide', status, versions })
const data = {
  sections: [{ id: 'a', content: '' }, { id: 'b', content: '' }, { id: 'c', content: '' }, { id: 'd', content: '' }],
  cards: [{ id: 'c1', section_id: 'a', status: 'approved' }, { id: 'c2', section_id: 'b', status: 'draft' }, { id: 'c3', section_id: 'c', status: 'retired' }],
  tagalog: [{ id: 't1', section_id: 'a', review_state: 'auto' }, { id: 't3', section_id: 'c', review_state: 'hidden' }],
  tagalog_warnings: { a: ['Length'] }, uncovered: { b: ['200'] }, enrich_errors: {},
}

test('a document is placed by what still needs doing', () => {
  assert.equal(documentState(doc([v(1, 'published')])).group, 'live')
  assert.deepEqual([documentState(doc([v(1, 'published'), v(2, 'ready')])).group, documentState(doc([v(1, 'published'), v(2, 'ready')])).version.id], ['review', 'v2'])
  assert.equal(documentState(doc([v(1, 'ready'), v(2, 'published')])).group, 'live', 'a draft older than the live version is not work')
  assert.equal(documentState(doc([v(1, 'published'), v(2, 'failed')])).group, 'live')
  assert.equal(documentState(doc([v(1, 'failed')])).state, 'failed')
  assert.equal(documentState(doc([v(1, 'processing')])).state, 'processing')
  assert.equal(documentState(doc([v(1, 'published')], 'archived')).group, 'archived')
})

test('a section is finished only when nothing in it waits, and decisions not to use count as finished', () => {
  const items = reviewItems(data)
  assert.deepEqual(items.map(i => i.state), ['todo', 'todo', 'done', 'none'])
  assert.deepEqual(items.map(i => i.flagged), [true, true, false, false])
  assert.deepEqual(progressOf(items), { total: 3, done: 1 })
  assert.equal(reviewItems(data, new Set(['t3']))[2].state, 'todo', 'Tagalog just written still needs a person')
  assert.equal(nextWaiting(items, 'b').id, 'a')
  assert.equal(nextWaiting(reviewItems({ ...data, tagalog: [] }), 'b'), null)
})

test('found facts and missed figures are marked without changing the text', () => {
  const content = 'Fee: PHP 50\nfor residents. Surcharge 1,500.00 and 15000, 50.'
  const parts = markText(content, [{ quote: 'PHP 50 for residents' }, { quote: 'not in the text' }], ['1500'])
  assert.equal(parts.map(p => p.text).join(''), content)
  assert.deepEqual(parts.filter(p => p.kind).map(p => [p.kind, p.text]), [['fact', 'PHP 50\nfor residents'], ['missed', '1,500.00']])
  assert.deepEqual(markText('Open 10:00 AM', [], ['10:00']).filter(p => p.kind).map(p => p.text), ['10:00'])
  assert.deepEqual(markText('a (b', [{ quote: '(b' }]).at(-1), { text: '(b', kind: 'fact' })
})

test('names come from files and match existing documents', () => {
  assert.equal(titleFromFile('Barangay_Noise-Ordinance.PDF'), 'Barangay Noise Ordinance')
  assert.equal(sameTitle([doc([])], ' guide ').id, 'd')
  assert.equal(sameTitle([doc([])], ''), null)
})

test('lines cut by the page are joined, while lists and sentences stay apart', () => {
  const long = 'Requirements: one valid ID or a birth certificate, proof of address such as a'
  assert.equal(joinWrapped(`${long}\nutility bill\nFee: PHP 50`), `${long} utility bill\nFee: PHP 50`)
  assert.equal(joinWrapped(`${long}.\nNext`), `${long}.\nNext`)
  assert.equal(joinWrapped(`${long}\n- item\n\nEnd`), `${long}\n- item\n\nEnd`)
})

test('a new version is compared with the live one', () => {
  const s = (id, heading, content, is_boilerplate = false) => ({ id, heading, content, is_boilerplate })
  const result = compareVersions([s('1', 'Fees', 'PHP 75'), s('2', 'Hours', '8 to\n5'), s('3', 'Pets', 'Register')], [s('a', 'Hours', '8 to 5'), s('b', 'FEES', 'PHP 50'), s('c', 'Tents', 'Rent'), s('d', 'Footer', 'x', true)])
  assert.deepEqual(result, { changes: { 1: { kind: 'changed', before: 'PHP 50' }, 3: { kind: 'new' } }, removed: ['Tents'] })
})

test('word differences rebuild both texts', () => {
  const before = 'The fee is PHP 50 for residents only', after = 'The fee is PHP 75 for all residents'
  const parts = diffWords(before, after)
  const side = kind => parts.filter(p => p.kind !== kind).map(p => p.text).join(' ')
  assert.deepEqual([side('added'), side('removed')], [before, after])
  assert.deepEqual(parts.slice(0, 3), [{ text: 'The fee is PHP', kind: '' }, { text: '50', kind: 'removed' }, { text: '75', kind: 'added' }])
  assert.deepEqual(diffWords('a b', 'a b'), [{ text: 'a b', kind: '' }])
  assert.deepEqual(diffWords('', 'new'), [{ text: 'new', kind: 'added' }])
})

test('ready-made questions come from different sections', () => {
  const sections = Array.from({ length: 8 }, (_, i) => ({ id: i }))
  const picked = sampleQuestions({ sections, questions: Object.fromEntries(sections.map(({ id }) => [id, [`q${id}`]])) })
  assert.deepEqual(picked, ['q0', 'q2', 'q4', 'q6'])
  assert.deepEqual(sampleQuestions(null), [])
  assert.deepEqual(sampleQuestions({ sections: [{ id: 1 }], questions: { 1: ['a', 'b', 'c'] } }), ['a', 'b', 'c'])
})
