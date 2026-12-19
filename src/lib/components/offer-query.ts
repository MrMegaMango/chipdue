import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { page } from '$app/state';

// Keep the comparison linkable without resetting scroll position or focus.
export function setOfferOption(key: 'sort' | 'source', value: string) {
	const params = new URLSearchParams(page.url.search);
	if (value) params.set(key, value);
	else params.delete(key);
	return goto(resolve('/churns') + '?' + params.toString(), {
		reset: false,
		replace: true,
		state: page.state
	});
}
