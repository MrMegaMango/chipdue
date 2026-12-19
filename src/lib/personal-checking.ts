import { bonusChurnDeadline, formatBonusChurnDate } from './bonus-churn';
import type { BonusChurnAutomationResult } from './bonus-churn-automatic';
import type { EvidenceCheck as Check } from './bonus-churn-checks';
import type { AccountBonus, FinancialAccount } from './types';

export const PERSONAL_CHECKING_OFFERS = {
	chase: {
		name: 'Chase Total Checking',
		url: 'https://account.chase.com/consumer/banking/seo',
		checked: '2026-12-19'
	},
	wells: {
		name: 'Wells Fargo Everyday Checking',
		url: 'https://accountoffers.wellsfargo.com/checkingoffer/',
		checked: '2026-12-19'
	}
} as const;

type Bank = keyof typeof PERSONAL_CHECKING_OFFERS;
type Row = { bonus: AccountBonus; result: BonusChurnAutomationResult };
type Event = 'coupon' | 'closure' | 'payout';

const banks = { chase: /\bchase\b/i, wells: /\bwells\s+fargo\b/i };

function offerBank(url: string | null): Bank | null {
	if (!url) return null;
	try {
		const { origin, pathname } = new URL(url);
		const path = origin + pathname.replace(/\/$/, '');
		if (
			path === PERSONAL_CHECKING_OFFERS.chase.url ||
			path === 'https://www.chase.com/personal/offers/chase-total-checking-account-offer'
		)
			return 'chase';
		if (path + '/' === PERSONAL_CHECKING_OFFERS.wells.url) return 'wells';
	} catch {
		// An invalid or unrecognized campaign cannot identify an offer.
	}
	return null;
}

// A bank name by itself never opts someone into an offer. For earlier bonuses,
// personal checking at the same bank counts even across separate campaigns.
function personalRecord(bonus: AccountBonus, bank: Bank, accounts: FinancialAccount[]) {
	const linked = accounts.find((account) => account.id === bonus.accountId);
	if (
		bonus.cardId ||
		(linked && (linked.ownerType !== 'personal' || linked.accountType !== 'checking'))
	)
		return false;
	const text = [bonus.name, bonus.institution, bonus.offerTemplateId].join(' ');
	if (/\b(?:business|commercial|biz|referral|upgrade|brokerage|credit card)\b/i.test(text))
		return false;
	if (banks[bank === 'chase' ? 'wells' : 'chase'].test(text)) return false;
	if ([bonus.institution, linked?.institution].some((value) => value && !banks[bank].test(value)))
		return false;
	return (
		(linked || /\bchecking\b/i.test(text)) &&
		banks[bank].test(text + ' ' + (linked?.institution ?? ''))
	);
}

const labels = {
	coupon: '2 years since coupon enrollment',
	closure: 'Over 90 days since closure',
	payout: '12 months since last bonus'
};
const prompts = {
	coupon: 'Check the last coupon enrollment date in your Chase offer confirmation.',
	closure: 'Verify the closing date on your final checking statement.',
	payout: 'Find the last personal checking bonus credit on your statement.'
};

// Only use dates attached to a specific event. Never promote private prose to
// a saved fact, infer enrollment from payout, or treat a reminder as a payment.
const context = {
	coupon: /\bcoupon enrol{1,2}ment(?: date)?(?: was)?(?: on)?[ :=]+$/i,
	closure: /\b(?:closed|closure)(?: date)?(?: was)?(?: by| on| around)?[ :=]+$/i,
	payout:
		/\bbonus (?:payment|payout|(?:was |had |has )?(?:posted|paid|arrived|received|credited))(?: date)?(?: was)?(?: by| on| around)?[ :=]+$/i
};
const months =
	'January February March April May June July August September October November December'
		.toLowerCase()
		.split(' ');

