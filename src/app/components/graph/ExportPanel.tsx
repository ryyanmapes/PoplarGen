import { useEffect, useMemo, useState } from 'preact/hooks'
import type { Finding } from './check.js'
import { checkFormat, fileIdentity, lintFiles, mergeFindings } from './check.js'
import type { PackFile, PackSource } from './datapack.js'
import { downloadPack, fileName, loadPackSource, packFiles } from './datapack.js'
import type { ItemKind, Sub } from './dimensions.js'
import { MAIN, RECORD_FIELD, shownIds, subOfKind } from './dimensions.js'
import type { ExtraFile } from './extraFiles.js'
import { withExtraFiles } from './extraFiles.js'
import { Ico } from './icons.jsx'
import type { AnyDimension } from './items.js'
import { scopeOf } from './items.js'
import { ruleName } from './material/schema.js'
import type { GraphVersion } from './presets.js'
import { useService } from './TreeEditor.jsx'
import { useSessionState } from './session.js'
import { Button, CopyButton, Segmented } from './ui.jsx'

/** A place in the editor: a view of the data pack, the thing that is open in it when the view has several, and the dimension that it is about */
export interface OpenTarget {
	sub: Sub
	/** The kind of thing that `item` is. The Templates view has two: templates and template pools. */
	kind?: ItemKind
	item?: string
	/** The id of the dimension to look at, when what is found is of one dimension */
	dimension?: string
}

/** The registries whose things are edited on a tab of their own */
const KIND_OF: Record<string, ItemKind> = {
	'worldgen/noise': 'noise',
	'worldgen/density_function': 'density',
	'worldgen/material_rule': 'material',
	'worldgen/carver': 'carver',
	'worldgen/configured_carver': 'carver',
	'worldgen/feature': 'feature',
	'worldgen/configured_feature': 'feature',
	'worldgen/placed_feature': 'placer',
	'worldgen/template_pool': 'pool',
	'worldgen/structure': 'structure',
}

/** The id under which a dimension has its noise settings */
function settingsIdOf(view: AnyDimension) {
	return typeof view.dimension?.generator?.settings === 'string' ? view.dimension.generator.settings as string : view.id
}

/** Where what a finding is about is edited. `current` is the dimension that is open, which is where it is looked for first. */
function targetOf(finding: Finding, views: AnyDimension[], current: string): OpenTarget | undefined {
	const identity = fileIdentity(finding.path)
	if (!identity || views.length === 0) return undefined
	// The files of a dimension have its id, and so does its biome
	const dimension = (views.find(view => view.id === identity.id || settingsIdOf(view) === identity.id || view.biomes[0] === identity.id) ?? views.find(view => view.id === current) ?? views[0]).id
	if (identity.registry === 'worldgen/noise_settings') {
		// The noise settings are the final density, before 26.3 the surface rule, and the facts on the Dimension tab
		if (finding.where.startsWith('noise_router')) return { sub: 'density', kind: 'density', item: MAIN, dimension }
		if (finding.where.startsWith('surface_rule')) return { sub: 'material', kind: 'material', item: MAIN, dimension }
		return { sub: 'dimension', dimension }
	}
	const kind = KIND_OF[identity.registry]
	if (kind === undefined) return { sub: 'dimension', dimension }
	const sub = subOfKind(kind)
	// Something with an id is opened in a dimension that shows it: the one that is open when it does
	const shows = (view: AnyDimension) => identity.id in view[RECORD_FIELD[kind]] && shownIds(view, kind).includes(identity.id)
	const holder = [...views.filter(view => view.id === current), ...views].find(shows)
	if (holder) return { sub, kind, item: identity.id, dimension: holder.id }
	// The rule of a dimension is a file under an id as well, which is not one of the rules with an id
	if (kind === 'density' || kind === 'material') return { sub, kind, item: MAIN, dimension }
	return undefined
}

