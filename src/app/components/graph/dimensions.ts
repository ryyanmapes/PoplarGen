import { useEffect, useState } from 'preact/hooks'
import type { VersionId } from '../../services/index.js'
import type { ExtraFile } from './extraFiles.js'
import { extraFilesOf } from './extraFiles.js'
import type { DimensionData, ExamplePack, GraphPreset, Graphs, GraphVersion } from './presets.js'
import { asOneBiome, blankDimension, DEFAULT_EXAMPLE, findVersion, GRAPH_VERSIONS } from './presets.js'
import { dropSession } from './session.js'
import { newId } from './store.js'
import type { StructureEntry } from './structures/types.js'
import { DEFAULT_SPREAD } from './structures/types.js'
import type { TemplateMeta } from './templates.js'
import type { GDoc } from './types.js'

/** The list of data packs that people made themselves, without their contents */
const INDEX_KEY = 'misode_graph_dimensions'
/** Each data pack is stored on its own, so saving one does not rewrite the others */
const RECORD_PREFIX = 'misode_graph_dimension:'
/** What was stored of a dimension before it became a data pack with that one dimension, kept once in case the change went wrong */
const BACKUP_PREFIX = 'misode_graph_before_packs:'
/** The data packs that are open, each with its open dimensions. Before data packs had tabs of their own this was a list of tab ids. */
const TABS_KEY = 'misode_graph_tabs'
/** The graphs of the single "Custom" entry that each version had before there were dimensions */
const OLD_GRAPHS_KEY = 'misode_graph_v2'

/** The views in which a dimension has several things with an id that each open in a tab of their own */
export type ItemKind = 'noise' | 'density' | 'material' | 'carver' | 'template' | 'pool' | 'structure' | 'feature' | 'placer'

export const ITEM_KINDS: ItemKind[] = ['noise', 'density', 'material', 'carver', 'template', 'pool', 'structure', 'feature', 'placer']

/** Where a data pack keeps each kind of thing */
export const RECORD_FIELD = { noise: 'noises', density: 'densityFunctions', material: 'rules', carver: 'carvers', template: 'templates', pool: 'pools', structure: 'structures', feature: 'features', placer: 'placers' } as const

/**
 * The things of a data pack that a dimension shows on its tabs, by kind and in the order of its lists. A thing
 * that several dimensions show is one and the same thing: it is linked, and changing it in one changes it in all.
 */
export type Shows = Record<ItemKind, string[]>

/** What the lists show of a data pack of your own */
export interface CustomMeta {
	/** Stays the same when the data pack gets another name */
	key: string
	/** What the data pack is called. A pack that started as a single dimension is called by the id of that dimension. */
	name: string
	version: VersionId
	/** What the data pack was started from, for example "Nether" */
	template: string
	created: number
	modified: number
	/** The ids of its dimensions, in their order */
	dimensions: string[]
}

/** What one dimension of a data pack has for itself. Everything else of a data pack is shared by its dimensions. */
export interface DimensionPart {
	/** The dimension file, which names the dimension type, the noise settings and the biome source */
	dimension: any
	dimensionType: any
	/** The noise settings, with the final density as the dimension started */
	settings: any
	/** The rule of the noise settings, as the dimension started */
	rule: unknown
	/** The ids of the placed features that the dimension generates, in the order in which they are placed */
	decoration: string[]
	/** The ids of the carvers that the dimension uses, in the order in which they carve */
	carving: string[]
	/** The structures that the dimension generates, with where each of them starts */
	structuring: StructureEntry[]
	biomeFiles: Record<string, unknown>
	biomes: string[]
	/** What the dimension shows of the things of the data pack */
	shows: Shows
	/** The graph of the final density, once it was changed */
	density?: GDoc
	/** The graph of the rule of the noise settings, once it was changed */
	material?: GDoc
}

/** What the dimensions of a data pack share: the things with an id, each of which is one file of the pack */
export interface PackShared {
	densityFunctions: Record<string, unknown>
	noises: Record<string, unknown>
	rules: Record<string, unknown>
	features: Record<string, unknown>
	placers: Record<string, unknown>
	carvers: Record<string, unknown>
	templates: Record<string, TemplateMeta>
	pools: Record<string, unknown>
	structures: Record<string, unknown>
	/** The graphs of the named density functions, by their id. They are only stored once they are changed. */
	densityDocs?: Record<string, GDoc>
	/** The graphs of the named rules, by their id */
	ruleDocs?: Record<string, GDoc>
}

/** The contents of a data pack: its dimensions by their id, in their order, and what they share */
export interface PackData extends PackShared {
	parts: Record<string, DimensionPart>
}

