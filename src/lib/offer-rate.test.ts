import { describe, expect, it } from 'vitest';
import { bonusRate, cardCashValue, rateLabel, sortCardRows } from './offer-rate';
import { fallbackCatalog } from './offer-history';
import { buildOfferRows } from './offer-watch';

const go = fallbackCatalog.offers.find((o) => o.name === 'Altitude Go')!;
const cash = {
	...go,
	issuer: 'TEST',
	currency: 'USD',
	id: 'cash',
	name: 'Cash',
	previous: null,
	current: { ...go.current, amount: 250, spend: 500 }
};

describe('one-time bonus as a percentage of required assets or spend', () => {
	it('compares amounts in like units, including sub-percentage tiers', () => {
		expect(rateLabel(bonusRate(50, 50))).toBe('100%');
		expect(rateLabel(bonusRate(625, 100000))).toBe('0.625%');
		expect(rateLabel(bonusRate(35, 75))).toBe('46.667%');
		expect(rateLabel(bonusRate(1, 1000000))).toBe('<0.001%');
	});
	it('never ranks missing or invalid amounts', () => {
		for (const invalid of [0, -1, NaN, Infinity]) {
			expect(bonusRate(invalid, 500)).toBeNull();
			expect(bonusRate(500, invalid)).toBeNull();
		}
		expect(rateLabel(null)).toBe('—');
	});
	it('uses only supported cash values and leaves points intact', () => {
		expect(cardCashValue(go)).toMatchObject({
			dollars: 200,
			basis: expect.stringContaining('eligible')
		});
		expect(cardCashValue({ ...go, current: { ...go.current, amount: 25000 } })).toBeNull();
		expect(
			cardCashValue({ ...go, issuer: 'CHASE', currency: 'CHASE', name: 'Freedom Flex' })?.dollars
		).toBe(200);
		expect(
			cardCashValue({ ...go, issuer: 'WELLS_FARGO', currency: 'WELLS_FARGO', name: 'Autograph' })
				?.dollars
		).toBe(200);
		expect(cardCashValue({ ...go, currency: 'AVIOS' })).toBeNull();
		expect(cardCashValue({ ...go, issuer: 'US_BANK', name: 'Business Altitude Power' })).toBeNull();
		expect(go.current.amount).toBe(20000);
	});
	it('ranks by current bonus before pagination even above stars, preserving ties and unranked rows', () => {
		const rows = buildOfferRows(
			[
				go,
				cash,
				{ ...cash, id: 'free', current: { ...cash.current, spend: 0 } },
				{ ...cash, id: 'miles', currency: 'UNITED' },
				{ ...cash, id: 'other', current: { ...cash.current, amount: 100 } }
			],
			{ cards: [], bonuses: [], tracking: {} },
			{ [go.id]: 'watch' },
			'2026-12-19'
		);
		const highest = sortCardRows(rows, 'highest');
		expect(highest.map((r) => r.rate)).toEqual([0.5, 0.2, 0.2, null, null]);
		expect(highest.slice(0, 1)[0].offer.id).toBe('cash');
		expect(highest[1].offer.id).toBe(go.id);
		expect(sortCardRows(rows, 'lowest').map((r) => r.rate)).toEqual([0.2, 0.2, 0.5, null, null]);
		expect(sortCardRows(rows, null)[0].offer.id).toBe(go.id);
		expect(sortCardRows(rows, 'unknown')).toBe(rows);
	});
});
