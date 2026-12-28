import type { Dir } from '../features/util.js'
import { CLOCKWISE, fullId, int, isObj, list, OPPOSITE, shortId, STEP } from '../features/util.js'
import type { ParsedTemplate, TemplateJigsaw } from '../templates.js'
import { betweenInclusive, JavaRandom, largeFeatureRandom, positionSeed, shuffle } from './random.js'
import type { Box, HeightSource, StructureData, WorldHeights } from './types.js'

/**
 * Puts a jigsaw structure together the way the game does: a first piece from the start pool, and then
 * for every jigsaw block of every piece a piece from the pool that the jigsaw names, as long as it fits.
 * The steps and the random numbers are those of JigsawPlacement of the game, so the same seed gives
 * the same pieces at the same places.
 */

type Json = Record<string, unknown>

export type Projection = 'rigid' | 'terrain_matching'

/** A piece that a pool can give */
export type PoolElement =
	| { kind: 'empty', projection: 'rigid' }
	| {
		kind: 'single',
		projection: Projection,
		id: string,
		/** Nothing when the template does not exist, which the game takes for a template without blocks */
		template: ParsedTemplate | undefined,
		/** The old kind of piece, of which the air does not take away what is there */
		legacy: boolean,
		processors: unknown[],
		/** What the piece itself says about water, when it does */
		liquid: string | undefined,
	}
	| { kind: 'feature', projection: Projection, feature: unknown }
	| { kind: 'list', projection: Projection, elements: PoolElement[] }

const EMPTY_ELEMENT: PoolElement = { kind: 'empty', projection: 'rigid' }
const EMPTY_POOL = 'minecraft:empty'

export interface Pool {
	id: string
	/** The pieces, each as often as its weight says */
	templates: PoolElement[]
	fallback: string
	maxSize?: number
}

/** A jigsaw block of a piece, where it is in the world */
interface Jig {
	x: number
	y: number
	z: number
	front: Dir
	top: Dir
	info: Pick<TemplateJigsaw, 'name' | 'target' | 'pool' | 'rollable' | 'placementPriority' | 'selectionPriority'>
}

/** Where two pieces meet, which the terrain is shaped towards */
export interface Junction {
	x: number
	groundY: number
	z: number
	deltaY: number
}

export interface Piece {
	element: PoolElement
	/** Where the corner of its template is */
	x: number
	y: number
	z: number
	/** How many quarter turns clockwise it is turned */
	turns: number
	box: Box
	/** How far above the bottom of its box the ground is */
	groundLevelDelta: number
	junctions: Junction[]
}

export type Adaptation = 'none' | 'bury' | 'beard_thin' | 'beard_box' | 'encapsulate'

export interface Assembly {
	pieces: Piece[]
	/** The box around all of its pieces */
	box: Box
	adaptation: Adaptation
	/** Whether blocks that can hold water do so where they are placed in water */
	waterlogging: boolean
	/** Whether putting it together was stopped because it had too many pieces */
	capped: boolean
}

/** More pieces than any structure of the game has. A structure that goes on after this many is cut off. */
const MAX_PIECES = 3000

// === Turning ===

/** A position after quarter turns clockwise around the origin */
export function turnXZ(x: number, z: number, turns: number): [number, number] {
	return turns === 0 ? [x, z] : turns === 1 ? [-z, x] : turns === 2 ? [-x, -z] : [z, -x]
}

function turnDir(dir: Dir, turns: number): Dir {
	let result = dir
	for (let i = 0; i < turns; i += 1) result = CLOCKWISE[result]
	return result
}

function asDir(word: string | undefined, fallback: Dir): Dir {
	return word !== undefined && word in STEP ? word as Dir : fallback
}

/** The box of a template that stands with its corner at a position */
export function templateBox(size: readonly [number, number, number], x: number, y: number, z: number, turns: number): Box {
	// A template without blocks has a corner at -1, as in the game
	const [cx, cz] = turnXZ(size[0] - 1, size[2] - 1, turns)
	const cy = size[1] - 1
	return {
		minX: x + Math.min(0, cx), minY: y + Math.min(0, cy), minZ: z + Math.min(0, cz),
		maxX: x + Math.max(0, cx), maxY: y + Math.max(0, cy), maxZ: z + Math.max(0, cz),
	}
}

