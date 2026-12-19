import { describe, expect, it } from 'vitest';
import { compareSchwabOffers, schwabOffers } from './schwab-offers';

describe('Schwab offer evidence', () => {
	it('keeps published tiers distinct from personal negotiations and illustrative targets', () => {
		const published = schwabOffers.filter((offer) => offer.kind === 'public');
		expect(published.map(({ deposit, bonus }) => [deposit, bonus])).toEqual([
			[50, 50],
			[25_000, 100],
			[50_000, 300],
			[100_000, 500],
			[500_000, 1_000]
		]);
		for (const offer of schwabOffers) {
			expect(new URL(offer.source).hostname === 'www.schwab.com').toBe(offer.kind === 'public');
		}
	});

	it('has stable identifiers and nonzero values for comparing offers', () => {
		expect(new Set(schwabOffers.map((offer) => offer.id)).size).toBe(schwabOffers.length);
		for (const { deposit, bonus, asOf } of schwabOffers) {
			expect(deposit).toBeGreaterThan(0);
			expect(bonus).toBeGreaterThan(0);
			expect(new Date(asOf).toISOString().slice(0, 10)).toBe(asOf);
		}
	});
});

describe('Schwab comparison', () => {
	it('defaults to published rates in descending order, including for unknown parameters', () => {
		const expected = [1, 0.006, 0.005, 0.004, 0.002];
		expect(compareSchwabOffers(null, null).map((o) => o.rate)).toEqual(expected);
		expect(compareSchwabOffers('invalid', 'invalid').map((o) => o.rate)).toEqual(expected);
		expect(compareSchwabOffers('', 'lowest').map((o) => o.rate)).toEqual(expected.toReversed());
	});
	it('includes targets only when selected and keeps published terms first on ties', () => {
		const all = compareSchwabOffers('all', 'highest');
		expect(all.map((o) => o.rate)).toEqual([
			1, 0.01, 0.00625, 0.006, 0.005, 0.005, 0.005, 0.004, 0.002
		]);
		expect(all.filter((o) => o.rate === 0.005).map((o) => o.kind)).toEqual([
			'public',
			'community',
			'community'
		]);
		expect(compareSchwabOffers('community', 'lowest').map((o) => o.rate)).toEqual([
			0.005, 0.005, 0.00625, 0.01
		]);
	});
	it('orders by either deposit or payout independently of rate', () => {
		expect(compareSchwabOffers('all', 'deposit').map((o) => o.deposit)).toEqual([
			50, 25000, 25000, 50000, 100000, 100000, 200000, 500000, 1000000
		]);
		expect(compareSchwabOffers('all', 'bonus').map((o) => o.bonus)).toEqual([
			5000, 1000, 1000, 625, 500, 300, 250, 100, 50
		]);
	});
});