function noteHint(bonus: AccountBonus, event: Event, today: string) {
	const possible = new Map<string, string>();
	const notes = [bonus.churn?.notes, bonus.notes].join('\n');
	for (const clause of notes.split(/[.;!?\n]|,\s+(?=not\b)/i)) {
		if (
			/\b(?:not|never|no|expected|projected|scheduled for|will|if|cancelled|reversed|business|referral)\b/i.test(
				clause
			)
		)
			continue;
		for (const match of clause.matchAll(
			/\b(?:(\d{4}-\d{2}-\d{2})|([a-z]{3,9}) (\d{1,2})(?:,? (\d{4}))?)\b/gi
		)) {
			const before = clause.slice(0, match.index);
			const after = clause.slice(match.index + match[0].length);
			const closureBound =
				event === 'closure' && /^ (?:is |was )?(?:the )?(?:known[- ])?closed[- ]by\b/i.test(after);
			if (!context[event].test(before) && !closureBound) continue;
			const [, iso, month, day, year] = match;
			let date: string | undefined = iso;
			if (!date) {
				const short = month.toLowerCase().replace(/^sept$/, 'sep');
				const number = months.findIndex((name) => short === name || short === name.slice(0, 3)) + 1;
				if (!number) continue;
				const suffix = String(number).padStart(2, '0') + '-' + day.padStart(2, '0');
				if (year) date = year + '-' + suffix;
				// A yearless closure bound is useful only if it independently matches
				// the saved reminder at the bank's 90-day boundary or the day after.
				const review = bonus.churn?.manualEligibleDate;
				if (!date && event === 'closure' && review) {
					const endYear = Number(review.slice(0, 4));
					date = [endYear, endYear - 1]
						.map((y) => y + '-' + suffix)
						.find((d) => [90, 91].some((n) => bonusChurnDeadline(d, 0, n) === review));
				}
			}
			if (date && date <= today && bonusChurnDeadline(date, 0, 1)) {
				const bound = closureBound || /\bby\s*$/i.test(before);
				const prefix = bound ? (event === 'closure' ? 'Closed by ' : 'Paid by ') : 'Estimated ';
				possible.set(date, prefix + formatBonusChurnDate(date) + ' · Notes');
			}
		}
	}
	if (possible.size !== 1) return null;
	const [date, evidence] = [...possible][0];
	return { date, evidence };
}

function timing(rows: Row[], event: Event, today: string): Check {
	const label = labels[event];
	const action = prompts[event];
	const [months, days] = event === 'closure' ? [0, 91] : [event === 'coupon' ? 24 : 12, 0];
	const dates = rows
		.flatMap(({ bonus, result }) => {
			const saved =
				event === 'coupon'
					? bonus.churn?.couponEnrolledDate
					: event === 'closure'
						? result.closedDate
						: result.paidDate;
			const invalidDate =
				event === 'payout'
					? bonus.paidDate != null && !result.paidDate
					: event === 'closure' && bonus.churn?.closedDate != null && !result.closedDate;
			if (invalidDate) return [];
			const hint = saved ? null : noteHint(bonus, event, today);
			const date = saved ?? hint?.date;
			if (!date || date > today) return [];
			const deadline = bonusChurnDeadline(date, months, days);
			if (!deadline) return [];
			const posted = event === 'payout' && result.dateSources.paidDate === 'transaction';
			const source = posted ? 'Posted credit' : 'Saved date';
			return [
				{
					confirmed: !!saved,
					deadline,
					evidence: hint?.evidence ?? source + ' · ' + formatBonusChurnDate(date)
				}
			];
		})
		.sort((a, b) => b.deadline.localeCompare(a.deadline));
	const blocker = dates.find((item) => item.confirmed && item.deadline > today);
	if (blocker)
		return {
			label,
			state: 'blocked',
			evidence: blocker.evidence,
			action: 'Recheck on ' + formatBonusChurnDate(blocker.deadline) + '.',
			date: blocker.deadline
		};
	if (dates.length !== rows.length)
		return {
			label,
			state: 'unknown',
			evidence: rows.length > 1 ? 'A prior record is missing a date.' : 'No confirmed date.',
			action
		};
	const latest = dates[0];
	if (dates.every((item) => item.confirmed))
		return { label, state: 'met', evidence: latest.evidence, action: '' };
	const inferred = dates.find((item) => !item.confirmed)!;
	return {
		label,
		state: latest.deadline <= today ? 'likely' : 'unknown',
		evidence: inferred.evidence,
		action
	};
}