/** A data pack of your own, as it is stored */
export interface CustomPack extends Omit<CustomMeta, 'dimensions'>, PackData {
	/** Files that the pack has next to what the editor makes, which are no part of any dimension */
	extraFiles?: ExtraFile[]
}

/**
 * A data pack of your own, seen as one of its dimensions: what that dimension has for itself, together with
 * everything that the pack has with an id. This is what the editors work on. `id` is the id of the dimension,
 * and `shows` tells which of the things of the pack are on the tabs of this dimension.
 */
export interface CustomDimension extends Omit<CustomMeta, 'dimensions'>, DimensionData, Graphs {
	shows: Shows
}

function readJson(key: string): any {
	try {
		const value = JSON.parse(localStorage.getItem(key) ?? 'null')
		return typeof value === 'object' && value !== null ? value : undefined
	} catch (e) {
		return undefined
	}
}

function writeJson(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value))
	} catch (e) {
		// Storage can be full or disabled, the editor still works without it
	}
}

function isObject(value: unknown): value is Record<string, any> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDoc(value: unknown, required: string): value is GDoc {
	const doc = value as GDoc | undefined
	return Array.isArray(doc?.nodes) && Array.isArray(doc?.edges) && doc!.nodes.some(n => n.type === required)
}

function docsOf(value: unknown, required: string): Record<string, GDoc> {
	const result: Record<string, GDoc> = {}
	for (const [id, doc] of Object.entries(typeof value === 'object' && value !== null ? value : {})) {
		if (isDoc(doc, required)) result[id] = doc
	}
	return result
}

function metaOf(pack: CustomPack): CustomMeta {
	const { key, name, version, template, created, modified } = pack
	return { key, name, version, template, created, modified, dimensions: Object.keys(pack.parts) }
}

/** Everything that a dimension can show: all that its data pack has with an id */
export function showsAll(view: DimensionData): Shows {
	return Object.fromEntries(ITEM_KINDS.map(kind => [kind, Object.keys(view[RECORD_FIELD[kind]] ?? {})])) as Shows
}

/**
 * What a dimension shows of one kind of thing, in the order of its list. An example is a single dimension
 * that shows all that it has.
 */
export function shownIds(view: DimensionData & { shows?: Shows }, kind: ItemKind): string[] {
	const items = view[RECORD_FIELD[kind]] ?? {}
	const shown = view.shows?.[kind]
	return shown ? shown.filter(id => id in items) : Object.keys(items)
}

/** What a dimension has for itself, taken out of a data pack seen as that dimension */
function partOf(view: DimensionData & Graphs & { shows?: Shows }): DimensionPart {
	const { dimension, dimensionType, settings, rule, decoration, carving, structuring, biomeFiles, biomes, density, material } = view
	return {
		dimension, dimensionType, settings, rule, decoration, carving, structuring, biomeFiles, biomes,
		shows: view.shows ?? showsAll(view),
		...(density ? { density } : {}),
		...(material ? { material } : {}),
	}
}

/** A single dimension with everything that it has, as the contents of a data pack with that one dimension */
export function packOf(view: DimensionData & Graphs & { shows?: Shows }): PackData {
	const { densityFunctions, noises, rules, features, placers, carvers, templates, pools, structures, densityDocs, ruleDocs } = view
	return {
		parts: { [view.id]: partOf(view) },
		densityFunctions, noises, rules, features, placers, carvers, templates, pools, structures,
		...(densityDocs ? { densityDocs } : {}),
		...(ruleDocs ? { ruleDocs } : {}),
	}
}

// A pack does not change in place, so how it looks as one of its dimensions only has to be worked out once
const views = new WeakMap<object, Map<string, CustomDimension>>()

/** A data pack seen as one of its dimensions, which is how the editors look at it */
export function viewOf(pack: CustomPack, id: string): CustomDimension | undefined {
	const part = pack.parts[id]
	if (!part) return undefined
	let known = views.get(pack)
	if (!known) views.set(pack, known = new Map())
	let view = known.get(id)
	if (!view) {
		const { parts: _parts, ...shared } = pack
		view = { ...shared, ...part, id }
		known.set(id, view)
	}
	return view
}

/** A data pack as each of its dimensions, in their order */
export function viewsOf(pack: CustomPack): CustomDimension[] {
	return Object.keys(pack.parts).map(id => viewOf(pack, id)!)
}

/**
 * The data pack after it was changed as one of its dimensions. That can change what the dimension has for itself,
 * its id, and what the dimensions share. An id that another dimension of the pack has is not taken.
 * Something new is shown by the dimension that added it, and what is gone is shown by none.
 */
