import { useMemo } from 'preact/hooks'
import type { FeatureData } from '../features/index.js'
import type { GraphVersion } from '../presets.js'
import type { StructurePlan } from '../structures/plan.js'
import { NO_STRUCTURES, StructurePlanner } from '../structures/plan.js'
import type { StructureData, StructureEntry } from '../structures/types.js'
import type { WorldgenEnv } from '../worldgen.js'
import { TerrainHeights, TerrainVolume } from '../worldgen.js'
import { Carving, carveSettingsOf } from './carve.js'
import { PlacerDecorator } from './decorate.js'
import { WorldSlice } from './slice.js'
import type { CameraMemo } from './Viewport3D.jsx'

/** How many chunks wide and long the piece of a dimension is that features are shown on */
export const TERRAIN_CHUNKS = 4

/** The terrain of a dimension that was generated to show features on, kept so it is not generated again for every change */
export interface TerrainMemory {
	key?: string
	slice?: WorldSlice
	/** The heights of the terrain that structures are planned with, which do not depend on where is looked */
	heights?: { key: string, value: TerrainHeights }
	/** Where the camera of each diorama was */
	cameras: Record<string, CameraMemo>
}

export function createTerrainMemory(): TerrainMemory {
	return { cameras: {} }
}

export function cameraOf(memory: TerrainMemory, name: string): CameraMemo {
	memory.cameras[name] ??= {}
	return memory.cameras[name]
}

const NO_CARVERS: unknown[] = []

export interface TerrainInput {
	version: GraphVersion
	env: WorldgenEnv | undefined
	/** The noise settings as a JSON string, with the final density as it is now */
	settings: string | undefined
	/** The rule of the dimension as a JSON string */
	rule: string
	seed: bigint
	biome: string
	/** The chunk of the world that is in the middle of what is shown */
	chunk: readonly [number, number]
}

/** The structures that a preview generates */
export interface StructureInput {
	/** The structures of the dimension, with where each starts */
	entries: StructureEntry[]
	/** What structures refer to. Without it there are no structures yet. */
	data: StructureData | undefined
	/**
	 * To look at one structure: the first of the entries starts in the middle of what is shown, whatever its
	 * placement says, and is put together with this seed.
	 */
	single?: bigint
}

/** Where a chunk is in the world, as people read it: the block at its corner */
export function placeText(chunk: readonly [number, number]) {
	return `X ${(chunk[0] * 16).toLocaleString('en')}, Z ${(chunk[1] * 16).toLocaleString('en')}`
}

/** What of a dimension decides where its structures are */
type PlanInput = Pick<TerrainInput, 'version' | 'env' | 'settings' | 'seed' | 'biome' | 'chunk'>

/**
 * The structures that reach into the chunks that a preview shows, `chunksX` by `chunksZ` of them around the
 * chunk in the middle. They are planned again when a file of a template that they name was read.
 */
export function useStructurePlan({ version, env, settings, seed, biome, chunk }: PlanInput, memory: Pick<TerrainMemory, 'heights'>, chunksX: number, chunksZ: number, structures?: StructureInput) {
	// The heights that the game knows before it builds anything, which decide where the pieces of a structure go
	const heightsKey = `${version.id}\n${env?.rev}\n${seed}\n${biome}\n${settings}`
	const entriesKey = JSON.stringify(structures?.entries ?? [])
	const wanted = structures !== undefined && structures.entries.length > 0
	const structureData = wanted ? structures.data : undefined
	const single = structures?.single
	const planner = useMemo(() => {
		if (!env || !settings || !structureData || !structures) return undefined
		try {
			if (memory.heights?.key !== heightsKey) memory.heights = { key: heightsKey, value: new TerrainHeights(env, JSON.parse(settings), seed, biome) }
			const heights = memory.heights.value
			return new StructurePlanner(structures.entries, structureData, single ?? seed, heights.at, heights.world, heightsKey)
		} catch (e) {
			return undefined
		}
	}, [env, heightsKey, structureData, entriesKey, single])

	const firstX = chunk[0] - Math.floor(chunksX / 2)
	const firstZ = chunk[1] - Math.floor(chunksZ / 2)
	const planned = useMemo(() => {
		if (!planner) return undefined
		const plan = single !== undefined ? planner.single(chunk[0], chunk[1]) : planner.around(firstX, firstZ, firstX + chunksX - 1, firstZ + chunksZ - 1)
		// Asking for the pieces is what makes their files be read. Until they are there, what was planned is a guess.
		return { plan: planner.loading ? undefined : plan, loading: planner.loading, notes: planner.notes }
	}, [planner, chunk[0], chunk[1], chunksX, chunksZ])
	const plan: StructurePlan | undefined = planned?.plan

	return {
		/** Whether the dimension has structures at all */
		wanted,
		/** The structures that reach into what is shown, once their files are read */
		plan,
		/** How the terrain bends around them, when it does */
		beard: plan && !plan.beard.empty ? plan.beard : undefined,
		/** Whether files of templates are still being read, after which the structures are planned again */
		loading: wanted && (structureData === undefined || planned?.loading === true),
		/** What structures name that does not exist */
		notes: planned?.notes,
		/** For every structure of the list why it cannot be shown, when it cannot */
		problems: planner?.problems,
		/** The chunk in the middle of the nearest structure of one kind, looking from what is shown */
		locate: (entry: number) => planner?.locate(entry, chunk[0], chunk[1]),
	}
}

