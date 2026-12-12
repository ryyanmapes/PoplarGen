import { useMemo } from 'preact/hooks'
import { documentName } from './FeatureEditor.jsx'
import { fullId } from './items.js'
import type { GraphVersion } from './presets.js'
import type { StructureData } from './structures/types.js'
import { TreeEditor } from './TreeEditor.jsx'
import { CopyButton, Lockable, prettyId, Section } from './ui.jsx'

/** In 1.19.2 a pool says its own id once more, which the data pack fills in. 26.3 does not read it. */
const HIDDEN = ['name']

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One of the pieces of a pool, as its row tells it */
interface Row {
	key: string
	title: string
	/** How often the pool gives it, of every hundred times */
	chance: number
	about: string
	/** Its jigsaw blocks: what each is called, and the pool that it takes a piece from */
	jigsaws: { name: string, pool: string }[]
	missing: boolean
}

function describe(element: unknown, data: StructureData | undefined): Omit<Row, 'key' | 'chance'> {
	const json = isObject(element) ? element : {}
	const type = typeof json.element_type === 'string' ? prettyId(json.element_type) : ''
	const follows = json.projection === 'terrain_matching' ? 'follows the terrain' : 'keeps its shape'
	if (type === 'single_pool_element' || type === 'legacy_single_pool_element') {
		const id = typeof json.location === 'string' ? fullId(json.location) : ''
		const template = id === '' ? undefined : data?.template(id)
		if (!data || template === 'loading') return { title: id, about: 'Reading its file…', jigsaws: [], missing: false }
		if (!template) return { title: id || 'No template', about: 'This template does not exist. The game places nothing for it.', jigsaws: [], missing: true }
		const jigsaws = template.jigsaws.map(jigsaw => ({ name: jigsaw.name, pool: jigsaw.pool }))
		return {
			title: id,
			about: `${template.size.join(' × ')} blocks, ${follows}${type === 'legacy_single_pool_element' ? ', and its air leaves what is there' : ''} · ${jigsaws.length === 0 ? 'no jigsaw blocks' : `${jigsaws.length} jigsaw block${jigsaws.length === 1 ? '' : 's'}`}`,
			jigsaws, missing: false,
		}
	}
	if (type === 'feature_pool_element') {
		return { title: typeof json.feature === 'string' ? fullId(json.feature) : 'A placed feature that is written out', about: `A placed feature, which attaches below a jigsaw that points down, ${follows}`, jigsaws: [], missing: false }
	}
	if (type === 'list_pool_element') {
		const inner = (Array.isArray(json.elements) ? json.elements : []).map(item => describe(item, data))
		return { title: `${inner.length} pieces at the same place`, about: inner.map(item => item.title).join(', ') || 'An empty list', jigsaws: inner[0]?.jigsaws ?? [], missing: inner.some(item => item.missing) }
	}
	if (type === 'empty_pool_element') return { title: 'Nothing', about: 'When the pool gives this, the jigsaw stays as it is and nothing after it in the pool is tried', jigsaws: [], missing: false }
	return { title: type || 'A piece without a type', about: 'The editor does not know this kind of piece', jigsaws: [], missing: true }
}

