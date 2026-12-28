import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { ItemKind, TabRef } from './dimensions.js'
import { customTabId, dimensionsOf, exampleTabId, loadPack, MAIN, resolveTab, useCustomList, viewsOf } from './dimensions.js'
import { fileNameOf, saveFile, saveJson } from './download.js'
import { Ico } from './icons.jsx'
import type { ItemSource, Own } from './items.js'
import { blankItem, copyId, countOwn, fetchVanillaItem, freeItemId, fullId, mainImportId, ownField, planImport, sourceOf } from './items.js'
import { JsonImport } from './JsonImport.jsx'
import { ruleName } from './material/schema.js'
import type { GraphVersion } from './presets.js'
import { isValidId, lacksPieces, loadedPreset, loadPreset, loadPresetPieces } from './presets.js'
import { useSessionState } from './session.js'
import { SortableList } from './SortableList.jsx'
import { CopyVanilla, TemplateFiles } from './TemplateImport.jsx'
import { describeTemplate, templateBytes } from './templates.js'
import { IconButton, prettyId, Segmented, Select } from './ui.jsx'

const BLANK = 'blank'
const OWN_PREFIX = 'own:'
/** Before the id of a dimension: its final density or its rule */
const MAIN_PREFIX = 'main:'
const VANILLA_PREFIX = 'vanilla:'
const NONE = ''
/** Between the tab of an example data pack and one of its dimensions */
const OF = '|'

/** From how many rows on a list can be searched */
const FILTER_FROM = 9

/** The final density or the rule of the dimension, which every dimension has and which cannot be deleted */
export interface MainItem {
	/** The id of the dimension */
	dimension: string
	label: string
	caption: string
	/** What it is now, to save it or to start something new from */
	json: unknown
}

/** The last part of an id, which is what a copy is named after */
function nameOf(id: string) {
	return id.slice(id.indexOf(':') + 1).split('/').pop() ?? ''
}

/** An id without its namespace, for where there is little room and the whole id is in a tooltip */
function shortId(id: string) {
	return id.slice(id.indexOf(':') + 1) || id
}

/** A few things in a sentence: "a", "a and b", "a, b and c" */
function listed(items: string[]) {
	return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** The ids that have every word of what was typed in them */
function matching<T>(rows: T[], idOf: (row: T) => string, query: string): T[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean)
	return words.length === 0 ? rows : rows.filter(row => words.every(word => idOf(row).toLowerCase().includes(word)))
}

/** A field to search a long list with */
function Filter({ label, value, shown, total, onChange }: { label: string, value: string, shown: number, total: number, onChange: (value: string) => void }) {
	return <div class="gx-filter">
		{Ico.search}
		<input class="gx-input" type="text" autocomplete="off" spellcheck={false} aria-label={label} placeholder={label} value={value}
			onInput={e => onChange((e.target as HTMLInputElement).value)} />
		<span class="gx-filter-count" role="status">{value.trim() === '' ? total : `${shown} of ${total}`}</span>
	</div>
}

export interface ItemsHomeProps {
	kind: ItemKind
	version: GraphVersion
	/** The data pack that is open */
	tab: TabRef
	/** The id of the dimension that is open, whose namespace new things get */
	dimensionId: string
	title: string
	intro: string
	/** What one of these is called in a sentence, for example "density function" */
	noun: string
	/** What the list says below each one: what it is used for */
	caption: string
	/** What the list says below one of them instead, when there is something to tell them apart by */
	captionOf?: (id: string) => string | undefined
	/** The name that a new one is given when it does not start from anything */
	base: string
	icon: ComponentChildren
	/** The one that every dimension has and that cannot be deleted. Empty for kinds that have none. */
	mains: MainItem[]
	/** The ids of the ones that the dimension shows besides that, in the order of its list */
	items: string[]
	/** Whether this is a data pack of your own, which can be changed */
	editable: boolean
	/** Whether this is a dimension of the game, which lists what it uses of the game */
	fromGame: boolean
	/** Set while the things of a dimension of the game are not found yet: 'finding', or why they could not be found */
	pieces?: string
	/** Everything with an id that the data pack has, as it is now. A dimension shows a part of that. */
	here: Own
	/** The other dimensions of the data pack that show one of these as well, which makes it linked: one thing in several dimensions */
	linkedIn: (id: string) => string[]
	/** What the data pack has of this kind that this dimension does not show, with the dimensions that do */
	linkable: { id: string, dimensions: string[] }[]
	/** The ids that the game has, which something new can start from and cannot be called */
	vanilla: string[]
	/** The types that the game has for this kind of thing, to tell the files of another kind by */
	types?: string[]
	onOpen: (id: string) => void
	/** Opens the final density or the rule of the dimension */
	onOpenMain: () => void
	onCreate: (id: string, json: unknown) => void
	/** Deletes one, or takes it out of this dimension when another dimension still shows it */
	onDelete: (id: string) => void
	/** Gives one another id. Both are whole ids, and the part before the colon is the same. */
	onRename?: (id: string, to: string) => void
	/** Puts the one at the place `from` of the list at the place `to` */
	onMove?: (from: number, to: number) => void
	/** Makes a copy of one right after it, and tells the id of the copy */
	onDuplicate?: (id: string) => string | undefined
	/** Adds what was planned to bring over from another data pack, and opens the thing with this id */
	onImport: (add: Own, id: string) => void
	/** Shows a thing of another dimension of the data pack in this one as well */
	onLink: (id: string) => void
}

