import type { Adaptation, Assembly } from './jigsaw.js'
import type { Box } from './types.js'

/**
 * How the terrain bends around structures: the game adds to the density of the terrain near the pieces of
 * a structure, which fills in the ground below them and clears the space that they are in. This is the
 * Beardifier of the game.
 */

interface Rigid {
	box: Box
	adaptation: Adaptation
	groundLevelDelta: number
}

interface Joint {
	x: number
	y: number
	z: number
}

/** How far from a piece the terrain is changed */
const REACH = 12

// The weight of each distance, which the game also works out once
const KERNEL = new Float64Array(24 * 24 * 24)
for (let z = 0; z < 24; z += 1) {
	for (let x = 0; x < 24; x += 1) {
		for (let y = 0; y < 24; y += 1) {
			const dy = y - 12 + 0.5
			KERNEL[z * 576 + x * 24 + y] = Math.exp(-((x - 12) ** 2 + dy * dy + (z - 12) ** 2) / 16)
		}
	}
}

function beard(dx: number, dy: number, dz: number, toGround: number): number {
	const x = dx + 12
	const y = dy + 12
	const z = dz + 12
	if (x < 0 || x >= 24 || y < 0 || y >= 24 || z < 0 || z >= 24) return 0
	const d = toGround + 0.5
	return -d / Math.sqrt((dx * dx + d * d + dz * dz) / 2) / 2 * KERNEL[z * 576 + x * 24 + y]
}

function bury(dx: number, dy: number, dz: number): number {
	const squared = dx * dx + dy * dy + dz * dz
	return squared >= 36 ? 0 : 1 - Math.sqrt(squared) / 6
}

export class Beard {
	private readonly rigids: Rigid[] = []
	private readonly joints: Joint[] = []
	/** Tells one beard from another, for whoever remembers terrain by what shaped it */
	readonly key: string

	/** `legacy` is 1.19.2, which measures one of the shapes differently */
	constructor(assemblies: Assembly[], private readonly legacy: boolean) {
		for (const assembly of assemblies) {
			if (assembly.adaptation === 'none') continue
			for (const piece of assembly.pieces) {
				// Only pieces that keep their shape count, but the places where pieces meet count of all of them
				if (piece.element.projection === 'rigid') this.rigids.push({ box: piece.box, adaptation: assembly.adaptation, groundLevelDelta: piece.groundLevelDelta })
				for (const junction of piece.junctions) this.joints.push({ x: junction.x, y: junction.groundY, z: junction.z })
			}
		}
		this.key = this.empty ? '' : JSON.stringify([this.rigids.map(r => [r.adaptation, r.groundLevelDelta, ...Object.values(r.box)]), this.joints.map(j => [j.x, j.y, j.z])])
	}

	get empty() {
		return this.rigids.length === 0 && this.joints.length === 0
	}

	/** The part of this beard that reaches a square of columns, or nothing when none of it does */
	near(minX: number, minZ: number, maxX: number, maxZ: number): Beard | undefined {
		const rigids = this.rigids.filter(({ box }) => box.maxX + REACH >= minX && box.minX - REACH <= maxX && box.maxZ + REACH >= minZ && box.minZ - REACH <= maxZ)
		const joints = this.joints.filter(joint => joint.x + REACH >= minX && joint.x - REACH <= maxX && joint.z + REACH >= minZ && joint.z - REACH <= maxZ)
		if (rigids.length === 0 && joints.length === 0) return undefined
		const part: Beard = Object.create(Beard.prototype)
		Object.assign(part, { rigids, joints, legacy: this.legacy, key: '' })
		return part
	}

	/** What is added to the density of the terrain in a column, as a function of the height. Nothing when the column is out of reach. */
	column(x: number, z: number): ((y: number) => number) | undefined {
		const rigids: { rigid: Rigid, dx: number, dz: number }[] = []
		for (const rigid of this.rigids) {
			const dx = Math.max(0, rigid.box.minX - x, x - rigid.box.maxX)
			const dz = Math.max(0, rigid.box.minZ - z, z - rigid.box.maxZ)
			if (dx < REACH && dz < REACH) rigids.push({ rigid, dx, dz })
		}
		const joints = this.joints.filter(joint => x - joint.x >= -REACH && x - joint.x < REACH && z - joint.z >= -REACH && z - joint.z < REACH)
		if (rigids.length === 0 && joints.length === 0) return undefined
		const { legacy } = this
		return y => {
			let sum = 0
			for (const { rigid, dx, dz } of rigids) {
				const { box } = rigid
				const base = box.minY + rigid.groundLevelDelta
				const toBase = y - base
				switch (rigid.adaptation) {
					case 'bury':
						sum += bury(dx, toBase / 2, dz)
						break
					case 'beard_thin':
						sum += beard(dx, toBase, dz, toBase) * 0.8
						break
					case 'beard_box': {
						const dy = Math.max(0, base - y, y - box.maxY)
						sum += beard(dx, dy, dz, legacy ? dy : toBase) * 0.8
						break
					}
					case 'encapsulate':
						sum += bury(dx / 2, Math.max(0, box.minY - y, y - box.maxY) / 2, dz / 2) * 0.8
						break
				}
			}
			for (const joint of joints) {
				const dy = y - joint.y
				sum += beard(x - joint.x, dy, z - joint.z, dy) * 0.4
			}
			return sum
		}
	}
}
