import type { CardOffer, OfferCatalog, OfferTerms } from './offer-watch';

// Independent dated observations keep comparisons explainable if a source
// drops older offers. A historical link never changes a current spend target.
function observed(amount: number, spend: number, days = 90): OfferTerms {
	return { amount, spend, days, expiration: null, details: null };
}

type Observation = CardOffer & {
	previous: OfferTerms;
	evidence: string;
	recorded: string;
};

const observations: Observation[] = [
	{
		id: 'b523a3cc7d6d355737b1c4dda1eb7a04',
		issuer: 'US_BANK',
		name: 'Altitude Go',
		currency: 'US_BANK',
		annualFee: 0,
		business: false,
		waived: false,
		url: 'https://www.usbank.com/credit-cards/altitude-go-visa-signature-credit-card.html',
		current: observed(20000, 1000),
		previous: observed(25000, 1000),
		recorded: '2020-08-25',
		evidence:
			'https://www.uponarriving.com/2020/08/25/u-s-bank-altitude-go-visa-signature-card-25k-offer/'
	},
	{
		id: '9a35bfe5845f7f9909244b1e3549b7e1',
		issuer: 'US_BANK',
		name: 'Altitude Connect',
		currency: 'US_BANK',
		annualFee: 0,
		business: false,
		waived: false,
		url: 'https://www.usbank.com/credit-cards/altitude-connect-visa-signature-credit-card.html',
		current: observed(20000, 1000),
		previous: {
			...observed(50000, 2000, 120),
			details: 'The previous version charged $95 annually after its first year.'
		},
		recorded: '2022-07-23',
		evidence: 'https://milestomemories.com/us-bank-altitude-connect-card-review/'
	},
	{
		id: '57f8a819c3bb4c6aa494016703281f35',
		issuer: 'CHASE',
		name: 'Sapphire Preferred',
		currency: 'CHASE',
		annualFee: 95,
		business: false,
		waived: false,
		url: 'https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred',
		current: observed(75000, 5000),
		previous: observed(100000, 5000),
		recorded: '2026-06-15',
		evidence: 'https://media.chase.com/news/Meet-the-New-Chase-Sapphire-Preferred'
	},
	{
		id: 'ce08e0bddd774433cb77be87f5d6af76',
		issuer: 'WELLS_FARGO',
		name: 'Autograph',
		currency: 'WELLS_FARGO',
		annualFee: 0,
		business: false,
		waived: false,
		url: 'https://creditcards.wellsfargo.com/autograph-visa-credit-card/',
		current: observed(20000, 1000),
		previous: observed(30000, 1500),
		recorded: '2022-06-27',
		evidence:
			'https://newsroom.wf.com/news-releases/news-details/2022/Wells-Fargo-to-Launch-AutographSM-a-New-Visa-Rewards-Credit-Card-that-Offers-3X-Points-Across-Top-Spending-Categories/default.aspx'
	},
	{
		id: 'd1fcd95962c94d1b56d691fda30acead',
		issuer: 'WELLS_FARGO',
		name: 'Autograph Journey',
		currency: 'WELLS_FARGO',
		annualFee: 95,
		business: false,
		waived: false,
		url: 'https://creditcards.wellsfargo.com/autograph-journey-visa-credit-card/',
		current: observed(60000, 4000),
		previous: observed(60000, 4000),
		recorded: '2024-03-20',
		evidence:
			'https://newsroom.wf.com/news-releases/news-details/2024/Wells-Fargo-to-Launch-Autograph-Journey-Card-Designed-for-Frequent-Travelers/default.aspx'
	}
];

export const fallbackCatalog: OfferCatalog = {
	offers: observations,
	checkedAt: '2026-12-19T18:55:00Z',
	stale: true
};

export function historicalSource(offer: CardOffer) {
	return observations.find(
		(o) =>
			o.id === offer.id &&
			o.currency === offer.currency &&
			o.previous.amount >= (offer.previous?.amount ?? 0)
	);
}

export function withHistory(offer: CardOffer): CardOffer {
	const source = historicalSource(offer);
	return source ? { ...offer, previous: source.previous } : offer;
}
