import type { RequestHandler } from './$types';
import { apiError, apiJson } from '#lib/server/http.ts';
import { getPublicCardOffers } from '#lib/server/public-card-offers.ts';

export const GET: RequestHandler = async () => {
	try {
		return apiJson(await getPublicCardOffers());
	} catch (error) {
		return apiError(error);
	}
};
