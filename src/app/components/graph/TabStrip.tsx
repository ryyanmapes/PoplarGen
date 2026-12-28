import { Link } from 'preact-router'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Sub, TabRef } from './dimensions.js'
import { HOME_HREF, packHref, tabHref, tabName } from './dimensions.js'
import { Ico } from './icons.jsx'

/** A data pack that is open, with its dimensions that are open inside of it */
export interface OpenTab {
	tab: TabRef
	dimensions: { id: string, label: string }[]
}

/** How far the pointer moves before a press on a data pack becomes a drag */
const DRAG_START = 6
/** How close to the ends of the strip a drag starts to scroll it, and how fast at most */
const SCROLL_ZONE = 40
const SCROLL_SPEED = 14

/** A drag of a data pack that is going on. Positions are measured along the strip, so scrolling does not change them. */
interface Drag {
	id: string
	from: number
	/** The place it would get when it is let go now */
	to: number
	startX: number
	startScroll: number
	lastX: number
	/** Where the data packs were when the drag started */
	slots: { left: number, width: number }[]
	/** The room that the dragged data pack takes up, including the gap to the next one */
	step: number
	moved: boolean
	frame: number
	stop: () => void
}

interface Props {
	packs: OpenTab[]
	/** The id of the tab of the data pack that is open, or nothing when none is */
	active: string | undefined
	/** The id of the dimension of that data pack that is open, or nothing when the page of the data pack itself is */
	dimension: string | undefined
	/** Whether the home tab is open */
	home: boolean
	/** The view that a dimension opens in when its tab is chosen */
	sub: Sub
	onClosePack: (id: string) => void
	onCloseDimension: (id: string, dimension: string) => void
	/** Puts a data pack at another place among the data packs. The home tab stays first. */
	onMove: (id: string, to: number) => void
}
/**
 * The home tab and the data packs that are open. A data pack is a box with its name and its version of the game,
 * which opens the list of its dimensions, and inside of the box a tab for each of its dimensions that is open.
 */
