import config from '../../Config.js'
import { writeZip } from '../../Utils.js'
import type { ExtraFile } from './extraFiles.js'
import { usableExtraFiles } from './extraFiles.js'
import type { AnyDimension, Own } from './items.js'
import { inlineRules, mainDensityOf, mainRuleOf, NO_OWN, ownOf, registryOf } from './items.js'
import type { DimensionData, GraphVersion } from './presets.js'
import { biomeOf, withOwnBiome } from './presets.js'
import { loadVanillaStructures } from './structures/data.js'
import { templateBytes, templatePath } from './templates.js'

/** One file of a data pack */
export interface PackFile {
	path: string
	/** What the file is, for people who read the list of files */
	what: string
	/** What a JSON file says */
	json?: unknown
	/** The contents of a file that is not JSON, such as the structure file of a template */
	bytes?: Uint8Array
	/** The text of an extra file of the data pack, which is written as it is */
	text?: string
	/** A list in the JSON to which a pack of several dimensions adds what each of them has for it, such as the biomes of a tag */
	shared?: string
}

/** A dimension with what its graphs stand for */
export interface PackSource {
	data: DimensionData
	finalDensity: unknown
	rule: unknown
	/** The noises, density functions, rules, carvers, features and placed features that the dimension brings */
	own: Own
	/** The structure files of the templates of the dimension */
	templates: { id: string, bytes: Uint8Array }[]
	/** What makes the structures of the game that the dimension has generate in its biome */
	gameStructures: GameStructureFile[]
}

/**
 * How a structure of the game gets to generate in the biome of a dimension. A structure says in which biomes
 * it generates, mostly with a biome tag, to which a data pack can add. One that lists its biomes gets a file
 * of its own, which is the one of the game with one more biome.
 */
export type GameStructureFile = { tag: string, structures: string[], others: string[] } | { structure: string, json: Record<string, unknown> }

