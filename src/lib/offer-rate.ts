import type { CardOffer } from './offer-watch';

// Ratios, not percentage points. Missing or "any purchase" thresholds are unranked.
export function bonusRate(reward: number, threshold: number): number | null {
	if (!Number.isFinite(reward) || reward <= 0 || !Number.isFinite(threshold) || threshold <= 0)
		return null;
	const rate = reward / threshold;
	return Number.isFinite(rate) ? rate : null;
}

const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 3 });

export function rateLabel(rate: number | null): string {
	if (rate === null) return '—';
	return rate > 0 && rate < 0.00001 ? '<0.001%' : percent.format(rate);
}

export function compareRates(a: number | null, b: number | null, lowestFirst = false): number {
	if (a === null) return b === null ? 0 : 1;
	if (b === null) return -1;
	return lowestFirst ? a - b : b - a;
}

// Limit conversions to documented cash redemptions. Never assume a generic value
// for miles or points. These comparisons do not change saved offer terms.
export function cardCashValue({ issuer, currency, name, current }: CardOffer) {
	if (currency === 'USD') return { dollars: current.amount, basis: 'Cash bonus', source: null };
	if (issuer === 'CHASE' && currency === 'CHASE')
		return {
			dollars: current.amount / 100,
			basis: 'Ultimate Rewards cash back at 1¢ per point',
			source:
				'https://www.chase.com/personal/credit-cards/education/basics/how-chase-ultimate-rewards-works'
		};
	if (
		issuer === 'US_BANK' &&
		currency === 'US_BANK' &&
		name === 'Altitude Go' &&
		current.amount === 20000
	)
		return {
			dollars: 200,
			basis: 'Deposit to an eligible U.S. Bank account',
			source: 'https://www.usbank.com/credit-cards/altitude-go-visa-signature-credit-card.html'
		};
	if (
		issuer === 'WELLS_FARGO' &&
		currency === 'WELLS_FARGO' &&
		name === 'Autograph' &&
		current.amount === 20000
	)
		return {
			dollars: 200,
			basis: 'Autograph cash redemption',
			source: 'https://creditcards.wellsfargo.com/autograph-visa-credit-card/'
		};
	return null;
}

export function sortCardRows<T extends { rate: number | null }>(rows: T[], order: string | null) {
	if (order !== 'highest' && order !== 'lowest') return rows;
	// Stable ties preserve the existing watch and expiration priorities.
	return rows.toSorted((a, b) => compareRates(a.rate, b.rate, order === 'lowest'));
}