/** The part of an id that stays when it is renamed: its namespace with the colon */
export function prefixOf(id: string) {
	return id.slice(0, id.indexOf(':') + 1)
}

/** What a name looks like: the part of an id after the colon */
export const NAME_PATTERN = /^[a-z0-9_.-]+(\/[a-z0-9_.-]+)*$/

interface RenameRowProps {
	id: string
	/** The name as it is typed, which is the id without what is before the colon */
	name: string
	icon: ComponentChildren
	noun: string
	problem: string | undefined
	onInput: (name: string) => void
	onSubmit: () => void
	onCancel: () => void
}
/** A row of the list while its name is typed. The part before the colon cannot be changed. */
export function RenameRow({ id, name, icon, noun, problem, onInput, onSubmit, onCancel }: RenameRowProps) {
	const input = useRef<HTMLInputElement>(null)
	useEffect(() => {
		input.current?.focus()
		input.current?.select()
	}, [id])
	return <form class="gx-rename" onSubmit={e => {
		e.preventDefault()
		onSubmit()
	}} onKeyDown={e => {
		if (e.key !== 'Escape') return
		e.preventDefault()
		onCancel()
	}}>
		<span class="gx-dim-icon gx-item-icon">{icon}</span>
		<div class="gx-rename-main">
			<label class={`gx-rename-field${problem ? ' is-invalid' : ''}`}>
				<span class="gx-rename-prefix gx-mono" title="The part before the colon stays as it is">{prefixOf(id)}</span>
				<input ref={input} class="gx-mono" type="text" autocomplete="off" spellcheck={false} aria-label={`New name of the ${noun} ${id}, after ${prefixOf(id)}`}
					aria-invalid={problem !== undefined} value={name} onInput={e => onInput((e.target as HTMLInputElement).value)} />
			</label>
			{problem && <p class="gx-field-error" role="alert">{problem}</p>}
		</div>
		<button type="submit" class="gx-btn gx-btn-filled" disabled={problem !== undefined}>
			<span>Rename</span>
		</button>
		<button type="button" class="gx-btn gx-btn-text" onClick={onCancel}>
			<span>Cancel</span>
		</button>
	</form>
}

