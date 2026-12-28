import type { ComponentChildren } from 'preact'
import { Component } from 'preact'
import { Link, route } from 'preact-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import '../../styles/graph.css'
import { AboutPage } from '../components/graph/AboutPage.jsx'
import { GITHUB_URL, MISODE_SITE_URL } from '../components/graph/links.js'
import { CarverEditor } from '../components/graph/CarverEditor.jsx'
import { densityFromJson, densityToJson } from '../components/graph/density/convert.js'
import { DensityEditor } from '../components/graph/density/DensityEditor.jsx'
import { densitySchema } from '../components/graph/density/schema.js'
import { DimensionEditor } from '../components/graph/DimensionEditor.jsx'
import type { CustomDimension, ItemKind, ItemTabState, OpenPack, Shows, Sub, TabRef } from '../components/graph/dimensions.js'
import { ABOUT_HREF, addDimension, customTabId, dimensionsOf, exampleTabId, HOME_HREF, listCustom, loadPack, MAIN, mendTemplates, moveDimension, moveItemTabs, openedPack, packHref, presetOf, readItemTabs, readTabs, recentSub, RECORD_FIELD, rememberSub, removeDimension, resolveTab, showsAll, shownIds, subOfSlug, tabHref, updateCustom, updateEach, updatePack, useCustomList, usePack, viewOf, viewsOf, writeItemTabs, writeTabs } from '../components/graph/dimensions.js'
import { DimensionsHome } from '../components/graph/DimensionsHome.jsx'
import { ExportPanel } from '../components/graph/ExportPanel.jsx'
import type { ExtraFile } from '../components/graph/extraFiles.js'
import { extraFilesFor, withExtraFiles } from '../components/graph/extraFiles.js'
import { FeatureEditor } from '../components/graph/FeatureEditor.jsx'
import type { ViewMemo } from '../components/graph/GraphCanvas.jsx'
import { HomePage } from '../components/graph/HomePage.jsx'
import { Ico } from '../components/graph/icons.jsx'
import type { AnyDimension, Own } from '../components/graph/items.js'
import { circularFor, freeItemId, fullId, NO_OWN, ownOf, planDimension, registryOf, showingIn, showingWith, typeRegistryOf } from '../components/graph/items.js'
import { ItemsHome } from '../components/graph/ItemsHome.jsx'
import { ItemTabs } from '../components/graph/ItemTabs.jsx'
import { materialFromJson, materialToJson, upgradeMaterial } from '../components/graph/material/convert.js'
import { MaterialEditor } from '../components/graph/material/MaterialEditor.jsx'
import { blockName, ruleName } from '../components/graph/material/schema.js'
import { NoiseEditor } from '../components/graph/NoiseEditor.jsx'
import { PlacerEditor } from '../components/graph/PlacerEditor.jsx'
import { PoolEditor } from '../components/graph/PoolEditor.jsx'
import type { DimensionData, GraphVersion } from '../components/graph/presets.js'
import { adoptBiome, biomeOf, blankDimension, fetchGameBiome, findVersion, GRAPH_VERSIONS, isValidId, lacksPieces, loadedPreset, loadPreset, loadPresetPieces, needsBiome, withDimensionId } from '../components/graph/presets.js'
import { insertAfter, renameItem } from '../components/graph/rename.js'
import { dropSession, sessionObject, useSessionState } from '../components/graph/session.js'
import { GraphStore, useStore, useStructure } from '../components/graph/store.js'
import { StructureEditor } from '../components/graph/StructureEditor.jsx'
import { loadVanillaStructures, structureDataOf } from '../components/graph/structures/data.js'
import { TabStrip } from '../components/graph/TabStrip.jsx'
import { describeTemplate, keepTemplateFile, readTemplatePools, sweepTemplates, templateSource, useTemplateLoads } from '../components/graph/templates.js'
import { TemplateViewer } from '../components/graph/TemplateViewer.jsx'
import type { GDoc, GraphFormat, HeightRange, PreviewBounds, ViewOptions } from '../components/graph/types.js'
import { IconButton, useStoredFlag } from '../components/graph/ui.jsx'
import { featureDataOf, loadVanillaFeatures } from '../components/graph/view/decorate.js'
import type { TerrainInput, TerrainMemory } from '../components/graph/view/terrain.js'
import { cameraOf, createTerrainMemory } from '../components/graph/view/terrain.js'
import { createViewMemory, ViewEditor } from '../components/graph/view/ViewEditor.jsx'
import type { NoiseShape, WorldgenEnv } from '../components/graph/worldgen.js'
import { loadEnv, registerOwn } from '../components/graph/worldgen.js'
import { useLocale, useTheme, useTitle } from '../contexts/index.js'
import type { VersionId } from '../services/index.js'
import { fetchRegistries } from '../services/index.js'
import { randomSeed } from '../Utils.js'

const SNAP_KEY = 'misode_graph_snap'
/** How far from the middle of the world a new seed is looked at, in chunks */
const FARTHEST_CHUNK = 6250
const LIMIT_KEY = 'misode_graph_height_limit'
const SLIDER_KEY = 'misode_graph_slider_range'

/** A range that includes both of its ends, as one that excludes the upper end */
function span(a: number, b: number): HeightRange {
	return { min: Math.min(a, b), max: Math.max(a, b) + 1 }
}

function readJson(key: string): any {
	try {
		const value = JSON.parse(localStorage.getItem(key) ?? 'null')
		return typeof value === 'object' && value !== null ? value : undefined
	} catch (e) {
		return undefined
	}
}

function writeJson(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value))
	} catch (e) {
		// Storage can be full or disabled, the editor still works without it
	}
}

/** Loads something for a key, and never returns what was loaded for another key */
function useLoaded<T>(key: string, load: () => Promise<T>, initial?: T): { value?: T, error?: Error } {
	const [state, setState] = useState<{ key: string, value?: T, error?: Error }>({ key, value: initial })
	useEffect(() => {
		let cancelled = false
		load().then(value => {
			// Keeping the same state when nothing changed means this never causes another render
			if (!cancelled) setState(prev => prev.key === key && prev.value === value ? prev : { key, value })
		}, error => {
			if (!cancelled) setState({ key, error: error instanceof Error ? error : new Error(String(error)) })
		})
		return () => {
			cancelled = true
		}
	}, [key])
	return state.key === key ? state : {}
}

/** The names of the blocks that a dimension uses, so blocks of mods are suggested too */
function collectBlocks(value: unknown, blocks: Set<string>) {
	if (Array.isArray(value)) {
		value.forEach(v => collectBlocks(v, blocks))
	} else if (typeof value === 'object' && value !== null) {
		for (const [key, child] of Object.entries(value)) {
			if (key === 'result_state' || key === 'default_block' || key === 'default_fluid') {
				blocks.add(blockName(child))
			} else {
				collectBlocks(child, blocks)
			}
		}
	}
}

/** The sapling of the poplar of the game, whose leaves are orange. It is the picture of the game itself, so it is asked from where the game's files are mirrored. */
const SAPLING_URL = 'https://raw.githubusercontent.com/misode/mcmeta/26.3-assets/assets/minecraft/textures/block/poplar_sapling.png'

/** A drawing of the sapling on 16 by 16 squares, for when the picture of the game cannot be had: the colour and the outline of each part */
const SAPLING_DRAWN: [string, string][] = [
	['#e8891c', 'M6 1h4v1h2v2h1v3h-1v1h-2v1H6V8H4V7H3V4h1V2h2Z'],
	['#c2590f', 'M5 5h2v2H5ZM9 3h2v2H9ZM8 6h2v2H8Z'],
	['#6b4a2b', 'M7 9h2v5H7Z'],
	['#4a3220', 'M5 14h6v1H5Z'],
]

/** The picture next to the name of the editor: the sapling of the game, or a drawing of one while that cannot be had */
function Sapling() {
	const [failed, setFailed] = useState(false)
	return failed
		? <svg class="gx-brand-icon" viewBox="0 0 16 16" width="24" height="24" aria-hidden="true" shape-rendering="crispEdges">
			{SAPLING_DRAWN.map(([fill, d]) => <path fill={fill} d={d} />)}
		</svg>
		: <img class="gx-brand-icon" src={SAPLING_URL} alt="" width="24" height="24" draggable={false} onError={() => setFailed(true)} />
}

/** The sides of the picture on the tab of the browser, which is larger than the sapling of the game so that screens with small dots have enough */
const TAB_ICON_SIZE = 64

let saplingIcon: Promise<string> | undefined
/** The sapling of the game at the size of a tab's picture, each of its squares kept sharp. Browsers smooth a small picture that they enlarge themselves. */
function saplingIconUrl(): Promise<string> {
	return saplingIcon ??= new Promise<string>((resolve, reject) => {
		const image = new Image()
		// Without this the browser does not let the picture be read back from the canvas
		image.crossOrigin = 'anonymous'
		image.onload = () => {
			try {
				const canvas = document.createElement('canvas')
				canvas.width = TAB_ICON_SIZE
				canvas.height = TAB_ICON_SIZE
				const ctx = canvas.getContext('2d')
				if (!ctx) throw new Error('No canvas to draw the sapling on')
				ctx.imageSmoothingEnabled = false
				ctx.drawImage(image, 0, 0, TAB_ICON_SIZE, TAB_ICON_SIZE)
				resolve(canvas.toDataURL('image/png'))
			} catch (e) {
				reject(e)
			}
		}
		image.onerror = () => reject(new Error('The sapling of the game could not be loaded'))
		image.src = SAPLING_URL
	})
}

