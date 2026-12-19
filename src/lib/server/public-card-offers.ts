import { z } from 'zod';
import { getBonusChurnToday } from '#lib/bonus-churn.ts';
import type { CardOffer, OfferCatalog, OfferTerms } from '#lib/offer-watch.ts';
import { AppError } from './errors';

const SOURCE =
	'https://raw.githubusercontent.com/andenacitelli/credit-card-bonuses-api/master/exports/data.json';
const CACHE_MS = 4 * 60 * 60 * 1000;
const MAX_BYTES = 1_000_000;

// Only product pages. Never render the mirror's referral, affiliate or individual offer links.
const productHosts = new Set([
	'www.americanexpress.com',
	'global.americanexpress.com',
	'www.hilton.com',
	'www.schwab.com',
	'us.etrade.com',
	'www.rakuten.com',
	'www.bankofamerica.com',
	'www.alaskaair.com',
	'wwws.airfrance.us',
	'cards.barclaycardus.com',
	'creditcards.aa.com',
	'www.aarp.org',
	'www.wyndhamrewardscreditcard.com',
	'www.brex.com',
	'www.capitalone.com',
	'creditcards.chase.com',
	'www.amazon.com',
	'www.theexplorercard.com',
	'www.citi.com',
	'www.att.com',
	'www.costco.com',
	'www.ace.aaa.com',
	'www.discover.com',
	'latampass.latam.com',
	'qatarairways.cardless.com',
	'www.anacardusa.com',
	'www.lifemiles.com',
	'www.amtrak.com',
	'www.bestwestern.com',
	'www.penfed.org',
	'www.pnc.com',
	'pay.cathaypacific.com',
	'venmo.com',
	'www.paypal.com',
	'www.synchrony.com',
	'www.verizon.com',
	'www.virgin.com',
	'www.walmart.com',
	'www.td.com',
	'www.skypassvisa.com',
	'www.usbank.com',
	'www.gemini.com',
	'creditcards.wellsfargo.com',
	'www.biltrewards.com',
	'www.expedia.com'
]);

function productUrl(value: string | undefined): string | null {
	if (!value || !URL.canParse(value)) return null;
	const url = new URL(value);
	if (
		url.protocol !== 'https:' ||
		!productHosts.has(url.hostname) ||
		url.port ||
		url.username ||
		url.password ||
		url.search ||
		/referr?al|\/refer\b/i.test(url.pathname)
	)
		return null;
	url.hash = '';
	return url.href;
}

const code = z
	.string()
	.trim()
	.toUpperCase()
	.regex(/^[A-Z][A-Z0-9_]{0,39}$/);
const cardSchema = z.object({
	cardId: z.string().regex(/^[a-f0-9]{32}$/),
	name: z.string().trim().min(1).max(120),
	issuer: code,
	currency: code,
	isBusiness: z.boolean(),
	annualFee: z.number().min(0).max(100_000),
	isAnnualFeeWaived: z.boolean(),
	discontinued: z.literal(false),
	url: z.string().max(1024).optional(),
	offers: z.array(z.unknown()).max(100),
	historicalOffers: z.array(z.unknown()).max(200)
});
const termsSchema = z.object({
	spend: z.number().min(0).max(10_000_000),
	days: z.number().int().positive().max(1095),
	expiration: z.iso.date().nullish(),
	details: z.string().trim().max(600).nullish(),
	url: z.string().max(1024).optional(),
	amount: z
		.array(
			z.object({
				amount: z.number().int().nonnegative().max(10_000_000),
				currency: code.optional()
			})
		)
		.max(10),
	credits: z.array(z.unknown()).max(30).optional()
});