/** The list of one kind of thing on the home tab of a view: what the dimension shows of it, and ways to add more */
export function ItemsHome(props: ItemsHomeProps) {
	const { kind, title, intro, noun, caption, captionOf, icon, mains, items, editable, fromGame, pieces, linkedIn, onOpen, onOpenMain, onDelete, onRename, onMove, onDuplicate } = props
	const [confirming, setConfirming] = useState<string>()
	const [renaming, setRenaming] = useState<{ id: string, name: string }>()
	const [query, setQuery] = useState('')
	const shown = matching(items, id => id, query)
	const sortable = editable && onMove !== undefined && query.trim() === '' && items.length > 1
	const field = ownField(kind)
	// Saves one of them as the file that it is in a data pack
	const save = async (id: string) => {
		if (kind === 'template') {
			const bytes = await templateBytes(props.here.templates[id].hash)
			if (bytes) saveFile(fileNameOf(id, '.nbt'), new Blob([bytes], { type: 'application/octet-stream' }))
		} else {
			saveJson(fileNameOf(id, '.json'), props.here[field][id])
		}
	}
	// The final density and the rule of a dimension are saved as they are now
	const saveMain = (main: MainItem) => {
		saveJson(`${kind === 'density' ? 'final_density' : ruleName(props.version.format).replace(/ /g, '_')}.json`, main.json)
	}
	const renameProblem = (id: string, typed: string) => {
		const name = typed.trim()
		const to = `${prefixOf(id)}${name}`
		return !NAME_PATTERN.test(name) ? 'A name is in lowercase letters, digits and underscores. A slash puts it in a folder.'
			: to === id ? undefined
				: to in props.here[field] ? `This data pack already has a ${noun} ${to}${items.includes(to) ? '' : ', in another dimension'}.`
					: props.vanilla.includes(to) ? `The game already has a ${noun} ${to}. Yours would replace it for every dimension.`
						: undefined
	}

	return <section class="gx-items" aria-label={title}>
		<div class="gx-items-head">
			<h2>{title}</h2>
			<p>{intro}</p>
			{fromGame && items.length > 0 && <p>
				These are the {items.length === 1 ? `${noun} of the game that this dimension uses` : `${items.length} ${noun}s of the game that this dimension uses`},
				{kind === 'template' || kind === 'pool'
					? ' found by following its structures: from the pool that each starts with, through the jigsaw blocks of every template.'
					: ' found by following what its noise settings and its biomes refer to.'}
			</p>}
		</div>

		{items.length >= FILTER_FROM && <Filter label={`Search these ${noun}s`} value={query} shown={shown.length} total={items.length} onChange={setQuery} />}
		{mains.length > 0 || items.length > 0
			? <SortableList class="gx-item-sort" items={shown} keyOf={id => id} nameOf={id => id} label={`${title} of this dimension`}
				// A list that is searched shows a part of itself, in which a place means nothing
				locked={!sortable}
				onMove={(from, to) => onMove?.(from, to)}
				lead={mains.length > 0 && mains.map(main => <li key={main.dimension} class="gx-sort-row gx-sort-fixed">
					{sortable && <span class="gx-sort-space" />}
					<button type="button" class="gx-dim-open gx-item-open" onClick={onOpenMain}>
						<span class="gx-dim-icon">{Ico.pin}</span>
						<span class="gx-dim-text">
							<strong class="gx-item-main">{main.label}</strong>
							<span>{main.caption}</span>
						</span>
					</button>
					<span class="gx-item-note" title={'Every dimension has one, so it cannot be deleted, renamed or moved'}>{Ico.lock}<span>Always there</span></span>
					<div class="gx-dim-actions">
						<IconButton icon={Ico.download} label={`Save the ${main.label.replace(/^./, first => first.toLowerCase())} as a JSON file`} tipSide="left" onClick={() => saveMain(main)} />
					</div>
				</li>)}
				render={id => {
					const linked = linkedIn(id)
					return renaming?.id === id
						? <RenameRow id={id} name={renaming.name} icon={icon} noun={noun} problem={renameProblem(id, renaming.name)}
							onInput={name => setRenaming({ id, name })} onCancel={() => setRenaming(undefined)}
							onSubmit={() => {
								const to = `${prefixOf(id)}${renaming.name.trim()}`
								if (renameProblem(id, renaming.name) !== undefined) return
								if (to !== id) onRename?.(id, to)
								setRenaming(undefined)
							}} />
						: <>
							<button type="button" class="gx-dim-open gx-item-open" onClick={() => onOpen(id)}>
								<span class="gx-dim-icon gx-item-icon">{icon}</span>
								<span class="gx-dim-text">
									<strong>{id}</strong>
									<span>{captionOf?.(id) ?? caption}</span>
								</span>
							</button>
							{linked.length > 0 && <span class="gx-item-note gx-item-linked"
								title={`Linked: ${listed(linked)} ${linked.length === 1 ? 'shows' : 'show'} this same ${noun}. It is one ${noun} of the data pack, so changing or renaming it here does that there as well.`}>
								{Ico.link}<span>Linked with {listed(linked.map(shortId))}</span>
							</span>}
							{editable && confirming === id
								? <div class="gx-dim-confirm" role="group" aria-label={linked.length > 0 ? `Take ${id} out of this dimension?` : `Delete ${id}?`}>
									<span>{linked.length > 0 ? `Take out of this dimension? It stays in ${listed(linked)}.` : 'Delete for good?'}</span>
									<button type="button" class="gx-btn gx-btn-danger" onClick={() => {
										onDelete(id)
										setConfirming(undefined)
									}}>
										<span>{linked.length > 0 ? 'Take out' : 'Delete'}</span>
									</button>
									<button type="button" class="gx-btn gx-btn-text" onClick={() => setConfirming(undefined)}>
										<span>Keep</span>
									</button>
								</div>
								: <div class="gx-dim-actions">
									<IconButton icon={Ico.download} label={`Save ${id} as a ${kind === 'template' ? 'structure' : 'JSON'} file`} tipSide="left" onClick={() => save(id)} />
									{editable && onRename && <IconButton icon={Ico.edit} label={linked.length > 0 ? `Rename ${id}, in every dimension that shows it` : `Rename ${id}`} tipSide="left" onClick={() => {
										setConfirming(undefined)
										setRenaming({ id, name: id.slice(prefixOf(id).length) })
									}} />}
									{editable && onDuplicate && <IconButton icon={Ico.duplicate} label={`Duplicate ${id}`} tipSide="left" onClick={() => {
										const copy = onDuplicate(id)
										// A copy is named right away, since it starts with the name of what it copies
										if (copy !== undefined) setRenaming({ id: copy, name: copy.slice(prefixOf(copy).length) })
									}} />}
									{editable && <IconButton icon={linked.length > 0 ? Ico.unlink : Ico.trash} label={linked.length > 0 ? `Take ${id} out of this dimension` : `Delete ${id}`} tipSide="left" onClick={() => setConfirming(id)} />}
								</div>}
						</>
				}} />
			: pieces === 'finding' ? <p class="gx-home-empty" role="status">Reading the templates of the structures of this dimension to find its {noun}s…</p>
				: pieces !== undefined ? <div class="gx-note" role="alert">
					<strong>The {noun}s of this dimension could not be found</strong>
					<span>{pieces}</span>
				</div>
					: <p class="gx-home-empty">{editable
						? `This dimension has no ${noun}s of its own yet. It can use the ones of the game, or you can add one below.`
						: fromGame ? `This dimension uses no ${noun}s of the game.`
							: `This dimension has no ${noun}s of its own. It uses the ones of the game.`}</p>}
		{items.length > 0 && shown.length === 0 && <p class="gx-muted" role="status">No {noun} of this dimension has “{query.trim()}” in its id.</p>}

		{editable
			? <AddItem {...props} />
			: <p class="gx-muted">Examples cannot be changed. Make a data pack of your own on the home tab at the top to add {noun}s, or to bring these over.</p>}
	</section>
}

