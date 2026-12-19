import { describe, expect, it } from 'vitest';
import { resolveAutomaticBonusChurn } from './bonus-churn-automatic';
import {
	buildOfferRows,
	offerDeadline,
	draftName,
	issuerName,
	matchOfferInventory,
	matchesOfferSearch,
	rewardLabel,
	searchText,
	spendLabel,
	type CardOffer,
	type OfferInventory
} from './offer-watch';
import type { AccountBonus } from './types';
import { fallbackCatalog, withHistory } from './offer-history';

const today = '2026-08-14';
const inventory: OfferInventory = { cards: [], bonuses: [], tracking: {} };
const go: CardOffer = {
	id: 'go',
	issuer: 'US_BANK',
	name: 'Altitude Go',
	business: false,
	currency: 'US_BANK',
	annualFee: 0,
	waived: false,
	url: null,
	current: { amount: 20000, spend: 1000, days: 90, expiration: null, details: null },
	previous: { amount: 25000, spend: 1000, days: 120, expiration: '2025-01-01', details: null }
};
const connect = { ...go, id: 'connect', name: 'Altitude Connect' };
const cash = {
	...go,
	id: 'cash',
	name: 'Cash+',
	currency: 'USD',
	current: { ...go.current, amount: 200 },
	previous: { ...go.current, amount: 200 }
};
const offers = [go, connect, cash];
const card: OfferInventory['cards'][number] = {
	id: 'card-1',
	issuer: 'U.S. Bank',
	nickname: 'Credit Card',
	providerProductName: 'Altitude Connect Visa Signature',
	rewardProfileName: null
};
const welcome: AccountBonus = {
	id: 'bonus-1',
	accountId: null,
	cardId: null,
	offerTemplateId: null,
	offerDateOverrideConfirmed: false,
	name: 'Cash+ welcome offer',
	institution: 'U.S. Bank',
	rewardCents: 20000,
	spendTargetCents: 100000,
	currency: 'USD',
	status: 'active',
	openedDate: '2026-05-01',
	requirementDeadline: null,
	expectedPayoutDate: null,
	paidDate: null,
	safeToCloseDate: null,
	feeFreeDowngradeDate: null,
	feeFreeDowngradeDateSource: 'estimated',
	requirements: [],
	notes: null,
	createdAt: '2026-05-01T00:00:00Z',
	updatedAt: '2026-05-01T00:00:00Z'
};

describe('card offer comparisons', () => {
	it('compares reward size only when an earlier offer is known', () => {
		const higher = { ...go, id: 'higher', current: { ...go.current, amount: 30000 } };
		const unknown = { ...go, id: 'unknown', previous: null };
		const rows = buildOfferRows([go, cash, higher, unknown], inventory, {}, today);
		const lookup = (id: string) => rows.find((row) => row.offer.id === id);
		expect(lookup('go')).toMatchObject({ high: 25000, atHigh: false });
		expect(lookup('cash')).toMatchObject({ high: 200, atHigh: true });
		expect(lookup('higher')).toMatchObject({ high: 30000, atHigh: true });
		expect(lookup('unknown')).toMatchObject({ high: null, atHigh: false });
	});

	it('keeps offers through their last day and sorts watched products, highs and deadlines first', () => {
		const endsToday = { ...cash, id: 'today', current: { ...cash.current, expiration: today } };
		const expired = {
			...cash,
			id: 'expired',
			current: { ...cash.current, expiration: '2026-08-13' }
		};
		const rows = buildOfferRows(
			[connect, expired, cash, go, endsToday],
			inventory,
			{ go: 'watch', expired: 'watch' },
			today
		);
		expect(rows.map((r) => r.offer.id)).toEqual(['go', 'today', 'cash', 'connect']);
	});

	it('matches issuer abbreviations without matching USA, plus or business', () => {
		const words = searchText('USBank').split(' ');
		expect(matchesOfferSearch(go, words)).toBe(true);
		expect(matchesOfferSearch({ ...go, issuer: 'FIRST', name: 'ANA USA Plus' }, words)).toBe(false);
		expect(matchesOfferSearch({ ...go, issuer: 'BANK_OF_AMERICA', name: 'Business' }, words)).toBe(
			false
		);
		expect(matchesOfferSearch(go, ['alt', 'go'])).toBe(true);
	});

	it('shows native rewards, required spend and normalized issuer search terms', () => {
		expect(rewardLabel('USD', 200)).toBe('$200');
		expect(rewardLabel('US_BANK', 20000)).toBe('20,000 pts');
		expect(rewardLabel('DELTA', 50000)).toBe('50,000 miles');
		expect(rewardLabel('AVIOS', 10000)).toBe('10,000 Avios');
		expect(spendLabel(go.current)).toBe('$1,000 in 90 days');
		expect(spendLabel({ ...go.current, spend: 0 })).toBe('See terms');
		expect(issuerName('US_BANK')).toBe('U.S. Bank');
		expect(searchText('USBank Cash+®')).toBe(searchText('U.S. Bank Cash Plus'));
		expect(searchText('Amex')).toBe(searchText('American Express'));
	});
});