function withView(pack: CustomPack, id: string, view: CustomDimension): CustomPack {
	const { id: to, dimension: _d, dimensionType: _t, settings: _s, rule: _r, decoration: _de, carving: _c, structuring: _st, biomeFiles: _f, biomes: _b, shows: _sh, density: _dd, material: _m, fromGame: _g, ...shared } = view
	if (to !== id && to in pack.parts) return pack
	const part = partOf(view)
	const gone: Partial<Shows> = {}
	for (const kind of ITEM_KINDS) {
		const before: Record<string, unknown> = pack[RECORD_FIELD[kind]] ?? {}
		const after: Record<string, unknown> = view[RECORD_FIELD[kind]] ?? {}
		if (before === after) continue
		const added = Object.keys(after).filter(item => !(item in before) && !part.shows[kind].includes(item))
		if (added.length > 0) part.shows = { ...part.shows, [kind]: [...part.shows[kind], ...added] }
		const removed = Object.keys(before).filter(item => !(item in after))
		if (removed.length > 0) gone[kind] = removed
	}
	const without = (shows: Shows): Shows => {
		let result = shows
		for (const kind of ITEM_KINDS) {
			const removed = gone[kind]
			if (removed && result[kind].some(item => removed.includes(item))) result = { ...result, [kind]: result[kind].filter(item => !removed.includes(item)) }
		}
		return result
	}
	return {
		...shared,
		key: pack.key,
		// The dimension keeps its place among the others
		parts: Object.fromEntries(Object.entries(pack.parts).map(([other, value]) => {
			if (other === id) return [to, { ...part, shows: without(part.shows) }]
			const shows = without(value.shows)
			return [other, shows === value.shows ? value : { ...value, shows }]
		})),
	}
}

let index: CustomMeta[] | undefined
const records = new Map<string, CustomPack | undefined>()
/** The packs that were read from a dimension as it was stored before, and have not been stored as a pack yet */
const converted = new Set<string>()
const listeners = new Set<() => void>()

function emit() {
	for (const fn of [...listeners]) fn()
}

/** How much the browser may hold after a copy is kept: about half of what browsers allow a site to store */
const BACKUP_ROOM = 2_500_000

/**
 * Keeps what was stored of a dimension before it is stored as a data pack for the first time. Nothing reads
 * the copy: it is there to get a dimension back by hand if the new form turns out to have lost something.
 */
function keepOld(key: string) {
	try {
		const old = localStorage.getItem(RECORD_PREFIX + key)
		if (old === null || localStorage.getItem(BACKUP_PREFIX + key) !== null) return
		let used = 0
		for (let i = 0; i < localStorage.length; i += 1) {
			const name = localStorage.key(i) ?? ''
			used += name.length + (localStorage.getItem(name)?.length ?? 0)
		}
		// A copy that leaves too little room would get in the way of storing the work that comes after it
		if (used + old.length <= BACKUP_ROOM) localStorage.setItem(BACKUP_PREFIX + key, old)
	} catch (e) {
		// Without the copy everything still works
	}
}

function store(pack: CustomPack) {
	if (converted.delete(pack.key)) keepOld(pack.key)
	records.set(pack.key, pack)
	writeJson(RECORD_PREFIX + pack.key, pack)
	const list = listCustom()
	const meta = metaOf(pack)
	index = list.some(m => m.key === pack.key) ? list.map(m => m.key === pack.key ? meta : m) : [...list, meta]
	// The id of the first dimension is what the list had before there were data packs. An older editor still finds its entries by it.
	writeJson(INDEX_KEY, index.map(m => ({ ...m, id: m.dimensions[0] ?? m.name })))
	emit()
}

/** Turns the graphs of the old "Custom" entries into dimensions, so nothing that was made is lost */
function migrate() {
	const old = readJson(OLD_GRAPHS_KEY) ?? {}
	const now = Date.now()
	for (const version of GRAPH_VERSIONS) {
		const saved = old[`${version.id}/custom`]
		const density = isDoc(saved?.density, 'output') ? saved.density : undefined
		const material = isDoc(saved?.material, 'start') ? saved.material : undefined
		if (!density && !material) continue
		store({
			...packOf({ ...blankDimension(version.format, 'custom:custom'), density, material }),
			key: newId('d'),
			name: 'custom:custom',
			version: version.id,
			template: 'Blank',
			created: now,
			modified: now,
		})
	}
}

