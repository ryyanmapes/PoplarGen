import { useEffect, useState } from 'preact/hooks'
import type { TabRef } from './dimensions.js'
import { customTabId, exampleTabId, loadPack, presetOf, resolveTab, useCustomList, viewOf } from './dimensions.js'
import type { ExtraFile } from './extraFiles.js'
import { ExampleExtraFiles, ExtraFiles } from './ExtraFilesCard.jsx'
import { Ico } from './icons.jsx'
import type { AnyDimension } from './items.js'
import { freeItemId } from './items.js'
import { NAME_PATTERN, prefixOf, RenameRow } from './ItemsHome.jsx'
import { ruleName } from './material/schema.js'
import type { GraphVersion } from './presets.js'
import { loadPreset } from './presets.js'
import { SortableList } from './SortableList.jsx'
import { Field, IconButton, Select } from './ui.jsx'

const BLANK = 'blank'
const OWN_PREFIX = 'own:'
/** Between the tab of another data pack and the id of one of its dimensions */
const OF = '|'

/** The last part of an id, which is what a copy is named after */
function nameOf(id: string) {
	return id.slice(id.indexOf(':') + 1).split('/').pop() ?? 'dimension'
}

/** The namespace that a data pack puts its own things in: the one of its first dimension, unless that is the game's */
function packNamespace(ids: string[]) {
	const first = ids[0] ?? ''
	const namespace = first.slice(0, Math.max(0, first.indexOf(':')))
	return namespace === '' || namespace === 'minecraft' ? 'custom' : namespace
}

/** A dimension as the page of its data pack lists it */
export interface DimensionRow {
	id: string
	label: string
	caption: string
}

