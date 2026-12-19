import { describe, expect, it } from 'vitest';
import { buildChurnReview } from './bonus-churn-checks';
import { resolveAutomaticBonusChurn } from './bonus-churn-automatic';
import { PERSONAL_CHECKING_OFFERS as offers, personalCheckingChecks } from './personal-checking';
import type { AccountBonus, BonusChurn, FinancialAccount } from './types';

const today = '2031-04-02';

function record(
	bank: keyof typeof offers,
	fields: Partial<BonusChurn> = {},
	changes: Partial<AccountBonus> = {}
) {
	const bonus: AccountBonus = {
		id: 'past',
		name: 'Checking offer',
		institution: bank === 'chase' ? 'Chase' : 'Wells Fargo',
		status: 'closed',
		currency: 'USD',
		accountId: null,
		cardId: null,
		offerTemplateId: null,
		offerDateOverrideConfirmed: false,
		trackingOnly: true,
		rewardCents: null,
		spendTargetCents: null,
		openedDate: null,
		paidDate: null,
		requirementDeadline: null,
		expectedPayoutDate: null,
		safeToCloseDate: null,
		feeFreeDowngradeDate: null,
		feeFreeDowngradeDateSource: 'estimated',
		churn: {
			mode: 'manual',
			conditions: [],
			requiresClosed: false,
			closedDate: null,
			manualEligibleDate: today,
			notes: null,
			presetId: null,
			sourceUrl: offers[bank].url,
			...fields
		},
		notes: null,
		requirements: [],
		createdAt: '',
		updatedAt: '',
		...changes
	};
	return { bonus, result: resolveAutomaticBonusChurn(bonus, {}, today) };
}

function account(changes: Partial<FinancialAccount> = {}): FinancialAccount {
	return {
		id: 'linked',
		source: 'connected',
		accountType: 'checking',
		ownerType: 'personal',
		status: 'active',
		institution: 'Chase',
		nickname: 'Household',
		...changes
	} as FinancialAccount;
}

type Row = ReturnType<typeof record>;
function review(row: Row, accounts: FinancialAccount[] = [], others: Row[] = []) {
	return personalCheckingChecks(row.bonus, row.result, accounts, today, [row, ...others]);
}

describe('personal checking offer matching', () => {
	it('requires a supported offer and matching product, not a bank name', () => {
		for (const url of [
			null,
			'not a URL',
			'https://www.chase.com',
			'https://account.chase.com.example.org/consumer/banking/seo',
			'https://account.chase.com/business/consumer/banking/seo',
			offers.wells.url
		]) {
			expect(review(record('chase', { sourceUrl: url }))).toBeNull();
		}
		for (const name of [
			'Chase',
			'Premier checking',
			'Checking referral',
			'Business Checking',
			'Wells Fargo checking',
			'Checking & savings'
		]) {
			expect(review(record('chase', {}, { name }))).toBeNull();
		}
		expect(review(record('wells', {}, { cardId: 'card' }))).toBeNull();
		expect(
			review(record('chase', {}, { accountId: 'linked' }), [account({ ownerType: 'business' })])
		).toBeNull();
		expect(
			review(
				record('chase', {
					sourceUrl:
						'https://www.chase.com/personal/offers/chase-total-checking-account-offer/?offer=example'
				})
			)?.bank
		).toBe('chase');
	});
	it('does not count the reminder as proof or substitute a payout for coupon enrollment', () => {
		const row = record('chase', {}, { openedDate: '2025-01-01', paidDate: '2025-01-02' });
		expect(review(row)?.checks.map((c) => c.state)).toEqual([
			'unknown',
			'unknown',
			'unknown',
			'unknown'
		]);
	});
});