/** The data packs that people made themselves, oldest first */
export function listCustom(): CustomMeta[] {
	if (!index) {
		const stored = readJson(INDEX_KEY)
		index = Array.isArray(stored)
			? stored.filter((m: any) => typeof m?.key === 'string' && (typeof m.name === 'string' || typeof m.id === 'string') && findVersion(m.version) !== undefined)
				// Before there were data packs, an entry was one dimension, with its id
				.map((m: any): CustomMeta => {
					const name: string = typeof m.name === 'string' ? m.name : m.id
					const dimensions = Array.isArray(m.dimensions) ? m.dimensions.filter((id: unknown) => typeof id === 'string') : [m.id]
					return { key: m.key, name, version: m.version, template: m.template, created: m.created, modified: m.modified, dimensions }
				})
			: []
		if (stored === undefined) migrate()
	}
	return index!
}

/**
 * The noises of a stored dimension, as the game reads them. For a while the editor wrote whether a noise is
 * normalized as "enabled" or "disabled", which the game refuses: it takes true, false or "legacy".
 */
function fixNoises(noises: unknown): Record<string, unknown> {
	if (typeof noises !== 'object' || noises === null) return {}
	return Object.fromEntries(Object.entries(noises).map(([id, noise]) => {
		const normalize = (noise as { normalize?: unknown } | null)?.normalize
		return [id, normalize === 'enabled' || normalize === 'disabled' ? { ...noise, normalize: normalize === 'enabled' } : noise]
	}))
}

/** The structures that a stored dimension generates, as far as they can be read */
function structuringOf(stored: unknown): StructureEntry[] {
	if (!Array.isArray(stored)) return []
	const whole = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback
	return stored.filter(entry => typeof entry?.structure === 'string').map(entry => ({
		structure: entry.structure,
		spacing: whole(entry.spacing, DEFAULT_SPREAD.spacing),
		separation: whole(entry.separation, DEFAULT_SPREAD.separation),
		salt: whole(entry.salt, 0),
	}))
}

/** What was stored of a data pack as one of its dimensions, with everything in place that the editor counts on */
function repaired(stored: any): CustomDimension {
	const view: CustomDimension = asOneBiome({
		...stored,
		biomes: Array.isArray(stored.biomes) && stored.biomes.length > 0 ? stored.biomes : ['minecraft:plains'],
		densityFunctions: stored.densityFunctions ?? {},
		noises: fixNoises(stored.noises),
		rules: stored.rules ?? {},
		features: stored.features ?? {},
		placers: stored.placers ?? {},
		decoration: Array.isArray(stored.decoration) ? stored.decoration.filter((id: unknown) => typeof id === 'string') : [],
		carvers: stored.carvers ?? {},
		carving: Array.isArray(stored.carving) ? stored.carving.filter((id: unknown) => typeof id === 'string') : [],
		// Dimensions from before there were structures have none
		structures: stored.structures ?? {},
		pools: stored.pools ?? {},
		structuring: structuringOf(stored.structuring),
		templates: Object.fromEntries(Object.entries(stored.templates ?? {}).filter(([, meta]) => typeof (meta as any)?.hash === 'string' && Array.isArray((meta as any).size))),
		// Only the examples are dimensions of the game
		fromGame: undefined,
		densityDocs: docsOf(stored.densityDocs, 'output'),
		ruleDocs: docsOf(stored.ruleDocs, 'start'),
		biomeFiles: stored.biomeFiles ?? {},
		density: isDoc(stored.density, 'output') ? stored.density : undefined,
		material: isDoc(stored.material, 'start') ? stored.material : undefined,
	})
	// Before a dimension chose what it shows, every dimension of a pack showed all that the pack has
	const all = showsAll(view)
	const shows = isObject(stored.shows) ? stored.shows : {}
	view.shows = Object.fromEntries(ITEM_KINDS.map(kind => {
		const listed: unknown = shows[kind]
		return [kind, Array.isArray(listed) ? [...new Set(listed.filter((id): id is string => typeof id === 'string' && all[kind].includes(id)))] : all[kind]]
	})) as Shows
	return view
}

function isPart(value: unknown) {
	return isObject(value) && typeof value.dimension === 'object' && value.dimension !== null && typeof value.settings === 'object' && value.settings !== null
}