type Mode = 'new' | 'link' | 'other' | 'file'

/**
 * The ways to add something to a dimension, in one place: make a new one, link one that another dimension
 * of the data pack has, bring one over from another data pack, or read one from a file.
 */
function AddItem(props: ItemsHomeProps) {
	const { kind, noun, version, dimensionId, here, vanilla, types, linkable, onCreate } = props
	// The way that was used last is the one that is shown, on every view
	const [mode, setMode] = useSessionState<Mode>('add.mode', 'new')
	const modes: { value: Mode, label: string }[] = [
		// A template is made in the game, so what is new here is a copy of one of the game
		{ value: 'new', label: kind === 'template' ? 'From Minecraft' : 'New' },
		{ value: 'link', label: linkable.length > 0 ? `Link within data pack (${linkable.length})` : 'Link within data pack' },
		{ value: 'other', label: 'From another data pack' },
		{ value: 'file', label: 'From file' },
	]
	return <section class="gx-card gx-add" aria-label={`Add a ${noun}`}>
		<div class="gx-add-head">
			<h3>Add a {noun}</h3>
			<Segmented label={`How to add a ${noun}`} value={mode} onChange={setMode} options={modes} />
		</div>
		{mode === 'new' && (kind === 'template'
			? <CopyVanilla version={version} dimensionId={dimensionId} here={here.templates} vanilla={vanilla} onCreate={onCreate} />
			: <NewItem {...props} />)}
		{mode === 'link' && <LinkItems {...props} />}
		{mode === 'other' && <ImportItems {...props} />}
		{mode === 'file' && (kind === 'template'
			? <TemplateFiles version={version} dimensionId={dimensionId} here={here.templates} vanilla={vanilla} onCreate={onCreate} />
			: <JsonImport kind={kind} version={version} dimensionId={dimensionId} noun={noun} here={here[ownField(kind)]} vanilla={vanilla} types={types} onCreate={onCreate} />)}
	</section>
}

