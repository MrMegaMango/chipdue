import { bonusRate, compareRates } from './offer-rate';

/** Brokerage bonuses in USD. asOf is the last terms check or the community post date. */
export type SchwabOffer = {
	id: string;
	name: string;
	deposit: number;
	bonus: number;
	kind: 'public' | 'community';
	summary: string;
	terms: string;
	source: string;
	sourceLabel: string;
	asOf: string;
};

const checked = '2026-12-19';

function referral(deposit: number, bonus: number): SchwabOffer {
	return {
		id: 'schwab-referral-' + deposit,
		name: 'Client referral',
		summary: 'Referral code · 45 days to fund · One-year taxable hold',
		deposit,
		bonus,
		kind: 'public',
		terms:
			'New clients need a referral code. Bring in net new cash or securities within 45 days. Taxable accounts require a one-year hold. Offers cannot be combined.',
		source: 'https://www.schwab.com/referral',
		sourceLabel: 'Schwab',
		asOf: checked
	};
}

function matchTarget(deposit: number, bonus: number): SchwabOffer {
	return {
		id: 'schwab-target-' + deposit,
		name: 'E*TRADE match target',
		summary: 'Illustrative tier · Exact match unconfirmed',
		deposit,
		bonus,
		kind: 'community',
		terms:
			'Illustrative E*TRADE tier. A Schwab client reported a match without disclosing the tier. Ask for written terms before transferring.',
		source: 'https://www.bogleheads.org/forum/viewtopic.php?p=8894434',
		sourceLabel: 'Bogleheads',
		asOf: '2026-11-04'
	};
}

export const schwabOffers: SchwabOffer[] = [
	{
		id: 'schwab-starter',
		name: 'Starter Kit',
		summary: 'Fund in 30 days · Auto-invests in fractional shares',
		deposit: 50,
		bonus: 50,
		kind: 'public',
		terms:
			'New clients must fund an individual taxable account within 30 days. Schwab automatically invests the bonus in fractional shares unless you cancel the orders. Offers cannot be combined.',
		source: 'https://www.schwab.com/investing-starter-kit',
		sourceLabel: 'Schwab',
		asOf: checked
	},
	referral(25_000, 100),
	referral(50_000, 300),
	referral(100_000, 500),
	referral(500_000, 1_000),
	matchTarget(25_000, 250),
	matchTarget(100_000, 625),
	{
		id: 'schwab-retention-200000',
		name: 'Retention offer',
		summary: 'Existing assets · One-year hold · Possible monthly fee',
		deposit: 200_000,
		bonus: 1_000,
		kind: 'community',
		terms:
			'One client reported a one-year hold on existing assets. Confirm whether the $5 monthly subscription is required.',
		source: 'https://www.uscardforum.com/t/topic/538455?page=4',
		sourceLabel: '美卡论坛 #74',
		asOf: '2026-10-20'
	},
	{
		id: 'schwab-match-1000000',
		name: 'New asset match',
		summary: '45 days to fund · One-year hold',
		deposit: 1_000_000,
		bonus: 5_000,
		kind: 'community',
		terms:
			'One client reported written approval for a taxable account. They had 45 days to transfer cash or securities and had to keep the assets at Schwab for at least one year.',
		source: 'https://www.uscardforum.com/t/topic/538455?page=8',
		sourceLabel: '美卡论坛 #158',
		asOf: '2026-11-21'
	}
];

export function compareSchwabOffers(source: string | null, sort: string | null) {
	return schwabOffers
		.filter(
			(offer) =>
				source === 'all' || offer.kind === (source === 'community' ? 'community' : 'public')
		)
		.map((offer) => ({ ...offer, rate: bonusRate(offer.bonus, offer.deposit) }))
		.sort((a, b) => {
			if (sort === 'deposit') return a.deposit - b.deposit || b.bonus - a.bonus;
			if (sort === 'bonus') return b.bonus - a.bonus || a.deposit - b.deposit;
			return (
				compareRates(a.rate, b.rate, sort === 'lowest') ||
				Number(a.kind === 'community') - Number(b.kind === 'community') ||
				a.deposit - b.deposit
			);
		});
}