/** Reads a stored data pack. What was stored before there were data packs is a single dimension, which becomes a pack with that dimension. */
function readPack(key: string, meta: CustomMeta): CustomPack | undefined {
	const stored = readJson(RECORD_PREFIX + key)
	if (stored === undefined || stored.key !== key) return undefined
	let pack: CustomPack
	if (isObject(stored.parts)) {
		pack = { ...stored, parts: Object.fromEntries(Object.entries(stored.parts).filter(([, part]) => isPart(part))) } as CustomPack
	} else if (isPart(stored) && typeof stored.id === 'string') {
		const { key: _key, id, name: _name, version, template, created, modified, ...rest } = stored
		pack = { ...packOf(repaired({ ...rest, id })), key, name: id, version, template, created, modified }
		converted.add(key)
	} else {
		return undefined
	}
	if (Object.keys(pack.parts).length === 0) return undefined
	if (typeof pack.name !== 'string' || pack.name.trim() === '') pack.name = meta.name
	// Each dimension is put right in turn, since that can also change what the dimensions share
	for (const id of Object.keys(pack.parts)) {
		pack = withView(pack, id, repaired(viewOf(pack, id)))
	}
	const extraFiles = extraFilesOf(stored.extraFiles)
	const { extraFiles: _extra, ...rest } = pack
	return extraFiles.length > 0 ? { ...rest, extraFiles } : rest
}

/** A data pack of your own, with everything in it */
export function loadPack(key: string): CustomPack | undefined {
	const meta = listCustom().find(m => m.key === key)
	if (!meta) return undefined
	if (!records.has(key)) records.set(key, readPack(key, meta))
	return records.get(key)
}

/** Stores a new data pack of your own */
export function createPack(version: GraphVersion, template: string, name: string, data: PackData & { extraFiles?: ExtraFile[] }): CustomPack {
	const now = Date.now()
	const pack: CustomPack = { ...data, key: newId('d'), name, version: version.id, template, created: now, modified: now }
	store(pack)
	rememberVersion(version)
	return pack
}

/** Changes a data pack of your own as a whole and remembers it: its name, its dimensions, or what they share */
export function updatePack(key: string, patch: Partial<CustomPack> | ((pack: CustomPack) => Partial<CustomPack>)) {
	const pack = loadPack(key)
	if (!pack) return
	store({ ...pack, ...(typeof patch === 'function' ? patch(pack) : patch), key, modified: Date.now() })
}

/**
 * Completes what is stored of the templates of a data pack, without that counting as a change to the pack.
 * Only templates that the pack still has with the same file are completed.
 */
export function mendTemplates(key: string, templates: Record<string, TemplateMeta>) {
	const pack = loadPack(key)
	if (!pack) return
	const mended = Object.entries(templates).filter(([id, meta]) => pack.templates[id]?.hash === meta.hash)
	if (mended.length > 0) store({ ...pack, templates: { ...pack.templates, ...Object.fromEntries(mended) } })
}

/**
 * Changes a data pack of your own as one of its dimensions, and remembers it. The change can depend on what
 * the dimension is now, and can be to what the dimensions share.
 */
export function updateCustom(key: string, dimension: string, patch: Partial<CustomDimension> | ((record: CustomDimension) => Partial<CustomDimension>)) {
	const pack = loadPack(key)
	const view = pack && viewOf(pack, dimension)
	if (!pack || !view) return
	const change = typeof patch === 'function' ? patch(view) : patch
	if (Object.keys(change).length === 0) return
	const next = withView(pack, dimension, { ...view, ...change })
	if (next !== pack) store({ ...next, modified: Date.now() })
}

/**
 * Makes the same change to a data pack of your own as each of its dimensions, for what reaches into every one of them:
 * a thing that gets another id or goes away. Each change is worked out from the pack as it was, and cannot be to the id of a dimension.
 */
export function updateEach(key: string, patch: (record: CustomDimension) => Partial<CustomDimension>) {
	const pack = loadPack(key)
	if (!pack) return
	let next = pack
	for (const view of viewsOf(pack)) {
		const { id: _id, ...change } = patch(view)
		if (Object.keys(change).length === 0) continue
		next = withView(next, view.id, { ...viewOf(next, view.id)!, ...change })
	}
	if (next !== pack) store({ ...next, modified: Date.now() })
}

const SHARED = ['densityFunctions', 'noises', 'rules', 'features', 'placers', 'carvers', 'templates', 'pools', 'structures', 'densityDocs', 'ruleDocs'] as const

/**
 * Adds a dimension to a data pack of your own, at the end or right after another one, together with the shared
 * things that it brings. What the pack already has under an id stays as it is. The dimension says what it shows
 * of the pack: without that, it shows everything.
 */
