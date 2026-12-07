import { afterEach, expect, test, vi } from 'vitest';

import notFoundPage from '../404.html?raw';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

test('the static page loads the redirect module', () => {
	expect(notFoundPage).toContain('<script type="module" src="/src/notFound.ts"></script>');
});

test('the page keeps a path that is not the reports directory', async () => {
	const replace = vi.fn();

	vi.stubGlobal('location', { pathname: '/utilize-schema/missing', search: '', hash: '', replace });
	const { reportsDirectoryUrl } = await import('./notFound');

	expect(reportsDirectoryUrl('/utilize-schema/missing')).toBeUndefined();
	expect(replace).not.toHaveBeenCalled();
});

test('the page sends a reports path without its trailing slash to the directory', async () => {
	const replace = vi.fn();

	vi.stubGlobal('location', {
		pathname: '/utilize-schema/reports',
		search: '?report=tests',
		hash: '#summary',
		replace,
	});
	await import('./notFound');

	expect(replace).toHaveBeenCalledWith('/utilize-schema/reports/?report=tests#summary');
});