/** Where something new gets its id and what it starts from */
function NewItem({ kind, version, dimensionId, noun, base: baseName, mains, items, here, vanilla, onCreate }: ItemsHomeProps) {
	const [template, setTemplate] = useState(BLANK)
	const [typed, setTyped] = useState<string>()
	const [creating, setCreating] = useState(false)
	const [failure, setFailure] = useState<string>()
	const field = ownField(kind)

	const options = [
		{ value: BLANK, label: 'Blank' },
		...mains.map(main => ({ value: MAIN_PREFIX + main.dimension, label: main.label, group: 'This dimension' })),
		...items.map(id => ({ value: OWN_PREFIX + id, label: id, group: 'This dimension' })),
		...[...vanilla].sort().map(id => ({ value: VANILLA_PREFIX + id, label: prettyId(id), group: 'Minecraft' })),
	]
	// What was chosen can be deleted in the meantime
	const chosen = options.some(option => option.value === template) ? template : BLANK
	useEffect(() => {
		if (chosen !== template) setTemplate(chosen)
	}, [chosen, template])

	const taken = (id: string) => id in here[field] || vanilla.includes(id)
	const namespace = dimensionId.slice(0, dimensionId.indexOf(':'))
	const base = chosen.startsWith(VANILLA_PREFIX) ? nameOf(chosen.slice(VANILLA_PREFIX.length))
		: chosen.startsWith(OWN_PREFIX) ? nameOf(chosen.slice(OWN_PREFIX.length))
			: baseName
	const suggested = freeItemId(`${namespace === 'minecraft' ? 'custom' : namespace}:${base}`, taken)
	const id = (typed ?? suggested).trim()
	const problem = !isValidId(id) ? `An id is a namespace and a name with a colon in between, in lowercase letters, digits and underscores. For example ${namespace === 'minecraft' ? 'custom' : namespace}:${base}`
		: items.includes(id) ? `This dimension already has a ${noun} ${id}.`
			// An id is one file of the data pack, so two dimensions cannot have different things under it
			: id in here[field] ? `Another dimension of this data pack has a ${noun} ${id}. Choose “Link within data pack” to show that one here as well, or pick another id.`
				: vanilla.includes(id) ? `The game already has a ${noun} ${id}. Yours would replace it for every dimension, so pick another id.`
					: undefined

	const create = async () => {
		if (problem || creating) return
		setCreating(true)
		setFailure(undefined)
		try {
			const json = chosen === BLANK ? blankItem(kind, version.format)
				: chosen.startsWith(VANILLA_PREFIX) ? await fetchVanillaItem(version.id, version.format, kind, chosen.slice(VANILLA_PREFIX.length))
					: structuredClone(chosen.startsWith(MAIN_PREFIX) ? mains.find(main => main.dimension === chosen.slice(MAIN_PREFIX.length))?.json : here[field][chosen.slice(OWN_PREFIX.length)])
			setTyped(undefined)
			onCreate(id, json)
		} catch (e) {
			setFailure(`The ${noun} could not be created: ${e instanceof Error ? e.message : String(e)}`)
		}
		setCreating(false)
	}

	return <div class="gx-add-body" role="group" aria-label={`New ${noun}`}>
		<form class="gx-new" onSubmit={e => {
			e.preventDefault()
			create()
		}}>
			<label class="gx-new-field gx-new-template">
				<span>Template</span>
				<Select label={`What the new ${noun} starts from`} value={chosen} onChange={setTemplate} options={options} />
			</label>
			<label class="gx-new-field gx-new-id">
				<span>ID</span>
				<input class={`gx-input gx-mono${typed !== undefined && problem ? ' is-invalid' : ''}`} type="text" autocomplete="off" spellcheck={false}
					aria-label={`Id of the new ${noun}`} aria-invalid={problem !== undefined} value={typed ?? suggested}
					onInput={e => setTyped((e.target as HTMLInputElement).value)} />
			</label>
			<button type="submit" class="gx-btn gx-btn-filled" disabled={problem !== undefined || creating}>
				{Ico.plus}
				<span>Create</span>
			</button>
		</form>
		{failure
			? <p class="gx-field-error" role="alert">{failure}</p>
			: problem
				? <p class="gx-field-error" role="alert">{problem}</p>
				: <p class="gx-muted">{chosen === BLANK
					? `The id is how the ${noun} is referred to, and where its file goes in the data pack.`
					: `The new ${noun} starts as a copy that you can change. The id is how it is referred to, and where its file goes in the data pack.`}</p>}
	</div>
}

