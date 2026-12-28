import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ExtraFile } from './extraFiles.js'
import { extraFileWarning, extraPathProblem } from './extraFiles.js'
import { Ico } from './icons.jsx'
import { IconButton } from './ui.jsx'

/** How long after the last key the files are stored. Storing writes the whole data pack. */
const STORE_AFTER = 400
const MIN_ROWS = 3
const MAX_ROWS = 14

/** A file of the list, with a number that tells it from the others while the page is open */
interface Row extends ExtraFile {
	key: number
}

interface Props {
	/** The extra files of the data pack, as they are stored */
	files: ExtraFile[]
	/** The namespace of the data pack, for the example of a path */
	namespace: string
	onChange: (files: ExtraFile[]) => void
}
/**
 * The files of a data pack that the editor has no tab for, on the page of the data pack: each is a path in
 * the pack and the text of the file, which goes into the pack as it is.
 */
export function ExtraFiles({ files, namespace, onChange }: Props) {
	const nextKey = useRef(0)
	const [rows, setRows] = useState<Row[]>(() => files.map(file => ({ ...file, key: nextKey.current++ })))
	const [confirming, setConfirming] = useState<number>()
	// What was typed and is not stored yet
	const pending = useRef<Row[]>()
	const timer = useRef<number>()
	const store = useRef(onChange)
	store.current = onChange
	// The file that was just added, whose path is where typing goes on. It can only take the focus once it is on the page.
	const fresh = useRef<number>()
	const list = useRef<HTMLElement>(null)
	useLayoutEffect(() => {
		if (fresh.current === undefined) return
		const input = list.current?.querySelector<HTMLInputElement>(`[data-extra="${fresh.current}"] .gx-extra-path input`)
		fresh.current = undefined
		input?.focus()
	}, [rows.length])

	const flush = () => {
		window.clearTimeout(timer.current)
		if (!pending.current) return
		const next = pending.current
		pending.current = undefined
		store.current(next.map(({ path, text }) => ({ path, text })))
	}
	// Nothing that was typed is lost when the page is left before it was stored
	useEffect(() => {
		window.addEventListener('pagehide', flush)
		return () => {
			window.removeEventListener('pagehide', flush)
			flush()
		}
	}, [])

	const change = (next: Row[], now = false) => {
		setRows(next)
		pending.current = next
		window.clearTimeout(timer.current)
		if (now) flush()
		else timer.current = window.setTimeout(flush, STORE_AFTER)
	}
	const edit = (key: number, patch: Partial<ExtraFile>) => change(rows.map(row => row.key === key ? { ...row, ...patch } : row))
	const add = () => {
		const key = nextKey.current++
		fresh.current = key
		setConfirming(undefined)
		change([...rows, { key, path: '', text: '' }], true)
	}
	const remove = (key: number) => {
		setConfirming(undefined)
		change(rows.filter(row => row.key !== key), true)
	}

	return <section class="gx-items" aria-label="Extra files" ref={list}>
		<div class="gx-items-head">
			<h2>Extra files</h2>
			<p>
				Files that go into the data pack as they are written here, next to the files that the editor makes: functions, loot tables, tags and whatever else the editor has no tab for.
				Each is a path in the data pack and the text of the file. They are in every download of this data pack.
			</p>
		</div>

		{rows.map((row, index) => {
			const typed = row.path.trim() !== '' || row.text !== ''
			const problem = extraPathProblem(row.path, rows.slice(0, index).map(other => other.path))
			const warning = problem === undefined ? extraFileWarning(row) : undefined
			const name = row.path.trim() || 'the new file'
			const lines = row.text.split('\n').length
			return <section key={row.key} class="gx-card gx-extra" data-extra={row.key} aria-label={`Extra file ${row.path.trim() || index + 1}`}>
				<div class="gx-extra-head">
					<label class="gx-new-field gx-extra-path">
						<span>Path</span>
						<input class={`gx-input gx-mono${typed && problem ? ' is-invalid' : ''}`} type="text" autocomplete="off" spellcheck={false}
							aria-invalid={typed && problem !== undefined} placeholder={`data/${namespace}/function/tick.mcfunction`} value={row.path}
							onInput={e => edit(row.key, { path: (e.target as HTMLInputElement).value })} onBlur={flush} />
					</label>
					{confirming === row.key
						? <div class="gx-dim-confirm" role="group" aria-label={`Delete ${name}?`}>
							<span>Delete for good?</span>
							<button type="button" class="gx-btn gx-btn-danger" onClick={() => remove(row.key)}>
								<span>Delete</span>
							</button>
							<button type="button" class="gx-btn gx-btn-text" onClick={() => setConfirming(undefined)}>
								<span>Keep</span>
							</button>
						</div>
						// A file without text is gone at once, since nothing is lost with it
						: <IconButton icon={Ico.trash} label={`Delete ${name}`} tipSide="left" onClick={() => row.text.trim() === '' ? remove(row.key) : setConfirming(row.key)} />}
				</div>
				{typed && problem && <p class="gx-field-error" role="alert">{problem}</p>}
				<textarea class="gx-input gx-mono gx-textarea" rows={Math.min(MAX_ROWS, Math.max(MIN_ROWS, lines))} spellcheck={false} autocomplete="off"
					aria-label={`Text of ${name}`} placeholder="The text of the file" value={row.text}
					onInput={e => edit(row.key, { text: (e.target as HTMLTextAreaElement).value })} onBlur={flush} />
				{warning && <p class="gx-field-error" role="alert">{warning}</p>}
			</section>
		})}

		<div class="gx-extra-add">
			<button type="button" class="gx-btn gx-btn-tonal" onClick={add}>
				{Ico.plus}
				<span>Add a file</span>
			</button>
		</div>
		<p class="gx-muted">
			{rows.length === 0 ? 'This data pack has no extra files. ' : ''}
			A path starts at the top of the data pack, where pack.mcmeta is: the function {namespace}:tick is the file data/{namespace}/function/tick.mcfunction.
			A file with the path of a file that the editor makes takes its place. Extra files are not checked on the Export tab, except that JSON has to be JSON.
		</p>
	</section>
}

interface ExampleProps {
	/** The extra files of an example data pack, by the dimension that they come with */
	groups: { dimension: string, files: ExtraFile[] }[]
}
/** The extra files of an example data pack on its page, which can be read and copied and not changed */
export function ExampleExtraFiles({ groups }: ExampleProps) {
	return <section class="gx-items" aria-label="Extra files">
		<div class="gx-items-head">
			<h2>Extra files</h2>
			<p>
				Files that go into the data pack as they are written here, next to the files that the editor makes: functions, loot tables, tags and whatever else the editor has no tab for.
				Each comes with one of the dimensions, and is in the download of that dimension and of the whole data pack. A data pack of your own that starts from the dimension gets them too.
			</p>
		</div>
		{groups.flatMap(({ dimension, files }) => files.map(file => <section key={`${dimension} ${file.path}`} class="gx-card gx-extra" aria-label={`Extra file ${file.path}`}>
			<div class="gx-extra-head">
				<label class="gx-new-field gx-extra-path">
					<span>Path · comes with {dimension}</span>
					<input class="gx-input gx-mono" type="text" readOnly spellcheck={false} value={file.path} />
				</label>
			</div>
			<textarea class="gx-input gx-mono gx-textarea" rows={Math.min(MAX_ROWS, Math.max(MIN_ROWS, file.text.split('\n').length))} readOnly spellcheck={false}
				aria-label={`Text of ${file.path}`} value={file.text} />
		</section>))}
	</section>
}