const NO_SIZE: [number, number, number] = [0, 0, 0]

function union(a: Box, b: Box): Box {
	return {
		minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), minZ: Math.min(a.minZ, b.minZ),
		maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY), maxZ: Math.max(a.maxZ, b.maxZ),
	}
}

function boxOf(element: PoolElement, x: number, y: number, z: number, turns: number): Box {
	if (element.kind === 'single') return templateBox(element.template?.size ?? NO_SIZE, x, y, z, turns)
	if (element.kind === 'list') {
		const boxes = element.elements.filter(e => e.kind !== 'empty').map(e => boxOf(e, x, y, z, turns))
		if (boxes.length > 0) return boxes.reduce(union)
	}
	return { minX: x, minY: y, minZ: z, maxX: x, maxY: y, maxZ: z }
}

function contains(box: Box, x: number, y: number, z: number) {
	return x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY && z >= box.minZ && z <= box.maxZ
}

// The jigsaws of a template for each rotation, with the corner of the template at the origin
const turnedJigsaws = new WeakMap<ParsedTemplate, Jig[][]>()

function jigsawsOf(template: ParsedTemplate, turns: number): Jig[] {
	let all = turnedJigsaws.get(template)
	if (!all) {
		all = []
		turnedJigsaws.set(template, all)
	}
	all[turns] ??= template.jigsaws.map(jigsaw => {
		const [x, z] = turnXZ(jigsaw.x, jigsaw.z, turns)
		const words = jigsaw.orientation.split('_')
		return { x, y: jigsaw.y, z, front: turnDir(asDir(words[0], 'north'), turns), top: turnDir(asDir(words[1], 'up'), turns), info: jigsaw }
	})
	return all[turns]
}

/** What a piece that is a feature has for a jigsaw: one that points down, which a jigsaw above it attaches to */
const FEATURE_JIGSAW: Jig['info'] = { name: 'minecraft:bottom', target: EMPTY_POOL, pool: EMPTY_POOL, rollable: true, placementPriority: 0, selectionPriority: 0 }

/** The jigsaws of a piece in the order in which the game tries them */
function shuffledJigsaws(element: PoolElement, x: number, y: number, z: number, turns: number, random: JavaRandom): Jig[] {
	if (element.kind === 'list') return element.elements.length > 0 ? shuffledJigsaws(element.elements[0], x, y, z, turns, random) : []
	if (element.kind === 'feature') return [{ x, y, z, front: 'down', top: 'south', info: FEATURE_JIGSAW }]
	if (element.kind !== 'single' || !element.template) return []
	const turned = jigsawsOf(element.template, turns)
	const jigsaws = new Array<Jig>(turned.length)
	// This runs for every piece that is tried, so nothing is copied that stays as it is
	const moved = x !== 0 || y !== 0 || z !== 0
	let ranked = false
	for (let i = 0; i < turned.length; i += 1) {
		const jig = turned[i]
		jigsaws[i] = moved ? { x: jig.x + x, y: jig.y + y, z: jig.z + z, front: jig.front, top: jig.top, info: jig.info } : jig
		if (jig.info.selectionPriority !== turned[0].info.selectionPriority) ranked = true
	}
	shuffle(jigsaws, random)
	// The ones that are to be tried first go first, and the rest keep the order of the shuffle
	return ranked ? jigsaws.sort((a, b) => b.info.selectionPriority - a.info.selectionPriority) : jigsaws
}

/** Takes the random numbers that mixing the jigsaws of a piece takes, for a piece that is not looked at */
function skipJigsaws(element: PoolElement, random: JavaRandom) {
	if (element.kind === 'list') {
		if (element.elements.length > 0) skipJigsaws(element.elements[0], random)
	} else if (element.kind === 'single' && element.template) {
		for (let i = element.template.jigsaws.length; i > 1; i -= 1) random.nextInt(i)
	}
}

function canAttach(source: Jig, target: Jig) {
	return source.front === OPPOSITE[target.front] && (source.info.rollable || source.top === target.top) && source.info.target === target.info.name
}

// === Pools ===

function projectionOf(value: unknown): Projection {
	return value === 'terrain_matching' ? 'terrain_matching' : 'rigid'
}

/**
 * The pools of what structures refer to, read once. Asking for a pool also asks for the files of its
 * templates. `loading` tells that a file was still being read, which makes everything that was put
 * together since then a guess that has to be made again once the files are there.
 */
