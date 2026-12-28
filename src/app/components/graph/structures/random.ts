/**
 * The random numbers of the game where structures are decided. Where a structure starts and how its pieces
 * are put together follows from the seed of the world alone, so with the same numbers the editor arrives
 * at the same structure as the game.
 */

const MULTIPLIER = BigInt('0x5DEECE66D')
const MASK = (BigInt(1) << BigInt(48)) - BigInt(1)
const TWO_31 = 2147483648
const TWO_24 = 16777216
/** The low and the high half of the multiplier, 24 bits each */
const MULTIPLIER_LOW = 0xECE66D
const MULTIPLIER_HIGH = 0x5DE
const INCREMENT = 11
const LOW_24 = BigInt(0xFFFFFF)

/**
 * `java.util.Random`, which the game calls LegacyRandomSource. Its 48 bits are kept as two halves of
 * 24 bits, so a step is done with plain numbers: putting a structure together takes millions of steps.
 */
export class JavaRandom {
	private high = 0
	private low = 0

	constructor(seed: bigint = BigInt(0)) {
		this.setSeed(seed)
	}

	setSeed(seed: bigint) {
		const scrambled = (seed ^ MULTIPLIER) & MASK
		this.high = Number(scrambled >> BigInt(24))
		this.low = Number(scrambled & LOW_24)
	}

	/** The next number of so many bits, as a signed 32 bit number */
	next(bits: number): number {
		// Every product here stays below 2^53, so none of them loses a bit
		const low = this.low * MULTIPLIER_LOW + INCREMENT
		const carry = Math.floor(low / TWO_24)
		const sum = this.high * MULTIPLIER_LOW + this.low * MULTIPLIER_HIGH + carry
		const high = sum - Math.floor(sum / TWO_24) * TWO_24
		this.low = low - carry * TWO_24
		this.high = high
		// The highest bits of the 48
		if (bits <= 24) return high >>> (24 - bits)
		return (high * 2 ** (bits - 24) + (this.low >>> (48 - bits))) | 0
	}

	/** 0 <= n < bound */
	nextInt(bound: number): number {
		if (!(bound > 0)) return 0
		if ((bound & -bound) === bound) {
			// A power of two takes the high bits: the game multiplies and shifts by 31, which leaves these
			return this.next(31) >>> Math.clz32(bound)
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
