import type { VersionId } from '../../services/index.js'
import { fetchPreset } from '../../services/index.js'
import { densityToJson } from './density/convert.js'
import { densitySchema } from './density/schema.js'
import type { CustomDimension, ItemKind, Shows } from './dimensions.js'
import { ITEM_KINDS, MAIN, RECORD_FIELD, shownIds } from './dimensions.js'
import { materialToJson } from './material/convert.js'
import type { DimensionData, Graphs } from './presets.js'
import { fromTemplate } from './presets.js'
import type { TemplateMeta } from './templates.js'
import type { GDoc, GraphFormat } from './types.js'

/**
 * What the dimensions of a data pack share, besides the final density and the rule that each has for itself:
 * the things with an id, which others refer to by that id. This is what they are now, as the JSON of their files.
 */
export interface Own {
	noises: Record<string, unknown>
	densities: Record<string, unknown>
	rules: Record<string, unknown>
	carvers: Record<string, unknown>
	features: Record<string, unknown>
	placers: Record<string, unknown>
	/** Which file each template is, and what is known about it. The files themselves are kept apart. */
	templates: Record<string, TemplateMeta>
	pools: Record<string, unknown>
	structures: Record<string, unknown>
}

const GROUPS = ['noises', 'densities', 'rules', 'carvers', 'templates', 'pools', 'structures', 'features', 'placers'] as const

/** A data pack that brings nothing of its own */
export const NO_OWN: Own = { noises: {}, densities: {}, rules: {}, carvers: {}, templates: {}, pools: {}, structures: {}, features: {}, placers: {} }

/** A dimension as the editors see it: an example, or a data pack of your own as one of its dimensions, with the graphs that were changed */
export type AnyDimension = DimensionData & Partial<Pick<CustomDimension, 'density' | 'material' | 'densityDocs' | 'ruleDocs' | 'shows'>>

export const EMPTY_RULE = { type: 'minecraft:sequence', sequence: [] }

const OWN_FIELD: Record<ItemKind, keyof Own> = { noise: 'noises', density: 'densities', material: 'rules', carver: 'carvers', template: 'templates', pool: 'pools', structure: 'structures', feature: 'features', placer: 'placers' }

export function ownField(kind: ItemKind) {
	return OWN_FIELD[kind]
}

/** The folder of a data pack, and the registry of the game, that each kind of thing is in. 26.3 calls a configured feature a feature, and a configured carver a carver. */
export function registryOf(kind: ItemKind, format: GraphFormat) {
	switch (kind) {
		case 'noise': return 'worldgen/noise'
		case 'density': return 'worldgen/density_function'
		case 'material': return 'worldgen/material_rule'
		case 'carver': return format === 'modern' ? 'worldgen/carver' : 'worldgen/configured_carver'
		// The game calls a template a structure. Its files are in another folder than this before 1.21.
		case 'template': return 'structure'
		case 'pool': return 'worldgen/template_pool'
		case 'structure': return 'worldgen/structure'
		case 'feature': return format === 'modern' ? 'worldgen/feature' : 'worldgen/configured_feature'
		case 'placer': return 'worldgen/placed_feature'
	}
}

/**
 * The registry of the game that lists the types that a kind of thing can have, for the kinds that have a type.
 * 26.3 gave these registries names of their own. Before that they had the names that the things themselves have now.
 */
export function typeRegistryOf(kind: ItemKind, format: GraphFormat): string | undefined {
	switch (kind) {
		case 'density': return 'worldgen/density_function_type'
		case 'material': return format === 'modern' ? 'worldgen/material_rule_type' : 'worldgen/material_rule'
		case 'carver': return format === 'modern' ? 'worldgen/carver_type' : 'worldgen/carver'
		case 'feature': return format === 'modern' ? 'worldgen/feature_type' : 'worldgen/feature'
		default: return undefined
	}
}