export class PoolSource {
	loading = false
	/** What is missing, in words */
	readonly notes = new Set<string>()
	private readonly pools = new Map<string, Pool | undefined>()
	private readonly reached = new Set<string>()

	constructor(readonly data: StructureData) {}

	get(id: string): Pool | undefined {
		if (this.pools.has(id)) return this.pools.get(id)
		const json = this.data.pool(id)
		let pool: Pool | undefined
		if (isObj(json)) {
			pool = this.parse(id, json)
		} else if (id === EMPTY_POOL) {
			pool = { id, templates: [], fallback: EMPTY_POOL }
		} else {
			this.notes.add(`the template pool ${id} does not exist`)
		}
		this.pools.set(id, pool)
		return pool
	}

	/** Reads a pool that is written out where its id would be */
	parse(id: string, json: Json): Pool {
		const templates: PoolElement[] = []
		for (const entry of list(json.elements)) {
			if (!isObj(entry)) continue
			const element = this.element(entry.element)
			const weight = Math.max(1, Math.min(150, int(entry.weight, 1)))
			for (let i = 0; i < weight; i += 1) templates.push(element)
		}
		return { id, templates, fallback: typeof json.fallback === 'string' ? fullId(json.fallback) : EMPTY_POOL }
	}

	private element(json: unknown): PoolElement {
		if (!isObj(json)) return EMPTY_ELEMENT
		const projection = projectionOf(json.projection)
		const type = shortId(json.element_type)
		if (type === 'single_pool_element' || type === 'legacy_single_pool_element') {
			const id = typeof json.location === 'string' ? fullId(json.location) : ''
			const found = id === '' ? undefined : this.data.template(id)
			if (found === 'loading') this.loading = true
			else if (found === undefined) this.notes.add(`the template ${id || 'without an id'} does not exist`)
			return {
				kind: 'single', projection, id,
				template: found === 'loading' ? undefined : found,
				legacy: type === 'legacy_single_pool_element',
				processors: this.processors(json.processors),
				liquid: typeof json.override_liquid_settings === 'string' ? json.override_liquid_settings : undefined,
			}
		}
		if (type === 'feature_pool_element') return { kind: 'feature', projection, feature: json.feature }
		if (type === 'list_pool_element') {
			// What the list says about following the terrain goes for everything in it
			const within = (element: PoolElement): PoolElement => element.kind === 'empty' ? element
				: element.kind === 'list' ? { ...element, projection, elements: element.elements.map(within) } : { ...element, projection }
			return { kind: 'list', projection, elements: list(json.elements).map(e => within(this.element(e))) }
		}
		if (type !== 'empty_pool_element') this.notes.add(`a piece of the type ${type || '(none)'} cannot be placed`)
		return EMPTY_ELEMENT
	}

	/** The processors of a piece: the id of a list, a list, or an object that holds the list */
	private processors(value: unknown): unknown[] {
		if (typeof value === 'string') {
			const found = this.data.processorList(fullId(value))
			if (found === undefined) this.notes.add(`the processor list ${fullId(value)} does not exist`)
			return this.processors(found)
		}
		if (Array.isArray(value)) return value
		return isObj(value) && Array.isArray(value.processors) ? value.processors : []
	}

	/** The height of the highest piece of a pool */
	maxSize(pool: Pool): number {
		pool.maxSize ??= pool.templates.reduce((max, element) => {
			if (element.kind === 'empty') return max
			const box = boxOf(element, 0, 0, 0, 0)
			return Math.max(max, box.maxY - box.minY + 1)
		}, 0)
		return pool.maxSize
	}

	/**
	 * Asks for the files of every template that can be reached from some pools, through the jigsaws of the
	 * templates that are read already. This way the files are read together, and not one after another
	 * as pieces are put together.
	 */
	reach(ids: string[]) {
		const queue = [...ids]
		// Pools name each other in circles, and one with a file that is still being read is not done with
		const seen = new Set<string>()
		for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
			if (this.reached.has(id) || seen.has(id)) continue
			seen.add(id)
			// A jigsaw can name a pool that only exists as another name for a pool, which is nothing to tell about
			if (!this.pools.has(id) && id !== EMPTY_POOL && !isObj(this.data.pool(id))) continue
			const pool = this.get(id)
			// A pool with a file that is still being read is looked at again the next time
			if (!pool) continue
			queue.push(pool.fallback)
			let known = true
			const walk = (element: PoolElement) => {
				if (element.kind === 'list') element.elements.forEach(walk)
				if (element.kind !== 'single') return
				if (!element.template) {
					if (this.data.template(element.id) === 'loading') known = false
					return
				}
				for (const jigsaw of element.template.jigsaws) queue.push(jigsaw.pool)
			}
			new Set(pool.templates).forEach(walk)
			if (known) this.reached.add(id)
		}
	}
}

