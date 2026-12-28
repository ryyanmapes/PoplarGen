/**
 * The density functions that the game got after the library that simulates world generation was written:
 * Upscale and Domain Warp of 26.4. They are worked out here as the game does, and added to what the library reads.
 */

import type * as Modern from 'deepslate'

type Parser = (obj: unknown) => Modern.DensityFunction

/** How Upscale fills in the blocks between the samples that it takes, along one axis */
export const UPSCALE_MODES = ['nearest_neighbor', 'interpolate_linear', 'interpolate_cosine', 'interpolate_cubic', 'b_spline_cubic']

interface Axis {
	size: number
	mode: string
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readAxis(value: unknown): Axis {
	const axis = isObject(value) ? value : {}
	const size = typeof axis.cell_size === 'number' ? Math.floor(axis.cell_size) : 4
	return { size: Math.max(1, Math.min(64, size)), mode: typeof axis.mode === 'string' && UPSCALE_MODES.includes(axis.mode) ? axis.mode : 'interpolate_linear' }
}

/**
 * Where along an axis the samples are taken for a block, and how much each of them counts.
 * The samples are at the multiples of the cell size. The numbers are the ones of the game.
 */
function samplesOf(block: number, { size, mode }: Axis): [number, number][] {
	const first = Math.floor(block / size) * size
	const t = (block - first) / size
	// On a sample itself nothing is blended, except by the B-spline, which never passes through its samples
	if (mode === 'nearest_neighbor' || (t === 0 && mode !== 'b_spline_cubic')) return [[first, 1]]
	if (mode === 'interpolate_linear') return [[first, 1 - t], [first + size, t]]
	if (mode === 'interpolate_cosine') {
		const eased = -(Math.cos(Math.PI * t) - 1) / 2
		return [[first, 1 - eased], [first + size, eased]]
	}
	const t2 = t * t
	const t3 = t2 * t
	const factors = mode === 'interpolate_cubic'
		? [-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2]
		: [(1 - t) ** 3 / 6, (3 * t3 - 6 * t2 + 4) / 6, (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, t3 / 6]
	return factors.map((factor, i): [number, number] => [first + (i - 1) * size, factor])
}

/** How many samples an Upscale remembers before it starts over */
const MOST_SAMPLES = 400000

let extended = false

/**
 * Teaches the library Upscale and Domain Warp. From then on it reads them wherever it reads a density function:
 * in the files of the game, in noise settings, and inside of other density functions.
 */
export function extendLibrary(d: typeof Modern) {
	if (extended) return
	extended = true

	/** `minecraft:domain_warp`: the input at another place, moved by the offsets in whole blocks */
	class DomainWarp extends d.DensityFunction {
		constructor(
			private readonly input: Modern.DensityFunction,
			private readonly offsetX: Modern.DensityFunction,
			private readonly offsetY: Modern.DensityFunction,
			private readonly offsetZ: Modern.DensityFunction,
		) {
			super()
		}

		compute(context: Modern.DensityFunction.Context) {
			// The game works with single precision and drops what is after the point
			const moved = (offset: Modern.DensityFunction) => Math.trunc(Math.fround(offset.compute(context)))
			return this.input.compute(d.DensityFunction.context(context.x + moved(this.offsetX), context.y + moved(this.offsetY), context.z + moved(this.offsetZ)))
		}

		mapChildren(visitor: Modern.DensityFunction.Visitor) {
			return new DomainWarp(visitor.apply(this.input), visitor.apply(this.offsetX), visitor.apply(this.offsetY), visitor.apply(this.offsetZ))
		}

		range() {
			return this.input.range()
		}
	}

	/** `minecraft:upscale` with something else than straight lines between its samples, which the library has itself */
	class Upscale extends d.DensityFunction {
		private readonly values = new Map<string, number>()

		constructor(
			private readonly input: Modern.DensityFunction,
			private readonly x: Axis,
			private readonly y: Axis,
			private readonly z: Axis,
		) {
			super()
		}

		compute(context: Modern.DensityFunction.Context) {
			const xs = samplesOf(context.x, this.x)
			const ys = samplesOf(context.y, this.y)
			const zs = samplesOf(context.z, this.z)
			let sum = 0
			for (const [x, wx] of xs) {
				for (const [z, wz] of zs) {
					for (const [y, wy] of ys) {
						const weight = wx * wy * wz
						if (weight !== 0) sum += weight * this.sample(x, y, z)
					}
				}
			}
			return sum
		}

		private sample(x: number, y: number, z: number) {
			const key = `${x} ${y} ${z}`
			let value = this.values.get(key)
			if (value === undefined) {
				if (this.values.size >= MOST_SAMPLES) this.values.clear()
				value = this.input.compute(d.DensityFunction.context(x, y, z))
				this.values.set(key, value)
			}
			return value
		}

		mapChildren(visitor: Modern.DensityFunction.Visitor) {
			return new Upscale(visitor.apply(this.input), this.x, this.y, this.z)
		}

		range() {
			// A cubic curve through the samples can go a little past them
			const { min, max } = this.input.range()
			const past = [this.x, this.y, this.z].filter(axis => axis.mode === 'interpolate_cubic').length
			const more = (1.25 ** past - 1) / 2 * (max - min)
			return past === 0 || !Number.isFinite(more) ? this.input.range() : d.Interval.of(min - more, max + more)
		}
	}

	const holder = d.DensityFunction as unknown as { fromJson: (obj: unknown, inputParser?: Parser) => Modern.DensityFunction }
	const original = holder.fromJson
	const patched: (obj: unknown, inputParser?: Parser) => Modern.DensityFunction = (obj, inputParser = patched) => {
		const type = isObject(obj) && typeof obj.type === 'string' ? obj.type.replace(/^minecraft:/, '') : undefined
		if (isObject(obj) && type === 'domain_warp') {
			return new DomainWarp(inputParser(obj.input ?? 0), inputParser(obj.offset_x ?? 0), inputParser(obj.offset_y ?? 0), inputParser(obj.offset_z ?? 0))
		}
		if (isObject(obj) && type === 'upscale') {
			const [x, y, z] = [readAxis(obj.x), readAxis(obj.y), readAxis(obj.z)]
			// Straight lines between samples in cells that are square from above is what Interpolated was, which the library does faster
			if (x.size === z.size && [x, y, z].every(axis => axis.mode === 'interpolate_linear')) {
				return original({ type: 'minecraft:interpolated', input: obj.input ?? 0, cell_size_xz: x.size, cell_size_y: y.size }, inputParser)
			}
			return new Upscale(inputParser(obj.input ?? 0), x, y, z)
		}
		return original(obj, inputParser)
	}
	holder.fromJson = patched
}