export function fullId(id: string) {
	return id.includes(':') ? id : `minecraft:${id}`
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Graphs do not change in place, so what one stands for only has to be worked out once
const densityJson = new WeakMap<GDoc, unknown>()
const ruleJson = new WeakMap<GDoc, unknown>()

function densityOf(doc: GDoc, format: GraphFormat) {
	if (!densityJson.has(doc)) densityJson.set(doc, densityToJson(doc, densitySchema(format)))
	return densityJson.get(doc)
}

function ruleOf(doc: GDoc) {
	if (!ruleJson.has(doc)) ruleJson.set(doc, materialToJson(doc))
	return ruleJson.get(doc)
}

/** The final density of a dimension: its graph once that was changed, and otherwise what it started as */
export function mainDensityOf(data: AnyDimension, format: GraphFormat): unknown {
	return data.density ? densityOf(data.density, format) : data.settings?.noise_router?.final_density ?? 0
}

/** The rule of the noise settings of a dimension */
export function mainRuleOf(data: AnyDimension): unknown {
	return data.material ? ruleOf(data.material) : data.rule
}

/** Everything with an id that the data pack of a dimension has, as it is now */
export function ownOf(data: AnyDimension, format: GraphFormat): Own {
	const densities: Record<string, unknown> = {}
	for (const [id, json] of Object.entries(data.densityFunctions)) {
		const doc = data.densityDocs?.[id]
		densities[id] = doc ? densityOf(doc, format) : json
	}
	const rules: Record<string, unknown> = {}
	for (const [id, json] of Object.entries(data.rules)) {
		const doc = data.ruleDocs?.[id]
		rules[id] = doc ? ruleOf(doc) : json
	}
	return { noises: data.noises, densities, rules, carvers: data.carvers, templates: data.templates, pools: data.pools, structures: data.structures, features: data.features, placers: data.placers }
}

/** Every text in a piece of JSON, which is where ids are */
function collectStrings(json: unknown, into: Set<string>) {
	if (typeof json === 'string') {
		into.add(fullId(json))
	} else if (Array.isArray(json)) {
		for (const item of json) collectStrings(item, into)
	} else if (isObject(json)) {
		for (const value of Object.values(json)) collectStrings(value, into)
	}
}

/** The ids among `items` that this JSON mentions */
function mentioned(json: unknown, items: Record<string, unknown>): string[] {
	const strings = new Set<string>()
	collectStrings(json, strings)
	return Object.keys(items).filter(id => strings.has(fullId(id)))
}

/**
 * The things that cannot be referred to from `id` without going in a circle:
 * itself, and everything that already leads back to it.
 */
export function circularFor(items: Record<string, unknown>, id: string): Set<string> {
	const result = new Set<string>([id])
	let grew = true
	while (grew) {
		grew = false
		for (const [other, json] of Object.entries(items)) {
			if (result.has(other)) continue
			if (mentioned(json, items).some(ref => result.has(ref))) {
				result.add(other)
				grew = true
			}
		}
	}
	return result
}

/**
 * A rule in which the rules that are run by their id are copied in place. Before 26.3 the game
 * has no rules with an id, so this is how they get into the noise settings.
 */
export function inlineRules(rule: unknown, rules: Record<string, unknown>, stack: string[] = []): unknown {
	if (typeof rule === 'string') {
		const id = fullId(rule)
		// A rule that runs itself would never end, and one that does not exist places nothing
		if (stack.includes(id) || !(id in rules)) return EMPTY_RULE
		return inlineRules(rules[id], rules, [...stack, id])
	}
	if (!isObject(rule)) return rule
	const type = typeof rule.type === 'string' ? rule.type.replace(/^minecraft:/, '') : ''
	if (type === 'sequence' && Array.isArray(rule.sequence)) {
		return { ...rule, sequence: rule.sequence.map(item => inlineRules(item, rules, stack)) }
	}
	if (type === 'condition') {
		return { ...rule, then_run: inlineRules(rule.then_run, rules, stack) }
	}
	return rule
}

/** What a new noise, density function or rule is when it does not start from anything */
export function blankItem(kind: ItemKind, format: GraphFormat): unknown {
	if (kind === 'density') return 0
	if (kind === 'material') return EMPTY_RULE
	if (kind === 'carver') {
		// The caves of the game, a little less often
		const y = { type: 'minecraft:uniform', min_inclusive: { above_bottom: 8 }, max_inclusive: { absolute: 180 } }
		return format === 'modern'
			? {
				type: 'minecraft:cave',
				probability: 0.1,
				y,
				count: { type: 'minecraft:very_biased_to_bottom', min_inclusive: 0, max_inclusive: 14 },
				thickness: { type: 'minecraft:trapezoid', min: 0, max: 3, plateau: 1 },
				horizontal_radius_multiplier: { type: 'minecraft:uniform', min_inclusive: 0.7, max_exclusive: 1.4 },
				vertical_radius_multiplier: { type: 'minecraft:uniform', min_inclusive: 0.8, max_exclusive: 1.3 },
				room_vertical_radius_multiplier: { type: 'minecraft:uniform', min_inclusive: 0.1, max_exclusive: 0.9 },
				floor_level: { type: 'minecraft:uniform', min_inclusive: -1, max_exclusive: -0.4 },
				weird_thickness_bias: true,
			}
			: {
				type: 'minecraft:cave',
				config: {
					probability: 0.1,
					y,
					yScale: { type: 'minecraft:uniform', value: { min_inclusive: 0.1, max_exclusive: 0.9 } },
					lava_level: { above_bottom: 8 },
					replaceable: '#minecraft:overworld_carver_replaceables',
					horizontal_radius_multiplier: { type: 'minecraft:uniform', value: { min_inclusive: 0.7, max_exclusive: 1.4 } },
					vertical_radius_multiplier: { type: 'minecraft:uniform', value: { min_inclusive: 0.8, max_exclusive: 1.3 } },
					floor_level: { type: 'minecraft:uniform', value: { min_inclusive: -1, max_exclusive: -0.4 } },
				},
			}
	}
	if (kind === 'feature') {
		// A single flower, which is about the simplest thing that a feature can be
		return format === 'modern'
			? { type: 'minecraft:simple_block', to_place: { id: 'minecraft:poppy' } }
			: { type: 'minecraft:simple_block', config: { to_place: { type: 'minecraft:simple_state_provider', state: { Name: 'minecraft:poppy' } } } }
	}
	if (kind === 'pool') {
		// One piece of a village of the game, which is there to be replaced by a template of the dimension
		return {
			fallback: 'minecraft:empty',
			elements: [{
				weight: 1,
				element: { element_type: 'minecraft:single_pool_element', location: 'minecraft:village/plains/town_centers/plains_fountain_01', processors: 'minecraft:empty', projection: 'rigid' },
			}],
		}
	}
	if (kind === 'structure') {
		// The middle of a village of the game with what its jigsaws attach, standing on the ground
		return {
			type: 'minecraft:jigsaw',
			biomes: [],
			step: 'surface_structures',
			spawn_overrides: {},
			terrain_adaptation: 'beard_thin',
			start_pool: 'minecraft:village/plains/town_centers',
			size: 6,
			start_height: { absolute: 0 },
			project_start_to_heightmap: 'WORLD_SURFACE_WG',
			max_distance_from_center: 80,
			use_expansion_hack: false,
		}
	}
	if (kind === 'placer') {
		// A few times in every chunk, on top of the terrain
		return {
			feature: 'minecraft:oak',
			placement: [
				{ type: 'minecraft:count', count: 2 },
				{ type: 'minecraft:in_square' },
				{ type: 'minecraft:heightmap', heightmap: 'WORLD_SURFACE_WG' },
				{ type: 'minecraft:biome' },
			],
		}
	}
	return format === 'modern'
		? { base_amplitude: 1, base_octave: -6, octave_count: 3 }
		: { firstOctave: -6, amplitudes: [1, 1, 1] }
}

/** The file of the game for an id, to start something new from */
export async function fetchVanillaItem(version: VersionId, format: GraphFormat, kind: ItemKind, id: string): Promise<unknown> {
	return JSON.parse(await fetchPreset(version, registryOf(kind, format), fullId(id).replace(/^minecraft:/, '')))
}

/** Another data pack or example, as a place to bring things over from */
export interface ItemSource {
	/** What it is called */
	label: string
	own: Own
	/** The final density and the rule of each of its dimensions, by the id of the dimension */
	mains: { id: string, density: unknown, rule: unknown }[]
	/** Whether this is a dimension of the game, whose things are the game's and cannot be brought over under their own id */
	fromGame: boolean
}

/** A data pack or example as a place to bring things over from, given as each of its dimensions */
export function sourceOf(label: string, views: AnyDimension[], format: GraphFormat): ItemSource {
	return {
		label,
		own: views.length > 0 ? ownOf(views[0], format) : NO_OWN,
		mains: views.map(view => ({ id: view.id, density: mainDensityOf(view, format), rule: mainRuleOf(view) })),
		fromGame: views[0]?.fromGame === true,
	}
}

/** The id that a copy of something of the game gets in a data pack: the same path in the namespace of the pack */
export function copyId(id: string, namespace: string) {
	const full = fullId(id)
	return `${namespace === 'minecraft' ? 'custom' : namespace}:${full.slice(full.indexOf(':') + 1)}`
}

/** The id that the final density or the rule of a dimension of another data pack gets when it is brought over */
export function mainImportId(dimensionId: string, kind: ItemKind) {
	return `${dimensionId}/${kind === 'density' ? 'final_density' : 'rule'}`
}

/** An id that is not in use yet, made by adding a number when needed */
export function freeItemId(wanted: string, taken: (id: string) => boolean) {
	if (!taken(wanted)) return wanted
	for (let n = 2; ; n += 1) {
		if (!taken(`${wanted}_${n}`)) return `${wanted}_${n}`
	}
}

function nothing(): Own {
	return { noises: {}, densities: {}, rules: {}, carvers: {}, templates: {}, pools: {}, structures: {}, features: {}, placers: {} }
}

/** Adds to `add` everything of `own` that pieces of JSON refer to and that is not in `here` yet, and what that refers to in turn */
function addReferred(roots: unknown[], own: Own, here: Own, add: Own) {
	const pending = [...roots]
	while (pending.length > 0) {
		const json = pending.pop()
		for (const group of GROUPS) {
			for (const ref of mentioned(json, own[group])) {
				if (ref in here[group] || ref in add[group]) continue
				add[group][ref] = structuredClone(own[group][ref])
				pending.push(own[group][ref])
			}
		}
	}
}

/**
 * What to add to a data pack to bring something over from another one: the thing itself
 * and everything of the other pack that it refers to and that is not here yet.
 * `item` is an id, or MAIN for the final density or the rule of the `dimension` of the other pack.
 * From a dimension of the game only the thing itself comes over, as a copy in `namespace`:
 * what it refers to is in the game, and stays there.
 */
export function planImport(source: ItemSource, kind: ItemKind, item: string, here: Own, namespace: string, dimension?: string): { id: string, add: Own } {
	const add = nothing()
	const field = OWN_FIELD[kind]
	const main = source.mains.find(m => m.id === dimension) ?? source.mains[0]
	const root = item !== MAIN ? source.own[field][item] : kind === 'density' ? main?.density : main?.rule
	const taken = (wanted: string) => wanted in here[field]
	const id = item === MAIN ? freeItemId(mainImportId(main?.id ?? source.label, kind), taken)
		: source.fromGame ? freeItemId(copyId(item, namespace), taken) : item
	add[field][id] = structuredClone(root)
	if (!source.fromGame) addReferred([root], source.own, here, add)
	return { id, add }
}

/**
 * A new dimension for a data pack that starts as a copy of another dimension, under another id: the dimension
 * itself as the editors see it, and everything that it shows or refers to of where it comes from and that the pack
 * does not have yet. A dimension of the game refers to the game, which every pack can use as it is.
 */
export function planDimension(template: AnyDimension, format: GraphFormat, id: string, here: Own): { dimension: DimensionData & Graphs & { shows: Shows }, add: Own, densityDocs: Record<string, GDoc>, ruleDocs: Record<string, GDoc> } {
	const dimension = fromTemplate(template, format, id)
	const add = nothing()
	const own = ownOf(dimension, format)
	// What the original shows comes along whether or not something refers to it, such as a template that no pool lists yet
	const shown = ITEM_KINDS.map(kind => ({ kind, ids: shownIds(template, kind).filter(item => item in own[OWN_FIELD[kind]]) }))
	for (const { kind, ids } of shown) {
		const group = OWN_FIELD[kind]
		for (const item of ids) {
			if (!(item in here[group]) && !(item in add[group])) add[group][item] = structuredClone(own[group][item]) as never
		}
	}
	const roots = [...rootsOf(dimension, format), ...shown.flatMap(({ kind, ids }) => ids.map(item => own[OWN_FIELD[kind]][item]))]
	addReferred(roots, own, here, add)
	// The new dimension shows what the original shows, in its order, and what it uses: what came along, and what the pack had under the same id already
	const both = Object.fromEntries(GROUPS.map(group => [group, { ...here[group], ...add[group] }])) as unknown as Own
	const referred = referredIds(roots, both)
	const shows = Object.fromEntries(shown.map(({ kind, ids }) => [kind, [...ids, ...referred[kind].filter(item => !ids.includes(item))]])) as Shows
	// What comes along keeps the way that its graph was laid out
	const laidOut = (docs: Record<string, GDoc> | undefined, ids: Record<string, unknown>) => Object.fromEntries(Object.entries(docs ?? {}).filter(([other]) => other in ids))
	return { dimension: { ...dimension, shows }, add, densityDocs: laidOut(dimension.densityDocs, add.densities), ruleDocs: laidOut(dimension.ruleDocs, add.rules) }
}

/** What a dimension has for itself that can refer to the things of its data pack */
function rootsOf(view: AnyDimension, format: GraphFormat): unknown[] {
	return [view.settings, mainDensityOf(view, format), mainRuleOf(view), view.carving, view.decoration, view.structuring.map(entry => entry.structure)]
}

/** The ids of everything of `own` that pieces of JSON refer to, and of what that refers to in turn, by kind */
export function referredIds(roots: unknown[], own: Own): Shows {
	const found = Object.fromEntries(ITEM_KINDS.map(kind => [kind, new Set<string>()])) as Record<ItemKind, Set<string>>
	const pending = [...roots]
	while (pending.length > 0) {
		const json = pending.pop()
		for (const kind of ITEM_KINDS) {
			const items = own[OWN_FIELD[kind]]
			for (const ref of mentioned(json, items)) {
				if (found[kind].has(ref)) continue
				found[kind].add(ref)
				pending.push(items[ref])
			}
		}
	}
	return Object.fromEntries(ITEM_KINDS.map(kind => [kind, [...found[kind]]])) as Shows
}

/**
 * What a dimension shows once it also shows a thing of its data pack: that thing, right after `after` when
 * that is given, and everything of the pack that the thing refers to. This is how a thing of another dimension
 * of the pack is linked: nothing is copied, both dimensions show the same thing.
 */
export function showingWith(view: AnyDimension & { shows: Shows }, format: GraphFormat, kind: ItemKind, id: string, after?: string): Shows {
	const own = ownOf(view, format)
	const referred = referredIds([own[OWN_FIELD[kind]][id]], own)
	const shows = { ...view.shows }
	for (const other of ITEM_KINDS) {
		const wanted = [...(other === kind ? [id] : []), ...referred[other]].filter(item => !shows[other].includes(item))
		if (wanted.length === 0) continue
		const at = other === kind && after !== undefined ? shows[other].indexOf(after) : -1
		shows[other] = at === -1 ? [...shows[other], ...wanted] : [...shows[other].slice(0, at + 1), ...wanted, ...shows[other].slice(at + 1)]
	}
	return shows
}

/** The dimensions that show a thing of their data pack, by their ids */
export function showingIn(views: AnyDimension[], kind: ItemKind, id: string): string[] {
	return views.filter(view => shownIds(view, kind).includes(id)).map(view => view.id)
}

/**
 * A dimension with nothing but what it shows and what it uses of its data pack, which is what
 * a data pack of that dimension alone has to have.
 */
export function scopeOf<T extends AnyDimension>(view: T, format: GraphFormat): T {
	const own = ownOf(view, format)
	const shown = ITEM_KINDS.flatMap(kind => shownIds(view, kind).map(id => own[OWN_FIELD[kind]][id]))
	const used = referredIds([...rootsOf(view, format), ...shown], own)
	const kept = <V>(kind: ItemKind, items: Record<string, V> | undefined): Record<string, V> => {
		const ids = new Set([...shownIds(view, kind), ...used[kind]])
		return Object.fromEntries(Object.entries(items ?? {}).filter(([id]) => ids.has(id)))
	}
	const result = { ...view }
	for (const kind of ITEM_KINDS) Object.assign(result, { [RECORD_FIELD[kind]]: kept(kind, view[RECORD_FIELD[kind]]) })
	if (view.densityDocs) result.densityDocs = kept('density', view.densityDocs)
	if (view.ruleDocs) result.ruleDocs = kept('material', view.ruleDocs)
	// All that is left is shown
	delete result.shows
	return result
}

/** How many things come along with what is brought over */
export function countOwn(own: Own) {
	return GROUPS.reduce((sum, group) => sum + Object.keys(own[group]).length, 0)
}