describe('Chase personal checking', () => {
	it('keeps notes tentative, including a yearless closure bound supported by a conservative reminder', () => {
		const row = record('chase', {
			notes:
				'Coupon enrollment Feb 7, 2029. January 1 was the known-closed-by date, not necessarily the exact closure.'
		});
		const before = JSON.stringify(row);
		const checks = review(row)?.checks;
		expect(checks?.map((c) => c.state)).toEqual(['likely', 'likely', 'likely', 'unknown']);
		expect(checks?.[0].evidence).toContain('Feb 7, 2029');
		expect(checks?.[1].evidence).toBe('Closed by Jan 1, 2031 · Notes');
		expect(JSON.stringify(row)).toEqual(before);
	});
	it('requires the full wait and gives saved evidence precedence over notes', () => {
		const row = record('chase', {
			notes: 'Coupon enrollment 2022-05-05.',
			couponEnrolledDate: '2029-04-03',
			closedDate: '2031-01-02'
		});
		expect(review(row)?.checks.slice(0, 2)).toMatchObject([
			{ state: 'blocked', date: '2031-04-03' },
			{ state: 'blocked', date: '2031-04-03' }
		]);
		const clear = record('chase', {
			couponEnrolledDate: '2029-04-02',
			closedDate: '2031-01-01',
			noOpenAccountAsOf: today,
			noNegativeClosureAsOf: today
		});
		expect(review(clear)?.checks.every((c) => c.state === 'met' && !c.action)).toBe(true);
	});
	it('uses an active personal checking account even if hidden, and ignores unrelated holdings', () => {
		const row = record('chase', { noOpenAccountAsOf: today, noNegativeClosureAsOf: today });
		expect(review(row, [account({ hidden: true })])?.checks[2].state).toBe('blocked');
		expect(
			review(record('chase', {}, { accountId: 'linked' }), [account({ institution: null })])
				?.checks[2].state
		).toBe('blocked');
		expect(
			review(row, [
				account({ status: 'planned' }),
				account({ accountType: 'brokerage' }),
				account({ ownerType: 'business' }),
				account({ institution: 'Community Bank' })
			])?.checks[2].state
		).toBe('met');
		expect(
			review(row, [account({ status: 'closed', currentBalanceCents: -99 })])?.checks[3].state
		).toBe('unknown');
	});
	it('shows old confirmations as dated evidence and declines to infer closure from an unrelated date', () => {
		const row = record('chase', {
			noOpenAccountAsOf: '2031-04-01',
			noNegativeClosureAsOf: '2031-04-01',
			notes: 'Close by June 5. Closed by February 2. Offer reviewed 2030-07-01.'
		});
		expect(review(row)?.checks.map((c) => c.state)).toEqual([
			'unknown',
			'unknown',
			'likely',
			'likely'
		]);
	});
});

describe('reminders and current eligibility checks', () => {
	it('retains the original reminder while a new posted date pushes the review later', () => {
		const row = record('wells', { manualEligibleDate: '2030-06-01' }, { paidDate: '2031-01-15' });
		expect(buildChurnReview(row, [], today, [row])).toMatchObject({
			group: 'waiting',
			reminder: '2030-06-01',
			reviewDate: '2032-01-15'
		});
		expect(
			buildChurnReview(row, [account({ institution: 'Wells Fargo' })], today, [row])
		).toMatchObject({ tone: 'blocked', action: expect.stringContaining('active checking') });
	});
	it('keeps unverified statements tentative even after a reminder is due', () => {
		const row = record('wells', { notes: 'Bonus paid March 1, 2029. Closed on June 4, 2029.' });
		expect(buildChurnReview(row, [], today, [row])).toMatchObject({
			tone: 'likely',
			group: 'review',
			action: expect.stringContaining('statement')
		});
		const future = record(
			'wells',
			{ notes: 'Bonus paid March 1, 2029.' },
			{ paidDate: '2032-01-01' }
		);
		expect(review(future)?.checks[0].state).toBe('unknown');
	});
});

describe('Wells Fargo consumer checking', () => {
	it('treats estimated payment and closure as inferences, never confirmed events', () => {
		const row = record('wells', {
			notes:
				'The prior bonus had arrived by March 28, 2030, when a bill was scheduled. Account closure was around May 7, 2030, based on a letter.'
		});
		const checks = review(row)?.checks;
		expect(checks?.map((c) => c.state)).toEqual(['likely', 'likely']);
		expect(checks?.[0].evidence).toBe('Paid by Mar 28, 2030 · Notes');
	});
	it('leaves speculative, conflicting or invalid clues unconfirmed', () => {
		for (const notes of [
			'Bonus payment 2030-02-30.',
			'Bonus received 2027-05-09. Bonus posted 2028-01-03.',
			'No bonus payment on 2027-03-04.',
			'Business bonus credited on 2027-03-04.',
			'Bonus posted 2030-09-20.',
			'Bonus payment 2033-12-15.'
		]) {
			expect(review(record('wells', { notes }))?.checks[0].state).toBe('unknown');
		}
	});
	it('respects a more recent personal bonus across offers with no business crossover', () => {
		const row = record('wells', { notes: 'Bonus paid 2031-03-01.' }, { paidDate: '2030-04-02' });
		const other = record(
			'wells',
			{},
			{ id: 'new', name: 'Consumer checking bonus', paidDate: '2031-02-20' }
		);
		const business = record(
			'wells',
			{},
			{ id: 'business', name: 'Small Business Checking', paidDate: '2031-03-15' }
		);
		expect(review(row, [], [business])?.checks[0].state).toBe('met');
		expect(review(row, [], [business, other])?.checks[0]).toMatchObject({
			state: 'blocked',
			date: '2032-02-20'
		});
	});
	it('reflects a posted credit and leaves an active account as a separate blocker', () => {
		const row = record('wells');
		row.result.paidDate = '2028-02-29';
		row.result.dateSources.paidDate = 'transaction';
		const checks = review(row, [account({ institution: 'Wells Fargo' })])?.checks;
		expect(checks?.[0]).toMatchObject({
			state: 'met',
			evidence: expect.stringMatching(/Posted.*Feb 29, 2028/)
		});
		expect(checks?.[1].state).toBe('blocked');
	});
});