describe('first-time offer matches', () => {
	it('keeps Go available alongside a connected Connect card and a Cash+ bonus', () => {
		const rows = buildOfferRows(
			offers,
			{ ...inventory, cards: [card], bonuses: [welcome] },
			{},
			today
		);
		expect(rows.filter((r) => !r.excluded).map((r) => r.offer.id)).toEqual(['go']);
		expect(rows.find((r) => r.offer.id === 'connect')?.match).toBe('linked');
		expect(rows.find((r) => r.offer.id === 'cash')?.match).toBe('in-progress');
	});

	it('requires issuer and product evidence, using profiles and linked cards for generic names', () => {
		const generic = { ...card, providerProductName: null };
		const unrelated = { ...generic, id: 'other', issuer: 'Another Bank', nickname: 'Cash+' };
		const cashCard = { ...generic, rewardProfileName: 'U.S. Bank Cash+' };
		const bonus = { ...welcome, cardId: card.id, name: 'Welcome bonus', status: 'paid' as const };
		expect(
			matchOfferInventory(offers, { ...inventory, cards: [generic, unrelated] }, today).size
		).toBe(0);
		expect(
			matchOfferInventory(offers, { ...inventory, cards: [cashCard], bonuses: [bonus] }, today)
		).toEqual(new Map([['cash', 'paid']]));
	});

	it('separates personal, business, co-branded and similarly named products', () => {
		const business = {
			...connect,
			id: 'business',
			business: true,
			name: 'Business Altitude Connect'
		};
		const autograph = { ...go, id: 'base', issuer: 'WELLS_FARGO', name: 'Autograph' };
		const journey = { ...autograph, id: 'journey', name: 'Autograph Journey' };
		const gold = { ...go, id: 'gold', issuer: 'AMERICAN_EXPRESS', name: 'Gold' };
		const cards = [
			{ ...card, providerProductName: 'Business Altitude Connect' },
			{
				...card,
				id: 'card-2',
				issuer: 'Wells Fargo',
				providerProductName: 'Autograph Journey Visa'
			},
			{ ...card, id: 'card-3', issuer: 'Amex', providerProductName: 'Delta SkyMiles Gold' }
		];
		const matches = matchOfferInventory(
			[...offers, business, autograph, journey, gold],
			{ ...inventory, cards },
			today
		);
		expect([...matches.keys()].sort()).toEqual(['business', 'journey']);
	});

	it('does not fall back to a base card when a variant has no current offer', () => {
		const cards = [
			{
				...card,
				providerProductName: 'U.S. Bank Altitude Go Secured Visa',
				rewardProfileName: 'U.S. Bank Altitude Go'
			},
			{
				...card,
				id: 'business',
				providerProductName: 'Business Altitude Connect',
				rewardProfileName: 'U.S. Bank Altitude Connect'
			},
			{
				...card,
				id: 'journey',
				issuer: 'Wells Fargo',
				providerProductName: 'Autograph Journey Visa',
				nickname: 'Autograph'
			}
		];
		const autograph = { ...go, id: 'base', issuer: 'WELLS_FARGO', name: 'Autograph' };
		expect(matchOfferInventory([...offers, autograph], { ...inventory, cards }, today).size).toBe(
			0
		);
	});

	it('recognizes the Venmo credit product without matching Venmo debit or a generic account', () => {
		const venmo = { ...cash, id: 'venmo', issuer: 'SYNCHRONY', name: 'Venmo Visa' };
		const linked = {
			...card,
			issuer: 'Venmo - Personal',
			providerProductName: null,
			rewardProfileName: 'Venmo Credit Card'
		};
		const debit = { ...linked, providerProductName: 'Venmo Debit Card' };
		const generic = { ...linked, rewardProfileName: null };
		expect(
			matchOfferInventory([venmo], { ...inventory, cards: [linked] }, today).get(venmo.id)
		).toBe('linked');
		expect(
			matchOfferInventory([venmo], { ...inventory, cards: [generic, debit] }, today).size
		).toBe(0);
	});

	it.each(['upgrade', 'upgrading', 'retention', 'referral', 'Refer-a-Friend', 'product change'])(
		'keeps a paid %s separate from a welcome payout',
		(kind) => {
			const bonus = { ...welcome, name: 'Cash+ ' + kind + ' bonus', paidDate: '2026-07-01' };
			const [row] = buildOfferRows(
				[cash],
				{ ...inventory, bonuses: [bonus] },
				{ cash: 'watch' },
				today
			);
			expect(row).toMatchObject({ match: 'history', excluded: false, watching: true });
		}
	);

	it('ignores bank account payouts, planned offers and abandoned attempts', () => {
		const bonuses: AccountBonus[] = [
			{ ...welcome, id: 'bank', accountId: 'checking', status: 'paid' },
			{ ...welcome, id: 'later', status: 'planned' },
			{ ...welcome, status: 'abandoned' }
		];
		expect(matchOfferInventory(offers, { ...inventory, bonuses }, today).size).toBe(0);
	});

	it('respects manual exclusions and allows explicitly watching a linked card with no known payout', () => {
		const data = { ...inventory, cards: [card] };
		const rows = buildOfferRows(
			offers,
			data,
			{ go: 'earned', cash: 'hidden', connect: 'watch' },
			today
		);
		expect(rows.filter((r) => !r.excluded).map((r) => r.offer.id)).toEqual(['connect']);
		expect(rows[0]).toMatchObject({ match: 'linked', watching: true });
		expect(rows.find((r) => r.offer.id === 'go')).toMatchObject({
			preference: 'earned',
			match: undefined
		});
		expect(
			buildOfferRows(offers, data, {}, today)
				.filter((r) => r.excluded)
				.map((r) => r.offer.id)
		).toEqual(['connect']);
	});

	it.each(['active', 'qualified', 'pending'] as const)(
		'pauses watching while a saved offer is %s',
		(status) => {
			const data = { ...inventory, bonuses: [{ ...welcome, status }] };
			const [row] = buildOfferRows([cash], data, { cash: 'watch' }, today);
			expect(row).toMatchObject({
				match: 'in-progress',
				preference: 'watch',
				watching: false,
				excluded: true
			});
		}
	);

	it('honors a detected transaction payout ahead of active, historical and watch states', () => {
		const payout = {
			...resolveAutomaticBonusChurn(welcome, {}, today),
			paidDate: '2026-07-01',
			dateSources: { paidDate: 'transaction' as const, openedDate: null, closedDate: null },
			payoutAmountCents: 20000,
			payoutTransactionId: 'tx-1'
		};
		const data = {
			...inventory,
			bonuses: [
				welcome,
				{ ...welcome, id: 'history', trackingOnly: true },
				{ ...welcome, id: 'current' }
			],
			tracking: { [welcome.id]: payout }
		};
		const [row] = buildOfferRows([cash], data, { cash: 'watch' }, today);
		expect(row).toMatchObject({ match: 'paid', excluded: true, watching: false });
		expect(welcome.paidDate).toBeNull();
	});
});

