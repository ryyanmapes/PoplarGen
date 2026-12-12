import { int, isObj, shortId } from '../features/util.js'
import { Beard } from './beard.js'
import type { Assembly } from './jigsaw.js'
import { adaptationOf, assemble, PoolSource } from './jigsaw.js'
import type { Spread } from './placement.js'
import { placementType, spreadOf, startsAround, startsIn } from './placement.js'
import { largeFeatureRandom } from './random.js'
import type { HeightSource, StructureData, StructureEntry, WorldHeights } from './types.js'

/**
 * Finds out which structures start around a place and puts them together. The game does this for every
 * chunk before it builds the terrain there; here it is done for what a preview shows and a ring around it,
 * since a structure that starts outside of the preview can reach into it.
 */

/** A structure that starts in a chunk */
export interface PlannedStart {
	/** Which structure of the list of the dimension it is */
	entry: number
	chunkX: number
	chunkZ: number
	assembly: Assembly
}

export interface StructurePlan {
	/** The structures that reach into what is shown */
	starts: PlannedStart[]
	/** For every structure of the list how many of it reach into what is shown */
	counts: number[]
	/** How the terrain bends around them */
	beard: Beard
}

/** A plan without structures */
export const NO_STRUCTURES: StructurePlan = { starts: [], counts: [], beard: new Beard([], false) }

/** The structures that share their places. The game picks one of them for each place. */
interface PlanSet {
	spread: Spread
	/** `entry` is the place in the list of the dimension, or nothing for a structure that the dimension does not have */
	members: { entry: number | undefined, weight: number }[]
	/** How many chunks away from what is shown a structure of the set can start and still reach into it */
	reach: number
}

/** No more structures of one set than this are put together for one preview */
const MAX_STARTS = 48
/** How many places are tried at most to find the nearest structure */
const MAX_TRIES = 60

export class StructurePlanner {
	/** For every structure of the list why it cannot be shown, when it cannot */
	readonly problems: (string | undefined)[]
	private readonly pools: PoolSource
	private readonly sets: PlanSet[] = []
	private readonly jsons: (Record<string, unknown> | undefined)[]
	private readonly assemblies = new Map<string, Assembly | undefined>()

	constructor(readonly entries: StructureEntry[], private readonly data: StructureData, private readonly seed: bigint, private readonly heights: HeightSource, private readonly world: WorldHeights) {
		this.pools = new PoolSource(data)
		this.problems = entries.map(() => undefined)
		this.jsons = entries.map(() => undefined)
		const bySet = new Map<string, PlanSet>()
		entries.forEach((entry, index) => {
			// The same structure twice is one structure
			if (entries.findIndex(e => e.structure === entry.structure) !== index) return
			const json = data.structure(entry.structure)
			if (!isObj(json)) {
				this.problems[index] = 'This structure does not exist'
				return
			}
			const type = shortId(json.type)
			if (type === 'jigsaw') {
				this.jsons[index] = json
			} else {
				this.problems[index] = `Structures of the type ${type || '(none)'} are built by the code of the game and not from templates, so they cannot be shown here`
			}
			const distance = json.max_distance_from_center
			const reach = type === 'jigsaw' ? Math.ceil((Math.min(128, int(isObj(distance) ? distance.horizontal : distance, 80)) + 64) / 16) : 0
			if (data.isOwn(entry.structure)) {
				const spacing = Math.max(1, Math.trunc(entry.spacing))
				this.sets.push({
					spread: { spacing, separation: Math.max(0, Math.min(spacing - 1, Math.trunc(entry.separation))), salt: Math.max(0, Math.trunc(entry.salt)), triangular: false, frequency: 1, reduction: 'default' },
					members: [{ entry: index, weight: 1 }],
					reach,
				})
				return
			}
			const gameSet = data.gameSet(entry.structure)
			if (!gameSet) {
				this.problems[index] ??= 'The game has this structure in no structure set, so it starts nowhere'
				return
			}
			const known = bySet.get(gameSet.id)
			if (known) {
				known.reach = Math.max(known.reach, reach)
				return
			}
			const spread = spreadOf(gameSet.placement, id => data.setPlacement(id))
			if (!spread) {
				this.problems[index] ??= `The game places it with ${placementType(gameSet.placement) || 'a placement without a type'}, which cannot be shown here`
				return
			}
			const set: PlanSet = {
				spread,
				members: gameSet.structures.map(member => {
					const at = entries.findIndex(e => e.structure === member.structure)
					return { entry: at === -1 ? undefined : at, weight: member.weight }
				}),
				reach,
			}
			bySet.set(gameSet.id, set)
			this.sets.push(set)
		})
	}

	/** Whether a file of a template was still being read, which makes what was planned a guess */
	get loading() {
		return this.pools.loading
	}

	/** What is missing: pools, templates and processor lists that are named and do not exist */
	get notes(): string[] {
		return [...this.pools.notes]
	}