export function addDimension(key: string, view: DimensionData & Graphs & { shows?: Shows }, brings: Partial<PackShared> = {}, after?: string) {
	updatePack(key, pack => {
		if (view.id in pack.parts) return {}
		const shared: Record<string, Record<string, unknown>> = {}
		for (const field of SHARED) {
			const here: Record<string, unknown> = pack[field] ?? {}
			const added = Object.entries(brings[field] ?? {}).filter(([id]) => !(id in here))
			shared[field] = added.length > 0 ? { ...here, ...Object.fromEntries(added) } : here
		}
		// What a dimension shows is of the pack as it is with what the dimension brought
		const part = partOf(view)
		part.shows = Object.fromEntries(ITEM_KINDS.map(kind => {
			const has = shared[RECORD_FIELD[kind]]
			return [kind, (view.shows?.[kind] ?? Object.keys(has)).filter(id => id in has)]
		})) as Shows
		const entries = Object.entries(pack.parts)
		const at = after === undefined ? -1 : entries.findIndex(([id]) => id === after)
		entries.splice(at === -1 ? entries.length : at + 1, 0, [view.id, part])
		return { parts: Object.fromEntries(entries), ...shared }
	})
}

/** Takes a dimension out of a data pack of your own. A pack keeps at least one dimension, and keeps all that it has with an id. */
export function removeDimension(key: string, id: string) {
	updatePack(key, pack => {
		if (!(id in pack.parts) || Object.keys(pack.parts).length < 2) return {}
		return { parts: Object.fromEntries(Object.entries(pack.parts).filter(([other]) => other !== id)) }
	})
	dropItemTabs(customTabId(key), id)
}

/** Puts the dimension at the place `from` among the dimensions of a data pack at the place `to` */
export function moveDimension(key: string, from: number, to: number) {
	updatePack(key, pack => {
		const entries = Object.entries(pack.parts)
		if (from < 0 || from >= entries.length || to < 0 || to >= entries.length || from === to) return {}
		entries.splice(to, 0, ...entries.splice(from, 1))
		return { parts: Object.fromEntries(entries) }
	})
}

export function deleteCustom(key: string) {
	records.delete(key)
	converted.delete(key)
	index = listCustom().filter(m => m.key !== key)
	writeJson(INDEX_KEY, index.map(m => ({ ...m, id: m.dimensions[0] ?? m.name })))
	try {
		localStorage.removeItem(RECORD_PREFIX + key)
		localStorage.removeItem(BACKUP_PREFIX + key)
	} catch (e) {
		// Nothing to remove when storage is disabled
	}
	dropSession(`tab:${customTabId(key)}`)
	dropItemTabs(customTabId(key))
	emit()
}

/** A name that no data pack of your own has yet. A name that is an id stays one. */
export function freeName(wanted: string) {
	const taken = (name: string) => listCustom().some(m => m.name === name)
	if (!taken(wanted)) return wanted
	const join = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(wanted) ? '_' : ' '
	for (let n = 2; ; n += 1) {
		if (!taken(`${wanted}${join}${n}`)) return `${wanted}${join}${n}`
	}
}

function useStorage<T>(read: () => T): T {
	const [, setTick] = useState(0)
	useEffect(() => {
		const listener = () => setTick(t => t + 1)
		listeners.add(listener)
		return () => {
			listeners.delete(listener)
		}
	}, [])
	return read()
}

export function useCustomList() {
	return useStorage(listCustom)
}

export function usePack(key: string) {
	return useStorage(() => loadPack(key))
}

/** A data pack that can be open in the bar at the top: an example, or a data pack of your own */
export type TabRef =
	| { kind: 'example', id: string, version: GraphVersion, pack: ExamplePack }
	| { kind: 'custom', id: string, version: GraphVersion, meta: CustomMeta }

export function exampleTabId(version: GraphVersion, pack: ExamplePack) {
	return `x/${version.id}/${pack.id}`
}

export function customTabId(key: string) {
	return `c/${key}`
}

/** Finds the data pack of a tab. Returns nothing when it no longer exists. */
export function resolveTab(id: string): TabRef | undefined {
	const [kind, first, ...rest] = id.split('/')
	if (kind === 'c') {
		const meta = listCustom().find(m => m.key === first)
		const version = findVersion(meta?.version)
		return meta && version ? { kind: 'custom', id, version, meta } : undefined
	}
	if (kind === 'x') {
		const version = GRAPH_VERSIONS.find(v => v.id === first)
		const name = rest.join('/')
		// Before examples were data packs, a tab was one example dimension
		const pack = version?.packs.find(p => p.id === name) ?? version?.packs.find(p => p.presets.some(preset => preset.id === name))
		return version && pack ? { kind: 'example', id: exampleTabId(version, pack), version, pack } : undefined
	}
	return undefined
}

/** What a data pack is called on its tab */
export function tabName(tab: TabRef) {
	return tab.kind === 'example' ? tab.pack.label : tab.meta.name
}

