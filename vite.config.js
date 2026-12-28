import preact from '@preact/preset-vite'
import html from '@rollup/plugin-html'
import { env } from 'process'
import { defineConfig } from 'vite'
import { viteStaticCopy } from 'vite-plugin-static-copy'
const English = require('./src/locales/en.json')

export default defineConfig({
	server: {
		port: 3000,
	},
	resolve: {
		alias: [
			{ find: 'react', replacement: 'preact/compat' },
			{ find: 'react-dom/test-utils', replacement: 'preact/test-utils' },
			{ find: 'react-dom', replacement: 'preact/compat' },
			{ find: 'react/jsx-runtime', replacement: 'preact/jsx-runtime' },
		],
	},
	optimizeDeps: {
		esbuildOptions: {
			target: 'es2021',
		},
	},
	build: {
		sourcemap: true,
		target: 'es2021',
		rollupOptions: {
			plugins: [
				// PoplarGen is the whole site: a page per address of the editor, and the same page for an address that does not exist, which leads to the editor
				...['404.html', ...['graph', 'graph/about', 'graph/pack', 'graph/dimension', 'graph/noise', 'graph/densities', 'graph/material-rules', 'graph/carvers', 'graph/templates', 'graph/pools', 'graph/features', 'graph/placers', 'graph/structures', 'graph/view', 'graph/export', 'graph/final-density', 'graph/material-rule'].map(id => `${id}/index.html`)].map(fileName => html({
					fileName,
					title: English['title.graph'],
					template,
				})),
			],
		},
	},
	json: {
		stringify: true,
	},
	define: {
		__LATEST_VERSION__: env.latest_version,
	},
	plugins: [
		preact(),
		viteStaticCopy({
			targets: [
				{ src: 'src/styles/giscus.css', dest: 'assets' },
				{ src: 'src/styles/giscus-burn.css', dest: 'assets' },
			],
		}),
	],
})

function template({ files, title }) {
	const source = files.html.find(f => f.fileName === 'index.html').source
	return source.replace(/<title>.*<\/title>/, `<title>${title}</title>`)
}