/** Shows things of the other dimensions of the data pack in this dimension as well, without copying them */
function LinkItems({ kind, tab, noun, here, linkable, onLink }: ItemsHomeProps) {
	const [query, setQuery] = useState('')
	const shown = matching(linkable, row => row.id, query)
	const alone = dimensionsOf(tab).length < 2
	return <div class="gx-add-body" role="group" aria-label={`Link ${noun}s of this data pack`}>
		{linkable.length === 0 && <p class="gx-home-empty">{alone
			? `This data pack has one dimension, so there is nothing to link yet. Once it has more, a ${noun} of one dimension can be linked into another.`
			: `The other dimensions of this data pack have no ${noun}s that this one does not show already.`}</p>}
		{linkable.length >= FILTER_FROM && <Filter label={`Search the ${noun}s of this data pack`} value={query} shown={shown.length} total={linkable.length} onChange={setQuery} />}
		{linkable.length > 0 && <ul class="gx-import-list">
			{shown.map(row => <li key={row.id}>
				<span class="gx-import-text">
					<strong class="gx-mono">{row.id}</strong>
					<span class="gx-muted">
						{kind === 'template' && here.templates[row.id] ? `${describeTemplate(here.templates[row.id])} · ` : ''}
						{row.dimensions.length > 0 ? `In ${listed(row.dimensions)}` : 'In the data pack, shown by no dimension'}
					</span>
				</span>
				<button type="button" class="gx-btn gx-btn-tonal" onClick={() => onLink(row.id)}>
					{Ico.link}
					<span>Link</span>
				</button>
			</li>)}
		</ul>}
		<p class="gx-muted">
			A link is not a copy. Both dimensions show the same {noun} under the same id, and it is one file of the data pack: changing, renaming or reordering its contents in one dimension does that in the other as well.
			What it refers to in the data pack is linked along. Linked {noun}s are marked {Ico.link} in the lists and on their tabs.
		</p>
	</div>
}

