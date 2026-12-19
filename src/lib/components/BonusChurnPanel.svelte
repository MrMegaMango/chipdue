<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		BONUS_CHURN_PRESETS,
		buildBonusChurnTracker,
		getBonusChurnToday,
		formatBonusChurnDate,
		bonusChurnStatusLabel
	} from '#lib/bonus-churn.ts';
	import {
		resolveAutomaticBonusChurn,
		type BonusChurnAutomationResult
	} from '#lib/bonus-churn-automatic.ts';
	import { buildChurnReview, dateEvidence, type ChurnReview } from '#lib/bonus-churn-checks.ts';
	import ChurnChecklist from './ChurnChecklist.svelte';
	import { checkingOfferOption } from '#lib/personal-checking.ts';
	import { clearPrivateApiCache } from '#lib/private-api-cache.ts';
	import { currentTime } from '#lib/sync-time.ts';
	import type {
		AccountBonus,
		BonusChurn,
		BonusChurnCondition,
		FinancialAccount,
		Card
	} from '#lib/types.ts';

	let {
		bonuses,
		onupdated,
		onedit,
		bonusLogoUrl,
		tracking = {},
		loading = false,
		error: trackingError = '',
		accounts = [],
		cards = []
	}: {
		bonuses: AccountBonus[];
		onupdated: (bonus: AccountBonus) => void;
		onedit: (bonus: AccountBonus) => void;
		bonusLogoUrl: (bonus: AccountBonus) => string | null;
		tracking?: Record<string, BonusChurnAutomationResult>;
		loading?: boolean;
		error?: string;
		accounts?: FinancialAccount[];
		cards?: Card[];
	} = $props();
	let editing = $state<AccountBonus | null>(null);
	let dialog: HTMLDialogElement;
	let selection = $state('automatic');
	let draft = $state<BonusChurn>(blankRule());
	let paidDate = $state('');
	let openedDate = $state('');
	let closedDate = $state('');
	let manualDate = $state('');
	let sourceUrl = $state('');
	let notes = $state('');
	let paidDateEdited = $state(false);
	let openedDateEdited = $state(false);
	let closedDateEdited = $state(false);
	let correctionsOpen = $state(false);
	let busy = $state(false);
	let error = $state('');
	let notice = $state('');
	let requestVersion = 0;
	const today = $derived(getBonusChurnToday(new Date($currentTime)));
	const rank = { review: 0, missing: 1, waiting: 2, other: 3 };
	const labels = {
		all: 'All',
		review: 'Review now',
		missing: 'Missing dates',
		waiting: 'Upcoming',
		other: 'Offer-specific'
	} as const;
	type Filter = keyof typeof labels;
	let filter = $state<Filter>('all');
	let failedLogos = $state<string[]>([]);
	const history = $derived(bonuses.map((bonus) => ({ bonus, result: resultFor(bonus) })));
	const rows = $derived(
		history
			.map((item) => ({
				...item,
				review: buildChurnReview(item, accounts, today, history)
			}))
			.toSorted(
				(a, b) =>
					rank[a.review.group] - rank[b.review.group] ||
					(a.review.reviewDate ?? a.result.projectionDate ?? '').localeCompare(
						b.review.reviewDate ?? b.result.projectionDate ?? ''
					) ||
					a.bonus.name.localeCompare(b.bonus.name)
			)
	);
	const filters = $derived(
		(Object.keys(labels) as Filter[])
			.map((id) => ({
				id,
				label: labels[id],
				count: id === 'all' ? rows.length : rows.filter((row) => row.review.group === id).length
			}))
			.filter((f) => f.count || f.id === filter)
	);
	const visibleRows = $derived(
		rows.filter((row) => filter === 'all' || row.review.group === filter)
	);
	const editingRow = $derived(editing && rows.find((row) => row.bonus.id === editing?.id));
	const editingResult = $derived(editingRow?.result);
	const review = $derived(editingRow?.review);
	const offerOption = $derived(editing && checkingOfferOption(editing, accounts));
	const automaticResult = $derived(
		editing
			? resolveAutomaticBonusChurn({ ...editing, churn: null }, activityFor(editing), today)
			: null
	);
	const editingRule = $derived(
		selection === 'automatic' ? (automaticResult?.effectiveRule ?? null) : draft
	);
	const selectedPreset = $derived(BONUS_CHURN_PRESETS.find((preset) => preset.id === selection));
	const needsPaid = $derived(
		editingRule?.mode === 'rules' &&
			editingRule.conditions.some((rule) => rule.anchor === 'paidDate')
	);
	const needsOpened = $derived(
		editingRule?.mode === 'rules' &&
			editingRule.conditions.some((rule) => rule.anchor === 'openedDate')
	);
	const needsClosed = $derived(
		Boolean(
			editingRule?.requiresClosed ||
			editingRule?.conditions.some((rule) => rule.anchor === 'closedDate')
		)
	);
	const preview = $derived.by(() => {
		if (!editing) return null;
		const rule = editingRule;
		if (!rule) return null;
		const evidence = selection === 'automatic' ? automaticResult : editingResult;
		return buildBonusChurnTracker(
			{
				...editing,
				paidDate: paidDateEdited
					? paidDate || null
					: (evidence?.paidDate ??
						(editingResult?.dateSources.paidDate === 'transaction'
							? editingResult.paidDate
							: editing.paidDate)),
				churn: {
					...rule,
					openedDate: openedDateEdited
						? openedDate || null
						: (rule.openedDate ?? evidence?.openedDate ?? null),
					closedDate: closedDateEdited
						? closedDate || null
						: (rule.closedDate ?? evidence?.closedDate ?? null),
					manualEligibleDate: manualDate || null
				}
			},
			today
		);
	});

	function activityFor(bonus: AccountBonus) {
		return {
			account: accounts.find((account) => account.id === bonus.accountId) ?? null,
			card: cards.find((card) => card.id === bonus.cardId) ?? null,
			activityState: 'unavailable' as const
		};
	}

	function resultFor(bonus: AccountBonus): BonusChurnAutomationResult {
		return tracking[bonus.id] ?? resolveAutomaticBonusChurn(bonus, activityFor(bonus), today);
	}

	function provenance(result: BonusChurnAutomationResult): string {
		return result.ruleSource === 'saved'
			? 'Saved rule or correction'
			: result.ruleSource === 'automatic'
				? 'Automatic rule match'
				: 'Offer-specific terms';
	}

	function checkedLabel(value: string | null): string | null {
		if (!value || !Number.isFinite(new Date(value).getTime())) return null;
		return new Intl.DateTimeFormat('en-US', {
			timeZone: 'America/Los_Angeles',
			month: 'short',
			day: 'numeric',
			year: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
			timeZoneName: 'short'
		}).format(new Date(value));
	}

	function blankRule(): BonusChurn {
		return {
			mode: 'rules',
			conditions: [{ anchor: 'paidDate', months: 24, days: 0 }],
			requiresClosed: false,
			openedDate: null,
			closedDate: null,
			manualEligibleDate: null,
			presetId: null,
			sourceUrl: null,
			notes: null
		};
	}

	function ruleSelection(rule: BonusChurn): string {
		return rule.presetId && BONUS_CHURN_PRESETS.some((preset) => preset.id === rule.presetId)
			? rule.presetId
			: rule.mode === 'rules'
				? 'custom'
				: rule.mode;
	}

	function open(bonus: AccountBonus): void {
		if (busy) return;
		editing = structuredClone($state.snapshot(bonus));
		const effectiveRule = resultFor(bonus).effectiveRule;
		draft = structuredClone($state.snapshot(bonus.churn ?? effectiveRule ?? blankRule()));
		selection = bonus.churn ? ruleSelection(bonus.churn) : 'automatic';
		paidDate = bonus.paidDate ?? '';
		openedDate = bonus.churn?.openedDate ?? '';
		closedDate = bonus.churn?.closedDate ?? '';
		manualDate = bonus.churn?.manualEligibleDate ?? '';
		sourceUrl = draft.sourceUrl ?? '';
		notes = draft.notes ?? '';
		paidDateEdited = false;
		openedDateEdited = false;
		closedDateEdited = false;
		correctionsOpen = false;
		error = '';
		notice = '';
		dialog.showModal();
		dialog.scrollTop = 0;
	}

	function changeRule(): void {
		error = '';
		if (selection === 'automatic') {
			const automatic = editing
				? resolveAutomaticBonusChurn({ ...editing, churn: null }, activityFor(editing), today)
				: null;
			draft = structuredClone(automatic?.effectiveRule ?? blankRule());
			openedDate = '';
			closedDate = '';
			manualDate = '';
			openedDateEdited = false;
			closedDateEdited = false;
			sourceUrl = draft.sourceUrl ?? '';
			notes = draft.notes ?? '';
			return;
		}
		const preset = BONUS_CHURN_PRESETS.find((candidate) => candidate.id === selection);
		if (preset) {
			draft = structuredClone(preset.churn);
			sourceUrl = preset.sourceUrl;
			notes = draft.notes ?? '';
		} else {
			draft = {
				...draft,
				presetId: null,
				mode:
					selection === 'manual' ? 'manual' : selection === 'restricted' ? 'restricted' : 'rules',
				conditions:
					selection === 'custom'
						? draft.conditions.length
							? draft.conditions
							: blankRule().conditions
						: []
			};
		}
	}

	function customize(): void {
		selection = 'custom';
		draft.presetId = null;
	}

	function correctRuleDate(anchor: 'openedDate' | 'closedDate'): void {
		if (anchor === 'openedDate') openedDateEdited = true;
		else closedDateEdited = true;
		if (selection === 'automatic') selection = ruleSelection(draft);
	}

	function addCondition(): void {
		const anchor = (['paidDate', 'openedDate', 'closedDate'] as const).find(
			(value) => !draft.conditions.some((rule) => rule.anchor === value)
		);
		if (!anchor) return;
		customize();
		draft.conditions = [...draft.conditions, { anchor, months: 12, days: 0 }];
	}

	function removeCondition(index: number): void {
		customize();
		draft.conditions = draft.conditions.filter((_, i) => i !== index);
	}

	function anchorLabel(anchor: BonusChurnCondition['anchor']): string {
		return {
			paidDate: 'Bonus received',
			openedDate: 'Account opened',
			closedDate: 'Account closed'
		}[anchor];
	}

	function close(): void {
		if (!busy) dialog.close();
	}

	async function save(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!editing || busy) return;
		if (selection !== 'automatic' && draft.mode === 'rules') {
			if (
				new Set(draft.conditions.map((condition) => condition.anchor)).size !==
				draft.conditions.length
			) {
				error = 'Use each starting date only once.';
				return;
			}
			if (
				!draft.conditions.length ||
				draft.conditions.some((condition) => !(condition.months > 0 || condition.days > 0))
			) {
				error = 'Each waiting period needs at least one month or one day.';
				return;
			}
		}
		const churn =
			selection === 'automatic'
				? null
				: {
						...draft,
						openedDate: openedDate || null,
						closedDate: closedDate || null,
						manualEligibleDate: manualDate || null,
						sourceUrl: sourceUrl.trim() || null,
						notes: notes.trim() || null
					};
		await persist(churn, paidDateEdited ? paidDate : undefined);
	}

	async function saveHistory(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
		event.preventDefault();
		if (!editing?.churn || !review?.personal) return;
		const data = new FormData(event.currentTarget);
		const confirmed = { ...editing.churn };
		const asOf = (name: string, previous?: string | null) =>
			data.has(name) ? today : previous === today ? null : previous;
		if (review.personal.bank === 'chase') {
			confirmed.couponEnrolledDate = String(data.get('enrolled') || '') || null;
			confirmed.closedDate = String(data.get('closed') || '') || null;
			confirmed.noNegativeClosureAsOf = asOf('noNegative', confirmed.noNegativeClosureAsOf);
		}
		confirmed.noOpenAccountAsOf = asOf('noOpen', confirmed.noOpenAccountAsOf);
		await persist(confirmed, data.has('paid') ? String(data.get('paid') || '') : undefined);
	}

	async function persist(churn: BonusChurn | null, payment?: string) {
		if (!editing || busy) return;
		const bonusId = editing.id;
		const currentBonus = bonuses.find((bonus) => bonus.id === bonusId);
		if (!currentBonus || currentBonus.updatedAt !== editing.updatedAt) {
			error = 'This bonus was updated. Close and reopen details before saving your correction.';
			return;
		}
		busy = true;
		error = '';
		const version = ++requestVersion;
		const savePaidDate = payment !== undefined && payment !== (editing.paidDate ?? '');
		try {
			const response = await fetch(resolve('/api/bonuses/[id]', { id: bonusId }), {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ churn, ...(savePaidDate ? { paidDate: payment || null } : {}) })
			});
			if (!response.ok) {
				if (response.status === 401) {
					clearPrivateApiCache();
					window.location.assign(resolve('/'));
					return;
				}
				const payload = await response.json().catch(() => null);
				throw new Error(payload?.error?.message ?? 'Repeat bonus corrections could not be saved.');
			}
			const payload = (await response.json()) as { bonus: AccountBonus };
			if (version !== requestVersion || editing?.id !== bonusId) return;
			clearPrivateApiCache();
			onupdated(payload.bonus);
			dialog.close();
			notice = churn
				? 'Repeat bonus correction saved.'
				: 'Automatic repeat bonus tracking enabled.';
		} catch (cause) {
			if (version === requestVersion)
				error =
					cause instanceof Error ? cause.message : 'Repeat bonus corrections could not be saved.';
		} finally {
			if (version === requestVersion) busy = false;
		}
	}
