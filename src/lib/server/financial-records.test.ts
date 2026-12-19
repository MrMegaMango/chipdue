import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	buildInvestmentComparison,
	needsBrokerageHistoryRefresh
} from '#lib/investment-benchmark.ts';
import { listCards } from './cards';
import { closeDatabaseForTests, getDatabase } from './database';
import {
	createBonus,
	createFinancialAccount,
	deleteBonus,
	getBonus,
	listBonuses,
	listFinancialAccounts,
	replaceConnectedFinancialAccounts,
	replaceEstimatedFinancialAccountHistory,
	updateBonus,
	updateFinancialAccount
} from './financial-records';
import { decryptJson, encryptJson, resetCryptoStateForTests } from './crypto';
import { savePlaidItem } from './plaid-store';
import { listRecordRows } from './record-rows';
import { createBonusSchema, createFinancialAccountSchema } from './schemas';

describe.sequential('encrypted financial records', () => {
	let temporaryDirectory: string;
	let previousDataDirectory: string | undefined;

	beforeEach(() => {
		previousDataDirectory = process.env.CARDDUE_DATA_DIR;
		temporaryDirectory = mkdtempSync(join(tmpdir(), 'chipdue-financial-records-'));
		process.env.CARDDUE_DATA_DIR = temporaryDirectory;
		closeDatabaseForTests();
		resetCryptoStateForTests();
	});

	afterEach(() => {
		vi.useRealTimers();
		closeDatabaseForTests();
		resetCryptoStateForTests();
		if (previousDataDirectory === undefined) delete process.env.CARDDUE_DATA_DIR;
		else process.env.CARDDUE_DATA_DIR = previousDataDirectory;
		rmSync(temporaryDirectory, { recursive: true, force: true });
	});

	it('keeps accounts and bonuses separate from legacy credit-card records', async () => {
		const account = await createFinancialAccount(
			createFinancialAccountSchema.parse({
				nickname: 'Operating account',
				institution: 'Example Bank',
				accountType: 'checking',
				ownerType: 'business',
				apyBasisPoints: 425,
				currentBalanceCents: 125_000
			})
		);
		const bonus = await createBonus(
			createBonusSchema.parse({
				accountId: account.id,
				name: 'Business checking bonus',
				rewardCents: 40_000,
				requirements: [{ label: 'Complete five qualifying deposits' }]
			})
		);

		expect(await listCards()).toEqual([]);
		expect(await listFinancialAccounts()).toMatchObject([
			{
				nickname: 'Operating account',
				ownerType: 'business',
				apyBasisPoints: 425,
				apySource: 'manual',
				apyUpdatedAt: expect.any(String),
				hidden: false
			}
		]);
		expect(await listBonuses()).toMatchObject([
			{ name: 'Business checking bonus', accountId: account.id }
		]);
		expect(bonus.requirements[0]).toMatchObject({
			label: 'Complete five qualifying deposits',
			completed: false
		});
		expect(bonus.offerDateOverrideConfirmed).toBe(false);
		expect(bonus.cardId).toBeNull();
		expect(bonus.spendTargetCents).toBeNull();
		expect(bonus.requirements[0].id).toMatch(/^[0-9a-f-]{36}$/);

		const durableRows = getDatabase().prepare('SELECT payload_enc FROM cards').all();
		const durableText = JSON.stringify(durableRows);
		expect(durableText).not.toContain('Operating account');
		expect(durableText).not.toContain('Business checking bonus');
		expect(durableText).not.toContain('Example Bank');
	});

	it('reads local bonuses without loading connected account rows', async () => {
		const connectionId = await savePlaidItem('synthetic-item', 'synthetic-token', 'Example Bank');
		await replaceConnectedFinancialAccounts(
			'plaid',
			connectionId,
			[
				{
					accountId: 'synthetic-checking',
					nickname: 'Connected checking',
					institution: 'Example Bank',
					institutionLogoBase64: null,
					accountType: 'checking',
					last4: '1234',
					currency: 'USD',
					currentBalanceCents: 100_000,
					costBasisCents: null,
					holdings: null
				}
			],
			'2026-09-01T12:00:00.000Z'
		);
		const [account] = await listFinancialAccounts();
		const bonus = await createBonus(
			createBonusSchema.parse({ name: 'Connected account bonus', accountId: account.id })
		);

		expect((await listRecordRows('manual')).map((row) => row.id)).toEqual([bonus.id]);
		expect(await listRecordRows()).toHaveLength(2);
		expect(await listBonuses()).toEqual([bonus]);
		expect(await listFinancialAccounts()).toEqual([account]);
	});

	it('updates progress and removes only the requested record type', async () => {
		const account = await createFinancialAccount(
			createFinancialAccountSchema.parse({ nickname: 'Brokerage', accountType: 'brokerage' })
		);
		const bonus = await createBonus(
			createBonusSchema.parse({
				name: 'Transfer offer',
				status: 'active',
				requirements: [{ label: 'Transfer assets' }]
			})
		);
		await updateFinancialAccount(account.id, { currentBalanceCents: 250_000, hidden: true });
		await updateBonus(bonus.id, {
			status: 'qualified',
			requirements: [{ ...bonus.requirements[0], completed: true }]
		});

		expect((await listFinancialAccounts())[0]).toMatchObject({
			currentBalanceCents: 250_000,
			hidden: true
		});
		expect((await listBonuses())[0]).toMatchObject({
			status: 'qualified',
			requirements: [{ completed: true }]
		});

		await deleteBonus(bonus.id);
		expect(await listBonuses()).toEqual([]);
		expect(await listFinancialAccounts()).toHaveLength(1);
	});

	it('stores the fee-free downgrade deadline separately and preserves it on unrelated updates', async () => {
		const dates = {
			safeToCloseDate: '2028-02-29',
			feeFreeDowngradeDate: '2028-03-15',
			feeFreeDowngradeDateSource: 'issuer_confirmed'
		};
		const bonus = await createBonus(
			createBonusSchema.parse({ name: 'Card upgrade bonus', ...dates })
		);
		expect(bonus).toMatchObject(dates);
		const row = getDatabase()
			.prepare('SELECT payload_enc FROM cards WHERE id = ?')
			.get(bonus.id) as { payload_enc: string };
		expect(row.payload_enc).not.toContain(dates.feeFreeDowngradeDate);
		expect(decryptJson<Record<string, unknown>>(row.payload_enc, `card:${bonus.id}`)).toMatchObject(
			dates
		);

		closeDatabaseForTests();
		resetCryptoStateForTests();
		expect(await getBonus(bonus.id)).toMatchObject(dates);
		expect((await listBonuses())[0]).toMatchObject(dates);
		expect(await updateBonus(bonus.id, { status: 'paid', notes: 'Bonus received' })).toMatchObject(
			dates
		);
		expect(await updateBonus(bonus.id, { feeFreeDowngradeDate: '2028-03-14' })).toMatchObject({
			safeToCloseDate: dates.safeToCloseDate,
			feeFreeDowngradeDate: '2028-03-14'
		});
		expect(await updateBonus(bonus.id, { feeFreeDowngradeDate: null })).toMatchObject({
			safeToCloseDate: dates.safeToCloseDate,
			feeFreeDowngradeDate: null
		});
		expect((await getBonus(bonus.id)).feeFreeDowngradeDate).toBeNull();
	});

	it('persists estimated deadline provenance and preserves it when editing other bonus details', async () => {
		const deadline = {
			feeFreeDowngradeDate: '2028-03-15',
			feeFreeDowngradeDateSource: 'estimated' as const
		};
		const bonus = await createBonus(
			createBonusSchema.parse({ name: 'Estimated card bonus', ...deadline })
		);
		const row = getDatabase()
			.prepare('SELECT payload_enc FROM cards WHERE id = ?')
			.get(bonus.id) as { payload_enc: string };
		expect(row.payload_enc).not.toContain('estimated');
		expect(decryptJson<Record<string, unknown>>(row.payload_enc, `card:${bonus.id}`)).toMatchObject(
			deadline
		);

		closeDatabaseForTests();
		resetCryptoStateForTests();
		expect(await getBonus(bonus.id)).toMatchObject(deadline);
		expect((await listBonuses())[0]).toMatchObject(deadline);
		expect(await updateBonus(bonus.id, { status: 'paid', notes: 'Offer completed' })).toMatchObject(
			deadline
		);
		expect(
			await updateBonus(bonus.id, {
				name: 'Updated bonus',
				feeFreeDowngradeDate: deadline.feeFreeDowngradeDate
			})
		).toMatchObject(deadline);
		expect(await updateBonus(bonus.id, { feeFreeDowngradeDate: '2028-03-14' })).toMatchObject({
			feeFreeDowngradeDate: '2028-03-14',
			feeFreeDowngradeDateSource: 'estimated'
		});
		const confirmedDeadline = {
			feeFreeDowngradeDate: '2028-03-16',
			feeFreeDowngradeDateSource: 'issuer_confirmed' as const
		};
		expect(await updateBonus(bonus.id, confirmedDeadline)).toMatchObject(confirmedDeadline);
		expect(await getBonus(bonus.id)).toMatchObject(confirmedDeadline);
		expect(await updateBonus(bonus.id, deadline)).toMatchObject(deadline);
		expect(await updateBonus(bonus.id, { feeFreeDowngradeDate: null })).toMatchObject({
			feeFreeDowngradeDate: null,
			feeFreeDowngradeDateSource: 'issuer_confirmed'
		});
	});

	it('preserves issuer confirmation for older encrypted deadlines without provenance', async () => {
		const bonus = await createBonus(
			createBonusSchema.parse({
				name: 'Legacy confirmed bonus',
				feeFreeDowngradeDate: '2028-03-15'
			})
		);
		const database = getDatabase();
		const row = database.prepare('SELECT payload_enc FROM cards WHERE id = ?').get(bonus.id) as {
			payload_enc: string;
		};
		const legacyPayload = decryptJson<Record<string, unknown>>(row.payload_enc, `card:${bonus.id}`);
		delete legacyPayload.feeFreeDowngradeDateSource;
		database
			.prepare('UPDATE cards SET payload_enc = ? WHERE id = ?')
			.run(encryptJson(legacyPayload, `card:${bonus.id}`), bonus.id);

		const deadline = {
			feeFreeDowngradeDate: '2028-03-15',
			feeFreeDowngradeDateSource: 'issuer_confirmed'
		};
		expect(await getBonus(bonus.id)).toMatchObject(deadline);
		expect((await listBonuses())[0]).toMatchObject(deadline);
		expect(await updateBonus(bonus.id, { notes: 'Saved legacy bonus' })).toMatchObject(deadline);
	});

	it('does not infer a fee-free downgrade deadline from the hold date in older encrypted bonuses', async () => {
		const bonus = await createBonus(
			createBonusSchema.parse({ name: 'Legacy card bonus', safeToCloseDate: '2028-02-29' })
		);
		const database = getDatabase();
		const row = database.prepare('SELECT payload_enc FROM cards WHERE id = ?').get(bonus.id) as {
			payload_enc: string;
		};
		const legacyPayload = decryptJson<Record<string, unknown>>(row.payload_enc, `card:${bonus.id}`);
		delete legacyPayload.feeFreeDowngradeDate;
		delete legacyPayload.feeFreeDowngradeDateSource;
		database
			.prepare('UPDATE cards SET payload_enc = ? WHERE id = ?')
			.run(encryptJson(legacyPayload, `card:${bonus.id}`), bonus.id);

		expect(await getBonus(bonus.id)).toMatchObject({
			safeToCloseDate: '2028-02-29',
			feeFreeDowngradeDate: null,
			feeFreeDowngradeDateSource: 'issuer_confirmed'
		});
		expect((await listBonuses())[0].feeFreeDowngradeDate).toBeNull();
		expect((await updateBonus(bonus.id, { status: 'paid' })).feeFreeDowngradeDate).toBeNull();
		expect(
			(await updateBonus(bonus.id, { feeFreeDowngradeDate: '2028-03-15' })).feeFreeDowngradeDate
		).toBe('2028-03-15');
	});

	it('clears the fee deadline when the linked card changes unless a new date is supplied', async () => {
		const firstCardId = '10000000-0000-4000-8000-000000000001';
		const secondCardId = '10000000-0000-4000-8000-000000000002';
		const bonus = await createBonus(
			createBonusSchema.parse({
				name: 'Card bonus',
				cardId: firstCardId,
				safeToCloseDate: '2028-02-29',
				feeFreeDowngradeDate: '2028-03-15',
				feeFreeDowngradeDateSource: 'estimated'
			})
		);
		expect((await updateBonus(bonus.id, { cardId: firstCardId })).feeFreeDowngradeDate).toBe(
			'2028-03-15'
		);
		expect(await updateBonus(bonus.id, { cardId: secondCardId })).toMatchObject({
			cardId: secondCardId,
			safeToCloseDate: '2028-02-29',
			feeFreeDowngradeDate: null,
			feeFreeDowngradeDateSource: 'issuer_confirmed'
		});
		expect((await getBonus(bonus.id)).feeFreeDowngradeDate).toBeNull();
		expect(
			await updateBonus(bonus.id, {
				cardId: firstCardId,
				feeFreeDowngradeDate: '2028-03-14',
				feeFreeDowngradeDateSource: 'estimated'
			})
		).toMatchObject({
			cardId: firstCardId,
			feeFreeDowngradeDate: '2028-03-14',
			feeFreeDowngradeDateSource: 'estimated'
		});
		expect(await updateBonus(bonus.id, { cardId: null })).toMatchObject({
			cardId: null,
			feeFreeDowngradeDate: null,
			feeFreeDowngradeDateSource: 'issuer_confirmed'
		});
	});

	it('round-trips repeat bonus terms inside encrypted storage', async () => {
		const churn = {
			mode: 'rules',
			conditions: [
				{ anchor: 'paidDate', months: 24, days: 1 },
				{ anchor: 'closedDate', months: 0, days: 30 }
			],
			requiresClosed: true,
			openedDate: '2020-01-10',
			closedDate: '2026-08-15',
			couponEnrolledDate: '2020-01-12',
			noOpenAccountAsOf: '2026-08-17',
			noNegativeClosureAsOf: '2026-08-20',
			manualEligibleDate: null,
			presetId: 'example-bank-repeat',
			sourceUrl: 'https://bank.example/repeat-offer',
			notes: 'Private repeat offer details'
		};
		const bonus = await createBonus(
			createBonusSchema.parse({
				name: 'Returning customer offer',
				status: 'paid',
				paidDate: '2026-07-10',
				churn
			})
		);
		expect(bonus.churn).toEqual(churn);

		const row = getDatabase()
			.prepare('SELECT payload_enc FROM cards WHERE id = ?')
			.get(bonus.id) as { payload_enc: string };
		expect(row.payload_enc).not.toContain('Private repeat offer details');
		expect(row.payload_enc).not.toContain('repeat-offer');
		expect(decryptJson<Record<string, unknown>>(row.payload_enc, `card:${bonus.id}`).churn).toEqual(
			churn
		);

		closeDatabaseForTests();
		resetCryptoStateForTests();
		expect((await getBonus(bonus.id)).churn).toEqual(churn);
		expect((await listBonuses())[0].churn).toEqual(churn);
		expect((await updateBonus(bonus.id, { status: 'closed' })).churn).toEqual(churn);
	});

	it('preserves repeat tracking on unrelated updates and explicitly clears it', async () => {
		const bonus = await createBonus(
			createBonusSchema.parse({
				name: 'Repeat offer',
				openedDate: '2026-01-10',
				paidDate: '2026-03-10',
				safeToCloseDate: '2026-07-10',
				churn: {
					mode: 'rules',
					conditions: [{ anchor: 'paidDate', months: 24, days: 0 }],
					requiresClosed: true
				}
			})
		);
		const updated = await updateBonus(bonus.id, { notes: 'Payout received' });
		expect(updated.churn).toEqual(bonus.churn);
		expect(updated.churn?.closedDate).toBeNull();

		const cleared = await updateBonus(bonus.id, { churn: null });
		expect(cleared).toMatchObject({ ...updated, churn: null, updatedAt: expect.any(String) });
		expect((await getBonus(bonus.id)).churn).toBeNull();
	});

	it('keeps a historical churn reminder separate without inventing payout or closure dates', async () => {
		const bonus = await createBonus(
			createBonusSchema.parse({
				name: 'Historical checking reminder',
				status: 'planned',
				trackingOnly: true,
				openedDate: '2025-02-10',
				churn: { mode: 'manual', manualEligibleDate: '2027-03-01' }
			})
		);
		const historicalState = {
			status: 'planned',
			trackingOnly: true,
			paidDate: null,
			churn: { closedDate: null, manualEligibleDate: '2027-03-01' }
		};

		closeDatabaseForTests();
		resetCryptoStateForTests();
		expect(await getBonus(bonus.id)).toMatchObject(historicalState);
		expect(await listBonuses()).toMatchObject([historicalState]);
		expect(await updateBonus(bonus.id, { notes: 'Estimate based on saved history' })).toMatchObject(
			historicalState
		);
		expect(await updateBonus(bonus.id, { trackingOnly: false })).toMatchObject({
			...historicalState,
			trackingOnly: false
		});
	});

	it('normalizes older bonus payloads without repeat tracking and can update them', async () => {
		const bonus = await createBonus(createBonusSchema.parse({ name: 'Legacy bonus' }));
		const database = getDatabase();
		const row = database.prepare('SELECT payload_enc FROM cards WHERE id = ?').get(bonus.id) as {
			payload_enc: string;
		};
		const legacyPayload = decryptJson<Record<string, unknown>>(row.payload_enc, `card:${bonus.id}`);
		delete legacyPayload.churn;
		delete legacyPayload.trackingOnly;
		database
			.prepare('UPDATE cards SET payload_enc = ? WHERE id = ?')
			.run(encryptJson(legacyPayload, `card:${bonus.id}`), bonus.id);

		expect((await getBonus(bonus.id)).churn).toBeNull();
		expect((await getBonus(bonus.id)).trackingOnly).toBe(false);
		expect((await listBonuses())[0].churn).toBeNull();
		expect(await updateBonus(bonus.id, { status: 'paid' })).toMatchObject({
			churn: null,
			trackingOnly: false
		});
		const configured = await updateBonus(bonus.id, {
			churn: createBonusSchema.parse({ name: 'Unused', churn: { mode: 'manual' } }).churn
		});
		expect(configured.churn).toMatchObject({ mode: 'manual', manualEligibleDate: null });
	});

	it('does not infer bonus dates or closure from linked accounts when tracking is added', async () => {
		const account = await createFinancialAccount(
			createFinancialAccountSchema.parse({
				nickname: 'Closed checking',
				accountType: 'checking',
				status: 'closed',
				openedDate: '2020-01-10'
			})
		);
		const bonus = await createBonus(
			createBonusSchema.parse({
				name: 'Paid offer without dates',
				accountId: account.id,
				status: 'paid'
			})
		);
		const updated = await updateBonus(bonus.id, {
			churn: createBonusSchema.parse({
				name: 'Unused',
				churn: {
					mode: 'rules',
					conditions: [{ anchor: 'closedDate', months: 12, days: 0 }],
					requiresClosed: true
				}
			}).churn
		});
		expect(updated).toMatchObject({
			...bonus,
			openedDate: null,
			paidDate: null,
			safeToCloseDate: null,
			status: 'paid',
			churn: { closedDate: null, requiresClosed: true },
			updatedAt: expect.any(String)
		});
		expect((await listFinancialAccounts())[0]).toMatchObject({ status: 'closed' });
	});

	it('records brokerage values when a manual balance changes', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-08-01T12:00:00.000Z'));
		const account = await createFinancialAccount(
			createFinancialAccountSchema.parse({
				nickname: 'Manual brokerage',
				accountType: 'brokerage',
				currentBalanceCents: 100_000,
				netContributionsCents: 80_000
			})
		);

		vi.setSystemTime(new Date('2026-08-05T12:00:00.000Z'));
		await updateFinancialAccount(account.id, { currentBalanceCents: 112_500 });
		vi.setSystemTime(new Date('2026-08-06T12:00:00.000Z'));
		await updateFinancialAccount(account.id, { netContributionsCents: 90_000 });
		const [updated] = await listFinancialAccounts();

		expect(updated.netContributionsCents).toBe(90_000);
		expect(updated.balanceHistory).toEqual([
			{
				recordedAt: '2026-08-01T12:00:00.000Z',
				balanceCents: 100_000,
				netContributionsCents: 80_000,
				source: 'observed'
			},
			{
				recordedAt: '2026-08-05T12:00:00.000Z',
				balanceCents: 112_500,
				netContributionsCents: 80_000,
				source: 'observed'
			},
			{
				recordedAt: '2026-08-06T12:00:00.000Z',
				balanceCents: 112_500,
				netContributionsCents: 90_000,
				source: 'observed'
			}
		]);
	});

	it('records non-brokerage balances for net worth history', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-08-01T12:00:00.000Z'));
		const account = await createFinancialAccount(
			createFinancialAccountSchema.parse({
				nickname: 'Everyday checking',
				accountType: 'checking',
				currentBalanceCents: 100_000
			})
		);

		vi.setSystemTime(new Date('2026-08-05T12:00:00.000Z'));
		await updateFinancialAccount(account.id, { currentBalanceCents: 112_500 });
		const [updated] = await listFinancialAccounts();

		expect(updated.balanceHistory).toEqual([
			{
				recordedAt: '2026-08-01T12:00:00.000Z',
				balanceCents: 100_000,
				netContributionsCents: null,
				source: 'observed'
			},
			{
				recordedAt: '2026-08-05T12:00:00.000Z',
				balanceCents: 112_500,
				netContributionsCents: null,
				source: 'observed'
			}
		]);
	});

	it('replaces estimated points while preserving observed snapshots', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-08-05T12:00:00.000Z'));
		const account = await createFinancialAccount(
			createFinancialAccountSchema.parse({
				nickname: 'Estimated brokerage',
				accountType: 'brokerage',
				currentBalanceCents: 120_000
			})
		);
		await replaceEstimatedFinancialAccountHistory(account.id, [
			{
				recordedAt: '2026-08-01T20:00:00.000Z',
				balanceCents: 100_000,
				netContributionsCents: null,
				source: 'estimated'
			},
			{
				recordedAt: '2026-08-02T20:00:00.000Z',
				balanceCents: 110_000,
				netContributionsCents: null,
				source: 'estimated'
			}
		]);
		const refreshed = await replaceEstimatedFinancialAccountHistory(
			account.id,
			[
				{
					recordedAt: '2026-08-03T20:00:00.000Z',
					balanceCents: 115_000,
					netContributionsCents: 100_000,
					source: 'estimated'
				}
			],
			{ latestObservedNetContributionsCents: 105_000 }
		);

		expect(refreshed.balanceHistory).toMatchObject([
			{
				recordedAt: '2026-08-03T20:00:00.000Z',
				netContributionsCents: 100_000,
				source: 'estimated'
			},
			{
				recordedAt: '2026-08-05T12:00:00.000Z',
				netContributionsCents: 105_000,
				source: 'observed'
			}
		]);
	});

	it.each([
		{ syncDay: '2026-09-22', latestPriceDay: '2026-09-21' },
		{ syncDay: '2026-09-21', latestPriceDay: '2026-09-18' }
	])(
		'fills estimated history after tracking began and records a successful refresh on $syncDay',
		async ({ syncDay, latestPriceDay }) => {
			vi.useFakeTimers();
			vi.setSystemTime(new Date('2026-09-08T12:00:00.000Z'));
			const connectionId = await savePlaidItem(
				'provider-refreshed-history-item',
				'provider-refreshed-history-token',
				'Synthetic Brokerage'
			);
			const snapshot = {
				accountId: 'provider-refreshed-history-account',
				nickname: 'Refreshed brokerage',
				institution: 'Synthetic Brokerage',
				institutionLogoBase64: null,
				accountType: 'brokerage' as const,
				last4: '1234',
				currency: 'USD',
				currentBalanceCents: 120_000,
				costBasisCents: 100_000,
				holdings: []
			};
			for (const syncedAt of [
				'2026-09-08T12:00:00.000Z',
				'2026-09-10T12:00:00.000Z',
				`${syncDay}T12:00:00.000Z`
			]) {
				await replaceConnectedFinancialAccounts('plaid', connectionId, [snapshot], syncedAt);
			}
			const [account] = await listFinancialAccounts();
			expect(account).not.toHaveProperty('estimatedHistoryUpdatedAt');
			const observed = account.balanceHistory;
			const estimatedDates = [
				'2026-09-04T20:00:00.000Z',
				'2026-09-08T20:00:00.000Z',
				'2026-09-10T20:00:00.000Z',
				`${latestPriceDay}T20:00:00.000Z`
			];
			const refreshedAt = `${syncDay}T13:00:00.000Z`;
			vi.setSystemTime(new Date(refreshedAt));
			const refreshed = await replaceEstimatedFinancialAccountHistory(
				account.id,
				[...estimatedDates, observed[0].recordedAt, `${syncDay}T20:00:00.000Z`].map(
					(recordedAt) => ({
						recordedAt,
						balanceCents: 115_000,
						netContributionsCents: 100_000,
						source: 'estimated'
					})
				)
			);
			expect(refreshed.balanceHistory.filter((point) => point.source === 'observed')).toEqual(
				observed
			);
			expect(
				refreshed.balanceHistory
					.filter((point) => point.source === 'estimated')
					.map((point) => point.recordedAt)
			).toEqual(estimatedDates);
			expect(refreshed.estimatedHistoryUpdatedAt).toBe(refreshedAt);
			expect(needsBrokerageHistoryRefresh(refreshed)).toBe(false);
			expect(
				buildInvestmentComparison(
					refreshed.balanceHistory,
					estimatedDates.map((recordedAt) => ({
						date: recordedAt.slice(0, 10),
						adjustedClose: 100
					})),
					'ALL'
				)
			).toMatchObject({ status: 'available', endDate: latestPriceDay });
			expect((await listFinancialAccounts())[0]).toEqual(refreshed);

			vi.setSystemTime(new Date(`${syncDay}T14:00:00.000Z`));
			expect(
				await updateFinancialAccount(account.id, { notes: 'Saved account note' })
			).toMatchObject({
				estimatedHistoryUpdatedAt: refreshedAt
			});
			await replaceConnectedFinancialAccounts(
				'plaid',
				connectionId,
				[snapshot],
				`${syncDay}T15:00:00.000Z`
			);
			const [synced] = await listFinancialAccounts();
			expect(synced.estimatedHistoryUpdatedAt).toBe(refreshedAt);
			expect(needsBrokerageHistoryRefresh(synced)).toBe(true);
		}
	);

	it('preserves observed balances and manual contributions when refreshing estimates', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-09-05T12:00:00.000Z'));
		const account = await createFinancialAccount(
			createFinancialAccountSchema.parse({
				nickname: 'Corrected brokerage',
				accountType: 'brokerage',
				currentBalanceCents: 120_000,
				netContributionsCents: 100_000
			})
		);
		vi.setSystemTime(new Date('2026-09-22T12:00:00.000Z'));
		const corrected = await updateFinancialAccount(account.id, {
			currentBalanceCents: 140_000,
			netContributionsCents: 110_000
		});
		const refreshed = await replaceEstimatedFinancialAccountHistory(
			account.id,
			[
				{
					recordedAt: '2026-09-21T20:00:00.000Z',
					balanceCents: 135_000,
					netContributionsCents: 105_000,
					source: 'estimated'
				}
			],
			{ latestObservedNetContributionsCents: 999_000 }
		);
		expect(refreshed.balanceHistory.filter((point) => point.source === 'observed')).toEqual(
			corrected.balanceHistory
		);
		expect(refreshed.currentBalanceCents).toBe(140_000);
		expect(refreshed.netContributionsCents).toBe(110_000);
	});

	it('rejects reconstructed history if its account synced after the inputs were captured', async () => {
		const connectionId = await savePlaidItem(
			'provider-concurrent-history-item',
			'provider-concurrent-history-token',
			'Synthetic Brokerage'
		);
		const snapshot = {
			accountId: 'provider-concurrent-history-account',
			nickname: 'Concurrent sync brokerage',
			institution: 'Synthetic Brokerage',
			institutionLogoBase64: null,
			accountType: 'brokerage' as const,
			last4: '1234',
			currency: 'USD',
			currentBalanceCents: 120_000,
			costBasisCents: 100_000,
			holdings: []
		};
		await replaceConnectedFinancialAccounts(
			'plaid',
			connectionId,
			[snapshot],
			'2026-09-22T12:00:00.000Z'
		);
		const [captured] = await listFinancialAccounts();
		await replaceConnectedFinancialAccounts(
			'plaid',
			connectionId,
			[{ ...snapshot, currentBalanceCents: 130_000 }],
			'2026-09-22T13:00:00.000Z'
		);
		const [newer] = await listFinancialAccounts();
		await expect(
			replaceEstimatedFinancialAccountHistory(
				captured.id,
				[
					{
						recordedAt: '2026-09-21T20:00:00.000Z',
						balanceCents: 115_000,
						netContributionsCents: 100_000,
						source: 'estimated'
					}
				],
				{
					latestObservedNetContributionsCents: 100_000,
					sourceLastSyncedAt: captured.lastSyncedAt
				}
			)
		).rejects.toMatchObject({ code: 'HISTORY_INPUTS_CHANGED', status: 409 });
		const [unchanged] = await listFinancialAccounts();
		expect(unchanged).toEqual(newer);
		expect(unchanged.currentBalanceCents).toBe(130_000);
		expect(unchanged).not.toHaveProperty('estimatedHistoryUpdatedAt');
	});

	it('evicts estimates before observed snapshots when reconstructed history reaches the limit', async () => {
		const account = await createFinancialAccount(
			createFinancialAccountSchema.parse({
				nickname: 'Long history brokerage',
				accountType: 'brokerage',
				currentBalanceCents: 120_000
			})
		);
		const observed = Array.from({ length: 5_000 }, (_, index) => ({
			recordedAt: new Date(
				Date.parse('2010-01-01T12:00:00.000Z') + index * 86_400_000
			).toISOString(),
			balanceCents: 120_000,
			netContributionsCents: null,
			source: 'observed' as const
		}));
		const database = getDatabase();
		const row = database.prepare('SELECT payload_enc FROM cards WHERE id = ?').get(account.id) as {
			payload_enc: string;
		};
		const payload = decryptJson<Record<string, unknown>>(row.payload_enc, `card:${account.id}`);
		database
			.prepare('UPDATE cards SET payload_enc = ? WHERE id = ?')
			.run(encryptJson({ ...payload, balanceHistory: observed }, `card:${account.id}`), account.id);
		const refreshed = await replaceEstimatedFinancialAccountHistory(account.id, [
			{
				recordedAt: '2023-01-01T20:00:00.000Z',
				balanceCents: 115_000,
				netContributionsCents: 100_000,
				source: 'estimated'
			}
		]);
		expect(refreshed.balanceHistory).toEqual(observed);
	});

	it('extends connected brokerage history on every successful balance sync', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-08-01T09:00:00.000Z'));
		const connectionId = await savePlaidItem(
			'provider-history-item',
			'provider-history-token',
			'Synthetic Brokerage'
		);
		const snapshot = {
			accountId: 'provider-history-account',
			nickname: 'Synced brokerage',
			institution: 'Synthetic Brokerage',
			institutionLogoBase64: null,
			accountType: 'brokerage' as const,
			last4: '1234',
			currency: 'USD',
			currentBalanceCents: 250_000,
			costBasisCents: 200_000,
			holdings: []
		};
		await replaceConnectedFinancialAccounts(
			'plaid',
			connectionId,
			[snapshot],
			'2026-08-01T12:00:00.000Z'
		);
		await replaceConnectedFinancialAccounts(
			'plaid',
			connectionId,
			[{ ...snapshot, currentBalanceCents: 275_000 }],
			'2026-08-02T12:00:00.000Z'
		);

		let [account] = await listFinancialAccounts();
		expect(account.netContributionsCents).toBeNull();
		expect(account.balanceHistory).toEqual([
			{
				recordedAt: '2026-08-01T12:00:00.000Z',
				balanceCents: 250_000,
				netContributionsCents: null,
				source: 'observed'
			},
			{
				recordedAt: '2026-08-02T12:00:00.000Z',
				balanceCents: 275_000,
				netContributionsCents: null,
				source: 'observed'
			}
		]);

		vi.setSystemTime(new Date('2026-08-03T12:00:00.000Z'));
		await updateFinancialAccount(account.id, {
			netContributionsCents: 200_000,
			apyBasisPoints: 425
		});
		await replaceConnectedFinancialAccounts(
			'plaid',
			connectionId,
			[{ ...snapshot, currentBalanceCents: 280_000 }],
			'2026-08-04T12:00:00.000Z'
		);
		[account] = await listFinancialAccounts();
		expect(account).toMatchObject({
			apyBasisPoints: 425,
			apySource: 'manual',
			apyUpdatedAt: '2026-08-03T12:00:00.000Z'
		});
		expect(account.netContributionsCents).toBe(200_000);
		expect(account.balanceHistory.slice(-2)).toEqual([
			{
				recordedAt: '2026-08-03T12:00:00.000Z',
				balanceCents: 275_000,
				netContributionsCents: 200_000,
				source: 'observed'
			},
			{
				recordedAt: '2026-08-04T12:00:00.000Z',
				balanceCents: 280_000,
				netContributionsCents: 200_000,
				source: 'observed'
			}
		]);

		await replaceConnectedFinancialAccounts(
			'plaid',
			connectionId,
			[{ ...snapshot, currentBalanceCents: 280_000, apyBasisPoints: 510 }],
			'2026-08-05T12:00:00.000Z'
		);
		[account] = await listFinancialAccounts();
		expect(account).toMatchObject({
			apyBasisPoints: 510,
			apySource: 'provider',
			apyUpdatedAt: '2026-08-05T12:00:00.000Z'
		});

		await replaceConnectedFinancialAccounts(
			'plaid',
			connectionId,
			[{ ...snapshot, currentBalanceCents: 280_000, apyBasisPoints: null }],
			'2026-08-06T12:00:00.000Z'
		);
		[account] = await listFinancialAccounts();
		expect(account).toMatchObject({
			apyBasisPoints: null,
			apySource: null,
			apyUpdatedAt: null
		});
	});
});