interface Props {
	version: GraphVersion
	/** The data pack that is open */
	tab: TabRef
	/** What the data pack is called */
	name: string
	/** What an example data pack is, in a sentence or two */
	about?: string
	/** The dimensions of the data pack, in their order */
	dimensions: DimensionRow[]
	/** A data pack of your own as each of its dimensions, which a new dimension can start from */
	views?: AnyDimension[]
	/** Whether this is a data pack of your own, which can be changed */
	editable: boolean
	/** What the data pack was started from */
	startedFrom?: string
	/** Why a dimension of this data pack cannot have an id, when it cannot. `except` is the dimension that has it already. */
	problemOf?: (id: string, except?: string) => string | undefined
	onOpen: (id: string) => void
	/** Adds a dimension that starts as a copy of another one, or empty */
	onCreate?: (id: string, template: AnyDimension | undefined) => void
	onDelete?: (id: string) => void
	/** Gives a dimension another id. Both are whole ids, and the part before the colon is the same. */
	onRename?: (id: string, to: string) => void
	/** Puts the dimension at the place `from` of the list at the place `to` */
	onMove?: (from: number, to: number) => void
	/** Makes a copy of a dimension right after it, and tells the id of the copy */
	onDuplicate?: (id: string) => string | undefined
	/** Gives the data pack another name */
	onName?: (name: string) => void
	/** The files that the data pack has next to what the editor makes */
	extraFiles?: ExtraFile[]
	/** Stores those files. Without it the page does not show them. */
	onExtraFiles?: (files: ExtraFile[]) => void
	/** The extra files of an example data pack, by the dimension that each comes with */
	exampleFiles?: { dimension: string, files: ExtraFile[] }[]
}
/** The page of a data pack, which its tab at the top opens: what it is, its dimensions, and ways to add more */
export function DimensionsHome(props: Props) {
	const { version, tab, name, about, dimensions, editable, startedFrom, problemOf, onOpen, onDelete, onRename, onMove, onDuplicate, onName, extraFiles, onExtraFiles, exampleFiles } = props
	const [confirming, setConfirming] = useState<string>()
	const [renaming, setRenaming] = useState<{ id: string, name: string }>()
	const [typedName, setTypedName] = useState<string>()
	const rule = ruleName(version.format)
	const ids = dimensions.map(row => row.id)
	const several = ids.length > 1

	const renameProblem = (id: string, typed: string) => {
		const text = typed.trim()
		if (!NAME_PATTERN.test(text)) return 'A name is in lowercase letters, digits and underscores. A slash puts it in a folder.'
		return problemOf?.(`${prefixOf(id)}${text}`, id)
	}

	return <div class="gx-editor gx-page">
		<div class="gx-page-inner">
			<div class="gx-page-head">
				<span class="gx-page-icon">{editable ? Ico.pack : Ico.lock}</span>
				<div>
					<h2>{name}<span class="gx-pack-version">Minecraft {version.label}</span></h2>
					<p>{about ?? (editable ? 'Your data pack, remembered by this browser.' : 'An example data pack, read-only.')}</p>
				</div>
			</div>

			{editable && onName && <section class="gx-card">
				<h3>Data pack</h3>
				<div class="gx-fields">
					<Field label="Name" hint="What the data pack is called in the editor, on its tab and on the home tab. Its zip file is named after it.">
						{id => <input id={id} class="gx-input" type="text" autocomplete="off" spellcheck={false} value={typedName ?? name}
							onInput={e => {
								const text = (e.target as HTMLInputElement).value
								setTypedName(text)
								if (text.trim() !== '' && text.trim() !== name) onName(text.trim())
							}}
							// A pack is never without a name: an empty field goes back to the name that it has
							onBlur={() => setTypedName(undefined)}
							onKeyDown={e => {
								if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
							}} />}
					</Field>
					<Field label="Version">
						{id => <output id={id} class="gx-static">Minecraft {version.label}</output>}
					</Field>
				</div>
				<p class="gx-muted">{startedFrom ? `Started from ${startedFrom}. ` : ''}The name is only for you. In the game the dimensions go by their ids.</p>
			</section>}

			<section class="gx-items" aria-label="Dimensions">
				<div class="gx-items-head">
					<h2>Dimensions</h2>
					<p>
						{editable
							? `A data pack can hold several dimensions. Each has its own heights, sea, final density, ${rule} and biome, and its own lists of carvers, structures and placed features. `
							: `The dimensions of this data pack. Each has its own heights, sea, final density, ${rule} and biome. `}
						Opening one adds it to the tab of the data pack at the top.
					</p>
					{editable && <p>
						What has an id belongs to the data pack: its noises, density functions, rules, carvers, templates, pools, structures, features and placers.
						A dimension shows the ones that were made in it or linked to it, and a thing that is linked is the same one in each dimension that shows it.
					</p>}
				</div>

				<SortableList class="gx-item-sort" items={ids} keyOf={id => id} nameOf={id => id} label="Dimensions of this data pack"
					locked={!editable || !several || !onMove}
					onMove={(from, to) => onMove?.(from, to)}
					render={(id, index) => renaming?.id === id
						? <RenameRow id={id} name={renaming.name} icon={Ico.globe} noun="dimension" problem={renameProblem(id, renaming.name)}
							onInput={text => setRenaming({ id, name: text })} onCancel={() => setRenaming(undefined)}
							onSubmit={() => {
								const to = `${prefixOf(id)}${renaming.name.trim()}`
								if (renameProblem(id, renaming.name) !== undefined) return
								if (to !== id) onRename?.(id, to)
								setRenaming(undefined)
							}} />
						: <>
							<button type="button" class="gx-dim-open gx-item-open" onClick={() => onOpen(id)}>
								<span class="gx-dim-icon gx-item-icon">{Ico.globe}</span>
								<span class="gx-dim-text">
									<strong>{dimensions[index].label}</strong>
									<span>{dimensions[index].caption}</span>
								</span>
							</button>
							{editable && confirming === id
								? <div class="gx-dim-confirm" role="group" aria-label={`Delete ${id}?`}>
									<span>Delete for good?</span>
									<button type="button" class="gx-btn gx-btn-danger" onClick={() => {
										onDelete?.(id)
										setConfirming(undefined)
									}}>
										<span>Delete</span>
									</button>
									<button type="button" class="gx-btn gx-btn-text" onClick={() => setConfirming(undefined)}>
										<span>Keep</span>
									</button>
								</div>
								: editable && <div class="gx-dim-actions">
									{onRename && <IconButton icon={Ico.edit} label={`Rename ${id}`} tipSide="left" onClick={() => {
										setConfirming(undefined)
										setRenaming({ id, name: id.slice(prefixOf(id).length) })
									}} />}
									{onDuplicate && <IconButton icon={Ico.duplicate} label={`Duplicate ${id}`} tipSide="left" onClick={() => {
										const copy = onDuplicate(id)
										// A copy is named right away, since it starts with the name of what it copies
										if (copy !== undefined) setRenaming({ id: copy, name: copy.slice(prefixOf(copy).length) })
									}} />}
									{onDelete && <IconButton icon={Ico.trash} label={several ? `Delete ${id}` : 'A data pack keeps at least one dimension'} tipSide="left" disabled={!several} onClick={() => setConfirming(id)} />}
								</div>}
						</>} />

				{editable
					? <NewDimension {...props} />
					: <p class="gx-muted">
						Examples cannot be changed. Make a data pack of your own on the home tab at the top, which can have as many dimensions as you like.
						Each of these dimensions can be the template of one of them.
					</p>}
			</section>

			{/* What is typed is kept by the list itself, so each data pack gets a list of its own */}
			{editable && onExtraFiles && <ExtraFiles key={tab.id} files={extraFiles ?? []} namespace={packNamespace(ids)} onChange={onExtraFiles} />}
			{!editable && exampleFiles && exampleFiles.some(group => group.files.length > 0) && <ExampleExtraFiles groups={exampleFiles.filter(group => group.files.length > 0)} />}
		</div>
	</div>
}

