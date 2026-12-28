import { fetchAllPresets } from '../../../services/index.js'
import type { FeatureData } from '../features/index.js'
import type { Own } from '../items.js'
import type { GraphVersion } from '../presets.js'
import type { GameSet, StructureData } from './types.js'

/** What the game has that structures refer to by id */
export interface VanillaStructures {
	structures: Map<string, unknown>
	pools: Map<string, unknown>
	processors: Map<string, unknown>
	/** The structure sets, by their id */
	sets: Map<string, GameSet>
	/** For every structure the set that it is in. A structure that is in more than one is listed under the first. */
	setOf: Map<string, GameSet>
	/** The biomes of every biome tag, with the tags inside of tags already followed */
	biomeTags: Map<string, Set<string>>
}

const vanilla = new Map<string, Promise<VanillaStructures>>()

function fullId(id: string) {
	return id.includes(':') ? id : `minecraft:${id}`
}

function withNamespace(entries: Map<string, unknown>) {
	return new Map([...entries].map(([id, json]) => [fullId(id), json]))
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Downloads the structures, template pools, processor lists, structure sets and biome tags of a version of the game, once */
export function loadVanillaStructures(version: Pick<GraphVersion, 'id'>): Promise<VanillaStructures> {
	let result = vanilla.get(version.id)
	if (!result) {
		result = (async () => {
			const none = () => new Map<string, unknown>()
			const [structures, pools, processors, rawSets, rawTags] = await Promise.all([
				fetchAllPresets(version.id, 'worldgen/structure'),
				fetchAllPresets(version.id, 'worldgen/template_pool'),
				fetchAllPresets(version.id, 'worldgen/processor_list').catch(none),
				fetchAllPresets(version.id, 'worldgen/structure_set').catch(none),
				fetchAllPresets(version.id, 'tag/worldgen/biome').catch(none),
			])
			const sets = new Map<string, GameSet>()
			const setOf = new Map<string, GameSet>()
			for (const [id, json] of rawSets) {
				if (!isObject(json)) continue
				const members = (Array.isArray(json.structures) ? json.structures : []).flatMap(entry => {
					return isObject(entry) && typeof entry.structure === 'string'
						? [{ structure: fullId(entry.structure), weight: typeof entry.weight === 'number' ? Math.max(1, Math.trunc(entry.weight)) : 1 }] : []
				})
				const set: GameSet = { id: fullId(id), structures: members, placement: json.placement }
				sets.set(set.id, set)
				for (const member of members) {
					if (!setOf.has(member.structure)) setOf.set(member.structure, set)
				}
			}
			const biomeTags = new Map<string, Set<string>>()
			const resolve = (id: string, seen: string[]): Set<string> => {
				const known = biomeTags.get(id)
				if (known) return known
				const biomes = new Set<string>()
				const tag = rawTags.get(id.replace(/^minecraft:/, '')) as { values?: unknown[] } | undefined
				for (const entry of Array.isArray(tag?.values) ? tag!.values! : []) {
					const value = typeof entry === 'string' ? entry : typeof (entry as { id?: unknown })?.id === 'string' ? (entry as { id: string }).id : undefined
					if (value === undefined) continue
					if (!value.startsWith('#')) {
						biomes.add(fullId(value))
					} else if (!seen.includes(value)) {
						for (const biome of resolve(fullId(value.slice(1)), [...seen, value])) biomes.add(biome)
					}
				}
				if (seen.length === 0) biomeTags.set(id, biomes)
				return biomes
			}
			for (const id of rawTags.keys()) resolve(fullId(id), [])
			return { structures: withNamespace(structures), pools: withNamespace(pools), processors: withNamespace(processors), sets, setOf, biomeTags }
		})()
		result.catch(() => vanilla.delete(version.id))
		vanilla.set(version.id, result)
	}
	return result
}

/** The biomes that a structure says it generates in: an id, a tag, or a list of both */
export function structureBiomes(structure: unknown, game: Pick<VanillaStructures, 'biomeTags'>): Set<string> {
	const result = new Set<string>()
	const biomes = isObject(structure) ? structure.biomes : undefined
	for (const entry of Array.isArray(biomes) ? biomes : [biomes]) {
		if (typeof entry !== 'string') continue
		if (!entry.startsWith('#')) {
			result.add(fullId(entry))
		} else {
			for (const biome of game.biomeTags.get(fullId(entry.slice(1))) ?? []) result.add(biome)
		}
	}
	return result
}

/**
 * What structures can refer to in a dimension: its own structures and pools first, then those of the game.
 * A dimension of the game has nothing of its own. `features` is what its features refer to, and `template`
 * gives the structure files.
 */
export function structureDataOf(version: GraphVersion, game: VanillaStructures, own: Pick<Own, 'structures' | 'pools' | 'templates'>, features: FeatureData, template: StructureData['template']): StructureData {
	return {
		format: version.format,
		features,
		template,
		basis: [version.id, game, own.structures, own.pools, own.templates],
		structure: id => own.structures[fullId(id)] ?? game.structures.get(fullId(id)),
		isOwn: id => fullId(id) in own.structures,
		pool: id => own.pools[fullId(id)] ?? game.pools.get(fullId(id)),
		processorList: id => game.processors.get(fullId(id)),
		gameSet: id => game.setOf.get(fullId(id)),
		setPlacement: id => game.sets.get(fullId(id))?.placement,
	}
}