export function TabStrip({ packs, active, dimension, home, sub, onClosePack, onCloseDimension, onMove }: Props) {
	const strip = useRef<HTMLElement>(null)
	const drag = useRef<Drag>()
	// What is drawn of the drag: how far the data pack is from where it started, and the place it would get
	const [dragging, setDragging] = useState<{ id: string, from: number, to: number, delta: number, step: number }>()
	// The data pack that was moved with the keyboard keeps the focus, and its new place is read out
	const refocus = useRef<string>()
	const [announcement, setAnnouncement] = useState('')
	const latest = useRef({ onMove })
	latest.current = { onMove }

	// With many tabs the strip scrolls, the open one should not be out of sight
	useEffect(() => {
		strip.current?.querySelector('.is-current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
	}, [active, dimension, home, packs.length])

	const order = packs.map(open => open.tab.id).join('\n')
	useEffect(() => {
		const id = refocus.current
		if (id === undefined) return
		refocus.current = undefined
		const link = strip.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(id)}"] .gx-pack-link`)
		if (link && document.activeElement !== link) link.focus()
		link?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
	}, [order])

	useEffect(() => () => drag.current?.stop(), [])

	const startDrag = (e: PointerEvent, id: string) => {
		const nav = strip.current
		// Touch scrolls the strip instead. The close buttons are not handles.
		if (!nav || e.button !== 0 || e.pointerType === 'touch' || drag.current) return
		if ((e.target as Element).closest('.gx-dtab-close')) return
		const elements = Array.from(nav.querySelectorAll<HTMLElement>('[data-tab]'))
		const from = elements.findIndex(el => el.dataset.tab === id)
		if (from < 0 || elements.length < 2) return
		const origin = nav.getBoundingClientRect().left - nav.scrollLeft
		const slots = elements.map(el => {
			const rect = el.getBoundingClientRect()
			return { left: rect.left - origin, width: rect.width }
		})

		const update = () => {
			const d = drag.current
			if (!d) return
			const me = d.slots[d.from]
			const last = d.slots[d.slots.length - 1]
			// The data pack stays among the data packs, so it never passes the home tab
			const delta = Math.max(d.slots[0].left - me.left, Math.min(last.left + last.width - me.left - me.width,
				d.lastX - d.startX + nav.scrollLeft - d.startScroll))
			// A data pack makes room once the dragged one covers half of it
			let to = d.from
			d.slots.forEach((slot, i) => {
				const middle = slot.left + slot.width / 2
				if (i < d.from && me.left + delta < middle) to = Math.min(to, i)
				if (i > d.from && me.left + me.width + delta > middle) to = Math.max(to, i)
			})
			d.to = to
			setDragging(prev => prev && prev.delta === delta && prev.to === to ? prev : { id: d.id, from: d.from, to, delta, step: d.step })
		}

		// Near the ends the strip scrolls, so a data pack can be brought to a place that is out of sight
		const scroll = () => {
			const d = drag.current
			if (!d) return
			d.frame = 0
			const rect = nav.getBoundingClientRect()
			const pull = d.lastX < rect.left + SCROLL_ZONE ? (d.lastX - rect.left - SCROLL_ZONE) / SCROLL_ZONE
				: d.lastX > rect.right - SCROLL_ZONE ? (d.lastX - rect.right + SCROLL_ZONE) / SCROLL_ZONE : 0
			if (pull === 0) return
			const before = nav.scrollLeft
			nav.scrollLeft += Math.max(-1, Math.min(1, pull)) * SCROLL_SPEED
			if (nav.scrollLeft === before) return
			update()
			d.frame = requestAnimationFrame(scroll)
		}

		const onPointerMove = (ev: PointerEvent) => {
			const d = drag.current
			if (!d) return
			d.lastX = ev.clientX
			if (!d.moved) {
				if (Math.abs(ev.clientX - d.startX) < DRAG_START) return
				d.moved = true
			}
			update()
			if (d.frame === 0) d.frame = requestAnimationFrame(scroll)
		}
		const finish = (commit: boolean) => {
			const d = drag.current
			if (!d) return
			d.stop()
			setDragging(undefined)
			if (!d.moved) return
			// Letting go of a data pack that was dragged does not also open it
			const swallow = (ev: MouseEvent) => {
				ev.preventDefault()
				ev.stopPropagation()
			}
			window.addEventListener('click', swallow, { capture: true, once: true })
			setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0)
			if (commit && d.to !== d.from) latest.current.onMove(d.id, d.to)
		}
		const onPointerUp = () => finish(true)
		const onPointerCancel = () => finish(false)
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key !== 'Escape' || !drag.current?.moved) return
			ev.preventDefault()
			finish(false)
		}
		window.addEventListener('pointermove', onPointerMove)
		window.addEventListener('pointerup', onPointerUp)
		window.addEventListener('pointercancel', onPointerCancel)
		window.addEventListener('keydown', onKeyDown, true)

		// The gap between two data packs, which is the same between all of them
		const gap = slots.length > 1 ? slots[1].left - slots[0].left - slots[0].width : 0
		drag.current = {
			id, from, slots,
			to: from,
			startX: e.clientX,
			lastX: e.clientX,
			startScroll: nav.scrollLeft,
			step: slots[from].width + gap,
			moved: false,
			frame: 0,
			stop: () => {
				window.removeEventListener('pointermove', onPointerMove)
				window.removeEventListener('pointerup', onPointerUp)
				window.removeEventListener('pointercancel', onPointerCancel)
				window.removeEventListener('keydown', onKeyDown, true)
				if (drag.current?.frame) cancelAnimationFrame(drag.current.frame)
				drag.current = undefined
			},
		}
	}

	const moveWithKeys = (e: KeyboardEvent, tab: TabRef, index: number) => {
		if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
		e.preventDefault()
		const to = index + (e.key === 'ArrowLeft' ? -1 : 1)
		if (to < 0 || to >= packs.length) return
		refocus.current = tab.id
		setAnnouncement(`${tabName(tab)} moved to place ${to + 1} of ${packs.length}`)
		onMove(tab.id, to)
	}

	/** Lets the middle button close a tab instead of starting to scroll */
	const middle = (close: () => void) => ({
		onMouseDown: (e: MouseEvent) => {
			if (e.button === 1) e.preventDefault()
		},
		onMouseUp: (e: MouseEvent) => {
			if (e.button !== 1) return
			e.stopPropagation()
			close()
		},
	})

	return <nav ref={strip} class={`gx-dtabs${dragging ? ' is-sorting' : ''}`} aria-label="Open data packs and their dimensions"
		onWheel={e => {
			// A mouse wheel moves through the tabs when they do not fit
			if (e.deltaY !== 0 && e.deltaX === 0) e.currentTarget.scrollLeft += e.deltaY
		}}>
		<div class={`gx-dtab gx-dtab-home${home ? ' is-active is-current' : ''}`}>
			<Link class="gx-dtab-link" href={HOME_HREF} draggable={false} aria-current={home ? 'page' : undefined}>
				{Ico.home}
				<span class="gx-dtab-name">Home</span>
			</Link>
		</div>
		{packs.map(({ tab, dimensions }, index) => {
			const label = tabName(tab)
			const locked = tab.kind === 'example'
			const here = tab.id === active
			const listing = here && dimension === undefined
			const description = `${label}, ${locked ? 'read-only example data pack' : 'your data pack'} for Minecraft ${tab.version.label}. Opens the list of its dimensions.`
			const dragged = dragging?.id === tab.id
			// The other data packs step aside to show where the dragged one would land
			const offset = !dragging ? 0
				: dragged ? dragging.delta
					: index < dragging.from && index >= dragging.to ? dragging.step
						: index > dragging.from && index <= dragging.to ? -dragging.step : 0
			return <div key={tab.id} data-tab={tab.id} class={`gx-pack${here ? ' is-active' : ''}${dragged ? ' is-dragged' : ''}`} role="group" aria-label={`${label}, data pack for Minecraft ${tab.version.label}`}
				style={offset !== 0 ? { transform: `translateX(${offset}px)` } : undefined}
				onPointerDown={e => startDrag(e, tab.id)}>
				<div class={`gx-pack-head${listing ? ' is-current' : ''}`} title={dragging ? undefined : description} {...middle(() => onClosePack(tab.id))}>
					<Link class="gx-pack-link" href={packHref(tab)} draggable={false} aria-current={listing ? 'page' : undefined} aria-label={description}
						aria-keyshortcuts="Control+Shift+ArrowLeft Control+Shift+ArrowRight"
						onKeyDown={(e: KeyboardEvent) => moveWithKeys(e, tab, index)}>
						{locked ? Ico.lock : Ico.pack}
						<span class="gx-pack-name">{label}</span>
						<span class="gx-pack-version">{tab.version.label}</span>
					</Link>
					<button type="button" class="gx-dtab-close" aria-label={`Close the data pack ${label}`} data-tip="Close the data pack" data-tip-side="bottom" onClick={() => onClosePack(tab.id)}>
						{Ico.close}
					</button>
				</div>
				{dimensions.length > 0 && <div class="gx-pack-dims" role="list">
					{dimensions.map(dim => {
						const current = here && dim.id === dimension
						return <div key={dim.id} role="listitem" class={`gx-ptab${current ? ' is-active is-current' : ''}`} title={dragging ? undefined : `${dim.id}, a dimension of ${label}`}
							{...middle(() => onCloseDimension(tab.id, dim.id))}>
							<Link class="gx-ptab-link" href={tabHref(tab, dim.id, sub)} draggable={false} aria-current={current ? 'page' : undefined} aria-label={`${dim.id}, a dimension of ${label}`}>
								{Ico.globe}
								<span class="gx-ptab-name">{dim.label}</span>
							</Link>
							<button type="button" class="gx-dtab-close" aria-label={`Close ${dim.label}`} onClick={() => onCloseDimension(tab.id, dim.id)}>
								{Ico.close}
							</button>
						</div>
					})}
				</div>}
			</div>
		})}
		<span class="gx-dtabs-status" role="status">{announcement}</span>
	</nav>
}