/** The dimensions of a data pack, in their order, with what each is called on its tab */
export function dimensionsOf(tab: TabRef): { id: string, label: string }[] {
	return tab.kind === 'example'
		? tab.pack.presets.map(preset => ({ id: preset.dimensionId, label: preset.label }))
		// The namespace is left out, like the name of a file without its folder
		: tab.meta.dimensions.map(id => ({ id, label: id.slice(id.indexOf(':') + 1) || id }))
}

/** The example dimension that a dimension of an example data pack is */
export function presetOf(tab: TabRef & { kind: 'example' }, dimension: string): GraphPreset | undefined {
	return tab.pack.presets.find(preset => preset.dimensionId === dimension)
}

const VERSION_KEY = 'misode_graph_version'

/** The version of the game that a data pack was last made for, which is what the next one starts as */
export function recentVersion(): GraphVersion {
	try {
		return findVersion(localStorage.getItem(VERSION_KEY) ?? undefined) ?? GRAPH_VERSIONS[0]
	} catch (e) {
		return GRAPH_VERSIONS[0]
	}
}

export function rememberVersion(version: GraphVersion) {
	try {
		localStorage.setItem(VERSION_KEY, version.id)
	} catch (e) {
		// Without storage the newest version is offered first
	}
}

/** The address of the home tab, where data packs are opened and made */
export const HOME_HREF = '/graph/'
/** The address of the page that tells what the editor is */
export const ABOUT_HREF = '/graph/about/'

/** The part of the address that says which data pack is open */
export function tabQuery(tab: TabRef) {
	return tab.kind === 'custom' ? `?custom=${tab.meta.key}` : `?version=${tab.version.label}&pack=${tab.pack.id}`
}

/** The address of the page of a data pack, which lists its dimensions */
export function packHref(tab: TabRef) {
	return `/graph/pack/${tabQuery(tab)}`
}

/** A data pack that is open in the bar at the top, with the ids of its dimensions that are open inside of it */
export interface OpenPack {
	id: string
	dims: string[]
}

/** How many dimensions of a data pack open with it at most. More than that would fill the bar. */
const OPEN_WITH_PACK = 6

/** A data pack as it is when it is opened: with its dimensions open inside of it */
export function openedPack(tab: TabRef): OpenPack {
	return { id: tab.id, dims: dimensionsOf(tab).slice(0, OPEN_WITH_PACK).map(dimension => dimension.id) }
}

/** The data packs that were open when the editor was last used. The first time, the example data pack is open. */
export function readTabs(): OpenPack[] {
	const version = findVersion(DEFAULT_EXAMPLE.version)
	const example = version?.packs.find(pack => pack.id === DEFAULT_EXAMPLE.pack)
	const initial = version && example ? [openedPack(resolveTab(exampleTabId(version, example))!)] : []
	let stored: unknown
	try {
		stored = JSON.parse(localStorage.getItem(TABS_KEY) ?? 'null')
	} catch (e) {
		stored = undefined
	}
	if (!Array.isArray(stored)) return initial
	// Before data packs had tabs of their own, this was a list of the ids of tabs, each a single dimension
	const old = stored.some(entry => typeof entry === 'string')
	const result: OpenPack[] = old ? [...initial] : []
	for (const entry of stored) {
		const tab = resolveTab(typeof entry === 'string' ? entry : typeof entry?.id === 'string' ? entry.id : '')
		if (!tab) continue
		const all = dimensionsOf(tab).map(dimension => dimension.id)
		let dims: string[]
		if (typeof entry === 'string') {
			const [, , ...rest] = entry.split('/')
			const preset = tab.kind === 'example' ? tab.pack.presets.find(p => p.id === rest.join('/')) : undefined
			dims = preset ? [preset.dimensionId] : all.slice(0, OPEN_WITH_PACK)
		} else {
			dims = Array.isArray(entry.dims) ? entry.dims.filter((id: unknown): id is string => typeof id === 'string' && all.includes(id)) : []
		}
		const known = result.find(open => open.id === tab.id)
		if (known) known.dims = [...new Set([...known.dims, ...dims])]
		else result.push({ id: tab.id, dims: [...new Set(dims)] })
	}
	return result
}

export function writeTabs(tabs: OpenPack[]) {
	writeJson(TABS_KEY, tabs)
}

/** The views of a dimension, which are the tabs below the bar at the top */
export type Sub = 'noise' | 'density' | 'material' | 'carver' | 'template' | 'feature' | 'placer' | 'structure' | 'dimension' | 'view' | 'export'

/** The part of the address that opens each view */
export const SLUGS: Record<Sub, string> = { noise: 'noise', density: 'densities', material: 'material-rules', carver: 'carvers', template: 'templates', feature: 'features', placer: 'placers', structure: 'structures', dimension: 'dimension', view: 'view', export: 'export' }

