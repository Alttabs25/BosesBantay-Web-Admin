import { documentRequest } from './documentAdmin'

/** What was last loaded, so going back shows content at once while it is checked again in the background. */
const remembered = new Map()
const inFlight = new Map()
let owner = null

const keyOf = (path, body) => `${path} ${JSON.stringify(body)}`

/** Nothing loaded for one person is shown to another. */
export function ownedBy(user) { if (owner !== user) { owner = user; remembered.clear(); inFlight.clear() } }
export const recall = (path, body) => remembered.get(keyOf(path, body))
export const remember = (path, body, value) => remembered.set(keyOf(path, body), value)

/** A read request. The same one asked twice at once is sent once; `fresh` skips a reply already on its way. */
export function read(path, body, { fresh = false } = {}) {
  const key = keyOf(path, body)
  if (!fresh && inFlight.has(key)) return inFlight.get(key)
  const request = documentRequest(path, body)
    .then(result => { if (inFlight.get(key) === request) remembered.set(key, result); return result })
    .finally(() => { if (inFlight.get(key) === request) inFlight.delete(key) })
  inFlight.set(key, request)
  return request
}
