import { bonusRate, cardCashValue } from './offer-rate';
import { resolveBonusPayment, type BonusChurnAutomationResult } from './bonus-churn-automatic';
import type { AccountBonus, Card } from './types';

export type WatchState = 'watch' | 'hidden' | 'earned';

export interface WatchPreferences {
	revision: string;
	preferences: Record<string, WatchState>;
}

/** Rewards are in the product's native units. Spend and annual fees are in dollars. */
export interface OfferTerms {
	amount: number;
	spend: number;
	days: number;
	expiration: string | null;
	details: string | null;
}

export interface CardOffer {
	id: string;
	issuer: string;
	name: string;
	business: boolean;
	currency: string;
	annualFee: number;
	waived: boolean;
	url: string | null;
	current: OfferTerms;
	previous: OfferTerms | null;
}

export interface OfferCatalog {
	offers: CardOffer[];
	checkedAt: string;
	stale: boolean;
}

const ISSUERS: Record<string, string> = {
	AMERICAN_EXPRESS: 'American Express',
	BANK_OF_AMERICA: 'Bank of America',
	US_BANK: 'U.S. Bank',
	FNBO: 'FNBO',
	PNC: 'PNC',
	TD: 'TD',
	PENFED: 'PenFed',
	WEB_BANK: 'WebBank',
	FIRST: 'First Electronic Bank'
};

export function issuerName(code: string): string {
	return (
		ISSUERS[code] ??
		code
			.toLowerCase()
			.replaceAll('_', ' ')
			.replace(/\b\w/g, (s) => s.toUpperCase())
	);
}

export function dollars(value: number): string {
	return value.toLocaleString('en-US', {
		style: 'currency',
		currency: 'USD',
		minimumFractionDigits: 0,
		maximumFractionDigits: 2
	});
}

export function rewardLabel(currency: string, amount: number): string {
	if (currency === 'USD') return dollars(amount);
	const miles = [
		'DELTA',
		'AMERICAN',
		'UNITED',
		'CAPITAL_ONE',
		'EMIRATES',
		'KOREAN',
		'HAWAIIAN',
		'FRONTIER',
		'LUFTHANSA',
		'ANA',
		'FLYING_BLUE',
		'LATAM',
		'CATHAY_PACIFIC',
		'AVIANCA'
	];
	const unit = currency === 'AVIOS' ? 'Avios' : miles.includes(currency) ? 'miles' : 'pts';
	return amount.toLocaleString('en-US') + ' ' + unit;
}

export function spendLabel(terms: OfferTerms): string {
	return terms.spend
		? dollars(terms.spend) + (terms.days ? ' in ' + terms.days + ' days' : '')
		: 'See terms';
}

export type OfferMatch = 'paid' | 'in-progress' | 'linked' | 'history';
export interface OfferRow {
	offer: CardOffer;
	preference: WatchState | undefined;
	match: OfferMatch | undefined;
	watching: boolean;
	excluded: boolean;
	high: number | null;
	atHigh: boolean;
	rate: number | null;
}

export type OfferInventory = {
	cards: Pick<Card, 'id' | 'issuer' | 'providerProductName' | 'nickname' | 'rewardProfileName'>[];
	bonuses: AccountBonus[];
	tracking: Record<string, BonusChurnAutomationResult>;
};

