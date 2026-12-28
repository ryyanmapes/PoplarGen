import type { ComponentChildren } from 'preact'
import { DEEPSLATE_URL, GITHUB_URL, MISODE_URL } from './links.js'

/** A link to another site, or plain text as long as the address is not known */
function Outside({ href, children }: { href: string, children: ComponentChildren }) {
	return href === '' ? <>{children}</> : <a href={href} target="_blank" rel="noreferrer">{children}</a>
}

/** What the editor is and who made it. The text is the project's own description, word for word. */
export function AboutPage() {
	return <div class="gx-home-page gx-about">
		<div class="gx-home-inner">
			<div class="gx-home-head">
				<h1>About PoplarGen</h1>
			</div>
			<section class="gx-card gx-about-text">
				<p>PoplarGen is an online worldgen editor for Minecraft.</p>
				<p>
					It was architected by Autumn Mapes and programmed by Fable 5.2. It is based heavily on <Outside href={MISODE_URL}>Misode's Generators</Outside> and
					the <Outside href={DEEPSLATE_URL}>Deepslate Minecraft world viewer</Outside>.
				</p>
				<p>PoplarGen is open-source on <Outside href={GITHUB_URL}>Github</Outside>.</p>
				<p>PoplarGen currently only supports Minecraft 1.19.2, 26.3, and 26.4.1. Dimensions with multiple biomes are not yet supported.</p>
			</section>
		</div>
	</div>
}