function filePath(folder: string, id: string) {
	const [namespace, path] = id.includes(':') ? id.split(':') : ['minecraft', id]
	return `data/${namespace}/${folder}/${path}.json`
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The step of generating a chunk in which the placed features of a dimension are placed: the one for plants, which is among the last */
const FEATURE_STEP = 9

/**
 * The file of the biome of a dimension. The game carves and places features through biomes, so the
 * biome lists the carvers and the placed features of the dimension. A dimension of the game has
 * a biome of the game, which needs no file.
 */
function biomeFile(version: GraphVersion, data: DimensionData): { id: string, json: unknown } | undefined {
	const { id, file } = biomeOf(data)
	if (data.fromGame || file === undefined) return undefined
	const features: string[][] = data.decoration.length === 0 ? [] : Array.from({ length: FEATURE_STEP + 1 }, () => [])
	if (data.decoration.length > 0) features[FEATURE_STEP] = data.decoration
	// Before 26.3 a biome lists its carvers by what they carve into
	const carvers = version.format === 'modern' ? data.carving : data.carving.length > 0 ? { air: data.carving } : {}
	return { id, json: { ...file, carvers, features } }
}

/** The files that make a dimension work in the game, without the pack.mcmeta */
export function dimensionFiles(version: GraphVersion, source: PackSource): PackFile[] {
	const { data, finalDensity, rule, own } = source
	const files: PackFile[] = []
	const settingsId = typeof data.dimension?.generator?.settings === 'string' ? data.dimension.generator.settings as string : data.id
	const settings = { ...data.settings, noise_router: { ...data.settings?.noise_router, final_density: finalDensity } }
	const biome = biomeFile(version, data)

	files.push({ path: filePath('dimension', data.id), what: 'The dimension', json: data.dimension })
	if (typeof data.dimension?.type === 'string') {
		files.push({ path: filePath('dimension_type', data.dimension.type), what: 'Dimension type, with the height of the world', json: data.dimensionType })
	}
	if (version.format === 'modern') {
		// In 26.3 the rule is a file of its own that the noise settings refer to
		const ruleId = typeof settings.material_rule === 'string' ? settings.material_rule as string : settingsId
		settings.material_rule = ruleId
		files.push({ path: filePath('worldgen/noise_settings', settingsId), what: 'Noise settings, with the final density', json: settings })
		files.push({ path: filePath('worldgen/material_rule', ruleId), what: 'Material rule of the dimension', json: rule })
		for (const [id, json] of Object.entries(own.rules)) {
			files.push({ path: filePath('worldgen/material_rule', id), what: 'Material rule that other rules run', json })
		}
	} else {
		// 1.19.2 has no rules with an id, so the rules that are run by their id are copied in place
		settings.surface_rule = inlineRules(rule, own.rules)
		files.push({ path: filePath('worldgen/noise_settings', settingsId), what: 'Noise settings, with the final density and the surface rule', json: settings })
	}
	for (const [id, json] of Object.entries(own.densities)) {
		files.push({ path: filePath('worldgen/density_function', id), what: 'Density function', json })
	}
	for (const [id, json] of Object.entries(own.noises)) {
		files.push({ path: filePath('worldgen/noise', id), what: 'Noise', json })
	}
	for (const [id, json] of Object.entries(own.carvers)) {
		files.push({ path: filePath(registryOf('carver', version.format), id), what: version.format === 'modern' ? 'Carver' : 'Configured carver', json })
	}
	for (const [id, json] of Object.entries(own.features)) {
		files.push({ path: filePath(registryOf('feature', version.format), id), what: version.format === 'modern' ? 'Feature' : 'Configured feature', json })
	}
	for (const [id, json] of Object.entries(own.placers)) {
		files.push({ path: filePath('worldgen/placed_feature', id), what: 'Placed feature', json })
	}
	for (const { id, bytes } of source.templates) {
		files.push({ path: templatePath(version.format, id), what: 'Template, as a structure file of the game', bytes })
	}
	const biomeId = biomeOf(data).id
	for (const [id, json] of Object.entries(own.pools)) {
		// Before 26.3 a pool says its own id once more
		const pool = version.format === 'legacy' && isObject(json) ? { name: id, ...Object.fromEntries(Object.entries(json).filter(([key]) => key !== 'name')) } : json
		files.push({ path: filePath('worldgen/template_pool', id), what: 'Template pool, from which the pieces of a structure are picked', json: pool })
	}
	const placed = new Set(data.structuring.map(entry => entry.structure))
	for (const [id, json] of Object.entries(own.structures)) {
		// A structure only generates in the biomes that it names. It gets the biome of every dimension that places it.
		files.push({ path: filePath('worldgen/structure', id), what: 'Structure', json: isObject(json) ? { ...json, biomes: placed.has(id) ? [biomeId] : [] } : json, shared: 'biomes' })
	}
	if (!data.fromGame) {
		for (const entry of data.structuring) {
			if (!(entry.structure in own.structures)) continue
			// The game starts structures through structure sets. Each structure of the dimension is a set of its own.
			files.push({
				path: filePath('worldgen/structure_set', entry.structure),
				what: 'Structure set, which says where the structure starts',
				json: {
					structures: [{ structure: entry.structure, weight: 1 }],
					placement: { type: 'minecraft:random_spread', spacing: entry.spacing, separation: entry.separation, salt: entry.salt },
				},
			})
		}
	}
	for (const file of source.gameStructures) {
		if ('tag' in file) {
			files.push({
				path: filePath('tags/worldgen/biome', file.tag),
				what: `Adds the biome of the dimension to a biome tag of the game, so ${file.structures.join(' and ')} of the game ${file.structures.length === 1 ? 'generates' : 'generate'} in it`
					+ (file.others.length > 0 ? `. ${file.others.join(' and ')} of the game ${file.others.length === 1 ? 'goes' : 'go'} by the same tag, and so ${file.others.length === 1 ? 'generates' : 'generate'} there too` : ''),
				json: { replace: false, values: [biomeId] },
				shared: 'values',
			})
		} else {
			files.push({
				path: filePath('worldgen/structure', file.structure),
				what: 'Structure of the game, with the biome of the dimension added to its biomes',
				json: { ...file.json, biomes: [...new Set([...[file.json.biomes].flat().filter(biome => typeof biome === 'string'), biomeId])] },
				shared: 'biomes',
			})
		}
	}
	if (biome) {
		files.push({ path: filePath('worldgen/biome', biome.id), what: 'The biome of the dimension, with its carvers and placed features', json: biome.json })
	}
	return files
}

/** What a dimension generates: its graphs once they were changed, and otherwise what it started from */
export async function loadPackSource(version: GraphVersion, dimension: AnyDimension): Promise<PackSource> {
	// A dimension from before every dimension had a biome of its own gets the biome of the game that it used
	const data = await withOwnBiome(version, dimension)
	const templates: PackSource['templates'] = []
	for (const [id, meta] of Object.entries(data.fromGame ? {} : data.templates)) {
		const bytes = await templateBytes(meta.hash)
		// A pack without the file would refer to a template that is not there
		if (!bytes) throw new Error(`This browser no longer has the file of the template ${id}. Delete the template on the Templates tab and import its file again.`)
		templates.push({ id, bytes })
	}
	// A dimension of the game uses what the game has, which needs no files
	const own = data.fromGame ? NO_OWN : ownOf(data, version.format)
	const gameStructures: GameStructureFile[] = []
	const ofGame = data.fromGame ? [] : [...new Set(data.structuring.map(entry => entry.structure).filter(id => !(id in own.structures)))]
	if (ofGame.length > 0) {
		const game = await loadVanillaStructures(version)
		for (const structure of ofGame) {
			const json = game.structures.get(structure)
			// A structure that neither the dimension nor the game has is left out, which the Dimension tab tells
			if (!isObject(json)) continue
			const { biomes } = json
			if (typeof biomes === 'string' && biomes.startsWith('#')) {
				const tag = biomes.slice(1).includes(':') ? biomes.slice(1) : `minecraft:${biomes.slice(1)}`
				const known = gameStructures.find(file => 'tag' in file && file.tag === tag) as { tag: string, structures: string[], others: string[] } | undefined
				if (known) {
					known.structures.push(structure)
				} else {
					// A tag can be the one of more structures of the game, which the dimension then gets as well
					const others = [...game.structures].filter(([id, other]) => !ofGame.includes(id) && isObject(other) && other.biomes === biomes).map(([id]) => id)
					gameStructures.push({ tag, structures: [structure], others })
				}
			} else {
				gameStructures.push({ structure, json })
			}
		}
	}
	return { data, templates, gameStructures, finalDensity: mainDensityOf(data, version.format), rule: mainRuleOf(data), own }
}

/** Since format 82 a pack tells the range of formats that it supports, before that a single number */
const RANGED_FORMAT = 82

/**
 * The files of several dimensions as one data pack. Files that dimensions share are only included once.
 * The extra files of the data pack come last, and one with the path of a file that the editor makes takes its place.
 */
export function packFiles(version: GraphVersion, description: string, sources: PackSource[], extra: ExtraFile[] = []): PackFile[] {
	const format = config.versions.find(v => v.id === version.id)!.pack_format
	const files = new Map<string, PackFile>([['pack.mcmeta', {
		path: 'pack.mcmeta',
		what: `Tells the game that this is a data pack for ${version.label}`,
		// The same fields as the pack of the game itself has
		json: { pack: format >= RANGED_FORMAT ? { description, pack_format: format, min_format: [format, 0], max_format: [format, 0] } : { description, pack_format: format } },
	}]])
	for (const source of sources) {
		for (const file of dimensionFiles(version, source)) {
			const known = files.get(file.path)
			if (!known) {
				files.set(file.path, file)
			} else if (file.shared !== undefined && known.shared === file.shared && isObject(known.json) && isObject(file.json)) {
				// Two dimensions that add to the same list both get what they added
				const list = (json: Record<string, unknown>) => Array.isArray(json[file.shared!]) ? json[file.shared!] as unknown[] : []
				files.set(file.path, { ...known, json: { ...known.json, [file.shared]: [...new Set([...list(known.json), ...list(file.json)])] } })
			}
		}
	}
	for (const { path, text } of usableExtraFiles(extra)) {
		const made = files.has(path)
		// Put last, also when it takes the place of a file from above
		files.delete(path)
		files.set(path, { path, what: made ? 'Extra file of the data pack, in place of the file that the editor makes' : 'Extra file of the data pack', text })
	}
	return [...files.values()]
}

/** A name for a file that every system accepts */
export function fileName(name: string) {
	return name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '') || 'dimension'
}

/** Offers the files as a zip to save */
export async function downloadPack(name: string, files: PackFile[]) {
	const encoder = new TextEncoder()
	const url = await writeZip(files.map(file => [file.path, file.bytes ?? encoder.encode(file.text ?? `${JSON.stringify(file.json, null, 2)}\n`)]))
	const link = document.createElement('a')
	link.href = url
	link.download = `${fileName(name)}.zip`
	document.body.appendChild(link)
	link.click()
	link.remove()
}