// === What a structure says ===

/** A height that is given from the bottom or the top of the world */
function anchorY(anchor: unknown, world: WorldHeights): number {
	if (!isObj(anchor)) return 0
	if (typeof anchor.absolute === 'number') return Math.trunc(anchor.absolute)
	if (typeof anchor.above_bottom === 'number') return world.minY + Math.trunc(anchor.above_bottom)
	if (typeof anchor.below_top === 'number') return world.maxY - 1 - Math.trunc(anchor.below_top)
	return 0
}

/** Picks a height the way the height providers of the game do, with the same numbers */
function sampleHeight(provider: unknown, random: JavaRandom, world: WorldHeights): number {
	if (!isObj(provider)) return 0
	const type = shortId(provider.type)
	if (type === '') return anchorY(provider, world)
	if (type === 'constant') return anchorY(provider.value, world)
	if (type === 'weighted_list') {
		const entry = pickWeighted(list(provider.distribution), random)
		return sampleHeight(isObj(entry) ? entry.data : undefined, random, world)
	}
	const min = anchorY(provider.min_inclusive, world)
	const max = anchorY(provider.max_inclusive, world)
	switch (type) {
		case 'uniform':
			return min > max ? min : random.nextInt(max - min + 1) + min
		case 'biased_to_bottom': {
			const inner = Math.max(1, int(provider.inner, 1))
			if (max - min - inner + 1 <= 0) return min
			return random.nextInt(random.nextInt(max - min - inner + 1) + inner) + min
		}
		case 'very_biased_to_bottom': {
			const inner = Math.max(1, int(provider.inner, 1))
			if (max - min - inner + 1 <= 0) return min
			const a = betweenInclusive(random, min + inner, max)
			const b = betweenInclusive(random, min, a - 1)
			return betweenInclusive(random, min, b - 1 + inner)
		}
		case 'trapezoid': {
			if (min > max) return min
			const range = max - min
			const plateau = int(provider.plateau, 0)
			if (plateau >= range) return random.nextInt(range + 1) + min
			const side = Math.trunc((range - plateau) / 2)
			return min + random.nextInt(range - side + 1) + random.nextInt(side + 1)
		}
		default:
			return min
	}
}

/** Picks one of a list of `{ data, weight }` by weight */
function pickWeighted(entries: unknown[], random: JavaRandom): unknown {
	const weights = entries.map(entry => isObj(entry) ? Math.max(0, int(entry.weight, 1)) : 0)
	const total = weights.reduce((sum, weight) => sum + weight, 0)
	if (total <= 0) return undefined
	let left = random.nextInt(total)
	for (let i = 0; i < entries.length; i += 1) {
		left -= weights[i]
		if (left < 0) return entries[i]
	}
	return undefined
}

/**
 * The pools that stand in for other pools in one structure. The game picks them with numbers that
 * follow from the seed and from where the structure starts.
 */
function aliasLookup(bindings: unknown, x: number, y: number, z: number, seed: bigint): (id: string) => string {
	const all = list(bindings)
	if (all.length === 0) return id => id
	const random = new JavaRandom(positionSeed(x, y, z) ^ new JavaRandom(seed).nextLong())
	const map = new Map<string, string>()
	const resolve = (binding: unknown) => {
		if (!isObj(binding)) return
		const type = shortId(binding.type)
		if (type === 'direct') {
			if (typeof binding.alias === 'string' && typeof binding.target === 'string') map.set(fullId(binding.alias), fullId(binding.target))
		} else if (type === 'random') {
			const entry = pickWeighted(list(binding.targets), random)
			if (typeof binding.alias === 'string' && isObj(entry) && typeof entry.data === 'string') map.set(fullId(binding.alias), fullId(entry.data))
		} else if (type === 'random_group') {
			const entry = pickWeighted(list(binding.groups), random)
			if (isObj(entry)) list(entry.data).forEach(resolve)
		}
	}
	all.forEach(resolve)
	return id => map.get(id) ?? id
}