/** A few things in a sentence: "a", "a and b", "a, b and c" */
function listed(items: string[]) {
	return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function count(n: number, one: string, many: string) {
	return `${n} ${n === 1 ? one : many}`
}

type Scope = 'dimension' | 'pack'

interface Props {
	version: GraphVersion
	/** What the data pack is called */
	name: string
	/** The id of the dimension that is open */
	dimension: string
	/** The ids of all dimensions of the data pack */
	dimensions: string[]
	/** The dimensions of the data pack that are at hand, as they are now with their graphs. For a data pack of your own that is all of them. */
	views: AnyDimension[]
	/** Loads every dimension of an example data pack, of which only the one that is open is at hand */
	loadAll?: () => Promise<AnyDimension[]>
	/** The files that the data pack has next to what the editor makes. They are of no dimension, so they are in every download. */
	extraFiles?: ExtraFile[]
	editable: boolean
	/** The ids that the game has, by registry, once they are downloaded */
	registries: Map<string, string[]> | undefined
	/** Goes to where something of the data pack is edited */
	onOpen: (target: OpenTarget) => void
}
/** Offers the dimension or its whole data pack to download, tells what is in it, and what the game would refuse of it */
export function ExportPanel({ version, name: packName, dimension, dimensions, views, loadAll, extraFiles, editable, registries, onOpen }: Props) {
	const [busy, setBusy] = useState(false)
	const [failure, setFailure] = useState<string>()
	// A data pack of one dimension has nothing to choose between
	const choice = dimensions.length > 1
	const [chosenScope, setScope] = useSessionState<Scope>('export.scope', 'pack')
	const scope: Scope = choice ? chosenScope : 'dimension'

	// The other dimensions of an example are loaded when the whole data pack is asked for
	const [whole, setWhole] = useState<{ of: unknown, views?: AnyDimension[], error?: string }>()
	const needsAll = scope === 'pack' && loadAll !== undefined
	useEffect(() => {
		if (!needsAll || !loadAll) return
		let cancelled = false
		loadAll().then(all => {
			if (!cancelled) setWhole({ of: loadAll, views: all })
		}, e => {
			if (!cancelled) setWhole({ of: loadAll, error: e instanceof Error ? e.message : String(e) })
		})
		return () => {
			cancelled = true
		}
	}, [needsAll, loadAll])
	const all = whole?.of === loadAll ? whole : undefined

	// What goes into the pack: every dimension with everything that the data pack has, or one dimension with what it shows and uses
	const pack = useMemo(() => {
		if (scope === 'pack') return needsAll ? all?.views ?? [] : views
		const current = views.find(view => view.id === dimension)
		return current ? [scopeOf(current, version.format)] : []
	}, [scope, needsAll, all, dimension, version, ...views])
	const data = pack.find(view => view.id === dimension) ?? pack[0] as AnyDimension | undefined
	const zipName = scope === 'pack' ? packName : dimension.slice(dimension.indexOf(':') + 1).split('/').pop() || packName

	// A dimension from before dimensions had a biome of their own gets the file of its biome first, which is downloaded
	const [loaded, setLoaded] = useState<{ of: AnyDimension[], sources?: PackSource[], error?: string }>()
	useEffect(() => {
		if (pack.length === 0) return
		let cancelled = false
		Promise.all(pack.map(view => loadPackSource(version, view))).then(sources => {
			if (!cancelled) setLoaded({ of: pack, sources })
		}, e => {
			if (!cancelled) setLoaded({ of: pack, error: e instanceof Error ? e.message : String(e) })
		})
		return () => {
			cancelled = true
		}
	}, [version, pack])
	const source = loaded?.of === pack ? loaded.sources : undefined
	const description = scope === 'pack' ? `${packName}, made with PoplarGen` : `${dimension}${choice ? ` of ${packName}` : ''}, made with PoplarGen`
	// A data pack of your own has one list of extra files. In an example each dimension comes with its own, and the download has those of its dimensions.
	const extra = useMemo(() => extraFiles ?? pack.reduce<ExtraFile[]>((all, view) => withExtraFiles(all, view.extraFiles ?? []), []), [extraFiles, pack])
	const files = useMemo(() => source ? packFiles(version, description, source, extra) : [], [version, description, source, extra])
	const extras = files.filter(file => file.text !== undefined)

	// The files are checked as they are: by the editor itself at once, and against the format of the game when that is loaded
	const { service, error: serviceError } = useService(version.id)
	const own = useMemo(() => lintFiles(version, files), [version, files])
	const [format, setFormat] = useState<{ of: PackFile[], findings?: Finding[], error?: string }>()
	useEffect(() => {
		if (!service || !registries || files.length === 0) return
		let cancelled = false
		checkFormat(service, version, files, registries, () => cancelled).then(findings => {
			if (!cancelled) setFormat({ of: files, findings })
		}, e => {
			if (!cancelled) setFormat({ of: files, error: e instanceof Error ? e.message : String(e) })
		})
		return () => {
			cancelled = true
		}
	}, [service, registries, version, files])
	const checked = format?.of === files ? format : undefined
	const checkError = serviceError ?? checked?.error
	const checking = files.length > 0 && checked === undefined && checkError === undefined
	const groups = useMemo(() => {
		const byFile = new Map<string, Finding[]>()
		for (const finding of mergeFindings(own, checked?.findings ?? [])) {
			const list = byFile.get(finding.path)
			if (list) list.push(finding)
			else byFile.set(finding.path, [finding])
		}
		const isError = (finding: Finding) => finding.level === 'error'
		// What keeps the pack from loading comes first
		return [...byFile].map(([path, findings]) => ({ path, findings: [...findings.filter(isError), ...findings.filter(f => !isError(f))] }))
			.sort((a, b) => Number(b.findings.some(isError)) - Number(a.findings.some(isError)))
	}, [own, checked])
	const errors = groups.reduce((n, group) => n + group.findings.filter(f => f.level === 'error').length, 0)
	const warnings = groups.reduce((n, group) => n + group.findings.length, 0) - errors
	const checkedFiles = files.filter(file => file.json !== undefined && fileIdentity(file.path) !== undefined).length

	const name = fileName(zipName)
	const rule = ruleName(version.format)
	const several = pack.length > 1
	const inlined = version.format === 'legacy' && pack.some(view => Object.keys(view.rules).length > 0)
	const ofGame = pack.length > 0 && pack.every(view => view.fromGame)
	const replaced = pack.filter(view => view.id.startsWith('minecraft:')).map(view => view.id)
	const commands = pack.map(view => {
		const top = Number(view.settings?.noise?.min_y ?? 0) + Number(view.settings?.noise?.height ?? 256)
		return { id: view.id, command: `/execute in ${view.id} run tp @s 0 ${top} 0` }
	})
	// Structures start by structure sets, which are the same for every dimension: one that two dimensions place differently goes by the first
	const clashing = [...new Set(pack.flatMap((view, i) => view.structuring.filter(entry => pack.slice(0, i).some(other => other.structuring.some(first =>
		first.structure === entry.structure && (first.spacing !== entry.spacing || first.separation !== entry.separation || first.salt !== entry.salt)))).map(entry => entry.structure)))]
	const loadError = all?.error ?? (loaded?.of === pack ? loaded.error : undefined)

	const download = async () => {
		setBusy(true)
		setFailure(undefined)
		try {
			if (!source) return
			await downloadPack(name, files)
		} catch (e) {
			setFailure(`The data pack could not be made: ${e instanceof Error ? e.message : String(e)}`)
		}
		setBusy(false)
	}

	return <div class="gx-editor gx-page">
		<div class="gx-page-inner">
			<section class="gx-card gx-export">
				<div>
					<h2>Download as a data pack</h2>
					{choice && <div class="gx-export-scope">
						<Segmented label="What to download" value={scope} onChange={setScope} options={[
							{ value: 'dimension', label: 'This dimension' },
							{ value: 'pack', label: `Whole data pack (${dimensions.length} dimensions)` },
						]} />
					</div>}
					<p>
						{scope === 'pack' && choice
							? `${packName} for Minecraft ${version.label}: its ${dimensions.length} dimensions ${listed(dimensions)}, with their biomes and with all the noises, densities, ${rule}s, carvers, templates, pools, structures, features and placers of the data pack, as ${editable ? 'they are in the editor now' : 'they are in this example'}.`
							: `${dimension} for Minecraft ${version.label}${choice ? ' on its own' : ''}, with its biome and the noises, densities, ${rule}s, carvers, templates, pools, structures, features and placers ${choice ? 'that it shows or uses' : 'of the data pack'}, as ${editable ? 'they are in the editor now' : 'they are in this example'}.`}
						{scope === 'dimension' && choice && ' What only the other dimensions of the data pack have is left out.'}
					</p>
				</div>
				<button type="button" class="gx-btn gx-btn-filled" disabled={busy || !source} onClick={download}>
					{Ico.download}
					<span>Download {name}.zip</span>
				</button>
				{needsAll && !all && <p class="gx-check-status" role="status"><span class="gx-spinner" aria-hidden="true" />Loading the other dimensions of {packName}…</p>}
				{(failure ?? loadError) && <p class="gx-field-error" role="alert">{failure ?? loadError}</p>}
				{errors > 0 && <p class="gx-note gx-export-note" role="note">
					<strong>The game is likely to refuse this pack</strong>
					<span>The checks below found {count(errors, 'problem', 'problems')}. {errors === 1 ? 'It' : 'Each of them'} can keep the pack from loading or crash the game. The pack can still be downloaded.</span>
				</p>}
			</section>

			{files.length > 0 && <section class="gx-card" aria-live="polite">
				<h3>Checks</h3>
				{errors + warnings === 0
					? (checking
						? <p class="gx-check-status" role="status"><span class="gx-spinner" aria-hidden="true" />Checking the files against the format of Minecraft {version.label}…</p>
						: <p class="gx-check-status gx-check-ok">{Ico.check}No problems found in the {count(checkedFiles, 'file', 'files')} of the pack.</p>)
					: <p class="gx-check-status">
						{errors > 0 && <strong>{count(errors, 'problem', 'problems')}</strong>}
						{errors > 0 && warnings > 0 && ' and '}
						{warnings > 0 && <span>{count(warnings, 'thing', 'things')} worth a look</span>}
						{checking && <span class="gx-muted"> · still checking against the format of the game…</span>}
					</p>}
				{groups.length > 0 && <ul class="gx-findings">
					{groups.map(group => {
						// An extra file is edited on the page of the data pack, which is no place in a dimension
						const target = extras.some(file => file.path === group.path) ? undefined : targetOf(group.findings[0], pack, dimension)
						return <li key={group.path}>
							<div class="gx-finding-file">
								{Ico.file}
								<span class="gx-mono">{group.path}</span>
								{target && <Button label="Open" onClick={() => onOpen(target)} />}
							</div>
							<ul>
								{group.findings.map((finding, i) => <li key={i} class={`gx-finding gx-finding-${finding.level}`}>
									<span class="gx-finding-level">{finding.level === 'error' ? 'Problem' : 'Worth a look'}</span>
									<span class="gx-finding-text">
										{finding.where !== '' && <span class="gx-mono">{finding.where}</span>}
										<span>{finding.message}</span>
									</span>
								</li>)}
							</ul>
						</li>
					})}
				</ul>}
				{checkError !== undefined && <p class="gx-note" role="note">
					<strong>The files could not be checked against the format of the game</strong>
					<span>{checkError} Only the checks of the editor itself were done.</span>
				</p>}
				<p class="gx-muted">
					Every file is checked against the format of Minecraft {version.label}, which is the check that the forms show their errors from, for ids of things that do not exist, and for a few things that the format allows and the game still refuses.
					The format is written by the community of the game, so now and then it is stricter than the game. And a pack without findings can still fail: not everything can be told from the files.
				</p>
			</section>}

			<section class="gx-card">
				<h3>In the data pack</h3>
				<ul class="gx-files">
					{files.map(file => <li key={file.path}>
						{Ico.file}
						<span class="gx-mono">{file.path}</span>
						<span class="gx-muted">{file.what}</span>
					</li>)}
				</ul>
				<p class="gx-muted">
					The pack has what the editor shows: {several ? 'for each dimension ' : ''}the terrain of the final density with the blocks of the {rule}.
					{inlined && ` This version of the game has no surface rules with an id, so the rules that ${several ? 'a surface rule runs are copied into it' : 'the surface rule runs are copied into it'}.`}
					{ofGame
						? (several ? ' Each dimension is one biome all over, as the editor shows it. Those biomes and what these dimensions use of the game are in the game already, so the pack has no files for them.'
							: ` The dimension is one biome all over, ${data?.biomes[0]}, as the editor shows it. That biome and what this dimension uses of the game are in the game already, so the pack has no files for them.`)
						: several ? ' Each dimension is one biome all over. The game carves and places features through biomes, so the biome of a dimension lists its carvers and its placed features.'
							: ' The dimension is one biome all over. The game carves and places features through biomes, so the biome lists the carvers and the placed features of the dimension.'}
					{several && ' What dimensions are linked by is one file, which all of them use.'}
					{extras.length > 0 && ` The ${extras.length === 1 ? 'extra file is' : `${extras.length} extra files are`} from the page of the data pack, as ${extras.length === 1 ? 'it is' : 'they are'} written there.`}
					{replaced.length > 0 && ` Because ${listed(replaced)} ${replaced.length === 1 ? 'is' : 'are'} in the minecraft namespace, the pack replaces ${replaced.length === 1 ? 'that dimension' : 'those dimensions'} of the game.`}
				</p>
				{clashing.length > 0 && <p class="gx-note" role="note">
					<strong>{listed(clashing)} {clashing.length === 1 ? 'is' : 'are'} spread differently by two dimensions</strong>
					<span>The game has one spacing, separation and salt for a structure, in every dimension. The pack has those of the first dimension that places it.</span>
				</p>}
			</section>

			<section class="gx-card">
				<h3>Using it in the game</h3>
				<ol class="gx-steps">
					<li>Add the zip on the Data Packs screen while creating a world, or put it in the <span class="gx-mono">datapacks</span> folder of a world.</li>
					<li>The game only adds dimensions when a world is opened, so leave and open the world again if it was running.</li>
					<li>
						{several ? 'Go to a dimension with its command:' : 'Go to the dimension with this command:'}
						{commands.map(({ id, command }) => <span key={id} class="gx-command">
							<code class="gx-mono">{command}</code>
							<CopyButton getText={() => command} label={several ? `Copy the command for ${id}` : 'Copy the command'} />
						</span>)}
					</li>
				</ol>
			</section>
		</div>
	</div>
}