/**
 * A piece of the terrain of a dimension, with caves cut out of it, structures in it and placed features on it.
 * The terrain is only made again when the dimension changes, or when other structures shape it. When only the
 * carvers or the features change, they do their work again on the same terrain. `placers` and `carvers` are the
 * JSON of placed features and of carvers, or their ids. The carvers follow the seed of the terrain, unless they
 * get one of their own. Structures follow the seed of the terrain as well, as they do in the game.
 */
export function useDecoratedTerrain(input: TerrainInput, memory: TerrainMemory, placers: unknown[], data: FeatureData | undefined, featureSeed: bigint, carvers: unknown[] = NO_CARVERS, carveSeed: bigint = input.seed, structures?: StructureInput) {
	const { version, env, settings, rule, seed, biome, chunk } = input
	const planning = useStructurePlan(input, memory, TERRAIN_CHUNKS, TERRAIN_CHUNKS, structures)
	const { plan, beard } = planning

	// What the terrain refers to by id is part of what it is, and so are the structures that shape it
	const key = `${version.id}\n${env?.rev}\n${seed}\n${chunk[0]} ${chunk[1]}\n${biome}\n${rule}\n${settings}\n${beard?.key ?? ''}`
	const built = useMemo(() => {
		if (!env || !settings) return undefined
		if (memory.key === key && memory.slice) return { slice: memory.slice }
		try {
			const slice = new WorldSlice(new TerrainVolume(env, JSON.parse(settings), JSON.parse(rule), seed, biome, beard), TERRAIN_CHUNKS, TERRAIN_CHUNKS, undefined, chunk)
			memory.key = key
			memory.slice = slice
			return { slice }
		} catch (e) {
			return { error: e instanceof Error ? e.message : String(e) }
		}
	}, [env, key])
	const slice = built?.slice

	// What of the noise settings carvers and features look at. The same object while it says the same.
	const carveKey = useMemo(() => {
		try {
			return JSON.stringify(carveSettingsOf(JSON.parse(settings ?? '{}')))
		} catch (e) {
			return JSON.stringify(carveSettingsOf(undefined))
		}
	}, [settings])

	const placersKey = JSON.stringify(placers)
	const carversKey = JSON.stringify(carvers)
	const count = structures?.entries.length ?? 0
	const decoration = useMemo(() => {
		if (!slice || !data) return undefined
		const carveSettings = JSON.parse(carveKey)
		// The same seed carves the same caves, whatever is placed after them
		const carving = carvers.length > 0 ? new Carving(carvers, data, carveSeed, carveSettings) : undefined
		const decorator = new PlacerDecorator(placers, data, featureSeed, carveSettings.seaLevel, carving)
		// The structures keep their parts of the decoration while their files are still being read, so what is outlined stays the same
		if (count > 0) decorator.withStructures(plan ?? NO_STRUCTURES, count, seed)
		slice.redecorate(decorator)
		// A new object every time, so whoever draws the slice knows that it changed
		return { decorator, revision: {} }
	}, [slice, placersKey, carversKey, data, featureSeed, carveSeed, carveKey, plan, count, seed])

	return {
		slice, error: built?.error, decorator: decoration?.decorator, revision: decoration?.revision,
		/** The structures that reach into what is shown, once their files are read */
		plan,
		/** Whether files of templates are still being read, after which the structures are planned again */
		structuresLoading: planning.loading,
		/** What structures name that does not exist */
		structureNotes: planning.notes,
		/** For every structure of the list why it cannot be shown, when it cannot */
		structureProblems: planning.problems,
		/** The chunk in the middle of the nearest structure of one kind, looking from what is shown */
		locate: planning.locate,
	}
}