/** Every pool that one of the pools of a structure can stand for */
function aliasTargets(bindings: unknown): string[] {
	const result: string[] = []
	const walk = (binding: unknown) => {
		if (!isObj(binding)) return
		if (typeof binding.target === 'string') result.push(fullId(binding.target))
		for (const entry of list(binding.targets)) {
			if (isObj(entry) && typeof entry.data === 'string') result.push(fullId(entry.data))
		}
		for (const entry of list(binding.groups)) {
			if (isObj(entry)) list(entry.data).forEach(walk)
		}
	}
	list(bindings).forEach(walk)
	return result
}

/** The heightmaps of the game, as the two kinds that exist before the world is built */
function heightmapOf(value: unknown): 'WORLD_SURFACE_WG' | 'OCEAN_FLOOR_WG' | undefined {
	if (typeof value !== 'string') return undefined
	return value.startsWith('OCEAN_FLOOR') ? 'OCEAN_FLOOR_WG' : 'WORLD_SURFACE_WG'
}

export function adaptationOf(structure: unknown): Adaptation {
	const value = isObj(structure) ? structure.terrain_adaptation : undefined
	return value === 'bury' || value === 'beard_thin' || value === 'beard_box' || value === 'encapsulate' ? value : 'none'
}

// === Putting it together ===

/** The room that is left for pieces: a box, less the boxes of the pieces that are in it already */
interface Free {
	base: Box
	taken: Box[]
}

function fits(free: Free, box: Box) {
	const { base } = free
	if (box.minX < base.minX || box.maxX > base.maxX || box.minY < base.minY || box.maxY > base.maxY || box.minZ < base.minZ || box.maxZ > base.maxZ) return false
	for (const other of free.taken) {
		if (box.minX <= other.maxX && box.maxX >= other.minX && box.minZ <= other.maxZ && box.maxZ >= other.minZ && box.minY <= other.maxY && box.maxY >= other.minY) return false
	}
	return true
}

interface Waiting {
	piece: Piece
	free: Free
	depth: number
}

/** The pieces that still have their jigsaws to look at: the ones with the highest priority first, and of those the oldest */
class Queue {
	private readonly byPriority = new Map<number, Waiting[]>()

	add(item: Waiting, priority: number) {
		const items = this.byPriority.get(priority)
		if (items) items.push(item)
		else this.byPriority.set(priority, [item])
	}

	next(): Waiting | undefined {
		let highest: number | undefined
		for (const [priority, items] of this.byPriority) {
			if (items.length > 0 && (highest === undefined || priority > highest)) highest = priority
		}
		return highest === undefined ? undefined : this.byPriority.get(highest)!.shift()
	}
}

/**
 * Puts the structure together that starts in a chunk. Nothing when the game would not make one there.
 * `structure` is the JSON of a structure of the type jigsaw. When `pools.loading` is set afterwards,
 * files were missing and the result is not the one that the game gives.
 */
