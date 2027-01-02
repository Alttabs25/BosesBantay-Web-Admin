import { createContext, startTransition, useContext, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core'
import { ChevronLeft, ChevronRight, GripVertical, X } from 'lucide-react'
import { titleOf } from './BarangayBotDocs'

export const TOP = 3
const SETTLE = 300 // how long a document takes to land
const GLIDE = 'cubic-bezier(.22,1,.36,1)' // quick to leave, slows into place, no bounce
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** The list after name is put at a place. The others move down, and one pushed past third place is taken off. */
export function ranked(names, name, place) {
  const list = names.filter(item => item !== name)
  list.splice(Math.min(place, list.length), 0, name)
  return { names: list.slice(0, TOP), out: list[TOP] }
}

/** Picks up on a press that moves, but not from a button or a menu. A finger scrolls the page, except on the handle. */
class Press extends PointerSensor {
  static activators = [{ eventName: 'onPointerDown', handler: ({ nativeEvent: event }) =>
    event.isPrimary && !event.button && !event.target.closest('input, label, a, .bb-menu, .bb-fold, button:not(.bb-doc-name)') && (event.pointerType !== 'touch' || Boolean(event.target.closest('.bb-grip3'))) }]
}

const Drag = createContext({})
// The places are set side by side with a transform, so they are measured where they are seen.
const seen = node => { const { top, left, right, bottom, width, height } = node.getBoundingClientRect(); return { top, left, right, bottom, width, height } }
const MEASURE = { draggable: { measure: seen }, droppable: { measure: seen } }

/** The place under the pointer: the nearest of the three, as long as the pointer is near the top three at all. */
const nearest = ({ pointerCoordinates: at, droppableRects, droppableContainers }) => {
  const spots = droppableContainers.map(spot => ({ id: spot.id, rect: droppableRects.get(spot.id) })).filter(spot => spot.rect)
  if (!at || !spots.length) return []
  const inside = at.x > Math.min(...spots.map(s => s.rect.left)) - 24 && at.x < Math.max(...spots.map(s => s.rect.right)) + 24 && at.y > Math.min(...spots.map(s => s.rect.top)) - 40 && at.y < Math.max(...spots.map(s => s.rect.bottom)) + 24
  if (!inside) return []
  const away = ({ rect }) => Math.hypot(at.x - rect.left - rect.width / 2, at.y - rect.top - rect.height / 2)
  return [spots.sort((a, b) => away(a) - away(b))[0]]
}

// A document taken from the library shrinks to a tile, which has to sit under the pointer and not where the card began.
const underPointer = ({ active, activatorEvent, draggingNodeRect: rect, transform }) => !rect || !activatorEvent || active?.data.current?.top ? transform
  : { ...transform, x: transform.x + activatorEvent.clientX - rect.left - 24, y: transform.y + activatorEvent.clientY - rect.top - 32 }

/** Anything that can be picked up and put in the top three. */
export function Lift({ name, movable, top = false, as: Tag = 'li', className, style, children }) {
  const { held } = useContext(Drag)
  const { setNodeRef, listeners } = useDraggable({ id: `${top ? 'top' : 'doc'}:${name}`, data: { name, top }, disabled: !movable })
  return <Tag ref={setNodeRef} {...(movable ? listeners : {})} className={`${className}${held === name ? ' held' : ''}`} style={style}>{children}</Tag>
}

/** Holds the dragging for the top three and the library under it. While a document moves, only this and the tiles are drawn again. */
export function TopArea({ names, files, onPlace, onRemove, children }) {
  const [held, setHeld] = useState(null), [over, setOver] = useState(null), [size, setSize] = useState(null)
  const [landed, setLanded] = useState(null), [landing, setLanding] = useState(false) // the order after a drop, while the document is still on its way
  const waiting = useRef(null), timer = useRef(null), target = useRef(null), after = useRef(null)
  const sensors = useSensors(useSensor(Press, { activationConstraint: { distance: 5 } }))
  const shown = landed ?? names
  // The page itself is much bigger, so it is only told once the document is at rest.
  const tell = () => { const run = waiting.current; waiting.current = null; run?.() }
  const arrive = () => { clearTimeout(timer.current); if (after.current) setLanded(after.current); after.current = null; setHeld(null); setLanding(false); if (waiting.current) timer.current = setTimeout(tell, 80) }

  const start = ({ active }) => {
    clearTimeout(timer.current); after.current = null; tell()
    const spot = document.querySelector('.bb-spot')?.getBoundingClientRect()
    target.current = null
    setSize(spot ? { width: spot.width, height: spot.height } : null); setHeld(active.data.current.name); setOver(null); setLanding(false)
  }
  const move = ({ over }) => setOver(over ? Number(over.id) : null)
  const end = ({ active, over }) => {
    const { name, top } = active.data.current, others = shown.filter(item => item !== name)
    const place = over ? Math.min(Number(over.id), others.length) : top ? 'off' : null
    target.current = place === 'off' ? 'off' : place == null ? (top ? 'home' : 'back') : document.querySelectorAll('.bb-spot')[place].getBoundingClientRect()
    setOver(null); setLanding(true)
    if (place != null) {
      // A tile being taken off stays in the page until it has faded, or there would be nothing to animate.
      if (place === 'off') after.current = others; else setLanded(ranked(shown, name, place).names)
      waiting.current = () => startTransition(() => { setLanded(null); if (place === 'off') onRemove(name); else onPlace(name, place) })
    }
    timer.current = setTimeout(arrive, calm() ? 0 : SETTLE + 100) // in case there was nowhere to move, so nothing was animated
  }
  const cancel = ({ active }) => { target.current = active.data.current.top ? 'home' : 'back'; setOver(null); setLanding(true); timer.current = setTimeout(arrive, calm() ? 0 : SETTLE + 100) }

  // Glides from where it was let go to its place, laying itself flat on the way, so the real tile takes over without a change.
  const drop = { duration: calm() ? 0 : SETTLE, easing: GLIDE,
    sideEffects: ({ dragOverlay }) => {
      const tile = dragOverlay.node.querySelector('.bb-tile'), rest = tile && getComputedStyle(tile).getPropertyValue('--sh-1')
      tile?.animate([{ transform: 'none', boxShadow: rest || 'none' }], { duration: calm() ? 0 : SETTLE, easing: GLIDE, fill: 'forwards' })
      return arrive
    },
    keyframes: ({ transform, dragOverlay }) => {
      const at = ({ x, y }) => `translate3d(${x}px, ${y}px, 0)`, from = transform.initial, to = target.current
      if (to === 'off') return [{ transform: at(from), opacity: 1 }, { transform: at(from), opacity: 0 }]
      if (to === 'home' || !to) return [{ transform: at(from) }, { transform: at(transform.final) }]
      if (to === 'back') return [{ transform: at(from), opacity: 1 }, { transform: at(transform.final), opacity: 0 }]
      return [{ transform: at(from) }, { transform: at({ x: from.x + to.left - dragOverlay.rect.left, y: from.y + to.top - dragOverlay.rect.top }) }]
    } }

  const file = files.find(entry => entry.name === held), number = over != null ? over + 1 : shown.indexOf(held) + 1
  return <DndContext sensors={sensors} autoScroll={{ threshold: { x: 0, y: 0.15 } }} measuring={MEASURE} collisionDetection={nearest} modifiers={[underPointer]} onDragStart={start} onDragOver={move} onDragEnd={end} onDragCancel={cancel}>
    <Drag.Provider value={{ held, over, landing: landing && !after.current, names: shown }}>{children}</Drag.Provider>
    {createPortal(<DragOverlay className="bb-lift bb-theme" style={size ?? undefined} dropAnimation={drop} zIndex={70}>
      {held && file && <div className="bb-tile">{number > 0 && <b>{number}</b>}<span className="bb-row3-name"><strong>{titleOf(held)}</strong>{!file.inUse && <small>Turned off, hidden from residents</small>}</span></div>}
    </DragOverlay>, document.body)}
  </DndContext>
}

function Spot({ place, empty }) {
  const { held, over } = useContext(Drag)
  const { setNodeRef } = useDroppable({ id: String(place) })
  return <div ref={setNodeRef} aria-hidden="true" className={`bb-spot${over === place ? ' over' : ''}`} style={{ '--at': place }}><b>{place + 1}</b>{empty && <span>{held ? 'Drop here' : 'Empty'}</span>}</div>
}

/** Up to three documents, in the order residents will see them. names: what is ranked now. */
export function Rank({ files, may, saved, note, onPlace, onRemove }) {
  const { held, over, landing, names } = useContext(Drag)
  // While a document is held, the others are shown where they would be if it were let go now.
  const order = held == null || landing ? names : typeof over === 'number' ? ranked(names, held, over).names : names.filter(item => item !== held)
  return <section className={`bb-top3${held ? ' aiming' : ''}`} aria-label="Top three documents">
    <header><h4>Top three</h4><p>{may ? 'Drag a document here. The phone app shows these first.' : 'The Captain or the Administrator chooses these.'}</p><span className="bb-top3-note" role="status">{note}</span></header>
    {!saved && <p className="bb-note warn">You can try it here, but nothing is saved until the database change is approved.</p>}
    <div className="bb-top3-stage">
      {Array.from({ length: TOP }, (_, place) => <Spot key={place} place={place} empty={!order[place]} />)}
      {/* The tiles keep their order in the page and only their position changes, so each one can slide. */}
      <ul>{[...names].sort().map(name => {
        const place = order.indexOf(name), file = files.find(entry => entry.name === name), title = titleOf(name), at = names.indexOf(name)
        return <Lift key={name} name={name} top movable={may} className={`bb-row3${place < 0 ? ' gone' : ''}`} style={{ '--at': place < 0 ? at : place }}>
          <b>{(place < 0 ? at : place) + 1}</b>
          <span className="bb-row3-name"><strong title={title}>{title}</strong>{!file.inUse && <small>Turned off, hidden from residents</small>}</span>
          {may && <span className="bb-row3-acts">
            <span className="bb-grip3" aria-hidden="true"><GripVertical size={15} /></span>
            <button type="button" aria-label={`Move ${title} up`} title="Move earlier" disabled={!at} onClick={() => onPlace(name, at - 1)}><ChevronLeft size={15} /></button>
            <button type="button" aria-label={`Move ${title} down`} title="Move later" disabled={at === names.length - 1} onClick={() => onPlace(name, at + 1)}><ChevronRight size={15} /></button>
            <button type="button" aria-label={`Take ${title} off the top three`} title="Take off" onClick={() => onRemove(name)}><X size={15} /></button></span>}
        </Lift>
      })}</ul>
    </div>
  </section>
}
