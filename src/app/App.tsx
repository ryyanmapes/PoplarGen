import type { RouterOnChangeArgs } from 'preact-router'
import { route, Router } from 'preact-router'
import { useEffect } from 'preact/hooks'
import '../styles/global.css'
import '../styles/nodes.css'
import { HOME_HREF } from './components/graph/dimensions.js'
import { Graph } from './pages/Graph.jsx'
import { getPath } from './Utils.js'

// PoplarGen is the whole site: the main page and every address that is not the editor's open the editor.
// Done before the router reads the address, so that nothing else is shown first.
if (!getPath(location.pathname).startsWith(HOME_HREF)) {
	history.replaceState(null, '', HOME_HREF)
}

export function App() {
	const changeRoute = (_: RouterOnChangeArgs) => {
		window.dispatchEvent(new CustomEvent('replacestate'))
	}

	return <Router onChange={changeRoute}>
		<Graph path="/graph/:demo?" />
		<ToEditor default />
	</Router>
}

/** Where a link within the page ends up when it leads to an address that the editor does not have */
function ToEditor(_: { default: true }) {
	useEffect(() => {
		route(HOME_HREF, true)
	}, [])
	return null
}
