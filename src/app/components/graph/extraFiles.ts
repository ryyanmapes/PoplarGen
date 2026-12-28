/**
 * A file that a data pack has next to what the editor makes, such as a function, a loot table or a tag:
 * where it goes in the pack, and what it says. The text goes into the pack as it is.
 */
export interface ExtraFile {
	path: string
	text: string
}

/** What was stored as the extra files of a data pack, as far as it can be read */
export function extraFilesOf(stored: unknown): ExtraFile[] {
	if (!Array.isArray(stored)) return []
	return stored.filter(file => typeof file?.path === 'string' && typeof file?.text === 'string').map(file => ({ path: file.path, text: file.text }))
}

/**
 * Why an extra file cannot go into the data pack under its path, when it cannot. `before` are the paths of
 * the extra files that come before it in the list.
 */
export function extraPathProblem(path: string, before: string[] = []): string | undefined {
	const text = path.trim()
	if (text === '') return 'Give the file a path, which is where it goes in the data pack.'
	if (text.includes('\\')) return 'The folders of a path are separated by a forward slash.'
	const parts = text.split('/')
	if (parts.some(part => part === '')) return 'A path has no slash at its start or at its end, and no two slashes in a row.'
	if (parts.some(part => part === '.' || part === '..')) return 'A path cannot have a folder that is called . or ..'
	// eslint-disable-next-line no-control-regex
	if (/[:*?"<>|\x00-\x1f]/.test(text)) return 'A path cannot have a colon, an asterisk, a question mark, a quote, a pipe or angle brackets.'
	if (before.some(other => other.trim() === text)) return 'An extra file before this one has the same path, so this one is left out.'
	return undefined
}

/** Whether the game reads a file as JSON, going by its name */
function isJson(path: string) {
	return /\.(json|mcmeta)$/.test(path.trim())
}

/** Something about an extra file that the game is likely to refuse, although the file goes into the pack as it is */
export function extraFileWarning(file: ExtraFile): string | undefined {
	const path = file.path.trim()
	if (path.startsWith('data/') && !/^[a-z0-9_.\-/]+$/.test(path)) return 'The game only reads files of a data pack whose path is in lowercase letters, digits, underscores, hyphens and dots.'
	if (isJson(path)) {
		try {
			JSON.parse(file.text)
		} catch (e) {
			return file.text.trim() === '' ? 'The game reads this file as JSON, and it is still empty.' : `The game reads this file as JSON, which this is not: ${e instanceof Error ? e.message : String(e)}`
		}
	}
	return undefined
}

/**
 * The extra files of a dimension for a copy of that dimension under another id. A dimension, its biome, its
 * dimension type and its noise settings all go by the id of the dimension, so where the text of a file names that
 * id, such as the biome that a loot table asks about, it names the id of the copy. Paths stay as they are.
 */
export function extraFilesFor(files: ExtraFile[], from: string, to: string): ExtraFile[] {
	if (from === to) return files.map(file => ({ ...file }))
	// The id as a whole, not as the start or the end of another id
	const id = new RegExp(`(?<![a-z0-9_.:/-])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9_./-])`, 'g')
	return files.map(file => ({ path: file.path, text: file.text.replace(id, () => to) }))
}

/** A list of extra files with those of another list that it has no path of yet */
export function withExtraFiles(here: ExtraFile[] | undefined, more: ExtraFile[]): ExtraFile[] {
	const result = [...here ?? []]
	for (const file of more) {
		if (!result.some(other => other.path.trim() === file.path.trim())) result.push(file)
	}
	return result
}

/** The extra files that go into the data pack: the ones with a path that a pack can have, by that path */
export function usableExtraFiles(files: ExtraFile[]): ExtraFile[] {
	const result: ExtraFile[] = []
	for (const file of files) {
		if (extraPathProblem(file.path, result.map(other => other.path)) === undefined) result.push({ path: file.path.trim(), text: file.text })
	}
	return result
}