export function searchText(value: string): string {
	return value
		.toLowerCase()
		.replaceAll('+', ' plus ')
		.replaceAll('&', ' and ')
		.replace(/[®™℠.]/g, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim()
		.replace(/\b(?:amex)\b/g, 'american express')
		.replace(/\b(?:bofa|boa)\b/g, 'bank of america')
		.replace(/\bu ?s ?bank\b/g, 'us bank')
		.replace(/\bquick silver\b/g, 'quicksilver')
		.replace(/\bcapital 1\b/g, 'capital one');
}

export function matchesOfferSearch(offer: CardOffer, keywords: string[]) {
	const tokens = searchText(issuerName(offer.issuer) + ' ' + offer.name).split(' ');
	return keywords.every((word) =>
		tokens.some((token) => (word === 'us' ? token === word : token.startsWith(word)))
	);
}

function containsPhrase(text: string, phrase: string): boolean {
	return (' ' + text + ' ').includes(' ' + phrase + ' ');
}

const NON_WELCOME =
	/\b(?:upgrad(?:e[sd]?|ing)|referrals?|referrer|refer (?:a )?friend|retention|product change)\b/;

// Keep the full product identity even if a shorter rewards profile or the only
// offer left in the current feed describes a different edition.
function productMatch(
	offers: CardOffer[],
	issuer: string | null,
	labels: (string | null)[],
	linked?: string
) {
	const bank = searchText(issuer ?? '');
	const names = labels.map((name) => searchText(name ?? '')).filter(Boolean);
	const identity = names.join(' ');
	if (/\b(?:secured|student|debit|quicksilver ?one)\b/.test(identity)) return null;
	const business = /\b(?:business|biz|commercial)\b/.test(identity);
	const edition = identity.match(
		/\b(?:autograph journey|premium rewards elite|strata (?:elite|premier)|hilton honors (?:aspire|surpass)|expedia one key plus)\b/
	)?.[0];
	for (const text of names) {
		const candidates = offers
			.filter((offer) => {
				const institution = searchText(issuerName(offer.issuer));
				const product = searchText(offer.name);
				if (!product || offer.business !== business || (edition && product !== edition))
					return false;
				if (offer.issuer === 'SYNCHRONY' && product === 'venmo visa') {
					return (
						(!bank || /\b(?:venmo|synchrony)\b/.test(bank)) &&
						/\bvenmo (?:visa|credit card)\b/.test(text)
					);
				}
				if (!containsPhrase(bank, institution) && !containsPhrase(text, institution)) return false;
				if (
					offer.issuer === 'CHASE' &&
					product === 'amazon prime' &&
					containsPhrase(text, 'prime visa')
				)
					return true;
				if (!containsPhrase(text, product)) return false;
				// A generic name such as "Gold" alone could refer to a co-branded card.
				if (['gold', 'green', 'platinum', 'everyday'].includes(product)) {
					const reduced = text
						.replace(institution, '')
						.replace(
							/\b(the|card|cards|credit|rewards|welcome|bonus|offer|personal|signup|sign up)\b/g,
							''
						)
						.trim();
					return reduced === product;
				}
				return true;
			})
			.sort((a, b) => b.name.length - a.name.length);
		if (candidates.length && candidates[0].name.length !== candidates[1]?.name.length)
			return candidates[0].id;
	}
	// Only a generic label can borrow a linked product identity. A named
	// offer for a different card must not mark this one paid.
	if (!linked || edition) return null;
	const descriptive = identity
		.replace(bank, '')
		.replace(
			/\b(?:new|sign up|signup|card|cash|credit|bonus|rewards|welcome|offer|promo|promotion|account|[0-9]+)\b/g,
			''
		)
		.trim();
	return descriptive ? null : linked;
}

export function linkedProduct(offers: CardOffer[], card: OfferInventory['cards'][number]) {
	return productMatch(offers, card.issuer, [
		card.providerProductName,
		card.rewardProfileName,
		card.nickname
	]);
}

export function draftName(offer: CardOffer) {
	return offer.name.slice(0, 66) + ' welcome bonus';
}

export function matchOfferInventory(
	offers: CardOffer[],
	inventory: OfferInventory,
	today: string
): Map<string, OfferMatch> {
	const matched = new Map<string, OfferMatch>();
	const links = new Map<string, string>();
	for (const card of inventory.cards) {
		const id = linkedProduct(offers, card);
		if (id) {
			links.set(card.id, id);
			matched.set(id, 'linked');
		}
	}
	for (const bonus of inventory.bonuses) {
		if (bonus.accountId || bonus.status === 'abandoned') continue;
		const linked = bonus.cardId ? links.get(bonus.cardId) : undefined;
		// Match an unedited draft even when a business product omits
		// 'Business' in its marketing name.
		const exact = offers.filter(
			(o) => issuerName(o.issuer) === bonus.institution && draftName(o) === bonus.name
		);
		const id =
			exact.length === 1
				? exact[0].id
				: productMatch(offers, bonus.institution, [bonus.name], linked);
		if (!id || matched.get(id) === 'paid') continue;
		const paid = resolveBonusPayment(bonus, inventory.tracking[bonus.id], today).paid;
		if (NON_WELCOME.test(searchText(bonus.name))) {
			// Holding or upgrading a card doesn't prove its welcome bonus was earned.
			if (!matched.has(id)) matched.set(id, 'history');
		} else if (paid) matched.set(id, 'paid');
		else if (!bonus.trackingOnly && bonus.status !== 'closed' && bonus.status !== 'planned')
			matched.set(id, 'in-progress');
		else if (!matched.has(id) && (bonus.trackingOnly || bonus.status === 'closed'))
			matched.set(id, 'history');
	}
	return matched;
}

export function buildOfferRows(
	offers: CardOffer[],
	inventory: OfferInventory,
	preferences: WatchPreferences['preferences'],
	today: string
): OfferRow[] {
	const matches = matchOfferInventory(offers, inventory, today);
	return offers
		.filter((offer) => !offer.current.expiration || offer.current.expiration >= today)
		.map((offer) => {
			const match = matches.get(offer.id);
			const preference = preferences[offer.id];
			const excluded =
				preference === 'earned' ||
				preference === 'hidden' ||
				match === 'paid' ||
				match === 'in-progress' ||
				(Boolean(match) && preference !== 'watch');
			const cash = cardCashValue(offer);
			const high = offer.previous ? Math.max(offer.current.amount, offer.previous.amount) : null;
			return {
				offer,
				match,
				preference,
				excluded,
				watching: preference === 'watch' && !excluded,
				high,
				atHigh: high === offer.current.amount,
				rate: cash ? bonusRate(cash.dollars, offer.current.spend) : null
			};
		})
		.sort(
			(a, b) =>
				Number(b.watching) - Number(a.watching) ||
				Number(b.atHigh) - Number(a.atHigh) ||
				(a.offer.current.expiration ?? '9999').localeCompare(
					b.offer.current.expiration ?? '9999'
				) ||
				Number(a.offer.business) - Number(b.offer.business) ||
				a.offer.annualFee - b.offer.annualFee ||
				b.offer.current.amount / (b.high ?? Infinity) -
					a.offer.current.amount / (a.high ?? Infinity) ||
				Number(!a.offer.current.spend) - Number(!b.offer.current.spend) ||
				Number(Boolean(a.offer.current.details)) - Number(Boolean(b.offer.current.details)) ||
				a.offer.current.spend - b.offer.current.spend ||
				a.offer.name.localeCompare(b.offer.name)
		);
}

// Conservative draft only. The user's accepted terms take precedence.
export function offerDeadline(opened: string, days: number): string {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(opened) || !Number.isSafeInteger(days) || days < 1) return '';
	const date = new Date(opened + 'T00:00:00Z');
	if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== opened) return '';
	date.setUTCDate(date.getUTCDate() + days - 1);
	return Number.isFinite(date.getTime()) && date.getUTCFullYear() <= 9999
		? date.toISOString().slice(0, 10)
		: '';
}
