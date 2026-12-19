import type { AccountBonus, BonusChurnCondition, FinancialAccount } from './types';
import { bonusChurnDeadline, conditionSummary, formatBonusChurnDate } from './bonus-churn';
import type { BonusChurnAutomationResult } from './bonus-churn-automatic';
import { personalCheckingChecks } from './personal-checking';

export type EvidenceCheck = {
	label: string;
	state: 'met' | 'likely' | 'unknown' | 'blocked';
	evidence: string;
	action: string;
	date?: string;
};

export const checkLabels = {
	met: 'Met',
	likely: 'Likely met',
	unknown: 'Verify',
	blocked: 'Not met'
} as const;

type RecordWithEvidence = { bonus: AccountBonus; result: BonusChurnAutomationResult };

const eventNames = {
	openedDate: 'opening date',
	paidDate: 'bonus posting date',
	closedDate: 'closure date'
};

export function dateEvidence(source: 'saved' | 'transaction' | 'account' | null): string {
	switch (source) {
		case 'saved':
			return 'Saved date';
		case 'transaction':
			return 'Posted activity';
		case 'account':
			return 'Linked account';
		default:
			return 'Unconfirmed';
	}
}

function dateCheck(
	result: BonusChurnAutomationResult,
	today: string,
	condition?: BonusChurnCondition
): EvidenceCheck {
	const anchor = condition?.anchor ?? 'closedDate';
	const label = condition ? conditionSummary(condition) : 'Previous account closed';
	const start = result[anchor];
	const date =
		start && condition ? bonusChurnDeadline(start, condition.months, condition.days) : start;
	if (!date || !start || start > today) {
		return {
			label,
			state: 'unknown',
			evidence: `No confirmed ${eventNames[anchor]}.`,
			action: `Check your statement for the actual ${eventNames[anchor]}.`
		};
	}
	const done = date <= today;
	const period = condition ? ` → ${formatBonusChurnDate(date)}` : '';
	return {
		label,
		state: done ? 'met' : 'blocked',
		evidence: `${dateEvidence(result.dateSources[anchor])} · ${formatBonusChurnDate(start)}${period}`,
		action: done ? '' : `Recheck on ${formatBonusChurnDate(date)}.`,
		date
	};
}

function reviewStatus(
	checks: EvidenceCheck[],
	other: boolean,
	missing: boolean,
	scheduled: boolean,
	fallback: string
) {
	if (other) return { group: 'other', status: fallback, tone: 'plain' } as const;
	if (checks.some((c) => c.state === 'blocked' && !c.date))
		return { group: 'review', status: 'Blocked', tone: 'blocked' } as const;
	if (missing) return { group: 'missing', status: fallback, tone: 'unknown' } as const;
	if (checks.some((c) => c.state === 'blocked'))
		return { group: 'waiting', status: 'Cooling down', tone: 'waiting' } as const;
	if (scheduled) return { group: 'waiting', status: 'Reminder set', tone: 'waiting' } as const;
	if (checks.some((c) => c.state === 'unknown'))
		return { group: 'review', status: 'Needs verification', tone: 'unknown' } as const;
	if (checks.some((c) => c.state === 'likely'))
		return { group: 'review', status: 'Likely met', tone: 'likely' } as const;
	return { group: 'review', status: 'Tracked checks met', tone: 'met' } as const;
}

export function buildChurnReview(
	{ bonus, result }: RecordWithEvidence,
	accounts: FinancialAccount[],
	today: string,
	history: RecordWithEvidence[]
) {
	const rule = result.effectiveRule;
	const manual = rule?.mode === 'manual';
	const restricted = rule?.mode === 'restricted';
	const personal = restricted
		? null
		: personalCheckingChecks(bonus, result, accounts, today, history);
	const checks: EvidenceCheck[] = personal ? [...personal.checks] : [];
	if (rule && !restricted) {
		const conditions = rule.mode === 'rules' ? rule.conditions : [];
		for (const condition of conditions) checks.push(dateCheck(result, today, condition));
		if (rule.requiresClosed && !conditions.some((c) => c.anchor === 'closedDate')) {
			checks.push(dateCheck(result, today));
		}
	}

	// A saved reminder schedules a review. It never proves an issuer condition.
	if (manual && !personal) {
		checks.push({
			label: 'Current offer requirements',
			state: 'unknown',
			evidence: 'The reminder does not verify the bank’s rules.',
			action: 'Check the current offer against your account history.'
		});
	}

	const blocked = checks.filter((c) => c.state === 'blocked');
	const firstUnknown = checks.find((c) => c.state === 'unknown');
	const firstLikely = checks.find((c) => c.state === 'likely');
	const blocker =
		blocked.find((c) => !c.date) ??
		blocked.toSorted((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))[0];
	const reminder = manual ? rule.manualEligibleDate : null;
	const scheduled = Boolean(reminder && reminder > today);
	const waitUntil = [scheduled ? reminder : null, ...blocked.map((c) => c.date)]
		.filter((value): value is string => Boolean(value))
		.sort()
		.at(-1);
	const decision = reviewStatus(
		checks,
		restricted || (!rule && !personal),
		result.tracker.status === 'needs_info' &&
			(!manual || (rule.requiresClosed && !result.closedDate) || !personal),
		scheduled,
		result.statusLabel
	);
	let action = 'Confirm the current offer terms before applying.';
	if (decision.group === 'other') action = result.detail;
	else if (decision.group === 'missing') action = firstUnknown?.action || result.detail;
	else if (blocker && (!blocker.date || blocker.date === waitUntil)) action = blocker.action;
	else if (scheduled) action = 'Review the offer on your saved reminder date.';
	else if (firstUnknown || firstLikely) action = (firstUnknown ?? firstLikely)!.action;
	const days = waitUntil
		? Math.round((Date.parse(waitUntil) - Date.parse(today)) / 86400000)
		: null;
	return {
		checks,
		...decision,
		action,
		personal,
		reminder,
		days,
		reviewDate: waitUntil ?? result.tracker.reviewDate,
		url: result.sourceUrl,
		checked: personal?.checked ?? result.ruleVerifiedAt
	};
}

export type ChurnReview = ReturnType<typeof buildChurnReview>;
