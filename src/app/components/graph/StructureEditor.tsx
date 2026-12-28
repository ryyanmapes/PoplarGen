import { useMemo, useRef, useState } from 'preact/hooks'
import { randomSeed } from '../../Utils.js'
import type { FeatureData } from './features/index.js'
import { documentName } from './FeatureEditor.jsx'
import { Ico } from './icons.jsx'
import type { GraphVersion } from './presets.js'
import { useSessionState } from './session.js'
import type { StructureData, StructureEntry } from './structures/types.js'
import { TreeEditor } from './TreeEditor.jsx'
import { CopyButton, Field, IconButton, Lockable, prettyId, Section, Switch } from './ui.jsx'
import type { ViewportApi } from './Viewport2D.jsx'
import { Diorama } from './view/Diorama.jsx'
import type { TerrainInput, TerrainMemory } from './view/terrain.js'
import { cameraOf, placeText, TERRAIN_CHUNKS, useDecoratedTerrain } from './view/terrain.js'

const NO_PLACERS: unknown[] = []

/** The biomes of a structure are the biome of the dimension, which the data pack fills in */
const HIDDEN = ['biomes']

/** What each way of shaping the terrain does */
const ADAPTATIONS: Record<string, string> = {
	none: 'The terrain stays as it is, so pieces can hang in the air or sit in a hill.',
	beard_thin: 'The terrain is raised below the pieces and cleared above their floors, as around villages.',
	beard_box: 'The terrain is raised below the pieces and cleared around their whole boxes, as around ancient cities.',
	bury: 'The terrain closes in around the pieces, as around strongholds.',
	encapsulate: 'The terrain closes in around the whole boxes of the pieces, as around trial chambers.',
}

/** What was found out about a structure by generating it */
interface Outcome {
	of: unknown
	blocks: number
	unsupported: string[]
}

