import { Link, route } from 'preact-router'
import { useEffect, useState } from 'preact/hooks'
import { downloadPack, loadPackSource, packFiles } from './datapack.js'
import type { CustomMeta, PackShared } from './dimensions.js'
import { addDimension, createPack, customTabId, deleteCustom, exampleTabId, freeName, loadPack, openHref, packHref, packOf, recentVersion, resolveTab, tabHref, updatePack, useCustomList, viewsOf } from './dimensions.js'
import type { ExtraFile } from './extraFiles.js'
import { extraFilesFor, withExtraFiles } from './extraFiles.js'
import { Ico } from './icons.jsx'
import type { Own } from './items.js'
import { ownOf, planDimension } from './items.js'
import type { DimensionData } from './presets.js'
import { blankDimension, DEFAULT_EXAMPLE, findVersion, fromTemplate, GRAPH_VERSIONS, isValidId, loadPreset } from './presets.js'
import { keepTemplateFile, sweepTemplates } from './templates.js'
import { IconButton, Select } from './ui.jsx'

const BLANK = 'blank'
/** Before the tab of an example data pack that is taken as a whole */
const WHOLE = 'whole:'
/** Between the tab of an example data pack and one of its dimensions */
const OF = '|'

/** How long ago something happened, in words */
function ago(time: number) {
	const minutes = Math.round((Date.now() - time) / 60000)
	if (minutes < 1) return 'just now'
	if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`
	const hours = Math.round(minutes / 60)
	if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`
	const days = Math.round(hours / 24)
	if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`
	return `on ${new Date(time).toLocaleDateString()}`
}

/** The last part of an id, which is what a copy is named after */
function nameOf(id: string) {
	return id.slice(id.indexOf(':') + 1).split('/').pop() ?? 'dimension'
}

/** The id that a copy of a dimension gets in a data pack of your own. One of the game would replace the game's when it kept its id. */
function copiedId(id: string) {
	return id.startsWith('minecraft:') ? `custom:${nameOf(id)}` : id
}

/**
 * The id of the dimension that a new data pack starts with. A name that is an id is that id,
 * and any other name is written as one: "Floating islands" gives custom:floating_islands.
 */
function firstDimensionId(name: string) {
	if (isValidId(name)) return name
	const path = name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '')
	return `custom:${path || 'dimension'}`
}

/** What a list says about the dimensions of a data pack, which goes without saying for a pack that is called like its only dimension */
function dimensionsNote(meta: CustomMeta) {
	const ids = meta.dimensions
	if (ids.length === 1 && ids[0] === meta.name) return ''
	return ids.length === 1 ? `${ids[0]} · ` : `${ids.length} dimensions: ${ids.join(', ')} · `
}

/** What a copy of a dimension brings into a data pack, as the data pack keeps it */
function broughtBy(add: Own, densityDocs: PackShared['densityDocs'], ruleDocs: PackShared['ruleDocs']): Partial<PackShared> {
	return {
		noises: add.noises, densityFunctions: add.densities, rules: add.rules, carvers: add.carvers,
		templates: add.templates, pools: add.pools, structures: add.structures, features: add.features, placers: add.placers,
		densityDocs, ruleDocs,
	}
}

/** The extra files that a dimension comes with, for a copy of it under an id, as what a new data pack gets of them */
function filesOf(template: DimensionData, id: string): { extraFiles?: ExtraFile[] } {
	const files = extraFilesFor(template.extraFiles ?? [], template.id, id)
	return files.length > 0 ? { extraFiles: files } : {}
}

/** The home tab: start a data pack, come back to one of your own, or open an example */
export function HomePage() {
	const customs = useCustomList()
	const [busy, setBusy] = useState<string>()
	const [failure, setFailure] = useState<string>()
	const [confirming, setConfirming] = useState<string>()

	const download = async (meta: CustomMeta) => {
		const version = findVersion(meta.version)
		const pack = loadPack(meta.key)
		if (!version || !pack) return
		setBusy(meta.key)
		setFailure(undefined)
		try {
			// A data pack is exported as each of its dimensions. What they share is only included once.
			const sources = await Promise.all(viewsOf(pack).map(view => loadPackSource(version, view)))
			await downloadPack(meta.name, packFiles(version, `${meta.name}, made with PoplarGen`, sources, pack.extraFiles))
		} catch (e) {
			setFailure(`The data pack could not be made: ${e instanceof Error ? e.message : String(e)}`)
		}
		setBusy(undefined)
	}

	// The data pack that is open from the start comes first, then those of the game by version
	const all = GRAPH_VERSIONS.flatMap(version => version.packs.map(pack => ({ version, pack })))
	const first = (entry: typeof all[number]) => entry.version.id === DEFAULT_EXAMPLE.version && entry.pack.id === DEFAULT_EXAMPLE.pack
	const examples = [...all.filter(first), ...all.filter(entry => !first(entry))]

	return <div class="gx-home-page">
		<div class="gx-home-inner">
			<div class="gx-home-head">
				<h1>PoplarGen</h1>
				<p>Shape the terrain of a dimension as a graph, choose its blocks with a flowchart, look at the result in 3D and take it into the game as a data pack.</p>
			</div>

			<NewPack />

			<section class="gx-home-section" aria-labelledby="gx-home-own">
				<div class="gx-home-section-head">
					<h2 id="gx-home-own">Your data packs</h2>
				</div>
				{failure && <p class="gx-field-error" role="alert">{failure}</p>}
				{customs.length === 0
					? <p class="gx-home-empty">Data packs that you create are kept here, in this browser, so you can come back to them after closing their tab. A data pack is for one version of the game, and holds one or more dimensions and everything that they are made of.</p>
					: <ul class="gx-dim-list">
						{[...customs].sort((a, b) => b.modified - a.modified).map(meta => {
							const tab = resolveTab(customTabId(meta.key))
							if (!tab) return null
							return <li key={meta.key} class="gx-dim-row">
								<Link class="gx-dim-open" href={openHref(tab)}>
									<span class="gx-dim-icon">{Ico.pack}</span>
									<span class="gx-dim-text">
										<strong>{meta.name}<span class="gx-pack-version">{tab.version.label}</span></strong>
										<span>{dimensionsNote(meta)}Started from {meta.template} · changed {ago(meta.modified)}</span>
									</span>
								</Link>
								{confirming === meta.key
									? <div class="gx-dim-confirm" role="group" aria-label={`Delete ${meta.name}?`}>
										<span>Delete for good?</span>
										<button type="button" class="gx-btn gx-btn-danger" onClick={() => {
											deleteCustom(meta.key)
											// The files of its templates go once no other data pack has them
											void sweepTemplates()
											setConfirming(undefined)
										}}>
											<span>Delete</span>
										</button>
										<button type="button" class="gx-btn gx-btn-text" onClick={() => setConfirming(undefined)}>
											<span>Keep</span>
										</button>
									</div>
									: <div class="gx-dim-actions">
										<IconButton icon={Ico.download} label={`Download ${meta.name} as a data pack`} tipSide="left" disabled={busy !== undefined} onClick={() => download(meta)} />
										<IconButton icon={Ico.trash} label={`Delete ${meta.name}`} tipSide="left" onClick={() => setConfirming(meta.key)} />
									</div>}
							</li>
						})}
					</ul>}
			</section>

			<section class="gx-home-section" aria-labelledby="gx-home-examples">
				<div class="gx-home-section-head">
					<h2 id="gx-home-examples">Example data packs</h2>
				</div>
				<p class="gx-muted">Examples cannot be changed. Look around in them, copy nodes out of them, or pick one as the template of a new data pack or of a dimension in one.</p>
				<ul class="gx-example-packs">
					{examples.map(({ version, pack }) => {
						const tab = resolveTab(exampleTabId(version, pack))
						if (!tab) return null
						return <li key={tab.id} class="gx-example-pack">
							<Link class="gx-example-pack-head" href={packHref(tab)}>
								<span class="gx-dim-icon" title="Read-only">{Ico.lock}</span>
								<span class="gx-dim-text">
									<strong>{pack.label}<span class="gx-pack-version">{version.label}</span></strong>
									<span>{pack.about}</span>
								</span>
							</Link>
							<ul class="gx-example-grid">
								{pack.presets.map(preset => <li key={preset.id}>
									<Link class="gx-example" href={tabHref(tab, preset.dimensionId)}>
										<strong>{preset.label}</strong>
										<span class="gx-mono">{preset.dimensionId}</span>
									</Link>
								</li>)}
							</ul>
						</li>
					})}
				</ul>
			</section>
		</div>
	</div>
}

/** Where a new data pack gets its version of the game, what it starts from and its name */
function NewPack() {
	const customs = useCustomList()
	const [versionId, setVersionId] = useState(() => recentVersion().id as string)
	const version = findVersion(versionId) ?? GRAPH_VERSIONS[0]
	const [template, setTemplate] = useState(BLANK)
	const [typed, setTyped] = useState<string>()
	const [creating, setCreating] = useState(false)
	const [failure, setFailure] = useState<string>()

	const own = customs.filter(meta => meta.version === version.id)
	const options = [
		{ value: BLANK, label: 'Blank' },
		...version.packs.flatMap(pack => {
			const tab = exampleTabId(version, pack)
			return [
				...(pack.presets.length > 1 ? [{ value: WHOLE + tab, label: `All ${pack.presets.length} dimensions of ${pack.label}`, group: `${pack.label} examples` }] : []),
				...pack.presets.map(preset => ({ value: `${tab}${OF}${preset.id}`, label: preset.label, group: `${pack.label} examples` })),
			]
		}),
		...own.map(meta => ({ value: customTabId(meta.key), label: meta.name, group: 'Your data packs' })),
	]
	// A template of another version is not offered, so the choice falls back to a blank data pack
	const chosen = options.some(option => option.value === template) ? template : BLANK
	useEffect(() => {
		if (chosen !== template) setTemplate(chosen)
	}, [chosen, template])

	const whole = chosen.startsWith(WHOLE)
	const [tabId, presetId] = whole ? [chosen.slice(WHOLE.length), undefined] : chosen.split(OF)
	const source = chosen === BLANK ? undefined : resolveTab(tabId)
	const preset = source?.kind === 'example' ? source.pack.presets.find(p => p.id === presetId) : undefined
	const suggested = freeName(source?.kind === 'example' ? (preset ? `custom:${nameOf(preset.dimensionId)}` : `${source.pack.label} copy`)
		: source?.kind === 'custom' ? (isValidId(source.meta.name) ? `${source.meta.name}_copy` : `${source.meta.name} copy`)
			: 'custom:dimension')
	const name = (typed ?? suggested).trim()
	const dimensionId = firstDimensionId(name)
	const problem = name === '' ? 'Give the data pack a name. It can also be the id of its first dimension, for example custom:floating_islands' : undefined

	const create = async () => {
		if (problem || creating) return
		setCreating(true)
		setFailure(undefined)
		try {
			const { format } = version
			let pack
			if (source?.kind === 'example' && preset) {
				const example = await loadPreset(version, preset)
				// The extra files that the example comes with are part of what it is, so the copy has them too
				pack = createPack(version, preset.label, name, { ...packOf(fromTemplate(example, format, dimensionId)), ...filesOf(example, dimensionId) })
			} else if (source?.kind === 'example') {
				// A copy of an example data pack has all of its dimensions. What two of them have under the same id becomes one thing.
				const [first, ...rest] = await Promise.all(source.pack.presets.map(other => loadPreset(version, other)))
				pack = createPack(version, source.pack.label, name, { ...packOf(fromTemplate(first, format, copiedId(first.id))), ...filesOf(first, copiedId(first.id)) })
				for (const view of rest) {
					const stored = loadPack(pack.key)
					if (!stored) break
					const plan = planDimension(view, format, copiedId(view.id), ownOf(viewsOf(stored)[0], format))
					addDimension(pack.key, plan.dimension, broughtBy(plan.add, plan.densityDocs, plan.ruleDocs))
					const { extraFiles } = filesOf(view, copiedId(view.id))
					if (extraFiles) updatePack(pack.key, now => ({ extraFiles: withExtraFiles(now.extraFiles, extraFiles) }))
				}
			} else if (source?.kind === 'custom') {
				const original = loadPack(source.meta.key)
				if (!original) throw new Error(`${source.meta.name} could not be read`)
				// A copy of your own data pack keeps all of its dimensions, and its graphs as they are laid out
				const { key: _key, name: _name, version: _version, template: _template, created: _created, modified: _modified, ...data } = original
				pack = createPack(version, original.name, name, structuredClone(data))
			} else {
				pack = createPack(version, 'Blank', name, packOf(blankDimension(format, dimensionId, version.id)))
			}
			// A copy of an example needs the files of its templates from here on
			for (const meta of Object.values(loadPack(pack.key)?.templates ?? {})) await keepTemplateFile(meta.hash)
			setTyped(undefined)
			const tab = resolveTab(customTabId(pack.key))!
			const dimensions = Object.keys(loadPack(pack.key)?.parts ?? {})
			route(dimensions.length === 1 ? tabHref(tab, dimensions[0], 'dimension') : packHref(tab))
		} catch (e) {
			setFailure(`The data pack could not be created: ${e instanceof Error ? e.message : String(e)}`)
			setCreating(false)
		}
	}

	const copied = source?.kind === 'custom' ? source.meta.dimensions.length : source?.kind === 'example' && !preset ? source.pack.presets.length : 0
	return <section class="gx-home-section gx-card" aria-labelledby="gx-home-new">
		<h2 id="gx-home-new">New data pack</h2>
		<form class="gx-new" onSubmit={e => {
			e.preventDefault()
			create()
		}}>
			<label class="gx-new-field gx-new-version">
				<span>Minecraft</span>
				<Select label="The version of Minecraft that the new data pack is for" value={version.id} onChange={setVersionId}
					options={GRAPH_VERSIONS.map(v => ({ value: v.id as string, label: v.label }))} />
			</label>
			<label class="gx-new-field gx-new-template">
				<span>Template</span>
				<Select label="What the new data pack starts from" value={chosen} onChange={setTemplate} options={options} />
			</label>
			<label class="gx-new-field gx-new-id">
				<span>Name</span>
				<input class={`gx-input${typed !== undefined && problem ? ' is-invalid' : ''}`} type="text" autocomplete="off" spellcheck={false}
					aria-label="Name of the new data pack" aria-invalid={problem !== undefined} value={typed ?? suggested}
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
				: <p class="gx-muted">{copied > 0
					? `A data pack for Minecraft ${version.label} that starts as a copy of ${source?.kind === 'custom' ? source.meta.name : `the ${source?.kind === 'example' ? source.pack.label : ''} examples`}, with ${copied === 1 ? 'its dimension' : `all ${copied} dimensions`} and everything that ${copied === 1 ? 'it is' : 'they are'} made of.`
					: <>
						A data pack for Minecraft {version.label} with one dimension, <span class="gx-mono">{dimensionId}</span>
						{chosen === BLANK ? ', in which the final density, the rule and the biome start empty.' : ', which starts as a copy that you can change.'}
						{' '}More dimensions are added on the page of the data pack, which its tab at the top opens. A data pack stays with the version that it was made for.
					</>}</p>}
	</section>
}