/** Brings things over from the examples and the other data packs of the same version, as copies */
function ImportItems({ kind, version, tab, dimensionId, noun, items, here, onImport }: ItemsHomeProps) {
	const customs = useCustomList()
	const [chosen, setChosen] = useState(NONE)
	const [source, setSource] = useState<{ of: string, value?: ItemSource, error?: string }>({ of: NONE })
	const [query, setQuery] = useState('')
	const field = ownField(kind)
	const namespace = dimensionId.slice(0, dimensionId.indexOf(':'))

	// What every dimension has of this kind without an id: its final density, or its rule
	const mainName = kind === 'density' ? 'Final density' : kind === 'material' ? ruleName(version.format).replace(/^./, first => first.toUpperCase()) : undefined

	const options = [
		{ value: NONE, label: 'Choose a data pack or an example…' },
		...version.packs.flatMap(pack => pack.presets.map(preset => ({ value: `${exampleTabId(version, pack)}${OF}${preset.id}`, label: preset.label, group: `${pack.label} examples` }))),
		...customs.filter(meta => meta.version === version.id && customTabId(meta.key) !== tab.id).map(meta => ({ value: customTabId(meta.key), label: meta.name, group: 'Your data packs' })),
	]
	const current = options.some(option => option.value === chosen) ? chosen : NONE

	useEffect(() => {
		if (current === NONE) return
		const [tabId, presetId] = current.split(OF)
		const other = resolveTab(tabId)
		let cancelled = false
		// Keeping the same state when nothing changed means this never causes another render
		const done = (next: { of: string, value?: ItemSource, error?: string }) => {
			if (!cancelled) setSource(prev => prev.of === next.of && prev.value !== undefined && next.error === undefined ? prev : next)
		}
		if (other?.kind === 'custom') {
			const pack = loadPack(other.meta.key)
			done(pack ? { of: current, value: sourceOf(pack.name, viewsOf(pack), version.format) } : { of: current, error: `${other.meta.name} could not be read` })
		} else if (other?.kind === 'example') {
			const preset = other.pack.presets.find(p => p.id === presetId)
			if (!preset) return
			// The template pools and templates of a dimension of the game are found after the rest of it
			const pieces = kind === 'template' || kind === 'pool'
			const ready = loadedPreset(version, preset)
			if (ready && !(pieces && lacksPieces(ready))) {
				done({ of: current, value: sourceOf(preset.label, [ready], version.format) })
			} else {
				(pieces ? loadPresetPieces : loadPreset)(version, preset).then(
					data => done({ of: current, value: sourceOf(preset.label, [data], version.format) }),
					e => done({ of: current, error: e instanceof Error ? e.message : String(e) }))
			}
		}
		return () => {
			cancelled = true
		}
	}, [current, version])

	const loaded = source.of === current ? source : undefined
	const other = loaded?.value
	const rows = other ? [
		...(mainName ? other.mains.map(main => ({ key: MAIN_PREFIX + main.id, item: MAIN, dimension: main.id as string | undefined, label: `${mainName} of ${main.id}`, as: mainImportId(main.id, kind), about: undefined as string | undefined })) : []),
		// Something of the game comes over as a copy under an id of this data pack, since its own id stays the game's
		...Object.keys(other.own[field]).map(id => ({ key: OWN_PREFIX + id, item: id, dimension: undefined, label: id, as: other.fromGame ? copyId(id, namespace) : id, about: kind === 'template' ? describeTemplate(other.own.templates[id]) : undefined })),
	] : []
	const shown = matching(rows, row => row.label, query)

	return <div class="gx-add-body" role="group" aria-label={`Import ${noun}s from another data pack`}>
		<label class="gx-new-field gx-import-from">
			<span>Data pack or example for Minecraft {version.label}</span>
			<Select label={`The data pack or example to bring ${noun}s over from`} value={current} onChange={setChosen} options={options} />
		</label>
		{options.length === 1 && <p class="gx-muted">There is no other data pack for Minecraft {version.label} yet.</p>}
		{current !== NONE && !loaded && <p class="gx-muted" role="status">{kind === 'template' || kind === 'pool' ? `Loading… For a dimension of the game, its ${noun}s are found by reading the templates of its structures, which takes a moment the first time.` : 'Loading…'}</p>}
		{loaded?.error && <p class="gx-field-error" role="alert">{loaded.error}</p>}
		{other && rows.length === 0 && <p class="gx-muted">{other.label} has no {noun}s of its own.</p>}
		{other && rows.length >= FILTER_FROM && <Filter label={`Search the ${noun}s of ${other.label}`} value={query} shown={shown.length} total={rows.length} onChange={setQuery} />}
		{other && rows.length > 0 && <ul class="gx-import-list">
			{shown.map(row => {
				const present = row.item !== MAIN && !other.fromGame && fullId(row.item) in here[field]
				const plan = present ? undefined : planImport(other, kind, row.item, here, namespace, row.dimension)
				const extra = plan ? countOwn(plan.add) - 1 : 0
				return <li key={row.key}>
					<span class="gx-import-text">
						<strong class={row.item === MAIN ? 'gx-item-main' : 'gx-mono'}>{row.label}</strong>
						<span class="gx-muted">
							{present ? (items.includes(fullId(row.item)) ? 'This dimension already has one with this id' : 'Another dimension of this data pack has one with this id. It can be linked.')
								: `${row.about ? `${row.about}. ` : ''}${plan!.id !== row.item ? `Becomes ${plan!.id}` : 'Keeps its id'}${extra > 0 ? `, and brings ${extra} thing${extra === 1 ? '' : 's'} that it refers to` : ''}`}
						</span>
					</span>
					<button type="button" class="gx-btn gx-btn-tonal" disabled={!plan} onClick={() => plan && onImport(plan.add, plan.id)}>
						{Ico.download}
						<span>{present ? 'Already here' : 'Import'}</span>
					</button>
				</li>
			})}
		</ul>}
		<p class="gx-muted">What you import is a copy. Changing it here does not change where it came from{other?.fromGame ? ', or the game. What a copy refers to stays in the game' : ''}.</p>
	</div>
}
