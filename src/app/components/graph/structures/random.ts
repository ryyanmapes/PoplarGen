/**
 * The random numbers of the game where structures are decided. Where a structure starts and how its pieces
 * are put together follows from the seed of the world alone, so with the same numbers the editor arrives
 * at the same structure as the game.
 */

const MULTIPLIER = BigInt('0x5DEECE66D')
const INCREMENT = BigInt(11)
const MASK = (BigInt(1) << BigInt(48)) - BigInt(1)
const TWO_31 = 2147483648

/** `java.util.Random`, which the game calls LegacyRandomSource */
export class JavaRandom {
	private seed = BigInt(0)

	constructor(seed: bigint = BigInt(0)) {
		this.setSeed(seed)
	}

	setSeed(seed: bigint) {
		this.seed = (seed ^ MULTIPLIER) & MASK
	}

	/** The next number of so many bits, as a signed 32 bit number */
	next(bits: number): number {
		this.seed = (this.seed * MULTIPLIER + INCREMENT) & MASK
		return Number(BigInt.asIntN(32, this.seed >> BigInt(48 - bits)))
	}

	/** 0 <= n < bound */
	nextInt(bound: number): number {
		if (!(bound > 0)) return 0
		if ((bound & -bound) === bound) {
			// A power of two takes the high bits
			return Number((BigInt(bound) * BigInt(this.next(31))) >> BigInt(31))
		}
		for (;;) {
			const bits = this.next(31)
			const value = bits % bound
			// Java notices here that the sum does not fit in 32 bits, and tries again
			if (bits - value + (bound - 1) < TWO_31) return value
		}
	}

	nextFloat(): number {
		return this.next(24) * 5.9604645e-8
	}

	nextDouble(): number {
		return (this.next(26) * 134217728 + this.next(27)) * 1.1102230246251565e-16
	}

	nextBoolean(): boolean {
		return this.next(1) !== 0
	}

	nextLong(): bigint {
		return BigInt.asIntN(64, (BigInt(this.next(32)) << BigInt(32)) + BigInt(this.next(32)))
	}
}

/** The random numbers of one chunk for something large, such as putting a structure together */
export function largeFeatureRandom(seed: bigint, chunkX: number, chunkZ: number): JavaRandom {
	const random = new JavaRandom(seed)
	const a = random.nextLong()
	const b = random.nextLong()
	random.setSeed((BigInt(chunkX) * a) ^ (BigInt(chunkZ) * b) ^ seed)
	return random
}

/** The random numbers that decide where in its region a structure starts */
export function saltedRandom(seed: bigint, x: number, z: number, salt: number): JavaRandom {
	return new JavaRandom(BigInt(x) * BigInt('341873128712') + BigInt(z) * BigInt('132897987541') + seed + BigInt(salt))
}

/** The number that the game makes of a position, to seed something that differs from block to block */
export function positionSeed(x: number, y: number, z: number): bigint {
	// The first product is one of 32 bit numbers in the game, and wraps around
	let value = BigInt(Math.imul(x, 3129871)) ^ (BigInt(z) * BigInt(116129781)) ^ BigInt(y)
	value = BigInt.asIntN(64, value)
	value = BigInt.asIntN(64, value * value * BigInt(42317861) + value * BigInt(11))
	return value >> BigInt(16)
}

/** Mixes a list the way the game does, with the same numbers */
export function shuffle<T>(items: T[], random: JavaRandom): T[] {
	for (let i = items.length; i > 1; i -= 1) {
		const j = random.nextInt(i)
		const last = items[i - 1]
		items[i - 1] = items[j]
		items[j] = last
	}
	return items
}

/** min <= n <= max, or min when the range is empty */
export function betweenInclusive(random: JavaRandom, min: number, max: number): number {
	return min >= max ? min : random.nextInt(max - min + 1) + min
}
