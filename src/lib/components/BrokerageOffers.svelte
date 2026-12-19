<script lang="ts">
	import { page } from '$app/state';
	import { formatBonusChurnDate } from '#lib/bonus-churn.ts';
	import { dollars } from '#lib/offer-watch.ts';
	import { rateLabel } from '#lib/offer-rate.ts';
	import { compareSchwabOffers, schwabOffers } from '#lib/schwab-offers.ts';
	import type { FinancialAccount } from '#lib/types.ts';
	import { setOfferOption } from './offer-query';

	let { accounts }: { accounts: FinancialAccount[] } = $props();
	const sources = [
		{ value: '', label: 'Official', count: schwabOffers.filter((o) => o.kind === 'public').length },
		{
			value: 'community',
			label: 'Community',
			count: schwabOffers.filter((o) => o.kind === 'community').length
		},
		{ value: 'all', label: 'All', count: schwabOffers.length }
	];
	const source = $derived(
		sources.find((option) => option.value === page.url.searchParams.get('source'))?.value ?? ''
	);
	const order = $derived(page.url.searchParams.get('sort'));
	const sort = $derived(
		order === 'lowest' || order === 'deposit' || order === 'bonus' ? order : 'highest'
	);
	const offers = $derived(compareSchwabOffers(source, sort));
	const hasAccount = $derived(
		accounts.some(
			(a) =>
				a.accountType === 'brokerage' &&
				a.status === 'active' &&
				/\bschwab\b/i.test(a.institution ?? a.nickname)
		)
	);
</script>

