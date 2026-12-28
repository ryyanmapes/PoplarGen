/** What the bundler replaces by the files that match a pattern, by their path */
interface ImportMeta {
	glob<T = unknown>(pattern: string, options?: { query?: string, import?: string, eager?: boolean }): Record<string, T>
}