/** Where a new dimension gets its id and what it starts from */
function NewDimension({ version, tab, dimensions, views = [], problemOf, onCreate }: Props) {
	const customs = useCustomList()
	const [template, setTemplate] = useState(BLANK)
	const [typed, setTyped] = useState<string>()
	const [creating, setCreating] = useState(false)
	const [failure, setFailure] = useState<string>()

	const others = customs.filter(meta => meta.version === version.id && customTabId(meta.key) !== tab.id)
	const options = [
		{ value: BLANK, label: 'Blank' },
		...views.map(view => ({ value: OWN_PREFIX + view.id, label: view.id, group: 'This data pack' })),
		...version.packs.flatMap(pack => pack.presets.map(preset => ({ value: `${exampleTabId(version, pack)}${OF}${preset.dimensionId}`, label: preset.label, group: `${pack.label} examples` }))),
		...others.flatMap(meta => meta.dimensions.map(id => ({
			value: `${customTabId(meta.key)}${OF}${id}`,
			// A pack that is called like its only dimension needs no more than that
			label: meta.dimensions.length === 1 && meta.name === id ? id : `${id} of ${meta.name}`,
			group: 'Your other data packs',
		}))),
	]
	// What was chosen can be deleted in the meantime
	const chosen = options.some(option => option.value === template) ? template : BLANK
	useEffect(() => {
		if (chosen !== template) setTemplate(chosen)
	}, [chosen, template])

	const own = chosen.startsWith(OWN_PREFIX) ? chosen.slice(OWN_PREFIX.length) : undefined
	const [otherTab, otherDimension] = own === undefined && chosen.includes(OF) ? chosen.split(OF) : [undefined, undefined]
	const source = otherTab === undefined ? undefined : resolveTab(otherTab)
	const preset = source?.kind === 'example' && otherDimension !== undefined ? presetOf(source, otherDimension) : undefined
	const original = own ?? otherDimension

	// A new dimension is in the namespace of the first one
	const first = dimensions[0]?.id ?? 'custom:dimension'
	const namespace = first.slice(0, first.indexOf(':'))
	const base = original === undefined ? 'dimension' : own !== undefined ? `${nameOf(own)}_copy` : nameOf(original)
	const suggested = freeItemId(`${namespace === 'minecraft' ? 'custom' : namespace}:${base}`, id => problemOf?.(id) !== undefined)
	const id = (typed ?? suggested).trim()
	const problem = problemOf?.(id)

	const create = async () => {
		if (problem || creating) return
		setCreating(true)
		setFailure(undefined)
		try {
			let from: AnyDimension | undefined
			if (own !== undefined) {
				from = views.find(view => view.id === own)
			} else if (source?.kind === 'example' && preset) {
				from = await loadPreset(version, preset)
			} else if (source?.kind === 'custom' && otherDimension !== undefined) {
				const pack = loadPack(source.meta.key)
				from = pack && viewOf(pack, otherDimension)
				if (!from) throw new Error(`${otherDimension} of ${source.meta.name} could not be read`)
			}
			setTyped(undefined)
			onCreate?.(id, from)
		} catch (e) {
			setFailure(`The dimension could not be created: ${e instanceof Error ? e.message : String(e)}`)
		}
		setCreating(false)
	}

	return <section class="gx-card" aria-label="New dimension">
		<h3>New dimension</h3>
		<form class="gx-new" onSubmit={e => {
			e.preventDefault()
			create()
		}}>
			<label class="gx-new-field gx-new-template">
				<span>Template</span>
				<Select label="What the new dimension starts from" value={chosen} onChange={setTemplate} options={options} />
			</label>
			<label class="gx-new-field gx-new-id">
				<span>ID</span>
				<input class={`gx-input gx-mono${typed !== undefined && problem ? ' is-invalid' : ''}`} type="text" autocomplete="off" spellcheck={false}
					aria-label="Id of the new dimension" aria-invalid={problem !== undefined} value={typed ?? suggested}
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
					? 'A dimension in which the final density, the rule and the biome start empty, and which shows nothing of the data pack yet. The id is what the game calls the dimension, and where its files go in the data pack.'
					: own !== undefined
						? `Starts as a copy of ${own} that you can change: its heights, sea, final density, rule, biome and lists. What ${own} shows of the data pack is linked into the copy, not copied.`
						: `Starts as a copy of ${original} that you can change. What it uses ${preset?.group === 'Vanilla' ? 'of the game stays in the game' : 'of where it comes from is brought along, as far as this data pack has nothing under the same id yet'}.`}</p>}
	</section>
}
