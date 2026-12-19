import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizePublicCardOffers } from './public-card-offers';

const today = '2026-12-19';
const terms = { amount: [{ amount: 20_000 }], spend: 1_000, days: 90 };
const sample = {
	cardId: 'a'.repeat(32),
	issuer: 'US_BANK',
	name: 'Example card',
	currency: 'US_BANK',
	url: 'https://www.usbank.com/credit-cards/example.html',
	annualFee: 95,
	isBusiness: true,
	isAnnualFeeWaived: true,
	discontinued: false,
	offers: [terms],
	historicalOffers: []
};

describe('public welcome offers', () => {
	it('uses the strongest unexpired offer, then lowest spend, separately from historical terms', () => {
		const [result] = normalizePublicCardOffers(
			[
				{
					...sample,
					offers: [
						{ ...terms, amount: [{ amount: 25_000 }], expiration: '2026-12-18' },
						{ ...terms, spend: 1500 },
						{
							...terms,
							expiration: today,
							details: 'Add an authorized user.',
							referralUrl: 'https://example.org/'
						}
					],
					historicalOffers: [
						{
							...terms,
							amount: [{ amount: 30_000 }],
							spend: 2_000,
							days: 120,
							expiration: '2026-10-01'
						},
						terms
					]
				}
			],
			today
		);
		expect(result).toEqual({
			id: sample.cardId,
			issuer: 'US_BANK',
			name: sample.name,
			business: true,
			currency: 'US_BANK',
			url: sample.url,
			annualFee: 95,
			waived: true,
			current: {
				amount: 20_000,
				spend: 1000,
				days: 90,
				expiration: today,
				details: 'Add an authorized user.'
			},
			previous: { amount: 30_000, spend: 2000, days: 120, expiration: '2026-10-01', details: null }
		});
	});

	it('treats expired alternatives as history and never adds unrelated currency or credits', () => {
		const [result] = normalizePublicCardOffers(
			[
				{
					...sample,
					currency: 'usd',
					offers: [
						{ ...terms, amount: [{ amount: 300 }], expiration: '2026-12-01' },
						{
							...terms,
							amount: [{ amount: 200 }, { currency: 'CHASE', amount: 50000 }],
							credits: [{ value: 1000 }]
						},
						{ ...terms, amount: [{ amount: 500 }], details: 'Referral only.' }
					],
					historicalOffers: [{ ...terms, amount: [{ amount: 35000, currency: 'CHASE' }] }]
				}
			],
			today
		);
		expect(result.currency).toBe('USD');
		expect(result.current).toMatchObject({
			amount: 200,
			details: 'Comparison excludes additional rewards.'
		});
		expect(result.previous).toMatchObject({ amount: 300 });
	});

	it('keeps history unknown without a prior comparable offer and handles any-purchase offers', () => {
		const [result] = normalizePublicCardOffers(
			[
				{
					...sample,
					offers: [{ ...terms, spend: 0.01, details: 'Requires any purchase.' }],
					historicalOffers: [
						{ ...terms, amount: [{ amount: 0 }] },
						{ ...terms, amount: [{ amount: 500, currency: 'USD' }] }
					]
				}
			],
			today
		);
		expect(result.current).toMatchObject({ spend: 0, details: 'Requires any purchase.' });
		expect(result.previous).toBeNull();
	});

	it('ignores malformed, discontinued, expired, duplicate and zero-bonus rows', () => {
		const invalid = [
			null,
			{ ...sample, cardId: '__proto__' },
			{ ...sample, discontinued: true },
			...[
				{ ...terms, amount: [{ amount: 0 }] },
				{ ...terms, expiration: '2026-02-29' },
				{ ...terms, expiration: '2026-12-18' },
				{ ...terms, spend: -1 },
				{ ...terms, days: null },
				{ ...terms, amount: [{ amount: '100000' }] }
			].map((t) => ({ ...sample, offers: [t] }))
		];
		expect(normalizePublicCardOffers(invalid, today)).toEqual([]);
		expect(normalizePublicCardOffers([sample, sample], today)).toHaveLength(1);
	});

	it('only passes direct HTTPS product links from approved hosts', () => {
		const withUsername = new URL(sample.url);
		withUsername.username = 'example';
		for (const url of [
			'http://www.usbank.com/',
			'https://www.usbank.com.example.org/',
			'https://www.usbank.com:8888/',
			withUsername.href,
			'https://www.usbank.com/?ref=example',
			'https://www.usbank.com/referral',
			'data:text/plain,card'
		]) {
			expect(normalizePublicCardOffers([{ ...sample, url }], today)[0]?.url).toBeNull();
		}
	});
});

describe('welcome offer catalog endpoint', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	it('shares one fixed public request, caches successful reads and reports stale data on failure', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(Response.json([sample]))
			.mockResolvedValueOnce(new Response(null, { status: 503 }));
		vi.stubGlobal('fetch', fetchMock);
		const { getPublicCardOffers } = await import('./public-card-offers');
		const [first, concurrent] = await Promise.all([getPublicCardOffers(), getPublicCardOffers()]);
		expect(first).toEqual(concurrent);
		expect(first.stale).toBe(false);
		expect(fetchMock).toHaveBeenCalledWith(
			'https://raw.githubusercontent.com/andenacitelli/credit-card-bonuses-api/master/exports/data.json',
			{ credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal) }
		);
		vi.advanceTimersByTime(3 * 60 * 60 * 1000);
		expect(await getPublicCardOffers()).toEqual(first);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(60 * 60 * 1000);
		expect(await getPublicCardOffers()).toEqual({ ...first, stale: true });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('never resurrects an expired offer at Pacific midnight even when the feed fails', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-20T07:59:30Z'));
		vi.stubGlobal(
			'fetch',
			vi
				.fn()
				.mockResolvedValueOnce(
					Response.json([{ ...sample, offers: [{ ...terms, expiration: today }] }])
				)
				.mockResolvedValueOnce(Response.json([]))
		);
		const { getPublicCardOffers } = await import('./public-card-offers');
		expect((await getPublicCardOffers()).offers).toHaveLength(1);
		vi.advanceTimersByTime(30_000);
		await expect(getPublicCardOffers()).rejects.toMatchObject({ status: 503 });
	});

	it('returns a safe unavailable response for oversized or invalid data, then recovers', async () => {
		const { GET } = await import('../../routes/api/offer-watch/catalog/+server');
		const call = async () => (await GET({} as never)) as Response;
		vi.stubGlobal(
			'fetch',
			vi
				.fn()
				.mockResolvedValueOnce(new Response(' '.repeat(1_000_001) + JSON.stringify([sample])))
				.mockResolvedValueOnce(new Response('<html>temporary error</html>'))
				.mockResolvedValueOnce(Response.json([sample]))
		);
		for (let i = 0; i < 2; i++) {
			const response = await call();
			expect(response.status).toBe(503);
			expect(await response.json()).toEqual({
				error: {
					code: 'OFFERS_UNAVAILABLE',
					message: 'Card offers are temporarily unavailable. Please try again.'
				}
			});
		}
		const restored = await call();
		expect(restored.status).toBe(200);
		expect(restored.headers.get('cache-control')).toContain('no-store');
		expect((await restored.json()).offers).toHaveLength(1);
	});
});
