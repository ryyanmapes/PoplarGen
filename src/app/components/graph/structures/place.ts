import { AIR, blk } from '../features/blocks.js'
import type { Ctx, FBlock } from '../features/index.js'
import type { State } from '../features/template.js'
import { isState, OPEN, stateOf, turnBlock } from '../features/template.js'
import { clamp, fullId, int, isObj, list, num, shortId } from '../features/util.js'
import type { ParsedTemplate, TemplateJigsaw } from '../templates.js'
import type { Piece, PoolElement } from './jigsaw.js'
import { turnXZ } from './jigsaw.js'
import { JavaRandom, positionSeed, shuffle } from './random.js'

/**
 * Places the pieces of a structure in the world, as the game does: every block of a template goes through
 * the processors of its piece before it is turned and placed. The processors pick with numbers that follow
 * from where a block is, so they give the same here as in the game.
 */

/** What every piece does before its own processors: structure blocks are left out, and jigsaws turn into the block that they name */
const IGNORE_STRUCTURE_BLOCK = { processor_type: 'block_ignore', blocks: ['minecraft:structure_block'] }
const IGNORE_STRUCTURE_AND_AIR = { processor_type: 'block_ignore', blocks: ['minecraft:structure_block', 'minecraft:air'] }
const JIGSAW_REPLACEMENT = { processor_type: 'jigsaw_replacement' }
/** A piece that follows the terrain puts every column on the ground */
const ON_THE_GROUND = { processor_type: 'gravity', heightmap: 'WORLD_SURFACE_WG', offset: -1 }

const JIGSAW = 'minecraft:jigsaw'
const AIR_STATE: State = { name: 'minecraft:air', properties: {} }

/** A block of a template on its way through the processors */
interface Info {
	x: number
	y: number
	z: number
	/** Where it is in its template */
	lx: number
	ly: number
	lz: number
	state: State
	/** The jigsaw that it is, until a processor makes something else of it */
	jigsaw: TemplateJigsaw | undefined
}

interface PlaceContext {
	ctx: Ctx
	seed: bigint
	/** The middle of the bottom of the first piece, which some rules measure from */
	pivot: readonly [number, number, number]
	/** Where the corner of the piece is */
	origin: readonly [number, number, number]
	unsupported: Set<string>
}

function intOf(value: unknown, random: JavaRandom, fallback: number): number {
	if (typeof value === 'number') return Math.trunc(value)
	if (!isObj(value)) return fallback
	const type = shortId(value.type)
	// 1.19.2 writes the numbers of a provider in `value`
	const inner = isObj(value.value) ? value.value : value
	if (type === 'constant') return int(value.value, fallback)
	if (type === 'uniform') {
		const min = int(inner.min_inclusive, fallback)
		const max = int(inner.max_inclusive, min)
		return max < min ? min : random.nextInt(max - min + 1) + min
	}
	return int(inner.max_inclusive, fallback)
}