export function assemble(structure: Json, pools: PoolSource, seed: bigint, chunkX: number, chunkZ: number, heights: HeightSource, world: WorldHeights): Assembly | undefined {
	const modern = pools.data.format === 'modern'
	const random = largeFeatureRandom(seed, chunkX, chunkZ)
	const posX = chunkX * 16
	const posY = sampleHeight(structure.start_height, random, world)
	const posZ = chunkZ * 16

	const aliases = modern ? aliasLookup(structure.pool_aliases, posX, posY, posZ, seed) : (id: string) => id
	const maxDepth = Math.max(0, Math.min(modern ? 20 : 7, int(structure.size, 0)))
	const distance = structure.max_distance_from_center
	const reach = isObj(distance)
		? { horizontal: int(distance.horizontal, 80), vertical: int(distance.vertical, 4064) }
		: { horizontal: int(distance, 80), vertical: int(distance, 80) }
	const expansionHack = structure.use_expansion_hack === true
	const padding = !modern ? { bottom: 0, top: 0 }
		: isObj(structure.dimension_padding) ? { bottom: int(structure.dimension_padding.bottom, 0), top: int(structure.dimension_padding.top, 0) }
			: { bottom: int(structure.dimension_padding, 0), top: int(structure.dimension_padding, 0) }

	// A pool can be written out where its id would be
	const startId = typeof structure.start_pool === 'string' ? fullId(structure.start_pool) : ''
	const given = isObj(structure.start_pool) ? pools.parse('', structure.start_pool) : pools.get(startId)
	pools.reach([startId, aliases(startId), ...(given ? [given.fallback] : []), ...aliasTargets(structure.pool_aliases)].filter(id => id !== ''))
	if (isObj(structure.start_pool) && given) {
		for (const element of new Set(given.templates)) {
			if (element.kind === 'single' && element.template) pools.reach(element.template.jigsaws.map(jigsaw => jigsaw.pool))
		}
	}

	const turns = random.nextInt(4)
	const startPool = (startId !== '' && aliases(startId) !== startId ? pools.get(aliases(startId)) : undefined) ?? given
	if (!startPool || startPool.templates.length === 0) return undefined
	const first = startPool.templates[random.nextInt(startPool.templates.length)]
	if (first.kind === 'empty') return undefined

	let anchorX = posX
	let anchorY = posY
	let anchorZ = posZ
	if (typeof structure.start_jigsaw_name === 'string') {
		const name = fullId(structure.start_jigsaw_name)
		const jig = shuffledJigsaws(first, posX, posY, posZ, turns, random).find(j => j.info.name === name)
		if (!jig) {
			if (!pools.loading) pools.notes.add(`a piece of the start pool has no jigsaw with the name ${name}`)
			return undefined
		}
		anchorX = jig.x
		anchorY = jig.y
		anchorZ = jig.z
	}
	const deltaY = anchorY - posY
	const startX = posX - (anchorX - posX)
	const startZ = posZ - (anchorZ - posZ)
	const start: Piece = {
		element: first, x: startX, y: posY - deltaY, z: startZ, turns,
		box: boxOf(first, startX, posY - deltaY, startZ, turns),
		groundLevelDelta: 1,
		junctions: [],
	}
	// The game halves the sum of whole numbers, which rounds towards zero
	const middleX = Math.trunc((start.box.maxX + start.box.minX) / 2)
	const middleZ = Math.trunc((start.box.maxZ + start.box.minZ) / 2)
	const heightmap = heightmapOf(structure.project_start_to_heightmap)
	const groundY = heightmap ? posY + heights(middleX, middleZ, heightmap) : start.y
	const lift = groundY - (start.box.minY + start.groundLevelDelta)
	start.y += lift
	start.box.minY += lift
	start.box.maxY += lift
	if ((padding.bottom !== 0 || padding.top !== 0) && (start.box.minY < world.minY + padding.bottom || start.box.maxY > world.maxY - 1 - padding.top)) return undefined

	const pieces = [start]
	let capped = false
	if (maxDepth > 0) {
		const centerY = groundY + deltaY
		const free: Free = {
			base: modern ? {
				minX: middleX - reach.horizontal, maxX: middleX + reach.horizontal,
				minY: Math.max(centerY - reach.vertical, world.minY + padding.bottom),
				maxY: Math.min(centerY + reach.vertical + 1, world.maxY - padding.top) - 1,
				minZ: middleZ - reach.horizontal, maxZ: middleZ + reach.horizontal,
			} : {
				minX: middleX - reach.horizontal, maxX: middleX + reach.horizontal,
				minY: centerY - reach.horizontal, maxY: centerY + reach.horizontal,
				minZ: middleZ - reach.horizontal, maxZ: middleZ + reach.horizontal,
			},
			taken: [{ ...start.box }],
		}
		const queue = new Queue()
		queue.add({ piece: start, free, depth: 0 }, 0)

		for (let waiting = queue.next(); waiting !== undefined && !capped; waiting = queue.next()) {
			const { piece, depth } = waiting
			const { box } = piece
			const parentRigid = piece.element.projection === 'rigid'
			// The room inside of this piece, for the pieces that go into it
			let interior: Free | undefined

			jigsaws: for (const jig of shuffledJigsaws(piece.element, piece.x, piece.y, piece.z, piece.turns, random)) {
				const step = STEP[jig.front]
				const targetX = jig.x + step[0]
				const targetY = jig.y + step[1]
				const targetZ = jig.z + step[2]
				const relY = jig.y - box.minY
				let surface: number | undefined

				const pool = pools.get(aliases(jig.info.pool))
				if (!pool || (pool.templates.length === 0 && pool.id !== EMPTY_POOL)) continue
				const fallback = pools.get(pool.fallback)
				if (!fallback || (fallback.templates.length === 0 && fallback.id !== EMPTY_POOL)) continue

				let space = waiting.free
				if (contains(box, targetX, targetY, targetZ)) {
					interior ??= { base: { ...box }, taken: [] }
					space = interior
				}
				const candidates: PoolElement[] = []
				if (depth !== maxDepth) candidates.push(...shuffle([...pool.templates], random))
				candidates.push(...shuffle([...fallback.templates], random))

				// A piece that fits nowhere at this jigsaw does not fit the next time that the pool gives it either
				const failed = new Set<PoolElement>()
				for (const candidate of candidates) {
					if (candidate.kind === 'empty') break
					const again = failed.has(candidate)
					const candidateRigid = candidate.projection === 'rigid'
					for (const rotation of shuffle([0, 1, 2, 3], random)) {
						// The game mixes the jigsaws of a piece before it finds out that the piece failed here before
						if (again) {
							skipJigsaws(candidate, random)
							continue
						}
						const theirs = shuffledJigsaws(candidate, 0, 0, 0, rotation, random)
						const atOrigin = boxOf(candidate, 0, 0, 0, rotation)
						let expansion = 0
						if (expansionHack && atOrigin.maxY - atOrigin.minY + 1 <= 16) {
							// Houses of old villages get room above them for what their jigsaws put inside of them
							for (const other of theirs) {
								const s = STEP[other.front]
								if (!contains(atOrigin, other.x + s[0], other.y + s[1], other.z + s[2])) continue
								const inner = pools.get(aliases(other.info.pool))
								const innerFallback = inner ? pools.get(inner.fallback) : undefined
								expansion = Math.max(expansion, inner ? pools.maxSize(inner) : 0, innerFallback ? pools.maxSize(innerFallback) : 0)
							}
						}
						for (const other of theirs) {
							if (!canAttach(jig, other)) continue
							const x = targetX - other.x
							const y = targetY - other.y
							const z = targetZ - other.z
							const placed = boxOf(candidate, x, y, z, rotation)
							const dy = relY - other.y + step[1]
							let minY: number
							if (parentRigid && candidateRigid) {
								minY = box.minY + dy
							} else {
								surface ??= heights(jig.x, jig.z, 'WORLD_SURFACE_WG')
								minY = surface - other.y
							}
							const shift = minY - placed.minY
							placed.minY += shift
							placed.maxY += shift
							if (expansion > 0) placed.maxY = placed.minY + Math.max(expansion + 1, placed.maxY - placed.minY)
							if (!fits(space, placed)) continue

							space.taken.push(placed)
							const childDelta = candidateRigid ? piece.groundLevelDelta - dy : 1
							const child: Piece = { element: candidate, x, y: y + shift, z, turns: rotation, box: placed, groundLevelDelta: childDelta, junctions: [] }
							let junctionY: number
							if (parentRigid) {
								junctionY = box.minY + relY
							} else if (candidateRigid) {
								junctionY = minY + other.y
							} else {
								surface ??= heights(jig.x, jig.z, 'WORLD_SURFACE_WG')
								junctionY = surface + Math.trunc(dy / 2)
							}
							piece.junctions.push({ x: targetX, groundY: junctionY - relY + piece.groundLevelDelta, z: targetZ, deltaY: dy })
							child.junctions.push({ x: jig.x, groundY: junctionY - other.y + childDelta, z: jig.z, deltaY: -dy })
							pieces.push(child)
							if (pieces.length >= MAX_PIECES) capped = true
							if (depth + 1 <= maxDepth) queue.add({ piece: child, free: space, depth: depth + 1 }, jig.info.placementPriority)
							continue jigsaws
						}
					}
					failed.add(candidate)
				}
			}
		}
	}

	return {
		pieces,
		box: pieces.map(piece => piece.box).reduce(union),
		adaptation: adaptationOf(structure),
		waterlogging: structure.liquid_settings !== 'ignore_waterlogging',
		capped,
	}
}