interface Props {
	id: string
	/** The JSON of the structure */
	json: unknown
	version: GraphVersion
	/** Whether the structure is part of a dimension of your own, which can be changed */
	editable: boolean
	/** Whether the dimension has the structure in its list */
	used: boolean
	features: FeatureData | undefined
	/** What structures refer to: pools, templates and processor lists, of the dimension and of the game */
	structures: StructureData | undefined
	dataError: string | undefined
	/** The ids that exist, by registry, which is what the form lets a structure refer to */
	known: Record<string, string[]> | undefined
	/** The ids of the carvers of the dimension, which cut the terrain before structures are placed */
	carving: string[]
	terrain: TerrainInput
	memory: TerrainMemory
	dark: boolean
	/** Gives the world another seed, which makes other terrain */
	onNewSeed: () => void
	onChange: (json: unknown) => void
}
/** A structure as the form of this site, next to one of it on the terrain of the dimension */
export function StructureEditor({ id, json, version, editable, used, features, structures, dataError, known, carving, terrain, memory, dark, onNewSeed, onChange }: Props) {
	const [seed, setSeed] = useSessionState('structure.seed', BigInt(1))
	const [highlight, setHighlight] = useSessionState('structure.highlight', false)
	const [outcome, setOutcome] = useState<Outcome>()
	const viewport = useRef<ViewportApi>()
	const text = useMemo(() => JSON.stringify(json, null, 2), [json])
	const entries = useMemo<StructureEntry[]>(() => [{ structure: id, spacing: 1, separation: 0, salt: 0 }], [id])
	const input = useMemo(() => ({ entries, data: structures, single: seed }), [entries, structures, seed])
	const { slice, error, decorator, revision, plan, structuresLoading, structureNotes, structureProblems } = useDecoratedTerrain(terrain, memory, NO_PLACERS, features, seed, carving, undefined, input)

	const onDone = () => {
		if (!decorator) return
		const next: Outcome = { of: decorator, blocks: decorator.structuring?.blocksBy[0] ?? 0, unsupported: [...new Set([...decorator.unsupported, ...decorator.structuring?.unsupported ?? []])].sort() }
		// Keeping the same state when nothing changed means this never causes another render
		setOutcome(prev => prev && prev.of === next.of && prev.blocks === next.blocks && prev.unsupported.join() === next.unsupported.join() ? prev : next)
	}
	const current = outcome && outcome.of === decorator ? outcome : undefined
	const start = plan?.starts[0]
	const typeProblem = structureProblems?.[0]
	const type = typeof (json as { type?: unknown })?.type === 'string' ? prettyId((json as { type: string }).type) : ''
	const adaptation = typeof (json as { terrain_adaptation?: unknown })?.terrain_adaptation === 'string' ? (json as { terrain_adaptation: string }).terrain_adaptation : 'none'
	const problem = error ? { title: 'Cannot show the terrain', text: error }
		: dataError ? { title: 'The structures of the game could not be loaded', text: dataError } : undefined
	const box = start?.assembly.box
	const pieces = start?.assembly.pieces.length ?? 0

	return <div class="gx-editor">
		<div class="gx-work gx-work-form">
			<div class="gx-stage gx-form">
				<Lockable locked={!editable}>
					<TreeEditor generator="worldgen/structure" version={version.id} name={documentName(id)} value={json} onChange={onChange} options={known} blockTag={features?.blockTag} hide={HIDDEN} />
				</Lockable>
			</div>
			<aside class="gx-side gx-side-wide" aria-label="Preview">
				<div class="gx-side-head">
					<span class="gx-dot gx-dot-lg" style={{ background: 'var(--gx-cat-shape)' }} />
					<div class="gx-side-title">
						<h2>One of it</h2>
						<p>{id} as it starts at {placeText(terrain.chunk)}, in {TERRAIN_CHUNKS} by {TERRAIN_CHUNKS} chunks of the dimension</p>
					</div>
					<IconButton icon={Ico.dice} label="Put it together again, on the same terrain" tipSide="left" onClick={() => setSeed(randomSeed())} />
					<IconButton icon={Ico.seed} label="New seed, at another place of the world" tipSide="left" onClick={() => {
						onNewSeed()
						setSeed(randomSeed())
					}} />
					<IconButton icon={Ico.target} label="Reset the view" tipSide="left" onClick={() => viewport.current?.reset()} />
				</div>
				<div class="gx-diorama-frame">
					<Diorama slice={features && structures && !structuresLoading ? slice : undefined} revision={revision} version={version.id} label={`The terrain of the dimension with ${id} on it, in 3D`} dark={dark}
						memo={cameraOf(memory, 'structure')} highlight={highlight ? carving.length + 1 : false}
						loading={structuresLoading && features && structures ? 'Reading the templates of the pieces…' : 'Loading world generation…'} message={problem} onDone={onDone} apiRef={viewport} />
				</div>
				<Section title="View">
					<div class="gx-fields">
						<Field label="Highlight" hint="Outlines the blocks of the structure where the terrain hides them">
							{fieldId => <div class="gx-switch-row">
								<Switch id={fieldId} label="Highlight the blocks of the structure" checked={highlight} onChange={setHighlight} />
								<span class="gx-muted">{highlight ? 'The structure shows through the ground' : 'Off'}</span>
							</div>}
						</Field>
					</div>
				</Section>
				<Section title="What was built">
					{typeProblem !== undefined && type !== 'jigsaw'
						? <div class="gx-note" role="note">
							<strong>This type cannot be shown</strong>
							<span>{typeProblem}. Structures of the type jigsaw are put together from templates, and those are shown.</span>
						</div>
						: !features || !structures || structuresLoading ? <p class="gx-muted" role="status">{structuresLoading && structures ? 'Reading the templates of the pieces…' : 'Loading…'}</p>
							: !start ? <p class="gx-muted">
								The game makes no structure here. Its start pool is empty or does not exist, the jigsaw that it starts at is in no piece of that pool, or the first piece does not fit between the bottom and the top of the world.
							</p>
								: <p class="gx-muted">
									{pieces.toLocaleString('en')} piece{pieces === 1 ? '' : 's'}
									{box && `, together ${box.maxX - box.minX + 1} × ${box.maxY - box.minY + 1} × ${box.maxZ - box.minZ + 1} blocks from Y ${box.minY} to Y ${box.maxY}`}
									{current ? `. ${current.blocks.toLocaleString('en')} block${current.blocks === 1 ? ' was' : 's were'} placed or cleared in these chunks.` : '.'}
									{box && (box.maxX - box.minX >= TERRAIN_CHUNKS * 16 || box.maxZ - box.minZ >= TERRAIN_CHUNKS * 16) && ' It is larger than what is shown here. The View tab shows more chunks, once the dimension has the structure in its list.'}
									{start.assembly.capped && ' It has more pieces than the editor puts together, so it was cut off.'}
								</p>}
					{structureNotes && structureNotes.length > 0 && !structuresLoading && <div class="gx-note" role="note">
						<strong>Something that it names is missing</strong>
						<span>{structureNotes.join('; ')}.</span>
					</div>}
					{current && current.unsupported.length > 0 && <div class="gx-note" role="note">
						<strong>Not everything can be shown here</strong>
						<span>The game does this, but the editor cannot yet: {current.unsupported.map(reason => prettyId(reason)).join(', ')}.</span>
					</div>}
					{type === 'jigsaw' && <p class="gx-muted">{ADAPTATIONS[adaptation] ?? ADAPTATIONS.none}</p>}
					<p class="gx-muted">
						The pieces are picked and fitted the way the game does it, with the same random numbers: a first piece from the start pool, then for every jigsaw block a piece from the pool that the jigsaw names.
						Here the structure starts in the middle of what is shown. The dice put it together with other numbers.
						{used
							? ' The dimension generates this structure: it is in the list on the Dimension tab, which also says how far apart they are.'
							: ' A structure only generates once the dimension has it. Add it to the list on the Dimension tab.'}
						{' '}In the data pack it generates in the biome of the dimension.
					</p>
				</Section>
				<Section title="JSON" collapsible defaultOpen={false} actions={<CopyButton getText={() => text} />}>
					<pre class="gx-json" tabIndex={0}>{text}</pre>
				</Section>
			</aside>
		</div>
	</div>
}