<section aria-labelledby="broker-title">
	<div class="bar">
		<div>
			<h2 id="broker-title">Charles Schwab</h2>
			<p>One-time bonus ÷ required assets, before fees.</p>
		</div>
		<div class="controls">
			<div role="group" aria-label="Offer sources">
				{#each sources as option (option.value)}
					<button
						type="button"
						aria-pressed={option.value === source}
						onclick={() => setOfferOption('source', option.value)}
					>
						{option.label} <span>{option.count}</span>
					</button>
				{/each}
			</div>
			<select
				aria-label="Sort brokerage offers"
				value={sort}
				onchange={(event) => setOfferOption('sort', event.currentTarget.value)}
			>
				<option value="highest">Highest bonus %</option>
				<option value="lowest">Lowest bonus %</option>
				<option value="deposit">Lowest deposit</option>
				<option value="bonus">Largest bonus ($)</option>
			</select>
		</div>
	</div>
	{#if hasAccount && source !== 'community'}
		<p class="note">
			A Schwab brokerage account is on file. Check new-client eligibility before transferring.
		</p>
	{/if}
	{#if source}
		<p class="note">
			Community reports include individual negotiations and unconfirmed targets. Get written
			approval before transferring.
		</p>
	{/if}
	<div class="panel">
		<table>
			<thead>
				<tr>
					<th scope="col">Offer</th>
					<th scope="col" aria-sort={sort === 'deposit' ? 'ascending' : undefined}>
						<button type="button" onclick={() => setOfferOption('sort', 'deposit')}
							>Required assets{sort === 'deposit' ? ' ↑' : ''}</button
						>
					</th>
					<th scope="col" aria-sort={sort === 'bonus' ? 'descending' : undefined}>
						<button type="button" onclick={() => setOfferOption('sort', 'bonus')}
							>Bonus{sort === 'bonus' ? ' ↓' : ''}</button
						>
					</th>
					<th
						scope="col"
						aria-sort={sort === 'highest'
							? 'descending'
							: sort === 'lowest'
								? 'ascending'
								: undefined}
					>
						<button
							type="button"
							onclick={() => setOfferOption('sort', sort === 'highest' ? 'lowest' : 'highest')}
							>Bonus %{sort === 'highest' ? ' ↓' : sort === 'lowest' ? ' ↑' : ''}</button
						>
					</th>
					<th scope="col">Source</th>
				</tr>
			</thead>
			<tbody>
				{#each offers as offer (offer.id)}
					<tr>
						<th scope="row">
							<details>
								<summary>
									{offer.name}
									{#if offer.kind === 'community'}<span class="tag">Community</span>{/if}
									<small>{offer.summary}</small>
								</summary>
								<p>{offer.terms}</p>
							</details>
						</th>
						<td><span class="mobile">Required assets</span>{dollars(offer.deposit)}</td>
						<td><span class="mobile">Bonus</span>{dollars(offer.bonus)}</td>
						<td class="rate"><span class="mobile">Bonus %</span>{rateLabel(offer.rate)}</td>
						<td class="evidence"
							><a href={offer.source} rel="noopener noreferrer" target="_blank"
								>{offer.sourceLabel} ↗</a
							>
							<small
								>{offer.kind === 'public' ? 'Checked' : 'Posted'}
								{formatBonusChurnDate(offer.asOf)}</small
							>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{#if source !== 'community'}<p class="fine">
			Starter Kit and referral bonuses are for new clients. Choose one before opening a qualifying
			account.
		</p>{/if}
</section>

<style>
	section {
		font-size: 0.82rem;
	}
	.bar,
	.controls,
	[role='group'] {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	.bar {
		justify-content: space-between;
		margin-bottom: 1rem;
	}
	h2 {
		font-size: 1.13rem;
		letter-spacing: -0.02em;
		margin: 0;
	}
	p,
	small {
		color: var(--muted);
		font-size: 0.76rem;
		line-height: 1.45;
		margin: 0.28rem 0 0;
		font-weight: 450;
	}
	small {
		display: block;
	}
	[role='group'] {
		gap: 0.18rem;
	}
	button {
		cursor: pointer;
		background: none;
		font-weight: 670;
		border: 0;
		color: inherit;
		padding: 0;
	}
	.controls button {
		font-size: 0.8rem;
		min-height: 40px;
		padding: 0.45rem 0.65rem;
		color: var(--muted);
		border-radius: 7px;
		border: 1px solid transparent;
	}
	.controls button span {
		font-size: 0.72rem;
		padding-left: 0.15rem;
	}
	.controls button[aria-pressed='true'] {
		color: var(--ink);
		border-color: var(--line-strong);
		background: var(--paper);
		box-shadow: var(--shadow-sm);
	}
	select {
		background: var(--paper);
		border: 1px solid var(--line-strong);
		color: var(--ink);
		height: 40px;
		border-radius: 8px;
		padding: 0 0.65rem;
	}
	.note {
		margin-bottom: 0.8rem;
		padding: 0.55rem 0.8rem;
		border-radius: 8px;
		background: var(--amber-soft);
		color: var(--amber);
	}
	.fine {
		margin-block: 0.9rem;
	}
	.panel {
		background: var(--paper);
		border: 1px solid var(--line);
		border-radius: 14px;
		overflow: hidden;
		box-shadow: var(--shadow-sm);
	}
	table {
		border-collapse: collapse;
		width: 100%;
		font-variant-numeric: tabular-nums;
	}
	tbody tr {
		border-top: 1px solid var(--line);
	}
	th,
	td {
		text-align: right;
		padding: 0.9rem 1rem;
	}
	th:first-child,
	th:last-child,
	.evidence {
		text-align: left;
	}
	thead th,
	.mobile {
		font-size: 0.66rem;
		font-weight: 730;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--muted);
	}
	thead th {
		background: var(--paper-soft);
		padding-block: 0.72rem;
		white-space: nowrap;
	}
	thead button {
		text-transform: inherit;
		font-weight: inherit;
		letter-spacing: inherit;
	}
	thead th[aria-sort],
	a,
	button:hover,
	summary:hover {
		color: var(--accent-dark);
	}
	thead th:first-child {
		width: 42%;
	}
	td,
	summary {
		font-size: 0.92rem;
		font-weight: 670;
	}
	summary {
		cursor: pointer;
	}
	summary::marker {
		font-size: 0.75em;
		color: var(--faint);
	}
	summary small,
	details p {
		padding-left: 1em;
	}
	details p {
		margin-top: 0.55rem;
		color: var(--ink-soft);
	}
	.rate {
		color: var(--positive);
		font-size: 1.06rem;
		font-weight: 740;
	}
	.evidence {
		padding-left: 2rem;
	}
	.evidence a {
		font-size: 0.78rem;
		text-underline-offset: 0.18em;
	}
	.evidence small {
		margin-top: 0.18rem;
		font-size: 0.71rem;
	}
	.tag {
		display: inline-block;
		background: var(--amber-soft);
		color: var(--amber);
		border-radius: 5px;
		padding: 0.13rem 0.36rem;
		font-size: 0.66rem;
		margin-left: 0.25rem;
	}
	.mobile {
		display: none;
	}
	@media (max-width: 980px) {
		th,
		td {
			padding: 0.75rem 0.68rem;
		}
		thead th:first-child {
			width: 35%;
		}
		.evidence {
			padding-left: 0.8rem;
		}
	}
	@media (max-width: 785px) {
		table,
		tbody {
			display: block;
		}
		thead {
			display: none;
		}
		tbody tr {
			display: grid;
			grid-template-columns: 1.4fr 1fr 1fr;
			gap: 0.85rem 0.45rem;
			padding: 1rem;
		}
		tbody tr:first-child {
			border: 0;
		}
		th,
		td,
		.evidence {
			padding: 0;
		}
		th,
		.evidence {
			grid-column: 1/-1;
		}
		.evidence {
			display: flex;
			align-items: baseline;
			flex-wrap: wrap;
			gap: 0.35rem 0.7rem;
		}
		td {
			text-align: left;
		}
		.rate {
			font-size: 0.96rem;
		}
		.mobile {
			display: block;
			font-size: 0.61rem;
			letter-spacing: 0.025em;
			margin-bottom: 0.25rem;
		}
	}
	@media (max-width: 530px) {
		.controls,
		select,
		[role='group'] {
			width: 100%;
		}
		.controls button {
			flex: 1;
			padding: 0.5rem 0.2rem;
			white-space: nowrap;
			font-size: 0.74rem;
		}
	}
</style>