/** While the editor is open, the tab of the browser shows the sapling. The other pages of the site keep the picture of the site. */
function useSaplingIcon() {
	useEffect(() => {
		const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
		if (!link) return
		const names = ['href', 'type', 'sizes']
		const before = names.map(name => link.getAttribute(name))
		let open = true
		const show = (href: string, type: string) => {
			if (!open) return
			link.removeAttribute('sizes')
			link.setAttribute('type', type)
			link.setAttribute('href', href)
		}
		// The picture as it is at once, then the sharp one, and the drawing when the picture cannot be had
		show(SAPLING_URL, 'image/png')
		saplingIconUrl().then(
			href => show(href, 'image/png'),
			() => show(`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${SAPLING_DRAWN.map(([fill, d]) => `<path fill="${fill}" d="${d}"/>`).join('')}</svg>`)}`, 'image/svg+xml'),
		)
		return () => {
			open = false
			names.forEach((name, i) => {
				const value = before[i]
				if (value === null) link.removeAttribute(name)
				else link.setAttribute(name, value)
			})
		}
	}, [])
}

/** For the title of the page: it names no versions of the game */
const NO_VERSIONS: VersionId[] = []

interface Props {
	path?: string
	/** The view of the dimension, for example densities. `pack` is the page of a data pack and `about` the page about the editor. Without it the home tab is open. */
	demo?: string
	/** From the address of the page: ?custom=… is a data pack of your own, and ?version=26.3&pack=example an example data pack */
	custom?: string
	version?: string
	pack?: string
	/** The id of the dimension of the data pack that is open */
	dimension?: string
	/** How an example dimension was opened before examples were data packs: ?version=1.19.2&preset=compact/rim */
	preset?: string
}
export function Graph({ demo, custom: customParam, version: versionParam, pack: packParam, dimension: dimensionParam, preset: presetParam }: Props) {
	const { locale } = useLocale()
	const { actualTheme, changeTheme } = useTheme()
	// The title is the name of the editor alone: no versions of the game behind it
	useTitle(locale('title.graph'), NO_VERSIONS)
	useSaplingIcon()
	const dark = actualTheme === 'dark'
	// The names on the tabs follow the data packs of your own
	useCustomList()
	// Templates from before they told which pools their jigsaw blocks use get that read from their files, once
	useEffect(() => {
		void (async () => {
			for (const meta of listCustom()) {
				const templates = await readTemplatePools(loadPack(meta.key)?.templates ?? {})
				if (templates) mendTemplates(meta.key, templates)
			}
		})()
	}, [])

	let active: TabRef | undefined
	let presetDimension: string | undefined
	if (customParam) {
		active = resolveTab(customTabId(customParam))
	} else if (packParam || presetParam) {
		const has = (v: GraphVersion) => packParam ? v.packs.some(p => p.id === packParam) : v.presets.some(p => p.id === presetParam)
		const version = [findVersion(versionParam), ...GRAPH_VERSIONS].find(v => v !== undefined && has(v))
		const pack = version?.packs.find(p => packParam ? p.id === packParam : p.presets.some(preset => preset.id === presetParam))
		active = version && pack ? resolveTab(exampleTabId(version, pack)) : undefined
		presetDimension = pack?.presets.find(preset => preset.id === presetParam)?.dimensionId
	}
	const activeId = active?.id
	const about = demo === 'about'
	const wantedSub = subOfSlug(demo)

	const [stored, setStored] = useState(readTabs)
	const change = useCallback((next: (prev: OpenPack[]) => OpenPack[]) => {
		setStored(prev => {
			const result = next(prev)
			if (result !== prev) writeTabs(result)
			return result
		})
	}, [])

	// The dimension that is open. An address from before a data pack had several dimensions names none, and means the first one.
	const all = active ? dimensionsOf(active) : []
	const asked = dimensionParam ?? presetDimension
	let dimension: string | undefined
	if (active && !about && demo !== 'pack') {
		dimension = all.find(d => d.id === asked)?.id
		if (dimension === undefined && asked === undefined && wantedSub !== undefined) {
			dimension = stored.find(open => open.id === activeId)?.dims.find(id => all.some(d => d.id === id)) ?? all[0]?.id
		}
	}
	const page = about ? 'about' : !active ? 'home' : dimension === undefined ? 'pack' : 'dimension'
	// From the home tab a dimension opens in the view that was open last
	const sub: Sub = wantedSub ?? (demo === undefined && asked !== undefined ? 'density' : recentSub())

	// What the address opens is in the bar right away, and is remembered just after
	const packs = useMemo(() => {
		const list = stored.flatMap(open => {
			const tab = resolveTab(open.id)
			if (!tab) return []
			const has = dimensionsOf(tab)
			return [{ tab, dimensions: open.dims.flatMap(id => has.filter(d => d.id === id)) }]
		})
		if (!active) return list
		const here = dimensionsOf(active)
		const known = list.find(open => open.tab.id === active!.id)
		if (!known) {
			const opened = openedPack(active).dims
			list.push({ tab: active, dimensions: here.filter(d => opened.includes(d.id) || d.id === dimension) })
		} else if (dimension !== undefined && !known.dimensions.some(d => d.id === dimension)) {
			known.dimensions = [...known.dimensions, ...here.filter(d => d.id === dimension)]
		}
		return list
	}, [stored, activeId, dimension, active && dimensionsOf(active).map(d => d.id).join('\n'), listCustom()])
	useEffect(() => {
		const tab = activeId === undefined ? undefined : resolveTab(activeId)
		if (!tab) return
		change(prev => {
			const known = prev.find(open => open.id === tab.id)
			if (!known) {
				const opened = openedPack(tab)
				return [...prev, dimension === undefined || opened.dims.includes(dimension) ? opened : { ...opened, dims: [...opened.dims, dimension] }]
			}
			if (dimension === undefined || known.dims.includes(dimension)) return prev
			return prev.map(open => open === known ? { ...open, dims: [...open.dims, dimension!] } : open)
		})
	}, [activeId, dimension])

	const gone = !about && ((customParam ?? packParam ?? presetParam) !== undefined && !active)
	// A dimension that the address asks for and that the data pack does not have, for example one that was deleted
	const lost = active !== undefined && page === 'pack' && demo !== 'pack' && asked !== undefined
	useEffect(() => {
		if (page === 'dimension') rememberSub(sub)
		if (gone) route(HOME_HREF, true)
		else if (lost && active) route(packHref(active), true)
	}, [page, sub, gone, lost, activeId])

	const openOf = (id: string) => packs.find(open => open.tab.id === id)
	const closePack = (id: string) => {
		const at = packs.findIndex(open => open.tab.id === id)
		change(prev => prev.filter(open => open.id !== id))
		// Closing forgets the undo history and where the graphs were looked at, like closing a document
		dropSession(`tab:${id}`)
		if (id !== activeId) return
		const left = packs.filter(open => open.tab.id !== id)
		const next = left[Math.min(at, left.length - 1)]
		route(!next ? HOME_HREF : next.dimensions.length > 0 ? tabHref(next.tab, next.dimensions[0].id, sub) : packHref(next.tab))
	}
	const closeDimension = (id: string, dim: string) => {
		const open = openOf(id)
		if (!open) return
		const at = open.dimensions.findIndex(d => d.id === dim)
		change(prev => prev.map(other => other.id === id ? { ...other, dims: other.dims.filter(d => d !== dim) } : other))
		if (id !== activeId || dim !== dimension) return
		// Closing the dimension that is shown goes to the one next to it, and after the last one to the page of the data pack
		const left = open.dimensions.filter(d => d.id !== dim)
		const next = left[Math.min(at, left.length - 1)]
		route(next ? tabHref(open.tab, next.id, sub) : packHref(open.tab))
	}
	const movePack = (id: string, to: number) => {
		const order = packs.map(open => open.tab.id)
		const from = order.indexOf(id)
		if (from < 0 || to === from || to < 0 || to >= order.length) return
		order.splice(to, 0, ...order.splice(from, 1))
		change(prev => order.flatMap(other => prev.filter(open => open.id === other)))
	}
	/** A dimension of a data pack got another id: its tab and the address follow */
	const renamed = useCallback((id: string, from: string, to: string) => {
		moveItemTabs(id, from, to)
		change(prev => prev.map(open => open.id === id ? { ...open, dims: open.dims.map(d => d === from ? to : d) } : open))
	}, [change])

	// Deepslate and the ids of the game are shared by all data packs of a version
	const versionId = page === 'dimension' ? active?.version.id : undefined
	const { value: env, error: envError } = useLoaded(versionId ?? '', async () => versionId ? loadEnv(versionId) : undefined)
	const { value: vanillaIds } = useLoaded(versionId ?? '', async () => versionId ? fetchRegistries(versionId) : undefined)

	const index = all.findIndex(d => d.id === dimension)
	return <main class="gx">
		<div class="gx-appbar" role="banner">
			<Link class={`gx-brand${about ? ' is-active' : ''}`} href={ABOUT_HREF} aria-label="PoplarGen: about this editor" data-tip="About PoplarGen" data-tip-side="bottom">
				<Sapling />
				<span class="gx-brand-name">PoplarGen</span>
			</Link>
			<TabStrip packs={packs} active={about ? undefined : activeId} dimension={dimension} home={page === 'home'} sub={sub}
				onClosePack={closePack} onCloseDimension={closeDimension} onMove={movePack} />
			<div class="gx-appbar-actions">
				<Link class={`gx-btn gx-btn-text gx-about-link${about ? ' is-active' : ''}`} href={ABOUT_HREF} aria-current={about ? 'page' : undefined}>
					<span>About</span>
				</Link>
				<a class="gx-iconbtn" href={GITHUB_URL} target="_blank" rel="noreferrer" aria-label="PoplarGen on GitHub" data-tip="PoplarGen on GitHub" data-tip-side="bottom">
					{Ico.github}
				</a>
				<IconButton icon={dark ? Ico.sun : Ico.moon} label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
					onClick={() => changeTheme(dark ? 'light' : 'dark')} />
			</div>
		</div>
		{page === 'about' ? <AboutPage />
			: page === 'home' || !active ? <HomePage />
				: page === 'pack' || dimension === undefined
					? (active.kind === 'example'
						? <ExamplePackPage key={active.id} tab={active} />
						: <CustomPackPage key={active.id} tab={active} onRenamed={renamed} />)
					: active.kind === 'example'
						? <ExampleTab key={`${active.id}|${index}`} tab={active} dimension={dimension} sub={sub} env={env} envError={envError} vanillaIds={vanillaIds} dark={dark} onRenamed={renamed} />
						: <CustomTab key={`${active.id}|${index}`} tab={active} dimension={dimension} sub={sub} env={env} envError={envError} vanillaIds={vanillaIds} dark={dark} onRenamed={renamed} />}
	</main>
}

interface TabProps<T extends TabRef> {
	tab: T
	/** The id of the dimension of the data pack that is open */
	dimension: string
	sub: Sub
	env: WorldgenEnv | undefined
	envError: Error | undefined
	vanillaIds: Map<string, string[]> | undefined
	dark: boolean
	/** Tells that a dimension of the data pack got another id */
	onRenamed: (tab: string, from: string, to: string) => void
}

/** A dimension of a data pack that comes with the editor. It is loaded when it is first opened. */
function ExampleTab({ tab, dimension, sub, env, envError, vanillaIds, dark, onRenamed }: TabProps<TabRef & { kind: 'example' }>) {
	const { version, pack } = tab
	const preset = presetOf(tab, dimension)!
	const { value: opened, error } = useLoaded(`${tab.id} ${preset.id}`, () => loadPreset(version, preset), loadedPreset(version, preset))
	// The template pools and templates of the structures of the game take the longest to find, and come after the rest
	const { value: whole, error: piecesError } = useLoaded(`${tab.id} ${preset.id} pieces`, () => loadPresetPieces(version, preset))
	const data = whole ?? opened
	const pieces = whole !== undefined || opened === undefined || !lacksPieces(opened) ? undefined : piecesError ? piecesError.message : 'finding'
	const failed = error ?? envError
	const views = useMemo(() => data ? [data] : [], [data])
	// The other dimensions of the example data pack are only loaded when the whole pack is asked for
	const loadAll = useCallback(() => Promise.all(pack.presets.map(other => loadPreset(version, other))), [version, pack])
	return <>
		<SubTabs tab={tab} dimension={dimension} sub={sub}>
			<span>{preset.group === 'Vanilla' ? 'A dimension of the game, read-only' : `A dimension of the ${pack.label} data pack, read-only`}</span>
			{preset.vanilla && <a href={`${MISODE_SITE_URL}/worldgen/noise-settings/?version=${version.id}&preset=${preset.vanilla}`} target="_blank" rel="noreferrer">Open in Misode's generator</a>}
		</SubTabs>
		{failed
			? <Status title={`${preset.label} could not be loaded`} message={failed.message} />
			: !data
				? <div class="gx-status" role="status">
					<span class="gx-spinner" aria-hidden="true" />
					<p>Loading {preset.label}…</p>
				</div>
				: <ViewBoundary view={sub}>
					<Workspace tab={tab} sub={sub} label={preset.label} name={pack.label} data={data} views={views} loadAll={loadAll} pieces={pieces} env={env} vanillaIds={vanillaIds} dark={dark} onRenamed={onRenamed} />
				</ViewBoundary>}
	</>
}

/** A dimension of a data pack of your own, which this browser remembers */
function CustomTab({ tab, dimension, sub, env, envError, vanillaIds, dark, onRenamed }: TabProps<TabRef & { kind: 'custom' }>) {
	const pack = usePack(tab.meta.key)
	const views = useMemo(() => pack ? viewsOf(pack) : [], [pack])
	const record = pack ? viewOf(pack, dimension) : undefined
	return <>
		<SubTabs tab={tab} dimension={dimension} sub={sub}>
			<span>{views.length > 1 ? `A dimension of your data pack ${tab.meta.name}, remembered by this browser` : 'Your data pack, remembered by this browser'}</span>
		</SubTabs>
		{envError
			? <Status title={`${tab.meta.name} could not be loaded`} message={envError.message} />
			: !pack || !record
				? <Status title={`${dimension} could not be read`} message="What this browser stored of the data pack is missing or damaged." />
				: <ViewBoundary view={sub}>
					<Workspace tab={tab} sub={sub} label={record.id} name={pack.name} data={record} custom={record} views={views} extraFiles={pack.extraFiles} env={env} vanillaIds={vanillaIds} dark={dark} onRenamed={onRenamed} />
				</ViewBoundary>}
	</>
}

/** Why a dimension of a data pack cannot have an id, when it cannot. `except` is the dimension that has it already. */
function dimensionProblemOf(views: AnyDimension[], format: GraphFormat, id: string, except?: string) {
	if (!isValidId(id)) return 'An id is a namespace and a name with a colon in between, in lowercase letters, digits and underscores. For example custom:floating_islands'
	if (id !== except && views.some(view => view.id === id)) return `This data pack already has a dimension ${id}.`
	// Since 26.3 the rule of a dimension is a file under the id of the dimension, next to the rules that have an id
	if (id !== except && format === 'modern' && views.length > 0 && id in views[0].rules) return `This data pack has a ${ruleName(format)} ${id}. The rule of the dimension would be stored under the same id, so pick another one.`
	return undefined
}

function count(n: number, one: string, many: string) {
	return `${n === 0 ? 'no' : n} ${n === 1 ? one : many}`
}

/** What the page of a data pack says about one of its dimensions: how high it is, and how much is cut out of it and placed on it */
function describeDimension(view: AnyDimension) {
	const min = Number(view.dimensionType?.min_y ?? 0)
	const height = Number(view.dimensionType?.height ?? 256)
	return `Y ${min} to ${min + height - 1} · ${count(view.carving.length, 'carver', 'carvers')} · ${count(view.structuring.length, 'structure', 'structures')} · ${count(view.decoration.length, 'placed feature', 'placed features')}`
}

/** The page of an example data pack: what it is, and its dimensions */
function ExamplePackPage({ tab }: { tab: TabRef & { kind: 'example' } }) {
	const { version, pack } = tab
	// The extra files come with the dimensions, whose files are only read once something asks for them
	const { value: exampleFiles } = useLoaded(`${tab.id} extra files`, () => Promise.all(pack.presets.map(async preset => ({ dimension: preset.dimensionId, files: await preset.files?.() ?? [] }))))
	return <DimensionsHome version={version} tab={tab} name={pack.label} about={pack.about} editable={false} exampleFiles={exampleFiles}
		dimensions={pack.presets.map(preset => ({ id: preset.dimensionId, label: preset.label, caption: preset.group === 'Vanilla' ? `${preset.dimensionId} · a dimension of the game` : preset.dimensionId }))}
		onOpen={id => route(tabHref(tab, id))} />
}

/** The page of a data pack of your own: its name, its dimensions, and where dimensions are added to it */
function CustomPackPage({ tab, onRenamed }: { tab: TabRef & { kind: 'custom' }, onRenamed: (tab: string, from: string, to: string) => void }) {
	const { version } = tab
	const { format } = version
	const key = tab.meta.key
	const pack = usePack(key)
	const views = useMemo(() => pack ? viewsOf(pack) : [], [pack])
	if (!pack || views.length === 0) return <Status title={`${tab.meta.name} could not be read`} message="What this browser stored of the data pack is missing or damaged." />
	const own = ownOf(views[0], format)
	const problemOf = (id: string, except?: string) => dimensionProblemOf(views, format, id, except)
	// The graphs that were open name things by the ids that they had. They are made again from what is stored.
	const forgetGraphs = () => dropSession(`tab:${tab.id}`)

	const create = (id: string, template: AnyDimension | undefined) => {
		if (problemOf(id) !== undefined) return
		if (template) {
			// A copy brings what it refers to of where it comes from, as far as the pack does not have that yet
			const plan = planDimension(template, format, id, own)
			addDimension(key, plan.dimension, {
				noises: plan.add.noises, densityFunctions: plan.add.densities, rules: plan.add.rules, carvers: plan.add.carvers,
				templates: plan.add.templates, pools: plan.add.pools, structures: plan.add.structures, features: plan.add.features, placers: plan.add.placers,
				densityDocs: plan.densityDocs, ruleDocs: plan.ruleDocs,
			})
			// A copy of a template of the game or of an example needs its file from here on
			for (const meta of Object.values(plan.add.templates)) void keepTemplateFile(meta.hash)
			// The extra files that the original comes with come along, as far as the pack has nothing at their paths
			const files = extraFilesFor(template.extraFiles ?? [], template.id, id)
			if (files.length > 0) updatePack(key, now => ({ extraFiles: withExtraFiles(now.extraFiles, files) }))
		} else {
			// A dimension that starts empty shows nothing of the pack until something is made in it or linked to it
			addDimension(key, { ...blankDimension(format, id, version.id), shows: showsAll(blankDimension(format, id, version.id)) })
		}
		route(tabHref(tab, id, 'dimension'))
	}
	const duplicate = (id: string) => {
		const original = viewOf(pack, id)
		if (!original) return undefined
		const copy = freeItemId(`${id}_copy`, other => problemOf(other) !== undefined)
		// A copy in the same pack shows the same things: they are linked, not copied
		addDimension(key, { ...planDimension(original, format, copy, own).dimension, shows: original.shows }, {}, id)
		return copy
	}
	const remove = (id: string) => {
		if (views.length < 2) return
		forgetGraphs()
		removeDimension(key, id)
	}
	const rename = (from: string, to: string) => {
		if (from === to || problemOf(to, from) !== undefined) return
		updateCustom(key, from, record => withDimensionId(record, format, to))
		forgetGraphs()
		onRenamed(tab.id, from, to)
	}
	return <DimensionsHome version={version} tab={tab} name={pack.name} editable startedFrom={pack.template} views={views}
		dimensions={views.map(view => ({ id: view.id, label: view.id, caption: describeDimension(view) }))}
		problemOf={problemOf} onOpen={id => route(tabHref(tab, id))} onCreate={create} onDelete={remove} onRename={rename}
		onMove={(from, to) => moveDimension(key, from, to)} onDuplicate={duplicate}
		onName={next => updatePack(key, { name: next })}
		extraFiles={pack.extraFiles} onExtraFiles={files => updatePack(key, { extraFiles: files })} />
}

/**
 * Shows what went wrong when a view cannot be drawn. Without it, a view that fails is left half-drawn
 * on the page, on top of the view that was open before.
 */
class ViewBoundary extends Component<{ view: Sub, children: ComponentChildren }, { error?: Error }> {
	static getDerivedStateFromError(error: unknown) {
		return { error: error instanceof Error ? error : new Error(String(error)) }
	}

	componentDidUpdate(previous: { view: Sub }) {
		// Another view gets its own chance
		if (previous.view !== this.props.view && this.state.error) this.setState({ error: undefined })
	}

	componentDidCatch(error: unknown) {
		console.error(error)
	}

	render() {
		const { error } = this.state
		return error ? <Status title="This view could not be shown" message={error.message} /> : this.props.children
	}
}

function Status({ title, message }: { title: string, message: string }) {
	return <div class="gx-status" role="alert">
		<h2>{title}</h2>
		<p>{message}</p>
		<button type="button" class="gx-btn gx-btn-tonal" onClick={() => location.reload()}>
			<span>Try again</span>
		</button>
	</div>
}

const SUB_TABS: { sub: Sub, label: (rule: string) => string, icon: keyof typeof Ico }[] = [
	{ sub: 'noise', label: () => 'Noise', icon: 'wave' },
	{ sub: 'density', label: () => 'Densities', icon: 'graph' },
	{ sub: 'material', label: rule => `${titleOf(rule)}s`, icon: 'flow' },
	{ sub: 'carver', label: () => 'Carvers', icon: 'cave' },
	{ sub: 'template', label: () => 'Templates', icon: 'template' },
	{ sub: 'feature', label: () => 'Features', icon: 'tree' },
	{ sub: 'placer', label: () => 'Placers', icon: 'scatter' },
	{ sub: 'structure', label: () => 'Structures', icon: 'structure' },
	{ sub: 'dimension', label: () => 'Dimension', icon: 'globe' },
	{ sub: 'view', label: () => 'View', icon: 'cube' },
	{ sub: 'export', label: () => 'Export', icon: 'download' },
]

/** "material rule" as the name of a tab: Material Rule */
function titleOf(text: string) {
	return text.split(' ').map(word => `${word[0].toUpperCase()}${word.slice(1)}`).join(' ')
}

interface SubTabsProps {
	tab: TabRef
	/** The id of the dimension that is open */
	dimension: string
	sub: Sub
	children?: ComponentChildren
}
/** The views of the dimension that is open, and a note about where it comes from */
function SubTabs({ tab, dimension, sub, children }: SubTabsProps) {
	const rule = ruleName(tab.version.format)
	return <div class="gx-subbar">
		<nav class="gx-tabs" aria-label="Views of the dimension">
			{SUB_TABS.map(item => <Link key={item.sub} href={tabHref(tab, dimension, item.sub)} class={sub === item.sub ? 'is-active' : ''} aria-current={sub === item.sub ? 'page' : undefined}>
				{Ico[item.icon]}
				<span>{item.label(rule)}</span>
			</Link>)}
		</nav>
		<p class="gx-subbar-note">{children}</p>
	</div>
}

/** What stays while a tab is open, also when another tab is looked at in between */
interface TabSession {
	/**
	 * The graphs that were opened, under `density:` or `material:` and their id.
	 * The final density and the rule of the noise settings have an empty id.
	 */
	stores: Map<string, GraphStore>
	/** Where each graph was looked at */
	views: Map<string, ViewMemo>
	/** The terrain that features are shown on */
	terrain: TerrainMemory
}

/** Where a data pack keeps each kind of thing */
const FIELD = RECORD_FIELD

/** How each kind of thing is called and explained */
function describeKind(kind: ItemKind, format: GraphFormat, versionLabel: string) {
	const rule = ruleName(format)
	switch (kind) {
		case 'noise': return {
			noun: 'noise', title: 'Noises', icon: 'wave' as const, base: 'noise', open: 'Open noises',
			caption: 'Sampled by density functions and rules',
			intro: 'Noises are the random patterns that terrain is made of. Density functions sample them, and rules can use them to mix blocks.',
		}
		case 'density': return {
			noun: 'density function', title: 'Densities', icon: 'graph' as const, base: 'density', open: 'Open density functions',
			caption: 'Used through a Reference node',
			intro: 'The final density of a dimension is its terrain. Other density functions have an id, and are used in graphs through a Reference node.',
			main: { label: 'Final density', caption: 'The terrain of the dimension: solid where it is positive, air where it is negative', hint: 'The terrain of the dimension. Always open.' },
		}
		case 'material': return {
			noun: rule, title: `${titleOf(rule)}s`, icon: 'flow' as const, base: 'rule', open: `Open ${rule}s`,
			caption: 'Used through a Run rule step',
			intro: `The ${rule} of a dimension chooses its blocks. Other rules have an id, and are run from a flowchart with a Run rule step.${format === 'modern' ? '' : ` Minecraft ${versionLabel} has no rules with an id, so they are copied into the surface rule when the data pack is exported.`}`,
			main: { label: titleOf(rule), caption: 'Chooses the blocks of the terrain', hint: `The ${rule} of the dimension. Always open.` },
		}
		case 'carver': return {
			noun: 'carver', title: 'Carvers', icon: 'cave' as const, base: 'caves', open: 'Open carvers',
			caption: 'Cuts caves or canyons out of the terrain',
			intro: `A carver cuts caves or canyons out of the terrain after it is shaped, and before features are placed on it.${format === 'modern' ? '' : ` Minecraft ${versionLabel} calls it a configured carver.`} A carver does nothing by itself. A dimension uses the carvers that are in the list on its Dimension tab.`,
		}
		case 'template': return {
			noun: 'template', title: 'Templates', icon: 'template' as const, base: 'template', open: 'Open templates',
			caption: 'A build that was saved as a structure file',
			intro: `A template is something that was built in the game and saved with a structure block: its blocks, together with what is inside of them, such as the items of a chest or the command of a command block. Templates are made in the game and only looked at here. A template pool lists them as the pieces of a structure.${format === 'modern' ? ' A feature of the type Template places one by itself.' : ''}`,
		}
		case 'pool': return {
			noun: 'template pool', title: 'Template pools', icon: 'pool' as const, base: 'pool', open: 'Open template pools',
			caption: 'A list of pieces for jigsaw blocks to pick from',
			intro: 'A template pool is a list of templates with a weight each. The jigsaw blocks inside of a template name a pool, and the game attaches a piece of that pool there. A structure names the pool that its first piece comes from.',
		}
		case 'structure': return {
			noun: 'structure', title: 'Structures', icon: 'structure' as const, base: 'structure', open: 'Open structures',
			caption: 'Something large that the game builds here and there',
			intro: 'A structure is something large that the game builds here and there in the world, such as a village. The ones that are made here are of the type jigsaw: they start with a piece from a template pool and grow from the jigsaw blocks of every piece. A structure does nothing by itself. A dimension generates the structures that are in the list on its Dimension tab, which also says how far apart they are.',
		}
		case 'feature': return {
			noun: 'feature', title: 'Features', icon: 'tree' as const, base: 'feature', open: 'Open features',
			caption: 'Generated where a placer puts it',
			intro: `A feature is something that is generated in one spot: a tree, a vein of ore, a patch of flowers.${format === 'modern' ? '' : ` Minecraft ${versionLabel} calls it a configured feature.`} A feature does nothing by itself. A placer decides where and how often it is generated.`,
		}
		case 'placer': return {
			noun: 'placer', title: 'Placers', icon: 'scatter' as const, base: 'placer', open: 'Open placers',
			caption: 'Places a feature in every chunk',
			intro: 'A placer is what the game calls a placed feature: a feature together with where and how often it is placed in every chunk. A dimension generates the placers that are in the list on its Dimension tab.',
		}
	}
}

const EMPTY_RULE = { type: 'minecraft:sequence', sequence: [] }
/** What the world view shows of structures when what the game has of them could not be loaded */
const NO_STRUCTURING: DimensionData['structuring'] = []

/** The structures and pools of a dimension that name a pool: as the pool to start from, or as the pool that takes over */
function poolUsers(data: DimensionData, pool: string): string[] {
	const names = (json: unknown, key: string) => typeof (json as Record<string, unknown> | null)?.[key] === 'string' && fullId((json as Record<string, string>)[key]) === pool
	return [
		...Object.entries(data.structures).filter(([, json]) => names(json, 'start_pool')).map(([id]) => `the structure ${id}`),
		...Object.entries(data.pools).filter(([id, json]) => id !== pool && names(json, 'fallback')).map(([id]) => `the pool ${id}`),
	]
}

/** A list of things by id, without one of them */
function without<T>(items: Record<string, T> | undefined, id: string): Record<string, T> {
	return Object.fromEntries(Object.entries(items ?? {}).filter(([other]) => other !== id))
}

/** The views that list things with an id. Template pools are listed on the view of the templates. */
function isItemSub(sub: Sub): sub is Exclude<ItemKind, 'pool'> {
	return sub === 'noise' || sub === 'density' || sub === 'material' || sub === 'carver' || sub === 'template' || sub === 'structure' || sub === 'feature' || sub === 'placer'
}

/** A list with the item at the place `from` put at the place `to` */
function moved<T>(list: T[], from: number, to: number): T[] {
	if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return list
	const result = [...list]
	result.splice(to, 0, ...result.splice(from, 1))
	return result
}

/** Remembers a graph a moment after it was changed, and right away when it is left */
function useAutosave(store: GraphStore | undefined, save: (doc: GDoc) => void) {
	const latest = useRef(save)
	latest.current = save
	useEffect(() => {
		if (!store || store.readOnly) return
		// A graph is saved as what it was opened as. By the time that it is left, another one is open already.
		const target = latest.current
		let timeout: number | undefined
		let saved = store.doc
		const flush = () => {
			timeout = undefined
			if (store.doc === saved) return
			saved = store.doc
			target(saved)
		}
		const unsubscribe = store.subscribe(() => {
			if (store.doc === saved) return
			if (timeout !== undefined) clearTimeout(timeout)
			timeout = window.setTimeout(flush, 400)
		})
		return () => {
			unsubscribe()
			if (timeout !== undefined) {
				clearTimeout(timeout)
				flush()
			}
		}
	}, [store])
}

interface WorkspaceProps {
	tab: TabRef
	sub: Sub
	/** What the dimension is called in sentences */
	label: string
	/** What the data pack is called */
	name: string
	/** The dimension that is open, together with everything that its data pack has with an id */
	data: AnyDimension
	/** That dimension when it is of a data pack of your own, which is the only kind that can be changed */
	custom?: CustomDimension
	/** The data pack as each of its dimensions, as far as they are loaded. Of an example that is only the dimension that is open. */
	views: AnyDimension[]
	/** Loads every dimension of an example data pack, for when the whole pack is exported */
	loadAll?: () => Promise<AnyDimension[]>
	/** The files that a data pack of your own has next to what the editor makes */
	extraFiles?: ExtraFile[]
	/** Set while the template pools and templates of an example are not listed yet: 'finding', or why they could not be found */
	pieces?: string
	env: WorldgenEnv | undefined
	vanillaIds: Map<string, string[]> | undefined
	dark: boolean
	/** Tells that a dimension of the data pack got another id */
	onRenamed: (tab: string, from: string, to: string) => void
}
function Workspace({ tab, sub, label, name, data, custom, views, loadAll, extraFiles, pieces, env, vanillaIds, dark, onRenamed }: WorkspaceProps) {
	const { version } = tab
	const { format } = version
	// The id of the dimension that is open, which is the one that changes are made to
	const dimId = data.id
	// How things are shown stays the same when another dimension is opened, so dimensions can be compared
	const [seed, setSeed] = useSessionState('seed', BigInt(2025))
	// The chunk in the middle of what the previews show of the terrain, which is the same for all of them
	const [chunk, setChunk] = useSessionState<[number, number]>('chunk', [0, 0])
	const newSeed = useCallback(() => {
		setSeed(randomSeed())
		// Another world is looked at somewhere else as well, up to a hundred thousand blocks from its middle
		const anywhere = () => Math.floor(Math.random() * (2 * FARTHEST_CHUNK + 1)) - FARTHEST_CHUNK
		setChunk([anywhere(), anywhere()])
	}, [setSeed, setChunk])
	const editable = custom !== undefined
	const customKey = custom?.key
	const { settings, rule, dimensionType } = data
	const schema = densitySchema(format, false, version.id)
	const namedSchema = densitySchema(format, true, version.id)
	const finalDensity = settings?.noise_router?.final_density ?? 0

	// What the dimension shows of each kind of thing, in the order of its lists
	const shown = useMemo(() => Object.fromEntries((Object.keys(FIELD) as ItemKind[]).map(of => [of, shownIds(data, of)])) as Shows,
		[data.shows, data.noises, data.densityFunctions, data.rules, data.carvers, data.templates, data.pools, data.structures, data.features, data.placers])

	// The tabs inside the views that have several things. What is open is remembered for each dimension.
	const [itemTabs, setItemTabs] = useState(() => readItemTabs(tab.id, dimId))
	const changeItemTabs = useCallback((change: (state: ItemTabState) => ItemTabState) => {
		setItemTabs(prev => {
			const next = change(prev)
			if (next !== prev) writeItemTabs(tab.id, dimId, next)
			return next
		})
	}, [tab.id, dimId])
	const hasMainOf = (of: ItemKind) => of === 'density' || of === 'material'
	const existsOf = (of: ItemKind, id: string) => id === MAIN ? hasMainOf(of) : shown[of].includes(id)
	// The final density and the rule of the noise settings are always open, and things that were deleted are not
	const openOf = (of: ItemKind) => [...(hasMainOf(of) ? [MAIN] : []), ...itemTabs[of].open.filter(id => id !== MAIN && existsOf(of, id))]
	const activeOf = (of: ItemKind) => {
		const wanted = itemTabs[of].active
		return wanted !== null && existsOf(of, wanted) ? wanted : null
	}
	// Template pools are listed below the templates and open next to them. A pool that is shown comes before the template that was.
	const kind: ItemKind | undefined = sub === 'template' ? (activeOf('pool') !== null ? 'pool' : 'template') : isItemSub(sub) ? sub : undefined
	const activeItem = kind === undefined ? null : activeOf(kind)

	const openItem = (id: string, of: ItemKind | undefined = kind) => of && changeItemTabs(state => ({
		...state,
		[of]: { open: state[of].open.includes(id) ? state[of].open : [...state[of].open, id], active: id },
		// Only one of the templates and the pools is shown
		...(of === 'template' ? { pool: { ...state.pool, active: null } } : {}),
	}))
	const closeItem = (id: string, of: ItemKind | undefined = kind) => of && changeItemTabs(state => {
		const before = [...(hasMainOf(of) ? [MAIN] : []), ...state[of].open.filter(other => other !== MAIN && existsOf(of, other))]
		const open = before.filter(other => other !== id)
		const at = before.indexOf(id)
		// Closing the tab that is shown goes to the one next to it, like the tabs at the top
		return { ...state, [of]: { open, active: state[of].active !== id ? state[of].active : open[Math.min(at, open.length - 1)] ?? null } }
	})
	const showHome = () => changeItemTabs(state => sub === 'template'
		? { ...state, template: { ...state.template, active: null }, pool: { ...state.pool, active: null } }
		: kind ? { ...state, [kind]: { ...state[kind], active: null } } : state)

	// Examples are there to look at and to copy from, only data packs of your own can be changed and are remembered.
	// The graphs stay as they are while the tab is open, with their undo history.
	const [session] = useState(() => sessionObject<TabSession>(`tab:${tab.id}`, () => ({ stores: new Map(), views: new Map(), terrain: createTerrainMemory() })))
	session.terrain ??= createTerrainMemory()
	// Every dimension has a final density and a rule of its own, so those are kept by the dimension that they are of
	const slotOf = (id: string) => id === MAIN ? `@${dimId}` : id
	const graphOf = (graph: 'density' | 'material', id: string) => {
		const key = `${graph}:${slotOf(id)}`
		let store = session.stores.get(key)
		if (!store) {
			const doc = graph === 'density'
				? (id === MAIN ? custom?.density ?? densityFromJson(finalDensity, schema) : custom?.densityDocs?.[id] ?? densityFromJson(data.densityFunctions[id], namedSchema))
				: upgradeMaterial(id === MAIN ? custom?.material ?? materialFromJson(rule) : custom?.ruleDocs?.[id] ?? materialFromJson(data.rules[id]))
			store = new GraphStore(doc, !editable)
			session.stores.set(key, store)
		}
		return store
	}
	const lookOf = (key: string) => {
		let memo = session.views.get(key)
		if (!memo) {
			memo = {}
			session.views.set(key, memo)
		}
		return memo
	}
	const densityStore = graphOf('density', MAIN)
	const materialStore = graphOf('material', MAIN)
	const viewMemory = sessionObject('view', createViewMemory)

	// Remember the graph that is open once it is edited, so a reload does not lose work
	const graph = kind === 'density' || kind === 'material' ? kind : undefined
	const activeStore = graph !== undefined && activeItem !== null ? graphOf(graph, activeItem) : undefined
	useAutosave(customKey === undefined ? undefined : activeStore, doc => {
		if (customKey === undefined || graph === undefined || activeItem === null) return
		const id = activeItem
		updateCustom(customKey, dimId, record => {
			if (graph === 'density') {
				if (id === MAIN) return { density: doc }
				// A graph that is still open when its function is deleted is not brought back
				return id in record.densityFunctions ? { densityDocs: { ...record.densityDocs, [id]: doc } } : {}
			}
			if (id === MAIN) return { material: doc }
			return id in record.rules ? { ruleDocs: { ...record.ruleDocs, [id]: doc } } : {}
		})
	})

	// References to the noises, density functions and rules of the data pack only work once they are registered.
	// What an editor shows does not depend on the thing that it edits, so changing that does not compute everything again.
	const own = useMemo(() => ownOf(data, format), [data.noises, data.densityFunctions, data.rules, data.carvers, data.templates, data.pools, data.structures, data.features, data.placers, custom?.densityDocs, custom?.ruleDocs, format])
	// What a dimension of the game lists is what the game has, which is registered already
	const versions = useMemo(() => env ? registerOwn(env, data.fromGame ? NO_OWN : own) : undefined, [env, own, data.fromGame])
	const editedKey = graph === 'density' && activeItem ? `density:${activeItem}` : graph === 'material' && activeItem ? `rule:${activeItem}` : undefined
	const rev = versions === undefined ? undefined
		: Object.entries(versions).filter(([key]) => key !== editedKey).map(([key, n]) => `${key}@${n}`).join(' ')
	const worldgen = useMemo<WorldgenEnv | undefined>(() => env && rev !== undefined ? { ...env, rev } : undefined, [env, rev])

	// What the dropdowns offer: the ids of the game, and those that the dimension shows of its data pack. The biomes are only the one of the dimension.
	const allRegistries = useMemo(() => {
		if (!vanillaIds) return undefined
		const result = new Map(vanillaIds)
		const blocks = new Set<string>()
		collectBlocks(settings, blocks)
		collectBlocks(rule, blocks)
		const extra: Record<string, string[]> = {
			block: [...blocks],
			[registryOf('noise', format)]: shown.noise,
			[registryOf('density', format)]: shown.density,
			[registryOf('material', format)]: shown.material,
		}
		for (const [registry, ids] of Object.entries(extra)) {
			const known = result.get(registry) ?? []
			const added = ids.filter(id => !known.includes(id))
			if (added.length > 0) result.set(registry, [...added, ...known])
		}
		// Before 26.3 the game has no rules with an id, so only the rules of the dimension can be run
		if (format === 'legacy') result.set(registryOf('material', format), shown.material)
		result.set('worldgen/biome', data.biomes)
		return result
	}, [vanillaIds, settings, rule, shown, data.biomes, format])
	// A density function or rule cannot refer to itself, or to something that leads back to it
	const registries = useMemo(() => {
		if (!allRegistries || graph === undefined || !activeItem) return allRegistries
		const circular = circularFor(graph === 'density' ? own.densities : own.rules, activeItem)
		const registry = registryOf(graph, format)
		const result = new Map(allRegistries)
		result.set(registry, (allRegistries.get(registry) ?? []).filter(id => !circular.has(id)))
		return result
	}, [allRegistries, graph, activeItem, own])

	// How the editor shows things. The height range starts as where blocks can be placed in the dimension.
	const [snap, setSnap] = useStoredFlag(SNAP_KEY, false)
	const [limited, setLimited] = useStoredFlag(LIMIT_KEY, false)
	// Sideways the previews reach about one screen to the left and right of what is visible at first.
	// These ranges follow the dimension until they are changed by hand, after that they stay as they were set.
	const [ranges, setRanges] = useSessionState<Partial<Pick<ViewOptions, 'minX' | 'maxX' | 'minY' | 'maxY' | 'minZ' | 'maxZ'>>>('ranges', {})
	const area = useMemo(() => {
		const side = Math.ceil(2.25 * (settings?.noise?.height ?? 256) / 16) * 16
		const minY: number = dimensionType?.min_y ?? settings?.noise?.min_y ?? 0
		const height: number = dimensionType?.height ?? settings?.noise?.height ?? 256
		return { minY, maxY: minY + height - 1, minX: -side, maxX: side, minZ: -side, maxZ: side, ...ranges }
	}, [settings, dimensionType, ranges])
	const [sliders, setSliders] = useState(() => {
		const stored = readJson(SLIDER_KEY)
		return typeof stored?.sliderMin === 'number' && typeof stored?.sliderMax === 'number'
			? { sliderMin: stored.sliderMin as number, sliderMax: stored.sliderMax as number }
			: { sliderMin: -10, sliderMax: 10 }
	})
	const options = useMemo<ViewOptions>(() => ({ snap, limit: limited, ...area, ...sliders }), [snap, limited, area, sliders])
	const changeOptions = useCallback((patch: Partial<ViewOptions>) => {
		const { snap: nextSnap, limit: nextLimit, sliderMin, sliderMax, ...nextArea } = patch
		if (nextSnap !== undefined) setSnap(nextSnap)
		if (nextLimit !== undefined) setLimited(nextLimit)
		if (Object.keys(nextArea).length > 0) setRanges(prev => ({ ...prev, ...nextArea }))
		if (sliderMin !== undefined || sliderMax !== undefined) {
			setSliders(prev => {
				const next = { sliderMin: sliderMin ?? prev.sliderMin, sliderMax: sliderMax ?? prev.sliderMax }
				writeJson(SLIDER_KEY, next)
				return next
			})
		}
	}, [setSnap, setLimited, setRanges])
	const bounds = useMemo<PreviewBounds>(() => {
		const low = Math.min(sliders.sliderMin, sliders.sliderMax)
		const high = Math.max(sliders.sliderMin, sliders.sliderMax)
		return {
			x: span(area.minX, area.maxX),
			z: span(area.minZ, area.maxZ),
			y: limited ? span(area.minY, area.maxY) : undefined,
			slider: { min: low, max: high > low ? high : low + 1 },
		}
	}, [limited, area, sliders])

	const shape = useMemo<NoiseShape>(() => ({
		minY: settings?.noise?.min_y ?? 0,
		height: settings?.noise?.height ?? 256,
		legacyRandom: settings?.legacy_random_source ?? false,
		xzSize: settings?.noise?.size_horizontal ?? 1,
		ySize: settings?.noise?.size_vertical ?? 2,
	}), [settings])

	// The terrain of the rule preview follows the final density
	useStore(densityStore)
	const densityDoc = useStructure(densityStore.doc)
	const settingsText = useMemo(() => JSON.stringify({
		...settings,
		noise_router: { ...settings?.noise_router, final_density: densityToJson(densityDoc, schema) },
		// The rule of your own dimension is a file that only exists once it is exported. Previews apply the rule separately.
		...(editable && format === 'modern' ? { material_rule: EMPTY_RULE } : {}),
	}), [settings, densityDoc, schema, editable, format])

	// A dimension from before every dimension had a biome of its own gets the biome of the game that it used
	const waitsForBiome = custom !== undefined && needsBiome(custom)
	const gameBiome = data.biomes[0]
	useEffect(() => {
		if (!waitsForBiome || customKey === undefined) return
		let cancelled = false
		void fetchGameBiome(version.id, format, gameBiome).then(file => {
			if (!cancelled) updateCustom(customKey, dimId, record => needsBiome(record) ? adoptBiome(record, file) : {})
		})
		return () => {
			cancelled = true
		}
	}, [waitsForBiome, customKey, dimId, gameBiome])

	// Carvers and features are generated by the editor itself. What they refer to of the game is only downloaded for the views that show them.
	const showsStructures = kind === 'pool' || sub === 'structure' || sub === 'dimension' || (sub === 'view' && data.structuring.length > 0)
	const showsFeatures = showsStructures || sub === 'carver' || sub === 'feature' || sub === 'placer' || (sub === 'view' && (data.decoration.length > 0 || data.carving.length > 0))
	const { value: game, error: gameError } = useLoaded(showsFeatures ? `features:${version.id}` : '', async () => showsFeatures ? loadVanillaFeatures(version) : undefined)
	// Whether water freezes and snow falls follows the temperature of the biome of the dimension
	const biomeTemperature = biomeOf(data).file?.temperature
	const temperature = typeof biomeTemperature === 'number' ? biomeTemperature : undefined
	// The files of templates are read when a preview first asks for them, after which the previews are made again
	const templateLoads = useTemplateLoads()
	const templateIds = vanillaIds?.get(registryOf('template', format))
	// What a dimension of the game lists is what the game has, so its previews are made from the game alone.
	// They stay as they are when its lists grow, which they do once its template pools and templates are found.
	const placing = data.fromGame ? NO_OWN : own
	const templateOf = useMemo(() => templateSource(version, placing.templates, templateIds), [version, placing.templates, templateIds, templateLoads])
	const features = useMemo(() => game ? featureDataOf(version, game, placing, temperature, templateOf) : undefined, [game, placing, version, temperature, templateOf])
	// Structures are put together by the editor too. Their pools, processor lists and structure sets are those of the dimension and of the game.
	const { value: gameStructures, error: structuresError } = useLoaded(showsStructures ? `structures:${version.id}` : '', async () => showsStructures ? loadVanillaStructures(version) : undefined)
	const structureData = useMemo(() => features && gameStructures ? structureDataOf(version, gameStructures, placing, features, templateOf) : undefined, [features, gameStructures, placing, version, templateOf])
	// The structures that the dimension can generate: its own first, then those of the game
	const structureIds = useMemo(() => [
		...(data.fromGame ? [] : shown.structure),
		...(vanillaIds?.get(registryOf('structure', format)) ?? []).filter(id => data.fromGame || !shown.structure.includes(id)).sort(),
	], [shown, data.fromGame, vanillaIds, format])
	const ruleText = JSON.stringify(materialToJson(materialStore.doc))
	const terrain = useMemo<TerrainInput>(() => ({ version, env: worldgen, settings: settingsText, rule: ruleText, seed, biome: gameBiome, chunk }), [version, worldgen, settingsText, ruleText, seed, gameBiome, chunk])
	const placerIds = useMemo(() => [
		...shown.placer,
		...(game ? [...game.placed.keys()] : []).filter(id => !shown.placer.includes(id)).sort(),
	], [shown, game])

	// The carvers that the dimension can use: its own first, then those of the game
	const carverIds = useMemo(() => [
		...shown.carver,
		...(vanillaIds?.get(registryOf('carver', format)) ?? []).filter(id => !shown.carver.includes(id)).sort(),
	], [shown, vanillaIds, format])

	// What the forms of features and placers let a field refer to: what the dimension has first, then what the game has
	const known = useMemo(() => game ? {
		[registryOf('feature', format)]: [...shown.feature, ...[...game.features.keys()].filter(id => !shown.feature.includes(id)).sort()],
		[registryOf('placer', format)]: placerIds,
		// A feature can place a template of the dimension, or one of the game
		[registryOf('template', format)]: [...shown.template, ...(vanillaIds?.get(registryOf('template', format)) ?? []).filter(id => !shown.template.includes(id))],
		// A structure starts from a pool, and a pool lists templates and falls back on another pool
		[registryOf('pool', format)]: [...shown.pool, ...(vanillaIds?.get(registryOf('pool', format)) ?? []).filter(id => !shown.pool.includes(id))],
	} : undefined, [game, shown, placerIds, vanillaIds, format])

	const dimensionProblem = (id: string, except?: string) => dimensionProblemOf(views, format, id, except)
	const renameDimension = (to: string) => {
		if (customKey === undefined || dimId === to || dimensionProblem(to, dimId) !== undefined) return
		updateCustom(customKey, dimId, record => withDimensionId(record, format, to))
		// The graphs that are open still name the biome by the old id. They are made again from what is stored.
		session.stores.clear()
		onRenamed(tab.id, dimId, to)
		route(tabHref(tab, to, sub), true)
	}

	if (sub === 'dimension') {
		return <DimensionEditor version={version} data={data} custom={custom} placerIds={placerIds} carverIds={carverIds} structureIds={structureIds} features={features} structures={structureData} featuresError={gameError?.message ?? structuresError?.message}
			idProblem={id => dimensionProblem(id, dimId)} onRename={renameDimension}
			terrain={terrain} memory={session.terrain} dark={dark} onNewSeed={newSeed} onGoTo={setChunk} />
	}
	if (sub === 'export') {
		return <ExportPanel version={version} name={name} dimension={dimId} dimensions={dimensionsOf(tab).map(d => d.id)} views={views} loadAll={loadAll} extraFiles={extraFiles} editable={editable} registries={vanillaIds} onOpen={target => {
			const { kind: of, item } = target
			const where = target.dimension ?? dimId
			if (of !== undefined && item !== undefined) {
				if (where === dimId) {
					openItem(item, of)
				} else {
					// The tabs of another dimension are kept with that dimension
					const state = readItemTabs(tab.id, where)
					writeItemTabs(tab.id, where, {
						...state,
						[of]: { open: state[of].open.includes(item) ? state[of].open : [...state[of].open, item], active: item },
						...(of === 'template' ? { pool: { ...state.pool, active: null } } : {}),
					})
				}
			}
			route(tabHref(tab, where, target.sub))
		}} />
	}
	if (sub === 'view' || kind === undefined) {
		return <ViewEditor version={version} tabKey={`${tab.id}|${dimId}`} label={label} editable={editable} defaultBiome={data.biomes[0]} env={worldgen} registries={allRegistries} material={materialStore} decoration={data.decoration} carving={data.carving} structuring={structuresError ? NO_STRUCTURING : data.structuring} structures={structureData} features={features} settings={settingsText}
			seed={seed} chunk={chunk} onNewSeed={newSeed} dark={dark} memory={viewMemory} />
	}

	const info = describeKind(kind, format, version.label)
	// A thing that other dimensions of the data pack show as well is linked: it is one and the same thing in all of them
	const linkedIn = (of: ItemKind, id: string) => editable ? showingIn(views, of, id).filter(other => other !== dimId) : []
	const KEY = '|'
	const tabsOf = (of: ItemKind) => {
		const about = describeKind(of, format, version.label)
		return openOf(of).map(id => {
			if (id === MAIN) return { id: `${of}${KEY}${id}`, label: about.main?.label ?? '', pinned: true, hint: about.main?.hint, icon: Ico.pin }
			const linked = linkedIn(of, id)
			return {
				id: `${of}${KEY}${id}`, label: id, icon: Ico[about.icon], linked: linked.length > 0,
				hint: linked.length > 0 ? `${id} · linked: ${listed(linked)} ${linked.length === 1 ? 'shows' : 'show'} this same ${about.noun}, so a change here is a change there` : undefined,
			}
		})
	}
	const tabs = sub === 'template' ? [...tabsOf('template'), ...tabsOf('pool')] : tabsOf(kind)
	const kindOfKey = (key: string) => key.slice(0, key.indexOf(KEY)) as ItemKind
	const idOfKey = (key: string) => key.slice(key.indexOf(KEY) + 1)

	// What can be done with the things of one kind. On the Templates view those are two kinds: the templates and the template pools.
	const actionsOf = (of: ItemKind) => {
		const field = FIELD[of]
		// What the game has of this kind, whose ids something of the data pack cannot take
		const ofGame = of === 'material' && format === 'legacy' ? [] : (vanillaIds?.get(registryOf(of, format)) ?? [])
		const create = (id: string, json: unknown) => {
			if (customKey === undefined) return
			// What is new in the data pack is shown by the dimension that it was made in
			updateCustom(customKey, dimId, record => id in record[field] ? {} : { [field]: { ...record[field], [id]: json } })
			openItem(id, of)
		}
		const remove = (id: string) => {
			if (customKey === undefined) return
			closeItem(id, of)
			if (linkedIn(of, id).length > 0) {
				// Another dimension still shows it, so it only goes from this one, and from the lists of this one
				updateCustom(customKey, dimId, record => ({
					shows: { ...record.shows, [of]: record.shows[of].filter(other => other !== id) },
					...(of === 'carver' ? { carving: record.carving.filter(other => other !== id) } : {}),
					...(of === 'placer' ? { decoration: record.decoration.filter(other => other !== id) } : {}),
					...(of === 'structure' ? { structuring: record.structuring.filter(entry => entry.structure !== id) } : {}),
				}))
				return
			}
			session.stores.delete(`${of}:${id}`)
			session.views.delete(`${of}:${id}`)
			// What goes is also no longer in the lists of any dimension
			updateEach(customKey, record => {
				return of === 'noise' ? { noises: without(record.noises, id) }
					: of === 'density' ? { densityFunctions: without(record.densityFunctions, id), densityDocs: without(record.densityDocs, id) }
						: of === 'material' ? { rules: without(record.rules, id), ruleDocs: without(record.ruleDocs, id) }
							// A carver or placer that is deleted is also no longer used by a dimension
							: of === 'carver' ? { carvers: without(record.carvers, id), carving: record.carving.filter(other => other !== id) }
								: of === 'template' ? { templates: without(record.templates, id) }
									: of === 'pool' ? { pools: without(record.pools, id) }
										// A structure that is deleted is also no longer generated by a dimension
										: of === 'structure' ? { structures: without(record.structures, id), structuring: record.structuring.filter(entry => entry.structure !== id) }
											: of === 'feature' ? { features: without(record.features, id) }
												: { placers: without(record.placers, id), decoration: record.decoration.filter(other => other !== id) }
			})
			// The file of a template goes once no data pack has it any more
			if (of === 'template') void sweepTemplates()
		}
		const rename = (id: string, to: string) => {
			if (customKey === undefined || id === to) return
			// Every dimension can refer to it: in its final density, its rule and its lists. Those that show it keep showing it.
			updateEach(customKey, record => id in record[field] && !(to in record[field])
				? { ...renameItem(record, of, id, to, format), shows: { ...record.shows, [of]: record.shows[of].map(other => other === id ? to : other) } }
				: {})
			// The graphs that are open still name the old id. They are made again from what is stored, which has the new one.
			if (of === 'noise' || of === 'density' || of === 'material') session.stores.clear()
			// Where it was looked at stays with it
			const view = session.views.get(`${of}:${id}`)
			if (view) {
				session.views.set(`${of}:${to}`, view)
				session.views.delete(`${of}:${id}`)
			}
			const cameras = session.terrain.cameras
			if (cameras[`${of}:${id}`]) {
				cameras[`${of}:${to}`] = cameras[`${of}:${id}`]
				delete cameras[`${of}:${id}`]
			}
			changeItemTabs(state => ({ ...state, [of]: { open: state[of].open.map(other => other === id ? to : other), active: state[of].active === id ? to : state[of].active } }))
		}
		const move = (from: number, to: number) => {
			if (customKey === undefined) return
			// The order of a list is the order in which this dimension shows it
			updateCustom(customKey, dimId, record => ({ shows: { ...record.shows, [of]: moved(shownIds(record, of), from, to) } }))
		}
		const duplicate = (id: string) => {
			if (customKey === undefined || !(id in data[field])) return undefined
			const copy = freeItemId(`${id}_copy`, other => other in data[field] || ofGame.includes(other))
			updateCustom(customKey, dimId, record => {
				const items = record[field] as Record<string, unknown>
				if (!(id in items)) return {}
				// A graph is copied as it is laid out
				const docs = of === 'density' ? 'densityDocs' : of === 'material' ? 'ruleDocs' : undefined
				const doc = docs && record[docs]?.[id]
				const list = shownIds(record, of)
				const at = list.indexOf(id)
				return {
					[field]: insertAfter(items, id, copy, structuredClone(items[id])),
					...(docs && doc ? { [docs]: { ...record[docs], [copy]: structuredClone(doc) } } : {}),
					// The copy comes right after what it copies in the list of this dimension
					shows: { ...record.shows, [of]: [...list.slice(0, at + 1), copy, ...list.slice(at + 1)] },
				}
			})
			return copy
		}
		const bringOver = (add: Own, id: string) => {
			if (customKey === undefined) return
			updateCustom(customKey, dimId, record => {
				const merged = {
					noises: { ...record.noises, ...add.noises },
					densityFunctions: { ...record.densityFunctions, ...add.densities },
					rules: { ...record.rules, ...add.rules },
					carvers: { ...record.carvers, ...add.carvers },
					templates: { ...record.templates, ...add.templates },
					pools: { ...record.pools, ...add.pools },
					structures: { ...record.structures, ...add.structures },
					features: { ...record.features, ...add.features },
					placers: { ...record.placers, ...add.placers },
				}
				// The dimension shows what came over and everything that it refers to, also what the pack had of that already
				return { ...merged, shows: showingWith({ ...record, ...merged }, format, of, id) }
			})
			// A copy of a template of the game or of an example needs its file from here on
			for (const meta of Object.values(add.templates)) void keepTemplateFile(meta.hash)
			openItem(id, of)
		}
		const link = (id: string) => {
			if (customKey === undefined) return
			// Nothing is copied: this dimension shows the same thing, and what that refers to
			updateCustom(customKey, dimId, record => id in record[field] ? { shows: showingWith(record, format, of, id) } : {})
		}
		// What the other dimensions of the data pack show and this one does not
		const linkable = editable ? Object.keys(data[field]).filter(id => !shown[of].includes(id)).map(id => ({ id, dimensions: showingIn(views, of, id) })) : []
		return { ofGame, create, remove, rename, move, duplicate, bringOver, link, linkable }
	}

	const strip = <ItemTabs label={sub === 'template' ? 'Open templates and template pools' : info.open} tabs={tabs} active={activeItem === null ? null : `${kind}${KEY}${activeItem}`}
		onSelect={key => key === null ? showHome() : openItem(idOfKey(key), kindOfKey(key))} onClose={key => closeItem(idOfKey(key), kindOfKey(key))} />

	if (activeItem === null) {
		const homeOf = (of: ItemKind) => {
			const about = describeKind(of, format, version.label)
			const actions = actionsOf(of)
			// The final density or the rule of the dimension, as it is now
			const mains = about.main === undefined ? [] : [{
				dimension: dimId,
				label: about.main.label,
				caption: about.main.caption,
				json: of === 'density' ? densityToJson(densityStore.doc, schema) : materialToJson(materialStore.doc),
			}]
			return <ItemsHome key={of} kind={of} version={version} tab={tab} dimensionId={dimId} noun={about.noun} icon={Ico[about.icon]} editable={editable} fromGame={data.fromGame === true}
				pieces={of === 'template' || of === 'pool' ? pieces : undefined}
				title={about.title} intro={about.intro} caption={about.caption} captionOf={of === 'template' ? id => describeTemplate(data.templates[id]) : undefined} base={about.base}
				mains={mains} items={shown[of]} here={own} linkedIn={id => linkedIn(of, id)} linkable={actions.linkable}
				vanilla={actions.ofGame} types={vanillaIds?.get(typeRegistryOf(of, format) ?? '')}
				onOpen={id => openItem(id, of)} onOpenMain={() => openItem(MAIN, of)} onCreate={actions.create} onDelete={actions.remove} onImport={actions.bringOver} onLink={actions.link}
				onRename={editable ? actions.rename : undefined} onMove={editable ? actions.move : undefined} onDuplicate={editable ? actions.duplicate : undefined} />
		}
		return <>
			{strip}
			<div class="gx-editor gx-page">
				<div class="gx-page-inner">
					{sub === 'template' ? <>{homeOf('template')}{homeOf('pool')}</> : homeOf(kind)}
				</div>
			</div>
		</>
	}

	const resetLabel = activeItem === MAIN ? 'Reset to how the dimension started' : `Reset to how ${activeItem} started`
	const viewKey = `${kind}:${slotOf(activeItem)}`
	const featuresFailed = gameError?.message
	const structuresFailed = gameError?.message ?? structuresError?.message
	return <>
		{strip}
		{kind === 'noise'
			? <NoiseEditor key={viewKey} id={activeItem} json={data.noises[activeItem]} format={format} editable={editable} env={worldgen} shape={shape} seed={seed} onNewSeed={newSeed}
				onChange={json => customKey !== undefined && updateCustom(customKey, dimId, record => ({ noises: { ...record.noises, [activeItem]: json } }))} />
			: kind === 'template'
				? <TemplateViewer key={viewKey} id={activeItem} meta={data.templates[activeItem]} version={version} fromGame={data.fromGame === true} dark={dark} camera={cameraOf(session.terrain, `template:${activeItem}`)} />
				: kind === 'pool'
					? <PoolEditor key={viewKey} id={activeItem} json={data.pools[activeItem]} version={version} editable={editable} data={structureData} dataError={structuresFailed} known={known}
						usedBy={poolUsers(data, activeItem)}
						onChange={json => customKey !== undefined && updateCustom(customKey, dimId, record => ({ pools: { ...record.pools, [activeItem]: json } }))} />
					: kind === 'structure'
						? <StructureEditor key={viewKey} id={activeItem} json={data.structures[activeItem]} version={version} editable={editable} used={data.structuring.some(entry => entry.structure === activeItem)}
							features={features} structures={structureData} dataError={structuresFailed} known={known} carving={data.carving}
							terrain={terrain} memory={session.terrain} dark={dark} onNewSeed={newSeed}
							onChange={json => customKey !== undefined && updateCustom(customKey, dimId, record => ({ structures: { ...record.structures, [activeItem]: json } }))} />
						: kind === 'carver'
							? <CarverEditor key={viewKey} id={activeItem} json={data.carvers[activeItem]} version={version} editable={editable}
								dimension={dimId} usedBy={views.filter(view => view.carving.includes(fullId(activeItem))).map(view => view.id)}
								data={features} dataError={featuresFailed} terrain={terrain} memory={session.terrain} dark={dark} onNewSeed={newSeed}
								onChange={json => customKey !== undefined && updateCustom(customKey, dimId, record => ({ carvers: { ...record.carvers, [activeItem]: json } }))} />
							: kind === 'feature'
								? <FeatureEditor key={viewKey} id={activeItem} json={data.features[activeItem]} version={version} editable={editable} data={features} dataError={featuresFailed} blocks={vanillaIds?.get('block')} known={known}
									dark={dark} camera={cameraOf(session.terrain, `feature:${activeItem}`)}
									onChange={json => customKey !== undefined && updateCustom(customKey, dimId, record => ({ features: { ...record.features, [activeItem]: json } }))} />
								: kind === 'placer'
									? <PlacerEditor key={viewKey} id={activeItem} json={data.placers[activeItem]} version={version} editable={editable} data={features} dataError={featuresFailed} known={known} carving={data.carving}
										dimension={dimId} usedBy={views.filter(view => view.decoration.includes(fullId(activeItem))).map(view => view.id)}
										terrain={terrain} memory={session.terrain} dark={dark} onNewSeed={newSeed}
										onChange={json => customKey !== undefined && updateCustom(customKey, dimId, record => ({ placers: { ...record.placers, [activeItem]: json } }))} />
									: kind === 'density'
										? <DensityEditor key={viewKey} store={activeStore!} schema={activeItem === MAIN ? schema : namedSchema} format={format} env={worldgen} registries={registries}
											name={activeItem === MAIN ? 'final density' : activeItem} shape={shape} seed={seed} onNewSeed={newSeed}
											preset={activeItem === MAIN ? finalDensity : data.densityFunctions[activeItem]} resetLabel={resetLabel}
											options={options} onOptions={changeOptions} bounds={bounds} viewMemo={lookOf(viewKey)} />
										: <MaterialEditor key={viewKey} store={activeStore!} format={format} env={worldgen} registries={registries} ruleId={activeItem === MAIN ? undefined : activeItem}
											settings={settingsText} seed={seed} onNewSeed={newSeed} preset={activeItem === MAIN ? rule : data.rules[activeItem]} resetLabel={resetLabel}
											defaultBiome={data.biomes[0]} options={options} onOptions={changeOptions} bounds={bounds} dark={dark} viewMemo={lookOf(viewKey)} />}
	</>
}

/** A few things in a sentence: "a", "a and b", "a, b and c" */
function listed(items: string[]) {
	return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}