	private assembly(entry: number, chunkX: number, chunkZ: number): Assembly | undefined {
		const json = this.jsons[entry]
		if (!json) return undefined
		const key = `${entry} ${chunkX} ${chunkZ}`
		if (!this.assemblies.has(key)) {
			let result: Assembly | undefined
			try {
				result = assemble(json, this.pools, this.seed, chunkX, chunkZ, this.heights, this.world)
			} catch (e) {
				// JSON that cannot be read gives no structure
				this.pools.notes.add(`a structure could not be put together: ${e instanceof Error ? e.message : String(e)}`)
			}
			this.assemblies.set(key, result)
		}
		return this.assemblies.get(key)
	}

	/** The structure of a set that starts in a chunk where the placement of the set lets one start */
	private startAt(set: PlanSet, chunkX: number, chunkZ: number): PlannedStart | undefined {
		const attempt = (entry: number | undefined): PlannedStart | 'hidden' | undefined => {
			// A structure that the dimension does not have is not made in its biome
			if (entry === undefined) return undefined
			// A structure that cannot be shown is taken to be there
			if (!this.jsons[entry]) return 'hidden'
			const assembly = this.assembly(entry, chunkX, chunkZ)
			return assembly ? { entry, chunkX, chunkZ, assembly } : undefined
		}
		const found = (result: PlannedStart | 'hidden' | undefined) => result === 'hidden' ? undefined : result
		if (set.members.length === 1) return found(attempt(set.members[0].entry))
		// The game picks by weight, and picks again from the rest when the one that it picked is not made
		const left = [...set.members]
		const random = largeFeatureRandom(this.seed, chunkX, chunkZ)
		let total = left.reduce((sum, member) => sum + member.weight, 0)
		while (left.length > 0 && total > 0) {
			let roll = random.nextInt(total)
			let index = 0
			for (; index < left.length - 1; index += 1) {
				roll -= left[index].weight
				if (roll < 0) break
			}
			const result = attempt(left[index].entry)
			if (result !== undefined) return found(result)
			total -= left[index].weight
			left.splice(index, 1)
		}
		return undefined
	}

	/** The structures that reach into a square of chunks, with both of its corners inside */
	around(minChunkX: number, minChunkZ: number, maxChunkX: number, maxChunkZ: number): StructurePlan {
		const starts: PlannedStart[] = []
		const counts = this.entries.map(() => 0)
		const minX = minChunkX * 16
		const minZ = minChunkZ * 16
		const maxX = maxChunkX * 16 + 15
		const maxZ = maxChunkZ * 16 + 15
		for (const set of this.sets) {
			const { reach } = set
			for (const [chunkX, chunkZ] of startsIn(this.seed, set.spread, minChunkX - reach, minChunkZ - reach, maxChunkX + reach, maxChunkZ + reach, MAX_STARTS)) {
				const start = this.startAt(set, chunkX, chunkZ)
				if (!start) continue
				const { box } = start.assembly
				// The terrain bends up to twelve blocks away from a structure that shapes it
				const margin = start.assembly.adaptation === 'none' ? 0 : 12
				if (box.maxX + margin < minX || box.minX - margin > maxX || box.maxZ + margin < minZ || box.minZ - margin > maxZ) continue
				starts.push(start)
				if (box.maxX >= minX && box.minX <= maxX && box.maxZ >= minZ && box.minZ <= maxZ) counts[start.entry] += 1
			}
		}
		return { starts, counts, beard: new Beard(starts.map(start => start.assembly), this.data.format === 'legacy') }
	}

	/** The first structure of the list alone, starting in a chunk whatever its placement says. This is for looking at one structure. */
	single(chunkX: number, chunkZ: number): StructurePlan {
		const assembly = this.assembly(0, chunkX, chunkZ)
		const starts = assembly ? [{ entry: 0, chunkX, chunkZ, assembly }] : []
		return { starts, counts: this.entries.map((_, index) => index === 0 ? starts.length : 0), beard: new Beard(starts.map(start => start.assembly), this.data.format === 'legacy') }
	}

	/**
	 * The chunk in the middle of the nearest structure of one kind, looking from a chunk outwards.
	 * Nothing when none is found within reach, or when the structure cannot be shown.
	 */
	locate(entry: number, chunkX: number, chunkZ: number): [number, number] | undefined {
		const first = this.entries.findIndex(e => e.structure === this.entries[entry]?.structure)
		const set = this.sets.find(s => s.members.some(member => member.entry === first))
		if (!set || !this.jsons[first]) return undefined
		let tries = 0
		for (const [x, z] of startsAround(this.seed, set.spread, chunkX, chunkZ, 8)) {
			const start = this.startAt(set, x, z)
			if (start?.entry === first) {
				const { box } = start.assembly.pieces[0]
				return [Math.floor((box.minX + box.maxX) / 2) >> 4, Math.floor((box.minZ + box.maxZ) / 2) >> 4]
			}
			tries += 1
			if (tries >= MAX_TRIES) break
		}
		return undefined
	}

	/** Whether a structure shapes the terrain around it, which a preview has to know before it makes the terrain */
	shapesTerrain(): boolean {
		return this.jsons.some(json => json !== undefined && adaptationOf(json) !== 'none')
	}
}
