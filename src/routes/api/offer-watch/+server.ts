import type { RequestHandler } from './$types';
import { apiError, apiJson, assertSameOrigin, readJson } from '#lib/server/http.ts';
import {
	getWatchPreferences,
	saveWatchPreferences,
	watchPreferencesSchema
} from '#lib/server/offer-watch-preferences.ts';

export const GET: RequestHandler = async () => {
	try {
		return apiJson(await getWatchPreferences());
	} catch (error) {
		return apiError(error);
	}
};

export const PUT: RequestHandler = async ({ request, url }) => {
	try {
		assertSameOrigin(request, url);
		const input = await readJson(request, watchPreferencesSchema);
		return apiJson(await saveWatchPreferences(input));
	} catch (error) {
		return apiError(error);
	}
};