</script>

{#snippet terms(item: ChurnReview)}
	{#if item.url}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- The terms are an external offer. -->
		<a class="terms-link" href={item.url} target="_blank" rel="noreferrer"
			>Offer terms <span aria-hidden="true">↗</span></a
		>
	{/if}
{/snippet}

{#snippet timing(item: ChurnReview)}
	{#if item.reviewDate}
		<span class="timing">
			{item.reminder === item.reviewDate ? 'Reminder' : 'Recheck'} · {formatBonusChurnDate(
				item.reviewDate
			)}
			{#if item.days}<b>{item.days} {item.days === 1 ? 'day' : 'days'} left</b>{/if}
		</span>
	{/if}
{/snippet}

<section class="churn-panel" aria-labelledby="churn-title">
	<header class="churn-heading">
		<h2 id="churn-title">Eligibility checks</h2>
		<div class="churn-filters" role="group" aria-label="Filter repeat bonuses">
			{#each filters as option (option.id)}
				<button
					type="button"
					aria-pressed={filter === option.id}
					onclick={() => (filter = option.id)}
				>
					{option.label} <span>{option.count}</span>
				</button>
			{/each}
		</div>
	</header>
	{#if notice}<p class="churn-notice" role="status">{notice}</p>{/if}
	{#if loading}<p class="churn-loading" role="status">Checking connected activity…</p>{/if}
	{#if trackingError}<p class="churn-error" role="status">{trackingError}</p>{/if}
	{#if rows.length === 0}
		<p class="churn-loading">Add a past account to track when you can earn its bonus again.</p>
	{:else if !visibleRows.length}
		<p class="churn-loading">
			No matching bonuses. <button class="churn-link" type="button" onclick={() => (filter = 'all')}
				>Show all</button
			>
		</p>
	{/if}
	{#each visibleRows as { bonus, result, review: item } (bonus.id)}
		{@const logo = bonusLogoUrl(bonus)}
		{@const showChecks = item.checks.length > 0}
		<article class="churn-row" class:has-checks={showChecks} aria-label={bonus.name}>
			<div class="churn-name">
				{#if logo && !failedLogos.includes(logo)}
					<img
						src={logo}
						alt=""
						width="36"
						height="36"
						onerror={() => (failedLogos = [...failedLogos, logo])}
					/>
				{:else}
					<span class="monogram" aria-hidden="true"
						>{(bonus.institution || bonus.name).slice(0, 1)}</span
					>
				{/if}
				<div>
					<h3>{bonus.name}</h3>
					{#if item.reviewDate}
						{@render timing(item)}
					{:else}
						<span class="timing">{bonus.institution ?? provenance(result)}</span>
					{/if}
				</div>
			</div>
			<div class="churn-state">
				<span class="churn-badge" data-tone={item.tone}>{item.status}</span>
				{#if showChecks}
					<ChurnChecklist checks={item.checks} />
					<p class="next-action"><strong>Next</strong> {item.action}</p>
				{:else}
					<p class="short-detail">{item.action}</p>
				{/if}
				{#if result.projectionDate}
					<div class="churn-projection">
						<span>Earliest estimated recheck</span><strong
							>{formatBonusChurnDate(result.projectionDate)}</strong
						>
						<small>{result.projectionNote}</small>
					</div>
				{/if}
			</div>
			<div class="churn-actions">
				<button
					type="button"
					onclick={() => open(bonus)}
					aria-label={`Repeat bonus details for ${bonus.name}`}
					>Details <span aria-hidden="true">›</span></button
				>
				{#if item.group === 'review'}{@render terms(item)}{/if}
			</div>
		</article>
	{/each}
	<p class="churn-footnote">
		Checks use available records and Pacific dates. Reminders and estimates cannot guarantee a
		bonus. Verify the offer with the bank before applying.
	</p>
</section>

<dialog
	bind:this={dialog}
	class="finance-dialog churn-dialog"
	aria-labelledby="repeat-bonus-title"
	onclose={() => {
		editing = null;
	}}
	oncancel={(event) => {
		if (busy) event.preventDefault();
	}}
>
	<header class="finance-dialog-header">
		<div>
			<h2 id="repeat-bonus-title">Repeat bonus details</h2>
			<p>{editing?.name}</p>
		</div>
		<button type="button" aria-label="Close repeat bonus tracking" onclick={close} disabled={busy}
			>×</button
		>
	</header>
	{#if editingResult && review}
		<div class="churn-detected">
			<div class="churn-detected-state">
				<span class="churn-badge" data-tone={review.tone}>{review.status}</span>
				{@render timing(review)}
				{#if review.reminder && review.reviewDate !== review.reminder}
					<span class="timing">Saved reminder · {formatBonusChurnDate(review.reminder)}</span>
				{/if}
			</div>
			{#if review.checks.length}
				<ChurnChecklist checks={review.checks} detailed />
				{#if review.group === 'missing'}<p>{editingResult.detail}</p>{/if}
			{:else}
				<p>{review.action}</p>
			{/if}
			{#if editingResult.projectionDate}
				<div class="churn-projection">
					<span>Earliest estimated recheck</span><strong
						>{formatBonusChurnDate(editingResult.projectionDate)}</strong
					>
					<small>{editingResult.projectionNote}</small>
				</div>
			{/if}
			<div class="churn-detected-rule">
				{#if review.personal}
					<h3>
						{review.personal.name}
					</h3>
					<p>
						These checks cover repeat timing and account history. Confirm the current offer and
						deposit requirements before applying.
					</p>
				{:else if review.checks.length}
					<h3>{provenance(editingResult)}</h3>
					<p>{editingResult.tracker.ruleSummary}</p>
				{/if}
				{@render terms(review)}
				{#if review.checked}<small class="churn-terms-checked"
						>Terms checked {formatBonusChurnDate(review.checked)}</small
					>{/if}
			</div>
			{#if review.personal && editing?.churn}
				<details class="confirm-history">
					<summary>Confirm account history</summary>
					<form onsubmit={saveHistory}>
						<fieldset class="churn-fieldset" disabled={busy}>
							<p>Use dates from your bank. Leave estimates in your notes.</p>
							<div class="finance-form-grid">
								{#if review.personal.bank === 'chase'}
									<label class="finance-field"
										>Last coupon enrollment
										<input
											name="enrolled"
											type="date"
											max={today}
											value={editing.churn.couponEnrolledDate ?? ''}
										/>
									</label>
									<label class="finance-field"
										>Actual closure
										<input
											name="closed"
											type="date"
											max={today}
											value={editing.churn.closedDate ?? ''}
										/>
									</label>
									<label class="churn-check wide">
										<input
											name="noNegative"
											type="checkbox"
											checked={editing.churn.noNegativeClosureAsOf === today}
										/>
										No Chase checking account was closed with a negative balance in the last three years.
									</label>
								{:else}
									<label class="finance-field wide"
										>Actual bonus posting date
										<input name="paid" type="date" max={today} value={editing.paidDate ?? ''} />
										{#if editingResult.dateSources.paidDate === 'transaction'}<small
												>Leave blank to keep using the detected credit.</small
											>{/if}
									</label>
								{/if}
								<label class="churn-check wide">
									<input
										name="noOpen"
										type="checkbox"
										checked={editing.churn.noOpenAccountAsOf === today}
									/>
									I have no open personal checking account at {review.personal.bank === 'chase'
										? 'Chase'
										: 'Wells Fargo'} today.
								</label>
							</div>
							{#if error}<p class="finance-form-error" role="alert">{error}</p>{/if}
							<div class="finance-form-actions">
								<button class="finance-button" type="submit" disabled={busy}
									>{busy ? 'Saving…' : 'Save history'}</button
								>
							</div>
						</fieldset>
					</form>
				</details>
			{/if}
			<details class="saved-history">
				<summary>Dates and evidence</summary>
				<dl class="churn-evidence">
					{#each ['paidDate', 'openedDate', 'closedDate'] as key (key)}
						{@const anchor = key as BonusChurnCondition['anchor']}
						<div>
							<dt>{anchorLabel(anchor)}</dt>
							<dd>
								{editingResult[anchor]
									? formatBonusChurnDate(editingResult[anchor])
									: 'Not confirmed'}
								{#if editingResult.dateSources[anchor]}<small
										>{dateEvidence(editingResult.dateSources[anchor])}</small
									>{/if}
							</dd>
						</div>
					{/each}
				</dl>
				{#if checkedLabel(editingResult.checkedAt)}<p class="churn-checked">
						Activity checked {checkedLabel(editingResult.checkedAt)}
					</p>{/if}
				{#if editingResult.effectiveRule?.notes && editingResult.effectiveRule.mode !== 'restricted'}
					<p class="evidence-notes">{editingResult.effectiveRule.notes}</p>
				{/if}
				{#if review.personal && editing?.notes && editing.notes !== editingResult.effectiveRule?.notes}
					<p class="evidence-notes">{editing.notes}</p>
				{/if}
			</details>
		</div>
	{/if}
	{#if editing}
		<button
			class="finance-button secondary edit-record"
			type="button"
			disabled={busy}
			onclick={() => {
				const bonus = editing;
				close();
				if (bonus) onedit(bonus);
			}}>Edit bonus record</button
		>
	{/if}
	<details class="churn-corrections" bind:open={correctionsOpen}>
		<summary>Correct dates or override rule</summary>
		<form class="finance-form" onsubmit={save}>
			<p class="churn-form-intro">
				Tracking uses your available records and connected activity. Correct a date or rule when
				needed.
			</p>
			<fieldset class="churn-fieldset" disabled={busy}>
				{#if error}<p class="finance-form-error" role="alert">{error}</p>{/if}
				<div class="finance-form-grid">
					<div class="finance-field wide">
						<label for="churn-rule">Repeat-bonus rule</label>
						<select id="churn-rule" bind:value={selection} onchange={changeRule}>
							<option value="automatic">Automatic</option>
							<option value="custom">Custom waiting period</option>
							<option value="manual">Specific date to recheck</option>
							<option value="restricted">No confirmed reset / offer review required</option>
							<optgroup label="Offer-specific starting points"
								>{#each BONUS_CHURN_PRESETS as preset (preset.id)}<option value={preset.id}
										>{preset.label}</option
									>{/each}</optgroup
							>
						</select>
						<small
							>Choose the exact product and rule from your offer. A bank connection does not
							establish bonus eligibility.</small
						>
					</div>
					{#if selection === 'automatic'}<p class="churn-automatic-note wide">
							Use the detected offer rule and available account activity. Saving Automatic clears
							saved repeat-tracking overrides. Original bonus dates stay saved.
						</p>{/if}
					{#if selectedPreset}<p class="churn-preset wide">
							{selectedPreset.description}
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- Issuer terms are an external URL. -->
							<a href={selectedPreset.sourceUrl} target="_blank" rel="noreferrer"
								>Official terms ↗</a
							>{#if selectedPreset.verifiedAt}<small
									>Checked {formatBonusChurnDate(selectedPreset.verifiedAt)}</small
								>{/if}
						</p>{/if}
					{#if selection !== 'automatic' && draft.mode === 'rules'}
						<div class="churn-conditions wide">
							<h3>Waiting periods</h3>
							<p>When more than one rule applies, the latest date wins.</p>
							{#each draft.conditions as condition, index (index)}
								<div class="churn-condition">
									<div class="finance-field">
										<label for={`churn-anchor-${index}`}>Count from</label><select
											id={`churn-anchor-${index}`}
											bind:value={condition.anchor}
											onchange={customize}
											>{#each ['paidDate', 'openedDate', 'closedDate'] as anchor (anchor)}<option
													value={anchor}
													>{anchorLabel(anchor as BonusChurnCondition['anchor'])}</option
												>{/each}</select
										>
									</div>
									<div class="finance-field">
										<label for={`churn-months-${index}`}>Months</label><input
											id={`churn-months-${index}`}
											type="number"
											min="0"
											max="1200"
											step="1"
											required
											bind:value={condition.months}
											oninput={customize}
										/>
									</div>
									<div class="finance-field">
										<label for={`churn-days-${index}`}>Days</label><input
											id={`churn-days-${index}`}
											type="number"
											min="0"
											max="36500"
											step="1"
											required
											bind:value={condition.days}
											oninput={customize}
										/>
									</div>
									{#if draft.conditions.length > 1}<button
											class="churn-remove"
											type="button"
											aria-label={`Remove waiting period ${index + 1}`}
											onclick={() => removeCondition(index)}>×</button
										>{/if}
								</div>
							{/each}
							{#if draft.conditions.length < 3}<button
									class="churn-link"
									type="button"
									onclick={addCondition}>+ Add another waiting period</button
								>{/if}
						</div>
					{/if}
					{#if selection !== 'automatic' && draft.mode !== 'restricted'}
						<label class="churn-check wide"
							><input
								type="checkbox"
								bind:checked={draft.requiresClosed}
								onchange={() => {
									draft.presetId = null;
									if (draft.mode === 'rules') selection = 'custom';
								}}
							/>Requires closing the previous account</label
						>
					{/if}
					{#if needsPaid}<div class="finance-field">
							<label for="churn-paid">Bonus received date</label><input
								id="churn-paid"
								type="date"
								max={today}
								bind:value={paidDate}
								oninput={() => {
									paidDateEdited = true;
								}}
							/><small
								>{editingResult?.dateSources.paidDate === 'transaction'
									? `Detected ${formatBonusChurnDate(editingResult.paidDate)} in posted activity. Leave blank to keep using it.`
									: 'An explicit correction to the actual payout date.'}</small
							>
						</div>{/if}
					{#if needsOpened}<div class="finance-field">
							<label for="churn-opened">Account opened date</label><input
								id="churn-opened"
								type="date"
								max={today}
								bind:value={openedDate}
								oninput={() => correctRuleDate('openedDate')}
							/><small
								>{editingResult?.openedDate
									? `Available date: ${formatBonusChurnDate(editingResult.openedDate)}. Enter a date only to override it.`
									: 'An actual opening date correction; your offer enrollment date stays unchanged.'}</small
							>
						</div>{/if}
					{#if needsClosed}<div class="finance-field">
							<label for="churn-closed">Account closed date</label><input
								id="churn-closed"
								type="date"
								max={today}
								bind:value={closedDate}
								oninput={() => correctRuleDate('closedDate')}
							/><small
								>Leave blank while still open. “Safe to close” does not start this clock.</small
							>
						</div>{/if}
					{#if selection !== 'automatic' && draft.mode === 'manual'}<div class="finance-field">
							<label for="churn-manual">Date to recheck</label><input
								id="churn-manual"
								type="date"
								bind:value={manualDate}
							/>
						</div>{/if}
					{#if preview}<div class="churn-preview wide" aria-live="polite">
							<span>{bonusChurnStatusLabel(preview.status)}</span>{#if preview.reviewDate}<strong
									>{formatBonusChurnDate(preview.reviewDate)}</strong
								>{/if}
							<p>{preview.missing.length ? preview.missing.join(' · ') : preview.ruleSummary}</p>
						</div>{/if}
					{#if offerOption && selection !== 'automatic' && draft.mode !== 'restricted' && !review?.personal}
						<label class="churn-check wide">
							<input
								type="checkbox"
								checked={sourceUrl === offerOption.url}
								onchange={(e) =>
									(sourceUrl = e.currentTarget.checked ? offerOption.url : (draft.sourceUrl ?? ''))}
							/>
							Use {offerOption.name} terms for personal checking eligibility checks
						</label>
					{/if}
					{#if selection !== 'automatic'}<details class="churn-details wide">
							<summary>Rule source and private notes</summary>
							<div class="finance-field">
								<label for="churn-source">Offer terms URL</label><input
									id="churn-source"
									type="url"
									maxlength="2000"
									bind:value={sourceUrl}
									placeholder="https://"
								/>
							</div>
							<div class="finance-field">
								<label for="churn-notes">Private eligibility notes</label><textarea
									id="churn-notes"
									maxlength="2000"
									bind:value={notes}></textarea>
							</div>
						</details>{/if}
				</div>
				<div class="finance-form-actions">
					<button class="finance-button secondary" type="button" onclick={close} disabled={busy}
						>Close</button
					><button class="finance-button" type="submit" disabled={busy}
						>{busy
							? 'Saving…'
							: selection === 'automatic'
								? 'Use automatic tracking'
								: 'Save correction'}</button
					>
				</div>
			</fieldset>
		</form>
	</details>
</dialog>

<style>
	.wide {
		grid-column: 1 / -1;
	}

	.churn-panel {
		margin: 1.25rem 0;
		border: 1px solid var(--line);
		border-radius: 14px;
		background: var(--paper);
		overflow: hidden;
	}
	.churn-heading,
	.churn-filters,
	.churn-actions,
	.churn-detected-state {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.55rem;
	}
	.churn-heading {
		justify-content: space-between;
		padding: 0.9rem 1.2rem;
	}
	.churn-heading h2 {
		margin: 0;
		font-size: 1.03rem;
		letter-spacing: -0.02em;
	}
	.churn-filters {
		gap: 0.25rem;
	}
	.churn-filters button {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.52rem 0.63rem;
		border: 0;
		border-radius: 7px;
		background: none;
		color: var(--muted);
		font-size: 0.76rem;
		font-weight: 630;
		cursor: pointer;
	}
	.churn-filters button:hover,
	.churn-actions button:hover {
		background: var(--paper-soft);
		color: var(--accent-dark);
	}
	.churn-filters button[aria-pressed='true'] {
		background: var(--accent-soft);
		color: var(--accent-dark);
	}
	.churn-filters span {
		font-variant-numeric: tabular-nums;
		font-size: 0.72rem;
	}
	.churn-row {
		display: grid;
		grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.65fr) 6.25rem;
		align-items: center;
		gap: 1.6rem;
		padding: 1rem 1.3rem;
		border-top: 1px solid var(--line);
		overflow-wrap: anywhere;
	}
	.churn-row.has-checks {
		align-items: start;
		padding-block: 1.3rem;
	}
	.churn-name {
		display: grid;
		grid-template-columns: 36px minmax(0, 1fr);
		align-items: start;
		gap: 0.8rem;
	}
	.churn-name img,
	.monogram {
		width: 36px;
		height: 36px;
		padding: 3px;
		background: white;
		border-radius: 9px;
		object-fit: contain;
		border: 1px solid var(--line);
	}
	.monogram {
		display: grid;
		place-items: center;
		color: var(--muted);
		background: var(--paper-soft);
		font-size: 0.95rem;
		font-weight: 700;
	}
	.churn-name h3 {
		margin: 0;
		font-size: 0.89rem;
		letter-spacing: -0.012em;
		line-height: 1.38;
	}
	.timing {
		display: block;
		color: var(--muted);
		font-size: 0.74rem;
		line-height: 1.55;
		font-variant-numeric: tabular-nums;
	}
	.churn-name .timing {
		margin-top: 0.28rem;
	}
	.timing b {
		display: block;
		color: var(--accent-dark);
	}
	.churn-state {
		min-width: 0;
	}
	.next-action,
	.short-detail {
		margin: 0.32rem 0 0;
		font-size: 0.78rem;
		line-height: 1.55;
		color: var(--muted);
	}
	.short-detail {
		display: -webkit-box;
		line-clamp: 2;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.next-action {
		color: var(--ink-soft);
	}
	.next-action strong {
		color: var(--accent-dark);
		margin-right: 0.4rem;
	}
	.churn-badge {
		display: inline-block;
		font-size: 0.71rem;
		font-weight: 710;
		line-height: 1.4;
		border-radius: 5px;
		padding: 0.21rem 0.5rem;
		background: var(--paper-soft);
		color: var(--muted);
	}
	.churn-badge[data-tone='waiting'] {
		background: var(--accent-soft);
		color: var(--accent-dark);
	}
	.churn-badge[data-tone='met'] {
		background: var(--positive-soft);
		color: var(--positive);
	}
	.churn-badge[data-tone='likely'] {
		background: var(--blue-soft);
		color: var(--blue);
	}
	.churn-badge[data-tone='blocked'] {
		background: var(--red-soft);
		color: var(--red);
	}
	.churn-badge[data-tone='unknown'] {
		background: var(--amber-soft);
		color: var(--amber);
	}
	.churn-actions {
		justify-content: center;
		gap: 0.72rem;
	}
	.churn-actions button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.9rem;
		border: 1px solid var(--line-strong);
		padding: 0.5rem 0.82rem;
		border-radius: 7px;
		color: var(--ink-soft);
		background: var(--paper);
		font-size: 0.78rem;
		font-weight: 660;
		cursor: pointer;
	}
	.churn-actions button span {
		font-size: 1.18rem;
		color: var(--accent-dark);
		line-height: 1;
	}
	.terms-link {
		color: var(--accent-dark);
		font-size: 0.75rem;
		text-underline-offset: 3px;
		font-weight: 610;
	}
	.terms-link span {
		display: inline-block;
		text-decoration: none;
	}
	.churn-projection {
		display: grid;
		gap: 0.25rem;
		margin-top: 0.45rem;
		padding: 0.55rem 0.65rem;
		border: 1px dashed var(--line-strong);
		border-radius: 7px;
		background: var(--paper-soft);
	}
	.churn-projection > span {
		font-size: 0.6rem;
		font-weight: 700;
		color: var(--muted);
	}
	.churn-projection > strong {
		font-size: 0.8rem;
	}
	.churn-projection > small {
		font-size: 0.64rem;
		line-height: 1.45;
		color: var(--muted);
	}
	.churn-footnote {
		margin: 0;
		padding: 0.8rem 1.2rem;
		border-top: 1px solid var(--line);
		color: var(--faint);
		font-size: 0.62rem;
		line-height: 1.5;
	}
	.churn-notice {
		margin: 0;
		padding: 0.5rem 1.2rem;
		color: var(--positive);
		font-size: 0.7rem;
	}
	.churn-loading,
	.churn-error {
		margin: 0;
		padding: 0.5rem 1.2rem;
		font-size: 0.68rem;
		line-height: 1.45;
		color: var(--muted);
	}
	.churn-error {
		color: var(--amber);
		background: var(--amber-soft);
	}
	.churn-dialog {
		padding: 0;
		color: var(--ink);
		margin: auto;
		width: min(620px, calc(100% - 2rem));
		max-height: calc(100dvh - 2rem);
	}
	.churn-dialog::backdrop {
		background: rgba(24, 30, 42, 0.45);
		backdrop-filter: blur(3px);
	}
	.churn-dialog:not([open]) {
		display: none;
	}
	.churn-detected {
		display: grid;
		padding: 1.2rem 1.35rem;
	}
	.churn-dialog {
		overflow-wrap: anywhere;
	}
	.churn-dialog .finance-dialog-header button {
		flex-shrink: 0;
	}
	.churn-detected {
		grid-template-columns: minmax(0, 1fr);
		gap: 0.75rem;
	}
	.churn-detected-state .timing b {
		display: inline;
		margin-left: 0.45rem;
	}
	.churn-detected .churn-detected-rule a {
		display: inline-block;
		margin-top: 0.45rem;
	}
	.confirm-history,
	.saved-history {
		border-top: 1px solid var(--line);
		padding-top: 0.75rem;
	}
	.confirm-history summary,
	.saved-history summary {
		cursor: pointer;
		color: var(--ink-soft);
		font-size: 0.81rem;
		font-weight: 650;
		padding-block: 0.25rem;
	}
	.confirm-history summary {
		color: var(--accent-dark);
	}
	.confirm-history .finance-form-grid {
		margin-top: 0.8rem;
	}
	.confirm-history label.finance-field {
		font-size: 0.75rem;
		font-weight: 650;
	}
	.confirm-history .churn-check {
		font-size: 0.79rem;
		line-height: 1.45;
		align-items: flex-start;
	}
	.confirm-history .churn-check input {
		height: 16px;
		width: 16px;
		flex-shrink: 0;
		margin: 0.1rem 0.2rem 0 0;
	}
	.edit-record {
		margin: 0 1.35rem 1.1rem;
	}
	.evidence-notes {
		white-space: pre-wrap;
		padding: 0.7rem 0;
	}
	.churn-detected p,
	.churn-form-intro,
	.churn-automatic-note {
		margin: 0;
		font-size: 0.72rem;
		line-height: 1.55;
		color: var(--muted);
	}
	.churn-detected-rule h3 {
		margin: 0 0 0.35rem;
		font-size: 0.78rem;
	}
	.churn-terms-checked {
		display: block;
		margin-top: 0.35rem;
		font-size: 0.62rem;
		color: var(--muted);
	}
	.churn-evidence {
		display: grid;
		gap: 0.75rem;
		margin: 0;
		padding: 0.85rem 0;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}
	.churn-evidence > div {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr);
		gap: 0.75rem;
		font-size: 0.72rem;
	}
	.churn-evidence dt {
		color: var(--muted);
	}
	.churn-evidence dd {
		display: grid;
		gap: 0.2rem;
		margin: 0;
		font-weight: 650;
	}
	.churn-evidence small {
		color: var(--muted);
		font-weight: 400;
		font-size: 0.62rem;
		line-height: 1.45;
	}
	.churn-detected .churn-checked {
		font-size: 0.62rem;
	}
	.churn-corrections {
		border-top: 1px solid var(--line);
	}
	.churn-corrections > summary {
		padding: 1rem 1.35rem;
		font-size: 0.73rem;
		font-weight: 650;
		color: var(--muted);
		cursor: pointer;
	}
	.churn-corrections[open] > summary {
		border-bottom: 1px solid var(--line);
	}
	.churn-form-intro {
		margin-bottom: 1rem;
	}
	.churn-fieldset {
		min-width: 0;
		border: 0;
		margin: 0;
		padding: 0;
	}
	.churn-preset {
		margin: 0;
		padding: 0.75rem;
		background: var(--paper-soft);
		border-radius: 8px;
		color: var(--ink-soft);
		font-size: 0.72rem;
		line-height: 1.5;
	}
	.churn-preset a {
		color: var(--accent-dark);
		white-space: nowrap;
	}
	.churn-preset small {
		display: block;
		color: var(--muted);
		margin-top: 0.25rem;
	}
	.churn-conditions h3 {
		margin: 0;
		font-size: 0.8rem;
	}
	.churn-conditions > p {
		margin: 0.3rem 0 0.7rem;
		font-size: 0.68rem;
		color: var(--muted);
	}
	.churn-condition {
		display: grid;
		grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) 20px;
		gap: 0.5rem;
		align-items: end;
		margin: 0.5rem 0;
	}
	.churn-remove {
		border: 0;
		background: none;
		color: var(--muted);
		cursor: pointer;
		padding: 0.5rem 0;
		font-size: 1.1rem;
	}
	.churn-link {
		border: 0;
		background: none;
		padding: 0.3rem 0;
		color: var(--accent-dark);
		font-size: 0.68rem;
		font-weight: 700;
		cursor: pointer;
	}
	.churn-check {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.72rem;
		color: var(--ink-soft);
	}
	.churn-check input {
		accent-color: var(--accent);
	}
	.churn-preview {
		display: grid;
		gap: 0.35rem;
		padding: 0.8rem;
		border: 1px solid color-mix(in srgb, var(--accent) 20%, transparent);
		border-radius: 8px;
		background: color-mix(in srgb, var(--accent) 4%, transparent);
	}
	.churn-preview span {
		font-size: 0.68rem;
		color: var(--accent-dark);
		font-weight: 700;
	}
	.churn-preview strong {
		font-size: 1.05rem;
	}
	.churn-preview p {
		margin: 0;
		font-size: 0.68rem;
		color: var(--muted);
		line-height: 1.5;
	}
	.churn-details summary {
		font-size: 0.7rem;
		color: var(--muted);
		cursor: pointer;
	}
	.churn-details .finance-field {
		margin-top: 0.8rem;
	}
	@media (max-width: 940px) {
		.churn-row {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr);
			gap: 0.65rem 1.25rem;
			align-items: start;
		}
		.churn-state {
			grid-column: 2;
			grid-row: 1/3;
		}
		.churn-actions {
			grid-column: 1;
			justify-content: start;
			margin-left: 3rem;
			align-self: start;
		}
	}
	@media (max-width: 680px) {
		.churn-heading {
			align-items: start;
			flex-direction: column;
			padding: 0.95rem;
		}
		.churn-filters {
			gap: 0.22rem;
		}
		.churn-filters button {
			padding: 0.53rem 0.45rem;
			font-size: 0.735rem;
		}
		.churn-row,
		.churn-row.has-checks {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.8rem;
			padding: 1rem;
		}
		.churn-state {
			grid-column: 1;
			grid-row: auto;
		}
		.churn-actions {
			margin-left: 0;
			gap: 1.2rem;
		}
		.churn-actions button {
			min-height: 40px;
		}
		.churn-detected,
		.churn-dialog .finance-form {
			padding: 1rem;
		}
		.churn-dialog .finance-form-grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.churn-dialog .finance-field {
			min-width: 0;
		}
		.churn-dialog .finance-form-actions {
			flex-wrap: wrap;
		}
		.churn-condition {
			grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1fr) 16px;
			gap: 0.35rem;
		}
	}
</style>
