/**
 * The structure files that come with the editor, for the templates of its examples. A file is only
 * downloaded once something asks for it.
 */
const offered = new Map<string, () => Promise<Uint8Array>>()
const loading = new Map<string, Promise<Uint8Array>>()

/** Tells where the file with a hash can be had from */
export function offerTemplateFile(hash: string, load: () => Promise<Uint8Array>) {
	if (!offered.has(hash)) offered.set(hash, load)
}

/** The file with a hash when the editor comes with it */
export function bundledTemplateFile(hash: string): Promise<Uint8Array> | undefined {
	const load = offered.get(hash)
	if (!load) return undefined
	let result = loading.get(hash)
	if (!result) {
		result = load()
		// Another try can work when this one did not
		result.catch(() => loading.delete(hash))
		loading.set(hash, result)
	}
	return result
}
