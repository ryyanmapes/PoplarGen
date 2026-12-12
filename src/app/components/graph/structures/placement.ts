import { JavaRandom, largeFeatureRandom, saltedRandom } from './random.js'

/**
 * Where structures start. The game divides the world in regions of `spacing` chunks, and every region
 * has one chunk where the structure can start, at least `separation` chunks away from the next region.
 */
export interface Spread {
	spacing: number
	separation: number
	salt: number
	triangular: boolean
	/** How many of the starts are kept, from 0 to 1 */
	frequency: number
	/** How the game decides which starts are left out when the frequency is below 1 */
	reduction: string
	/** Another set of structures that this one keeps away from, and by how many chunks */
	exclusion?: { spread: Spread, chunks: number }
}

type Json = Record<string, unknown>

function isObj(value: unknown): value is Json {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function shortId(value: unknown) {
	return typeof value === 'string' ? value.replace(/^minecraft:/, '') : ''
}

function whole(value: unknown, fallback: number) {
	return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback
}

/** The type of the placement of a structure set, without its namespace */
export function placementType(placement: unknown): string {
	return isObj(placement) ? shortId(placement.type) : ''
}

/**
 * Reads the placement of a structure set that spreads its structures at random. Nothing for any other
 * placement. `otherSet` gives the placement of another structure set, for a set that keeps away from one.
 */
export function spreadOf(placement: unknown, otherSet?: (id: string) => unknown): Spread | undefined {
	if (!isObj(placement) || placementType(placement) !== 'random_spread') return undefined
	const spacing = Math.max(1, whole(placement.spacing, 1))
	const zone = isObj(placement.exclusion_zone) ? placement.exclusion_zone : undefined
	// A set that keeps away from another does not look at what that one keeps away from
	const other = zone && typeof zone.other_set === 'string' && otherSet ? spreadOf(otherSet(zone.other_set)) : undefined
	return {
		spacing,
		separation: Math.min(spacing - 1, Math.max(0, whole(placement.separation, 0))),
		salt: Math.max(0, whole(placement.salt, 0)),
		triangular: placement.spread_type === 'triangular',
		frequency: typeof placement.frequency === 'number' ? placement.frequency : 1,
		reduction: typeof placement.frequency_reduction_method === 'string' ? placement.frequency_reduction_method : 'default',
		exclusion: other && zone ? { spread: other, chunks: Math.max(1, whole(zone.chunk_count, 1)) } : undefined,
	}
}

/** The chunk of the region of a chunk where the structure can start */
export function startOfRegion(seed: bigint, spread: Spread, chunkX: number, chunkZ: number): [number, number] {
	const regionX = Math.floor(chunkX / spread.spacing)
	const regionZ = Math.floor(chunkZ / spread.spacing)
	const random = saltedRandom(seed, regionX, regionZ, spread.salt)
	const room = spread.spacing - spread.separation
	const pick = () => spread.triangular ? Math.trunc((random.nextInt(room) + random.nextInt(room)) / 2) : random.nextInt(room)
	const x = pick()
	const z = pick()
	return [regionX * spread.spacing + x, regionZ * spread.spacing + z]
}

/** Whether a start is kept when only a part of them is */
function kept(seed: bigint, spread: Spread, chunkX: number, chunkZ: number): boolean {
	const { frequency, salt } = spread
	if (frequency >= 1) return true
	switch (spread.reduction) {
		case 'legacy_type_1': {
			// How pillager outposts were thinned out before structure sets
			const random = new JavaRandom(BigInt((chunkX >> 4) ^ ((chunkZ >> 4) << 4)) ^ seed)
			random.next(32)
			return random.nextInt(Math.trunc(1 / frequency)) === 0
		}
		case 'legacy_type_2': return saltedRandom(seed, chunkX, chunkZ, 10387320).nextFloat() < frequency
		case 'legacy_type_3': return largeFeatureRandom(seed, chunkX, chunkZ).nextDouble() < frequency
		// The game hands over the salt where the chunk goes, and the chunk where the salt goes
		default: return saltedRandom(seed, salt, chunkX, chunkZ).nextFloat() < frequency
	}
}

/** Whether the placement alone lets a structure start in a chunk */
function isPlacementChunk(seed: bigint, spread: Spread, chunkX: number, chunkZ: number): boolean {
	const [x, z] = startOfRegion(seed, spread, chunkX, chunkZ)
	return x === chunkX && z === chunkZ && kept(seed, spread, chunkX, chunkZ)
}

/** Whether a structure of a set starts in a chunk, as far as its placement decides */
export function isStartChunk(seed: bigint, spread: Spread, chunkX: number, chunkZ: number): boolean {
	if (!isPlacementChunk(seed, spread, chunkX, chunkZ)) return false
	const zone = spread.exclusion
	if (zone) {
		for (let x = chunkX - zone.chunks; x <= chunkX + zone.chunks; x += 1) {
			for (let z = chunkZ - zone.chunks; z <= chunkZ + zone.chunks; z += 1) {
				if (isPlacementChunk(seed, zone.spread, x, z)) return false
			}
		}
	}
	return true
}

/** The chunks in a square of chunks where a structure of a set starts */
export function startsIn(seed: bigint, spread: Spread, minX: number, minZ: number, maxX: number, maxZ: number, limit = Infinity): [number, number][] {
	const result: [number, number][] = []
	const { spacing } = spread
	for (let regionX = Math.floor(minX / spacing); regionX <= Math.floor(maxX / spacing); regionX += 1) {
		for (let regionZ = Math.floor(minZ / spacing); regionZ <= Math.floor(maxZ / spacing); regionZ += 1) {
			const [x, z] = startOfRegion(seed, spread, regionX * spacing, regionZ * spacing)
			if (x < minX || x > maxX || z < minZ || z > maxZ || !isStartChunk(seed, spread, x, z)) continue
			result.push([x, z])
			if (result.length >= limit) return result
		}
	}
	return result
}

/**
 * The chunks where a structure of a set starts, from the nearest to a chunk outwards, up to `reach` regions away.
 * Regions are looked at ring by ring, as the game does to locate a structure.
 */
export function* startsAround(seed: bigint, spread: Spread, chunkX: number, chunkZ: number, reach: number): Generator<[number, number]> {
	const { spacing } = spread
	const middleX = Math.floor(chunkX / spacing)
	const middleZ = Math.floor(chunkZ / spacing)
	for (let ring = 0; ring <= reach; ring += 1) {
		const found: [number, number][] = []
		for (let dx = -ring; dx <= ring; dx += 1) {
			for (let dz = -ring; dz <= ring; dz += 1) {
				if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue
				const [x, z] = startOfRegion(seed, spread, (middleX + dx) * spacing, (middleZ + dz) * spacing)
				if (isStartChunk(seed, spread, x, z)) found.push([x, z])
			}
		}
		const distance = ([x, z]: [number, number]) => (x - chunkX) ** 2 + (z - chunkZ) ** 2
		for (const start of found.sort((a, b) => distance(a) - distance(b))) yield start
	}
}