/** What the views were called before, and the views that have become a part of another one: template pools are on the Templates tab */
const OLD_SLUGS: Record<string, Sub> = { 'final-density': 'density', 'material-rule': 'material', dimensions: 'dimension', pools: 'template' }

export function subOfSlug(slug: string | undefined): Sub | undefined {
	if (slug === undefined) return undefined
	return (Object.keys(SLUGS) as Sub[]).find(sub => SLUGS[sub] === slug) ?? OLD_SLUGS[slug]
}

/** The view on which each kind of thing is listed and edited. Template pools are below the templates. */
export function subOfKind(kind: ItemKind): Sub {
	return kind === 'pool' ? 'template' : kind
}

/**
 * Stands for the final density or the rule of the noise settings of a dimension. Every
 * dimension has them, and they have no id of their own.
 */
export const MAIN = ''

/** The tabs of one kind of thing: the ids of what is open, and the one that is shown. Nothing shown means the home tab of the view. */
export interface ItemTabs {
	open: string[]
	active: string | null
}

export type ItemTabState = Record<ItemKind, ItemTabs>

const ITEMS_PREFIX = 'misode_graph_items:'

function itemsKey(tabId: string, dimension: string) {
	return `${ITEMS_PREFIX}${tabId}|${dimension}`
}

function itemTabs(value: any, fallback: ItemTabs): ItemTabs {
	if (!Array.isArray(value?.open)) return fallback
	const open = [...new Set((value.open as unknown[]).filter((id): id is string => typeof id === 'string'))]
	return { open, active: typeof value.active === 'string' && open.includes(value.active) ? value.active : null }
}

/** The tabs that were open inside the views of a dimension. It starts with its final density and its rule open. */
export function readItemTabs(tabId: string, dimension: string): ItemTabState {
	// Before a data pack showed its dimensions apart, its open tabs were those of the whole pack
	const stored = readJson(itemsKey(tabId, dimension)) ?? readJson(ITEMS_PREFIX + tabId)
	return {
		noise: itemTabs(stored?.noise, { open: [], active: null }),
		density: itemTabs(stored?.density, { open: [MAIN], active: MAIN }),
		material: itemTabs(stored?.material, { open: [MAIN], active: MAIN }),
		carver: itemTabs(stored?.carver, { open: [], active: null }),
		template: itemTabs(stored?.template, { open: [], active: null }),
		pool: itemTabs(stored?.pool, { open: [], active: null }),
		structure: itemTabs(stored?.structure, { open: [], active: null }),
		feature: itemTabs(stored?.feature, { open: [], active: null }),
		placer: itemTabs(stored?.placer, { open: [], active: null }),
	}
}

export function writeItemTabs(tabId: string, dimension: string, state: ItemTabState) {
	writeJson(itemsKey(tabId, dimension), state)
}

/** Forgets which tabs were open inside of a data pack, or inside of one of its dimensions */
export function dropItemTabs(tabId: string, dimension?: string) {
	try {
		if (dimension !== undefined) {
			localStorage.removeItem(itemsKey(tabId, dimension))
			return
		}
		const keys: string[] = []
		for (let i = 0; i < localStorage.length; i += 1) {
			const key = localStorage.key(i) ?? ''
			if (key === ITEMS_PREFIX + tabId || key.startsWith(`${ITEMS_PREFIX}${tabId}|`)) keys.push(key)
		}
		for (const key of keys) localStorage.removeItem(key)
	} catch (e) {
		// Nothing to remove when storage is disabled
	}
}

/** Keeps the open tabs of a dimension that gets another id */
export function moveItemTabs(tabId: string, from: string, to: string) {
	try {
		const stored = localStorage.getItem(itemsKey(tabId, from))
		if (stored === null) return
		localStorage.setItem(itemsKey(tabId, to), stored)
		localStorage.removeItem(itemsKey(tabId, from))
	} catch (e) {
		// The dimension then opens with its final density
	}
}

let lastSub: Sub = 'density'

/** The view that was open last, which is where another dimension opens too */
export function recentSub() {
	return lastSub
}

export function rememberSub(sub: Sub) {
	lastSub = sub
}

/** The address of a view of a dimension of a data pack */
export function tabHref(tab: TabRef, dimension: string, sub: Sub = lastSub) {
	return `/graph/${SLUGS[sub]}/${tabQuery(tab)}&dimension=${encodeURIComponent(dimension)}`
}

/** Where a data pack opens from a list: its only dimension, or the page that lists its dimensions */
export function openHref(tab: TabRef) {
	const dimensions = dimensionsOf(tab)
	return dimensions.length === 1 ? tabHref(tab, dimensions[0].id) : packHref(tab)
}
