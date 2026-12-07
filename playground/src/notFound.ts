/**
 * The static not-found page GitHub Pages serves for an unknown path. It runs no
 * app code, so its only job is to send the reports directory, which GitHub Pages
 * reaches as `404` without the trailing slash, to the page it serves for it.
 */
export function reportsDirectoryUrl(pathname: string, search = '', hash = ''): string | undefined {
	if (!pathname.endsWith('/reports')) {
		return undefined;
	}

	return `${pathname}/${search}${hash}`;
}

const target = reportsDirectoryUrl(location.pathname, location.search, location.hash);

if (target) {
	// fallow-ignore-next-line security-sink -- the target is the page's own pathname plus its own search and hash, so it is a relative path on this origin and never another host or a javascript URL
	location.replace(target);
}