function offerTerms(input: unknown, currency: string): OfferTerms | null {
	const parsed = termsSchema.safeParse(input);
	if (!parsed.success) return null;
	const term = parsed.data;
	// A referral link can accompany a public offer. Exclude offers requiring one.
	if (
		/referral (?:only|bonus|required to)|targeted only|invitation only|https?:\/\//i.test(
			term.details ?? ''
		) ||
		/refer/i.test(term.url ?? '')
	)
		return null;
	const primary = term.amount.filter((a) => (a.currency ?? currency) === currency && a.amount > 0);
	if (primary.length !== 1) return null;
	const details = [term.details];
	if (term.credits?.length || term.amount.length > 1)
		details.push('Comparison excludes additional rewards.');
	// The feed uses one cent for offers requiring any purchase or another action.
	if (term.spend <= 0.01 && !term.details)
		details.push('Check the product page for qualifying actions.');
	return {
		amount: primary[0].amount,
		spend: term.spend <= 0.01 ? 0 : term.spend,
		days: term.days,
		expiration: term.expiration ?? null,
		details: details.filter(Boolean).join(' ') || null
	};
}

function best(a: OfferTerms, b: OfferTerms): number {
	return b.amount - a.amount || a.spend - b.spend || b.days - a.days;
}

export function normalizePublicCardOffers(data: unknown, today: string): CardOffer[] {
	if (!Array.isArray(data) || data.length > 1000) return [];
	const cards = new Map<string, CardOffer>();
	for (const row of data) {
		const parsed = cardSchema.safeParse(row);
		if (!parsed.success) continue;
		const card = parsed.data;
		if (cards.has(card.cardId)) continue;
		const parse = (value: unknown) => offerTerms(value, card.currency);
		const available = card.offers.map(parse).filter((o) => o !== null);
		const current = available.filter((o) => !o.expiration || o.expiration >= today).sort(best)[0];
		if (!current) continue;
		const previous =
			[
				...card.historicalOffers.map(parse).filter((o) => o !== null),
				...available.filter((o) => o.expiration && o.expiration < today)
			].sort(best)[0] ?? null;
		cards.set(card.cardId, {
			id: card.cardId,
			issuer: card.issuer,
			name: card.name,
			business: card.isBusiness,
			currency: card.currency,
			annualFee: card.annualFee,
			waived: card.isAnnualFeeWaived,
			url: productUrl(card.url),
			current,
			previous
		});
	}
	return [...cards.values()];
}

// Cache only public, validated offers. No account data or incoming headers reach the feed.
let cached: OfferCatalog | undefined;
let pending: Promise<OfferCatalog> | undefined;

async function loadCatalog(today: string): Promise<OfferCatalog> {
	try {
		const response = await fetch(SOURCE, {
			redirect: 'error',
			credentials: 'omit',
			signal: AbortSignal.timeout(5000)
		});
		if (
			!response.ok ||
			!response.body ||
			Number(response.headers.get('content-length')) > MAX_BYTES
		)
			throw new Error();
		let size = 0;
		const chunks: Uint8Array[] = [];
		for await (const chunk of response.body) {
			size += chunk.byteLength;
			if (size > MAX_BYTES) throw new Error();
			chunks.push(chunk);
		}
		const offers = normalizePublicCardOffers(
			JSON.parse(Buffer.concat(chunks).toString('utf8')),
			today
		);
		if (!offers.length) throw new Error();
		cached = { offers, checkedAt: new Date().toISOString(), stale: false };
		return cached;
	} catch {
		const offers = cached?.offers.filter(
			(o) => !o.current.expiration || o.current.expiration >= today
		);
		if (cached && offers?.length) return { ...cached, offers, stale: true };
		throw new AppError(
			'OFFERS_UNAVAILABLE',
			'Card offers are temporarily unavailable. Please try again.',
			503
		);
	}
}

export async function getPublicCardOffers(): Promise<OfferCatalog> {
	const today = getBonusChurnToday();
	if (
		cached &&
		Date.now() - Date.parse(cached.checkedAt) < CACHE_MS &&
		getBonusChurnToday(new Date(cached.checkedAt)) === today
	)
		return cached;
	if (!pending)
		pending = loadCatalog(today).finally(() => {
			pending = undefined;
		});
	return pending;
}