function confirmation(
	label: string,
	confirmed: string | null | undefined,
	today: string,
	action: string
): Check | null {
	if (!confirmed || confirmed > today || !bonusChurnDeadline(confirmed, 0, 1)) return null;
	const current = confirmed === today;
	return {
		label,
		state: current ? 'met' : 'likely',
		evidence: 'Confirmed by you · ' + formatBonusChurnDate(confirmed),
		action: current ? '' : action
	};
}

function ownership(
	bonus: AccountBonus,
	accounts: FinancialAccount[],
	today: string,
	hasClosure: boolean
): Check {
	const label = 'No open personal checking';
	const action = 'Confirm that you have no open personal checking account at this bank.';
	if (accounts.some((a) => a.status === 'active'))
		return {
			label,
			state: 'blocked',
			evidence: 'Active personal checking in Accounts.',
			action: 'Review the active checking account before applying.'
		};
	return (
		confirmation(label, bonus.churn?.noOpenAccountAsOf, today, action) ?? {
			label,
			state: hasClosure || accounts.some((a) => a.status === 'closed') ? 'likely' : 'unknown',
			evidence: 'No active match in Accounts.',
			action
		}
	);
}

function negativeBalance(bonus: AccountBonus, accounts: FinancialAccount[], today: string): Check {
	const label = 'No negative-balance closure in 3 years';
	const action = 'Check the closing balances on your final Chase statements.';
	if (accounts.some((a) => a.status === 'closed' && (a.currentBalanceCents ?? 0) < 0)) {
		return {
			label,
			state: 'unknown',
			evidence: 'A closed account shows a negative balance.',
			action
		};
	}
	return (
		confirmation(label, bonus.churn?.noNegativeClosureAsOf, today, action) ?? {
			label,
			state: 'unknown',
			evidence: 'Closing balances are unverified.',
			action
		}
	);
}

// This only suggests a source. Checks require an explicit matching offer URL.
export function checkingOfferOption(bonus: AccountBonus, accounts: FinancialAccount[]) {
	if (/\b(?:premier|sapphire|private|college|student|savings|targeted)\b/i.test(bonus.name))
		return null;
	const bank = (Object.keys(banks) as Bank[]).find((key) => personalRecord(bonus, key, accounts));
	return bank ? PERSONAL_CHECKING_OFFERS[bank] : null;
}

export function personalCheckingChecks(
	bonus: AccountBonus,
	result: BonusChurnAutomationResult,
	accounts: FinancialAccount[],
	today: string,
	history: Row[]
) {
	const bank = offerBank(result.sourceUrl);
	if (!bank || checkingOfferOption(bonus, accounts) !== PERSONAL_CHECKING_OFFERS[bank]) return null;
	const rows = [
		{ bonus, result },
		...history.filter(
			(row) =>
				row.bonus.id !== bonus.id &&
				row.bonus.status !== 'planned' &&
				row.bonus.status !== 'abandoned' &&
				personalRecord(row.bonus, bank, accounts)
		)
	];
	const checking = accounts.filter(
		(a) =>
			a.accountType === 'checking' &&
			a.ownerType === 'personal' &&
			(banks[bank].test(a.institution ?? a.nickname) ||
				rows.some((row) => row.bonus.accountId === a.id))
	);
	const closed =
		!!result.closedDate || (bonus.churn?.closedDate == null && !!noteHint(bonus, 'closure', today));
	const open = ownership(bonus, checking, today, closed);
	const checks =
		bank === 'chase'
			? [
					timing(rows, 'coupon', today),
					timing(rows, 'closure', today),
					open,
					negativeBalance(bonus, checking, today)
				]
			: [timing(rows, 'payout', today), open];
	return { bank, ...PERSONAL_CHECKING_OFFERS[bank], checks };
}