/** A test of a rule on a block */
function passes(pc: PlaceContext, test: unknown, state: State, random: JavaRandom): boolean {
	if (!isObj(test)) return true
	const type = shortId(test.predicate_type)
	switch (type) {
		case 'always_true': return true
		case 'block_match': return typeof test.block === 'string' && fullId(test.block) === state.name
		case 'random_block_match': return typeof test.block === 'string' && fullId(test.block) === state.name && random.nextFloat() < num(test.probability, 0)
		case 'blockstate_match': return isState(state, stateOf(test.block_state))
		case 'random_blockstate_match': return isState(state, stateOf(test.block_state)) && random.nextFloat() < num(test.probability, 0)
		case 'tag_match': return typeof test.tag === 'string' && pc.ctx.tag(test.tag.replace(/^#/, '')).has(state.name)
		default:
			pc.unsupported.add(`the test ${type || 'without a type'} of a processor rule`)
			return false
	}
}

/** A test of a rule on where a block is, from the middle of the structure */
function passesPosition(pc: PlaceContext, test: unknown, info: Info, random: JavaRandom): boolean {
	if (!isObj(test)) return true
	const type = shortId(test.predicate_type)
	if (type === 'always_true') return true
	if (type !== 'linear_pos' && type !== 'axis_aligned_linear_pos') {
		pc.unsupported.add(`the position test ${type || 'without a type'} of a processor rule`)
		return false
	}
	const dx = Math.abs(info.x - pc.pivot[0])
	const dy = Math.abs(info.y - pc.pivot[1])
	const dz = Math.abs(info.z - pc.pivot[2])
	const roll = random.nextFloat()
	const distance = type === 'linear_pos' ? dx + dy + dz : test.axis === 'x' ? dx : test.axis === 'z' ? dz : dy
	const min = int(test.min_dist, 0)
	const max = int(test.max_dist, 0)
	const t = clamp((distance - min) / (max - min), 0, 1)
	const minChance = num(test.min_chance, 0)
	return roll <= minChance + (Number.isNaN(t) ? 0 : t) * (num(test.max_chance, 0) - minChance)
}

/** The first rule of a rule processor that applies decides, with numbers that follow from where the block is */
function applyRules(pc: PlaceContext, processor: Record<string, unknown>, info: Info): State {
	const random = new JavaRandom(positionSeed(info.x, info.y, info.z))
	const there = pc.ctx.get(info.x, info.y, info.z)
	for (const rule of list(processor.rules)) {
		if (!isObj(rule)) continue
		if (!passes(pc, rule.input_predicate, info.state, random) || !passes(pc, rule.location_predicate, there, random) || !passesPosition(pc, rule.position_predicate, info, random)) continue
		// The same object every time, so the block that it turns into is only worked out once
		let output = outputs.get(rule)
		if (output === undefined) {
			output = stateOf(rule.output_state) ?? null
			outputs.set(rule, output)
		}
		return output ?? info.state
	}
	return info.state
}

const outputs = new WeakMap<object, State | null>()

const STAIRS = (name: string, state: State): State => ({ name, properties: { facing: state.properties.facing ?? 'north', half: state.properties.half ?? 'bottom', shape: 'straight', waterlogged: 'false' } })
const FACES = ['north', 'east', 'south', 'west']

/** `block_age`: stone bricks crack and grow moss, as around ruined portals */
function age(processor: Record<string, unknown>, info: Info): State {
	const random = new JavaRandom(positionSeed(info.x, info.y, info.z))
	const mossiness = num(processor.mossiness, 0)
	const { name } = info.state
	const pickOf = (plain: State[], mossy: State[]) => {
		const from = random.nextFloat() < mossiness ? mossy : plain
		return from[random.nextInt(from.length)]
	}
	const randomStairs = (block: string) => STAIRS(block, { name: block, properties: { facing: FACES[random.nextInt(4)], half: random.nextInt(2) === 0 ? 'top' : 'bottom' } })
	if (name === 'minecraft:stone_bricks' || name === 'minecraft:stone' || name === 'minecraft:chiseled_stone_bricks') {
		if (random.nextFloat() >= 0.5) return info.state
		const plain = [{ name: 'minecraft:cracked_stone_bricks', properties: {} }, randomStairs('minecraft:stone_brick_stairs')]
		const mossy = [{ name: 'minecraft:mossy_stone_bricks', properties: {} }, randomStairs('minecraft:mossy_stone_brick_stairs')]
		return pickOf(plain, mossy)
	}
	if (name.endsWith('_stairs')) {
		if (random.nextFloat() >= 0.5) return info.state
		const slab = (block: string): State => ({ name: block, properties: { type: 'bottom', waterlogged: 'false' } })
		return pickOf([slab('minecraft:stone_slab'), slab('minecraft:stone_brick_slab')], [STAIRS('minecraft:mossy_stone_brick_stairs', info.state), slab('minecraft:mossy_stone_brick_slab')])
	}
	if (name.endsWith('_slab')) return random.nextFloat() < mossiness ? { name: 'minecraft:mossy_stone_brick_slab', properties: { type: 'bottom', waterlogged: 'false' } } : info.state
	if (name.endsWith('_wall')) return random.nextFloat() < mossiness ? { name: 'minecraft:mossy_stone_brick_wall', properties: {} } : info.state
	if (name === 'minecraft:obsidian') return random.nextFloat() < 0.15 ? { name: 'minecraft:crying_obsidian', properties: {} } : info.state
	return info.state
}

/** `blackstone_replace`: what stone turns into in the Nether */
const BLACKSTONE: Record<string, string> = {
	cobblestone: 'blackstone', mossy_cobblestone: 'blackstone', stone: 'polished_blackstone', stone_bricks: 'polished_blackstone_bricks',
	mossy_stone_bricks: 'polished_blackstone_bricks', cobblestone_stairs: 'blackstone_stairs', mossy_cobblestone_stairs: 'blackstone_stairs',
	stone_stairs: 'polished_blackstone_stairs', stone_brick_stairs: 'polished_blackstone_brick_stairs', mossy_stone_brick_stairs: 'polished_blackstone_brick_stairs',
	cobblestone_slab: 'blackstone_slab', mossy_cobblestone_slab: 'blackstone_slab', smooth_stone_slab: 'polished_blackstone_slab',
	stone_slab: 'polished_blackstone_slab', stone_brick_slab: 'polished_blackstone_brick_slab', mossy_stone_brick_slab: 'polished_blackstone_brick_slab',
	stone_brick_wall: 'polished_blackstone_brick_wall', mossy_stone_brick_wall: 'polished_blackstone_brick_wall', cobblestone_wall: 'blackstone_wall',
	mossy_cobblestone_wall: 'blackstone_wall', chiseled_stone_bricks: 'chiseled_polished_blackstone', cracked_stone_bricks: 'cracked_polished_blackstone_bricks',
}

/**
 * What one processor makes of a block: the block as it goes on, or nothing when it is left out.
 * `capped` processors are not done here, since they pick their blocks once all of them are known.
 */
function applyProcessor(pc: PlaceContext, processor: unknown, info: Info): boolean {
	if (!isObj(processor)) return true
	const type = shortId(processor.processor_type)
	switch (type) {
		case 'nop':
		case 'capped':
			return true
		case 'block_ignore':
			// A block is left out whatever its properties are
			return !list(processor.blocks).some(block => stateOf(block)?.name === info.state.name)
		case 'jigsaw_replacement': {
			if (!info.jigsaw || info.state.name !== JIGSAW) return true
			const final = stateOf(info.jigsaw.finalState)
			if (!final || final.name === 'minecraft:structure_void') return false
			info.state = OPEN.has(final.name) ? AIR_STATE : final
			info.jigsaw = undefined
			return true
		}
		case 'rule':
			info.state = applyRules(pc, processor, info)
			return true
		case 'block_rot': {
			const rots = typeof processor.rottable_blocks !== 'string' || pc.ctx.tag(processor.rottable_blocks.replace(/^#/, '')).has(info.state.name)
			return !rots || new JavaRandom(positionSeed(info.x, info.y, info.z)).nextFloat() <= num(processor.integrity, 1)
		}
		case 'protected_blocks':
			return typeof processor.value !== 'string' || !pc.ctx.tag(processor.value.replace(/^#/, '')).has(pc.ctx.get(info.x, info.y, info.z).name)
		case 'gravity': {
			const heightmap = typeof processor.heightmap === 'string' && processor.heightmap.startsWith('OCEAN_FLOOR') ? 'OCEAN_FLOOR_WG' : 'WORLD_SURFACE_WG'
			info.y = pc.ctx.height(heightmap, info.x, info.z) + int(processor.offset, 0) + info.ly
			return true
		}
		case 'block_age':
			info.state = age(processor, info)
			return true
		case 'blackstone_replace': {
			const to = BLACKSTONE[info.state.name.replace(/^minecraft:/, '')]
			if (to) info.state = { name: `minecraft:${to}`, properties: info.state.properties }
			return true
		}
		default:
			pc.unsupported.add(`the processor ${type || 'without a type'}`)
			return true
	}
}

/**
 * `capped`: a rule processor that only changes so many blocks of a piece. The game picks them with numbers
 * that follow from the seed and from where the piece is, but goes through the blocks in an order that the
 * editor does not know, so other blocks are picked here than in the game.
 */
function applyCapped(pc: PlaceContext, processor: Record<string, unknown>, infos: Info[]) {
	if (!isObj(processor.delegate) || infos.length === 0) return
	const random = new JavaRandom(positionSeed(pc.origin[0], pc.origin[1], pc.origin[2]) ^ new JavaRandom(pc.seed).nextLong())
	const limit = Math.min(intOf(processor.limit, random, 0), infos.length)
	if (limit < 1) return
	let done = 0
	for (const index of shuffle(infos.map((_, i) => i), random)) {
		if (done >= limit) break
		const info = infos[index]
		const before = info.state
		applyProcessor(pc, processor.delegate, info)
		if (info.state !== before) done += 1
	}
}

// The blocks of a template for each rotation. Placing the same block again uses the same object, which the world can recognise.
const turnedBlocks = new WeakMap<ParsedTemplate, Map<State, FBlock>[]>()
const turnedOthers = new Map<string, FBlock>()

function blockOf(template: ParsedTemplate, state: State, turns: number): FBlock {
	if (OPEN.has(state.name)) return AIR
	let all = turnedBlocks.get(template)
	if (!all) {
		all = []
		turnedBlocks.set(template, all)
	}
	const known = all[turns] ??= new Map()
	let block = known.get(state)
	if (!block) {
		// The same block of another template or of a rule is recognised by what it says
		const key = `${turns} ${state.name} ${JSON.stringify(state.properties)}`
		block = turnedOthers.get(key)
		if (!block) {
			block = turnBlock(state.name, state.properties, turns)
			turnedOthers.set(key, block)
		}
		// Blocks that a processor made up on the spot are not remembered by what they are, or the list would never end
		if (known.size < 4096) known.set(state, block)
	}
	return block
}

const jigsawsAt = new WeakMap<ParsedTemplate, Map<number, TemplateJigsaw>>()

function jigsawMap(template: ParsedTemplate) {
	let map = jigsawsAt.get(template)
	if (!map) {
		const [, sizeY, sizeZ] = template.size
		map = new Map(template.jigsaws.map(jigsaw => [(jigsaw.x * sizeZ + jigsaw.z) * sizeY + jigsaw.y, jigsaw]))
		jigsawsAt.set(template, map)
	}
	return map
}

const waterlogged = new Map<FBlock, FBlock>()

function placeTemplate(pc: PlaceContext, element: PoolElement & { kind: 'single' }, piece: Piece, waterlogging: boolean) {
	const template = element.template
	if (!template) return
	const { ctx } = pc
	const { turns } = piece
	const [sizeX, sizeY, sizeZ] = template.size
	const follows = element.projection === 'terrain_matching'
	const processors = [
		...(element.legacy ? [] : [IGNORE_STRUCTURE_BLOCK]),
		JIGSAW_REPLACEMENT,
		...element.processors,
		...(follows ? [ON_THE_GROUND] : []),
		...(element.legacy ? [IGNORE_STRUCTURE_AND_AIR] : []),
	]
	const jigsaws = jigsawMap(template)
	// A piece that keeps its heights is only looked at where it is inside of what is shown
	if (!follows && (piece.box.maxY < ctx.minY || piece.box.minY >= ctx.maxY)) return

	const infos: Info[] = []
	for (let ly = 0; ly < sizeY; ly += 1) {
		for (let lx = 0; lx < sizeX; lx += 1) {
			for (let lz = 0; lz < sizeZ; lz += 1) {
				const at = (lx * sizeZ + lz) * sizeY + ly
				const cell = template.cells[at]
				if (cell === 0) continue
				const kind = template.palette[cell - 1]
				if (kind.name === 'minecraft:structure_void') continue
				const [tx, tz] = turnXZ(lx, lz, turns)
				const x = piece.x + tx
				const z = piece.z + tz
				// Processors do not move a block sideways, so a column outside of what is shown stays outside
				if (!ctx.world.isLoaded(x, z)) continue
				const info: Info = { x, y: piece.y + ly, z, lx, ly, lz, state: kind, jigsaw: kind.name === JIGSAW ? jigsaws.get(at) : undefined }
				if (processors.every(processor => applyProcessor(pc, processor, info))) infos.push(info)
			}
		}
	}
	for (const processor of processors) {
		if (isObj(processor) && shortId(processor.processor_type) === 'capped') applyCapped(pc, processor, infos)
	}

	const water = element.liquid === undefined ? waterlogging : element.liquid !== 'ignore_waterlogging'
	for (const info of infos) {
		let block = blockOf(template, info.state, turns)
		const there = ctx.get(info.x, info.y, info.z)
		if (block === AIR) {
			// Open space only counts where it takes something away
			if (there.name === AIR.name) continue
		} else if (water && block.properties.waterlogged === 'false' && (there.properties.waterlogged === 'true' || (there.name === 'minecraft:water' && (there.properties.level ?? '0') === '0'))) {
			// A block that can hold water does so where it is placed in water
			let wet = waterlogged.get(block)
			if (!wet) {
				wet = blk(block.name, { ...block.properties, waterlogged: 'true' })
				waterlogged.set(block, wet)
			}
			block = wet
		}
		ctx.set(info.x, info.y, info.z, block)
	}
}

function placeElement(pc: PlaceContext, element: PoolElement, piece: Piece, waterlogging: boolean) {
	if (element.kind === 'single') {
		placeTemplate(pc, element, piece, waterlogging)
	} else if (element.kind === 'list') {
		for (const inner of element.elements) placeElement(pc, inner, piece, waterlogging)
	} else if (element.kind === 'feature') {
		if (pc.ctx.world.isLoaded(piece.x, piece.z)) pc.ctx.nested(element.feature, piece.x, piece.y, piece.z)
	}
}

/**
 * Places one piece of a structure. `pivot` is the middle of the bottom of the first piece of the structure,
 * and `seed` the seed of the world. What the engine cannot do is added to `unsupported`.
 */
export function placePiece(ctx: Ctx, piece: Piece, waterlogging: boolean, pivot: readonly [number, number, number], seed: bigint, unsupported: Set<string>) {
	placeElement({ ctx, seed, pivot, origin: [piece.x, piece.y, piece.z], unsupported }, piece.element, piece, waterlogging)
}