describe('offer watch drafts and published history', () => {
	it('uses the opening date as day one and keeps missing or invalid dates blank', () => {
		expect(offerDeadline('2026-12-01', 90)).toBe('2027-02-28');
		expect(offerDeadline('2028-02-29', 1)).toBe('2028-02-29');
		expect(offerDeadline('', 90)).toBe('');
		expect(offerDeadline('2027-02-29', 5)).toBe('');
	});
	it('matches the exact business draft even when its name omits the word Business', () => {
		const variant = { ...go, name: 'Sample Rewards', business: true };
		const draft = { ...welcome, name: draftName(variant) };
		expect(
			matchOfferInventory([variant], { ...inventory, bonuses: [draft] }, today).get('go')
		).toBe('in-progress');
	});
	it('does not infer a welcome payment for another named product on a link', () => {
		const linked = {
			...welcome,
			name: 'Unrelated welcome offer',
			cardId: card.id,
			status: 'paid' as const
		};
		expect(
			matchOfferInventory(offers, { ...inventory, bonuses: [linked], cards: [card] }, today).get(
				'connect'
			)
		).toBe('linked');
	});
	it('retains a documented earlier high without overwriting current or better offers', () => {
		const sample = fallbackCatalog.offers[0];
		expect(fallbackCatalog.stale).toBe(true);
		expect(withHistory({ ...sample, previous: null })).toEqual(sample);
		const better = { ...sample, previous: { ...sample.current, amount: 50000 } };
		expect(withHistory(better)).toBe(better);
		const otherCurrency = { ...sample, previous: null, currency: 'USD' };
		expect(withHistory(otherCurrency)).toBe(otherCurrency);
	});
});