interface Props {
	id: string
	/** The JSON of the template pool */
	json: unknown
	version: GraphVersion
	/** Whether the pool is part of a dimension of your own, which can be changed */
	editable: boolean
	/** What pools refer to: templates, other pools and processor lists, of the dimension and of the game */
	data: StructureData | undefined
	dataError: string | undefined
	/** The ids that exist, by registry, which is what the form lets a pool refer to */
	known: Record<string, string[]> | undefined
	/** The structures and pools of the dimension that name this pool */
	usedBy: string[]
	onChange: (json: unknown) => void
}
/** A template pool as the form of this site, next to what its pieces are */
export function PoolEditor({ id, json, version, editable, data, dataError, known, usedBy, onChange }: Props) {
	const text = useMemo(() => JSON.stringify(json, null, 2), [json])
	const rows = useMemo<Row[]>(() => {
		const elements = isObject(json) && Array.isArray(json.elements) ? json.elements.filter(isObject) : []
		const weights = elements.map(entry => typeof entry.weight === 'number' ? Math.max(1, Math.min(150, Math.trunc(entry.weight))) : 1)
		const total = weights.reduce((sum, weight) => sum + weight, 0)
		return elements.map((entry, index) => ({ key: String(index), chance: total > 0 ? weights[index] / total * 100 : 0, ...describe(entry.element, data) }))
	}, [json, data])
	const fallback = isObject(json) && typeof json.fallback === 'string' ? fullId(json.fallback) : 'minecraft:empty'
	const fallbackMissing = data !== undefined && fallback !== 'minecraft:empty' && data.pool(fallback) === undefined

	return <div class="gx-editor">
		<div class="gx-work gx-work-form">
			<div class="gx-stage gx-form">
				<Lockable locked={!editable}>
					<TreeEditor generator="worldgen/template_pool" version={version.id} name={documentName(id)} value={json} onChange={onChange} options={known} hide={HIDDEN} />
				</Lockable>
			</div>
			<aside class="gx-side gx-side-wide" aria-label="What the pool gives">
				<div class="gx-side-head">
					<span class="gx-dot gx-dot-lg" style={{ background: 'var(--gx-cat-shape)' }} />
					<div class="gx-side-title">
						<h2>Pieces</h2>
						<p>What {id} gives a jigsaw block that asks it for a piece</p>
					</div>
				</div>
				<Section title="The pieces of the pool">
					{dataError && <div class="gx-note" role="alert">
						<strong>The structures of the game could not be loaded</strong>
						<span>{dataError}</span>
					</div>}
					{rows.length === 0
						? <p class="gx-muted">The pool has no pieces, so a jigsaw that asks it for one gets nothing.</p>
						: <ul class="gx-pool-list">
							{rows.map(row => <li key={row.key} class={row.missing ? 'is-missing' : ''}>
								<div class="gx-pool-row">
									<strong class="gx-mono">{row.title}</strong>
									<span class="gx-pool-chance" title="How often the pool gives this piece first">{row.chance >= 10 ? row.chance.toFixed(0) : row.chance.toFixed(1)}%</span>
								</div>
								<span class="gx-muted">{row.about}</span>
								{row.jigsaws.length > 0 && <ul class="gx-pool-jigsaws" aria-label="Its jigsaw blocks">
									{row.jigsaws.map((jigsaw, index) => <li key={index} class="gx-mono">
										<span title="What the jigsaw is called, which is what the jigsaw of another piece asks for">{prettyId(jigsaw.name)}</span>
										<span class="gx-muted" aria-hidden="true">→</span>
										<span class={jigsaw.pool === 'minecraft:empty' ? 'gx-muted' : ''} title="The pool that it takes a piece from">{jigsaw.pool === 'minecraft:empty' ? 'nothing' : jigsaw.pool}</span>
									</li>)}
								</ul>}
							</li>)}
						</ul>}
					<p class="gx-muted">
						When no piece fits, or the structure has reached its size, the game takes a piece from <span class="gx-mono">{fallback}</span>{fallback === 'minecraft:empty' ? ', which has none' : ''}.
						{fallbackMissing && ' That pool does not exist, so jigsaws that ask this pool get nothing at all.'}
					</p>
				</Section>
				<Section title="How a pool is used">
					<p class="gx-muted">
						A structure is put together from templates. Every template has jigsaw blocks, and every jigsaw block names a pool and the name of a jigsaw to attach to.
						The game goes through the pieces of that pool in a random order, the ones with a higher weight more often first, and takes the first that has a jigsaw with that name and fits where nothing else is yet.
						The jigsaw blocks are set in the game, before the template is saved with a structure block.
					</p>
					<p class="gx-muted">
						{usedBy.length === 0
							? `Nothing of this dimension names ${id} yet. A structure names the pool that it starts from, and the jigsaw blocks of templates name the pools that go on from there.`
							: `Named by ${usedBy.join(', ')}.`}
					</p>
				</Section>
				<Section title="JSON" collapsible defaultOpen={false} actions={<CopyButton getText={() => text} />}>
					<pre class="gx-json" tabIndex={0}>{text}</pre>
				</Section>
			</aside>
		</div>
	</div>
}
