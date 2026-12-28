import type { FeatureData } from '../features/index.js'
import type { ParsedTemplate } from '../templates.js'

/** Everything that structures can refer to by id. Ids are full ids such as `minecraft:village/plains/town_centers`. */
export interface StructureData {
	format: 'modern' | 'legacy'
	/** The JSON of a structure */
	structure(id: string): unknown
	/** Whether a structure is one of the dimension, and not one of the game */
	isOwn(structure: string): boolean
	/** The JSON of a template pool */
	pool(id: string): unknown
	/** The JSON of a processor list */
	processorList(id: string): unknown
	/** The structure set of the game that a structure of the game is in, which decides where it starts */
	gameSet(structure: string): GameSet | undefined
	/** The placement of a structure set of the game, by the id of the set */
	setPlacement(set: string): unknown
	/** The structure file of a template. Undefined when there is none, and `loading` while its file is still being read. */
	template(id: string): ParsedTemplate | 'loading' | undefined
	/** What features refer to, for the pieces of a structure that are a feature and for block tags */
	features: FeatureData
	/**
	 * What structures are made of, as the objects that hold it: the same ones for as long as the structures, the
	 * pools and the templates are the same, whichever of their files were read since. With it, a structure that
	 * was put together once is not put together again.
	 */
	basis?: readonly unknown[]
}

/** A structure set of the game: the structures that share their places, of which the game picks one for each place */
export interface GameSet {
	id: string
	structures: { structure: string, weight: number }[]
	placement: unknown
}

/** A structure that a dimension generates, with where the game lets it start */
export interface StructureEntry {
	/** The id of the structure */
	structure: string
	/** Every how many chunks one can start */
	spacing: number
	/** How many chunks are at least between two of them. Less than the spacing. */
	separation: number
	/** A number that makes the places of this structure differ from those of another one */
	salt: number
}

/** A box of blocks, with both of its corners inside */
export interface Box {
	minX: number
	minY: number
	minZ: number
	maxX: number
	maxY: number
	maxZ: number
}

/** The heights of the terrain as the game knows them before it is built: without caves, structures and features */
export type HeightSource = (x: number, z: number, type: 'WORLD_SURFACE_WG' | 'OCEAN_FLOOR_WG') => number

/** The heights between which the world has blocks */
export interface WorldHeights {
	minY: number
	/** The first height above the world */
	maxY: number
}

/** Where a structure starts when nothing else was chosen: about as far apart as the villages of the game */
export const DEFAULT_SPREAD = { spacing: 32, separation: 8 }
