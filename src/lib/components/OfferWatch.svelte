<script lang="ts">
	import { asset, resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { setOfferOption } from './offer-query';
	import { cardCashValue, rateLabel, sortCardRows } from '#lib/offer-rate.ts';
	import { formatBonusChurnDate, getBonusChurnToday } from '#lib/bonus-churn.ts';
	import { fallbackCatalog, historicalSource, withHistory } from '#lib/offer-history.ts';
	import {
		buildOfferRows,
		linkedProduct,
		matchesOfferSearch,
		dollars,
		issuerName,
		rewardLabel,
		searchText,
		spendLabel,
		type CardOffer,
		type OfferCatalog,
		type OfferInventory,
		type OfferRow,
		type WatchPreferences,
		type WatchState
	} from '#lib/offer-watch.ts';
	import { currentTime } from '#lib/sync-time.ts';
	import { clearPrivateApiCache } from '#lib/private-api-cache.ts';
	import SyncedTime from './SyncedTime.svelte';

	let {
		cards,
		bonuses,
		tracking,
		ontrack,
		trackingError
	}: OfferInventory & {
		ontrack: (offer: CardOffer, cardIds: string[]) => void;
		trackingError: string;
	} = $props();

	type Filter = 'new' | 'high' | 'watch' | 'excluded';
	let filter = $state<Filter>('new');
	let query = $state('');
	let kind = $state('all');
	let free = $state(false);
	let limit = $state(20);
	let expanded = $state<string | null>(null);
	let saved = $state.raw<WatchPreferences | null>(null);
	let feed = $state.raw<OfferCatalog | null>(null);
	let saving = $state(false);
	let refreshing = $state(false);
	let error = $state('');
	let notice = $state('');
	let mounted = false;
	const today = $derived(getBonusChurnToday(new Date($currentTime)));
	const products = $derived(feed?.offers.map(withHistory) ?? []);
	const rows = $derived(
		buildOfferRows(products, { cards, bonuses, tracking }, saved?.preferences ?? {}, today)
	);
	const discover = $derived(rows.filter((row) => !row.excluded));
	const highs = $derived(discover.filter((row) => row.atHigh));
	const watched = $derived(discover.filter((row) => row.watching));
	const hidden = $derived(rows.filter((row) => row.excluded));
	const missing = $derived(
		Object.entries(saved?.preferences ?? {}).filter(
			([id, state]) => state === 'watch' && !rows.some((row) => row.offer.id === id)
		).length
	);
	const filters = $derived([
		{ id: 'new', label: 'Explore', rows: discover },
		{ id: 'high', label: feed?.stale ? 'Past highs' : 'At high', rows: highs },
		{ id: 'watch', label: 'Watching', rows: watched },
		{ id: 'excluded', label: 'Matched & hidden', rows: hidden }
	] as const);
	const keywords = $derived(searchText(query).split(' ').filter(Boolean));
	const sort = $derived(page.url.searchParams.get('sort'));
	const results = $derived(
		sortCardRows(
			(filters.find((item) => item.id === filter)?.rows ?? []).filter(({ offer }) => {
				if (free && offer.annualFee !== 0) return false;
				if (kind !== 'all' && offer.business !== (kind === 'business')) return false;
				return matchesOfferSearch(offer, keywords);
			}),
			sort
		)
	);
	const logos: Record<string, string> = {
		AMERICAN_EXPRESS: asset('brands/american-express.svg'),
		CAPITAL_ONE: asset('brands/capital-one.svg'),
		CHASE: asset('brands/chase.svg'),
		WELLS_FARGO: asset('brands/wells-fargo.svg'),
		PNC: asset('brands/pnc.svg')
	};
	const labels = {
		paid: 'Bonus paid',
		'in-progress': 'Bonus in progress',
		linked: 'Card on file',
		history: 'Past record'
	};

	function track(offer: CardOffer) {
		const matching = cards.filter((card) => linkedProduct(products, card) === offer.id);
		ontrack(
			offer,
			matching.map((card) => card.id)
		);
	}

	function reason(row: OfferRow) {
		if (row.preference === 'earned') return 'Marked earned';
		if (row.preference === 'hidden') return 'Hidden';
		return row.match ? labels[row.match] : '';
	}

	function select(next: Filter) {
		filter = next;
		expanded = null;
		limit = 20;
		notice = '';
	}

	function resetFilters() {
		free = false;
		query = '';
		kind = 'all';
		limit = 20;
	}

	function signedOut(response: Response) {
		if (response.status === 401) {
			saved = null;
			clearPrivateApiCache();
			window.location.assign(resolve('/'));
		}
	}

	async function loadPreferences() {
		try {
			const response = await fetch(resolve('/api/offer-watch'), { cache: 'no-store' });
			signedOut(response);
			if (!response.ok) throw new Error();
			saved = await response.json();
		} catch {
			saved = null;
			error = 'Couldn’t check your saved watchlist. Reload before changing it.';
		}
	}

	async function loadCatalog() {
		try {
			const response = await fetch(resolve('/api/offer-watch/catalog'), { cache: 'no-store' });
			signedOut(response);
			if (!response.ok) throw new Error();
			feed = await response.json();
		} catch {
			feed = feed ? { ...feed, stale: true } : fallbackCatalog;
		}
	}

	async function refresh() {
		if (refreshing || saving || !mounted || document.hidden) return;
		refreshing = true;
		error = '';
		try {
			await Promise.all([loadPreferences(), loadCatalog()]);
		} finally {
			refreshing = false;
		}
	}

	onMount(() => {
		mounted = true;
		void refresh();
		const timer = window.setInterval(refresh, 4 * 60 * 60 * 1000);
		window.addEventListener('focus', refresh);
		document.addEventListener('visibilitychange', refresh);
		return () => {
			mounted = false;
			window.clearInterval(timer);
			window.removeEventListener('focus', refresh);
			document.removeEventListener('visibilitychange', refresh);
		};
	});

	async function update(offer: CardOffer, state: WatchState | null) {
		if (!saved || saving || refreshing) return;
		const preferences = { ...saved.preferences };
		if (state) preferences[offer.id] = state;
		else delete preferences[offer.id];
		saving = true;
		error = '';
		notice = '';
		try {
			const response = await fetch(resolve('/api/offer-watch'), {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ revision: saved.revision, preferences })
			});
			signedOut(response);
			if (response.status === 409) {
				await loadPreferences();
				error = 'The watchlist changed in another window. Review the latest list and try again.';
				return;
			}
			if (!response.ok) throw new Error();
			saved = await response.json();
			expanded = null;
			notice =
				state === 'watch'
					? 'Watching ' + offer.name + '.'
					: state === 'hidden'
						? 'Hidden ' + offer.name + '.'
						: state === 'earned'
							? offer.name + ' marked earned in Offer watch.'
							: offer.name + ' removed from your saved selections.';
		} catch {
			error = 'Couldn’t save the change. Reload the watchlist and try again.';
		} finally {
			saving = false;
		}
	}
</script>

<section class="watch" aria-label="Card offer watch">
	<div class="watch-bar">
		<div class="filters" role="group" aria-label="Offer lists">
			{#each filters as item (item.id)}
				<button type="button" aria-pressed={filter === item.id} onclick={() => select(item.id)}>
					{item.label} <span>{feed && saved ? item.rows.length : '…'}</span>
				</button>
			{/each}
		</div>
		<div class="source">
			<a href="https://www.offeroptimist.com/" target="_blank" rel="noopener noreferrer"
				>Offer Optimist ↗</a
			>
			{#if feed}
				<SyncedTime value={feed.checkedAt} action="Checked" />
			{/if}
		</div>
	</div>
	<div class="tools">
		<label class="search">
			<svg viewBox="0 0 24 24" aria-hidden="true"
				><circle cx="10" cy="10" r="6.5" /><path d="m15 15 5.5 5.5" /></svg
			>
			<input
				type="search"
				aria-label="Search cards or issuers"
				placeholder="Search cards or issuers"
				bind:value={query}
				oninput={() => (limit = 20)}
			/>
		</label>
		<select bind:value={kind} aria-label="Card type" onchange={() => (limit = 20)}>
			<option value="all">All cards</option>
			<option value="personal">Personal</option>
			<option value="business">Business</option>
		</select>
		<select
			aria-label="Sort card offers"
			value={sort === 'highest' || sort === 'lowest' ? sort : ''}
			onchange={(event) => {
				limit = 20;
				void setOfferOption('sort', event.currentTarget.value);
			}}
		>
			<option value="">Watchlist first</option>
			<option value="highest">Highest bonus %</option>
			<option value="lowest">Lowest bonus %</option>
		</select>
		<label class="free"
			><input type="checkbox" bind:checked={free} onchange={() => (limit = 20)} /> No annual fee</label
		>
		<span class="result-count" aria-live="polite"
			>{feed
				? results.length + ' ' + (results.length === 1 ? 'offer' : 'offers')
				: 'Checking offers…'}</span
		>
	</div>
	{#if error}<p class="warning" role="alert">
			{error} <button type="button" onclick={refresh}>Reload</button>
		</p>{/if}
	{#if trackingError}<p class="warning" role="status">
			Posted credits couldn’t be checked. Matches use saved cards and bonuses.
		</p>{/if}
	{#if feed?.stale}<p class="warning" role="status">
			Live offers unavailable. Showing a snapshot from {formatBonusChurnDate(
				feed.checkedAt.slice(0, 10)
			)}. Verify the terms with the issuer. <button type="button" onclick={refresh}>Retry</button>
		</p>{/if}
	{#if missing && filter === 'watch'}<p class="warning">
			{missing} watched {missing === 1 ? 'card has' : 'cards have'} no offer in this update. Your selections
			are saved.
		</p>{/if}
	{#if notice}<p class="notice" role="status">{notice}</p>{/if}
	{#if !saved && error}
		<p class="empty">Your saved choices are unavailable.</p>
	{:else if !feed || !saved}
		<p class="empty" aria-busy="true">Comparing welcome bonuses with your cards…</p>
	{:else if results.length === 0}
		<div class="empty">
			{#if query || free || kind !== 'all'}
				No matches in this list. <button type="button" onclick={resetFilters}>Clear filters</button>
			{:else if filter === 'watch'}
				Star a card to keep its offer at the top of Explore. <button
					type="button"
					onclick={() => select('new')}>Explore offers</button
				>
			{:else if filter === 'excluded'}
				No matched or hidden cards.
			{:else}
				No offers in this list right now.
			{/if}
		</div>
	{:else}
		{#if sort === 'highest' || sort === 'lowest'}
			<p class="basis">
				Bonus % = cash value ÷ required spend, before fees. Unavailable rates appear last.
			</p>
		{/if}
		<div class="offer-list">
			<div class="columns head" aria-hidden="true">
				<span>Card &amp; annual fee</span><span>{feed.stale ? 'Last seen' : 'Current bonus'}</span
				><span>Best seen</span><span>Required spend</span><span
					class:ranked={sort === 'highest' || sort === 'lowest'}
					>Bonus %{sort === 'highest' ? ' ↓' : sort === 'lowest' ? ' ↑' : ''}</span
				><span></span>
			</div>
			{#each results.slice(0, limit) as row (row.offer.id)}
				{@const offer = row.offer}
				{@const brand = issuerName(offer.issuer)}
				{@const history = historicalSource(offer)}
				{@const cash = cardCashValue(offer)}
				{@const shown = expanded === offer.id}
				{@const protectedMatch = row.match === 'paid' || row.match === 'in-progress'}
				<article class:starred={row.watching} aria-label={brand + ' ' + offer.name}>
					<div class="columns info">
						<div class="product">
							{#if logos[offer.issuer]}
								<img alt="" src={logos[offer.issuer]} />
							{:else}
								<span class="initials" aria-hidden="true"
									>{brand
										.replace(/[^a-zA-Z]/g, '')
										.slice(0, 2)
										.toUpperCase()}</span
								>
							{/if}
							<div>
								<small>{brand}{offer.business ? ' · Business' : ''}</small>
								<h3>{offer.name}</h3>
								<small
									>{dollars(offer.annualFee)} / year{offer.waived && offer.annualFee
										? ' · First year free'
										: ''}</small
								>
								{#if reason(row)}<small class="matched">{reason(row)}</small>{/if}
							</div>
						</div>
						<div class="metric">
							<small class="mobile-label">{feed.stale ? 'Last seen' : 'Current bonus'}</small>
							<strong>{rewardLabel(offer.currency, offer.current.amount)}</strong>
							{#if row.atHigh}
								<span class="at-high"
									>{feed.stale
										? 'Past high'
										: offer.previous && offer.current.amount > offer.previous.amount
											? 'New base high'
											: 'At high'}</span
								>
							{:else if row.high}
								<small>{rewardLabel(offer.currency, row.high - offer.current.amount)} below</small>
							{:else}
								<small>No history</small>
							{/if}
						</div>
						<div class="metric">
							<small class="mobile-label">Best seen</small>
							<strong>{row.high ? rewardLabel(offer.currency, row.high) : '—'}</strong>
							{#if row.high}
								<span class="meter" class:full={row.atHigh}
									><span style:width={(100 * offer.current.amount) / row.high + '%'}></span></span
								>
							{/if}
						</div>
						<div class="spend">
							<small class="mobile-label">Required spend</small>
							<strong>{spendLabel(offer.current)}</strong>
							{#if offer.current.expiration}<small class="expiry"
									>Ends {formatBonusChurnDate(offer.current.expiration)}</small
								>
							{:else if offer.current.details && offer.current.spend}<small>Additional terms</small
								>{/if}
						</div>
						<div class="metric rate">
							<small class="mobile-label">Bonus %</small>
							<strong
								class:ranked={row.rate !== null}
								title={row.rate !== null && cash
									? dollars(cash.dollars) + ' ÷ ' + dollars(offer.current.spend)
									: 'No comparable cash amount or spend'}>{rateLabel(row.rate)}</strong
							>
							{#if cash?.source && row.rate !== null}<small>{dollars(cash.dollars)} value</small
								>{/if}
						</div>
						<div class="actions">
							{#if row.excluded && row.preference}
								<button
									class="pill"
									type="button"
									disabled={!saved || saving || refreshing}
									onclick={() => update(offer, null)}
									aria-label={'Reset selection for ' + offer.name}>Reset</button
								>
							{:else if !protectedMatch}
								<button
									class="pill"
									type="button"
									aria-label={(row.watching ? 'Stop watching ' : 'Watch ') +
										brand +
										' ' +
										offer.name}
									aria-pressed={row.watching}
									disabled={!saved || saving || refreshing}
									onclick={() => update(offer, row.watching ? null : 'watch')}
								>
									<svg viewBox="0 0 24 24" aria-hidden="true"
										><path
											d="m12 2.8 2.8 5.9 6.5 1-4.7 4.6 1.1 6.6-5.7-3.1-5.7 3.1 1.1-6.6-4.7-4.6 6.5-1Z"
										/></svg
									>
									{row.watching ? 'Watching' : 'Watch'}
								</button>
							{/if}
							<button
								class="more"
								type="button"
								aria-label={'Details for ' + brand + ' ' + offer.name}
								aria-expanded={shown}
								onclick={() => (expanded = shown ? null : offer.id)}
							>
								<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
							</button>
						</div>
					</div>
					{#if shown}
						<div class="detail">
							<div>
								{#if row.rate !== null && cash}
									<p>
										<b>Bonus %</b> · {dollars(cash.dollars)} ÷ {dollars(offer.current.spend)} = {rateLabel(
											row.rate
										)} before fees.
										{#if cash.source}
											<a href={cash.source} target="_blank" rel="noopener noreferrer"
												>{cash.basis} ↗</a
											>{/if}
									</p>
								{:else}
									<p>
										Bonus % unavailable · {offer.current.spend
											? 'No verified cash value for this reward.'
											: 'No fixed spending threshold.'}
									</p>
								{/if}
								{#if offer.previous}
									<p>
										<b>Previous best</b> · {rewardLabel(offer.currency, offer.previous.amount)} · {spendLabel(
											offer.previous
										)}
										{#if history}
											· <a href={history.evidence} target="_blank" rel="noopener noreferrer"
												>Reported {formatBonusChurnDate(history.recorded)} ↗</a
											>{:else if offer.previous.expiration}
											· Ended {formatBonusChurnDate(offer.previous.expiration)}{/if}
									</p>
								{:else}
									<p>No comparable past bonus in the feed.</p>
								{/if}
								{#if offer.previous?.details && offer.previous.details !== offer.current.details}<p>
										Previous offer · {offer.previous.details}
									</p>{/if}
								{#if offer.current.details}<p>Listed terms · {offer.current.details}</p>{/if}
								{#if row.match}<p>
										{labels[row.match]} · Matched by product name. Check your records before applying.
									</p>{/if}
								<p>Check the exact offer and eligibility with the issuer.</p>
							</div>
							<div class="options">
								{#if offer.url}<a href={offer.url} rel="noopener noreferrer" target="_blank"
										>Card terms ↗</a
									>{/if}
								{#if !protectedMatch && row.preference !== 'earned' && row.preference !== 'hidden'}
									{#if !feed.stale}<button type="button" onclick={() => track(offer)}
											>Track bonus</button
										>{/if}
									<button
										type="button"
										disabled={!saved || saving || refreshing}
										onclick={() => update(offer, 'earned')}>Mark earned</button
									>
									<button
										type="button"
										disabled={!saved || saving || refreshing}
										onclick={() => update(offer, 'hidden')}>Hide</button
									>
								{/if}
							</div>
						</div>
					{/if}
				</article>
			{/each}
			{#if limit < results.length}
				<button type="button" class="load-more" onclick={() => (limit += 20)}
					>Show {Math.min(results.length - limit, 20)} more</button
				>
			{/if}
		</div>
	{/if}
	<details class="method">
		<summary>How offers are compared</summary>
		<p>
			Bonus % divides the welcome bonus’s cash value by the required spend before annual fees.
			Offers without a fixed spend or a known cash value appear last in either percentage sort. See
			each offer for redemption conditions.
		</p>
		<p>
			Best seen is the largest base bonus in this card’s tracked history, including the current
			offer. Extra credits and perks are excluded. Check spend and timing separately. Targeted or
			branch offers may differ.
		</p>
		<p>
			Explore leaves out products matched to your cards, past records or active bonuses. A card
			match alone doesn’t prove a payout. Use Matched &amp; hidden to review matches or reset a
			selection. Mark earned only changes this list.
		</p>
		<p>
			Public data comes from <a
				href="https://github.com/andenacitelli/credit-card-bonuses-api"
				target="_blank"
				rel="noopener noreferrer">Offer Optimist’s feed</a
			>. ChipDue checks on opening and every four hours while visible. Only your private workspace
			stores your choices.
		</p>
	</details>
</section>

<style>
	.watch {
		font-size: 0.82rem;
	}
	.watch-bar,
	.source,
	.filters,
	.tools,
	.free,
	.search,
	.product,
	.actions,
	.options,
	.detail,
	.pill,
	.more {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}
	.watch-bar,
	.detail {
		justify-content: space-between;
		flex-wrap: wrap;
	}
	.watch-bar {
		margin-bottom: 0.85rem;
	}
	.source {
		font-size: 0.72rem;
		color: var(--muted);
		gap: 0.85rem;
	}
	.watch button {
		cursor: pointer;
		background: none;
		border: 0;
		font-weight: 670;
		color: var(--accent-dark);
		padding: 0;
	}
	.watch button:disabled {
		opacity: 0.6;
		cursor: wait;
	}
	.watch svg {
		width: 17px;
		height: 17px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
		flex-shrink: 0;
	}
	.filters {
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.filters button {
		border: 1px solid transparent;
		padding: 0.55rem 0.7rem;
		border-radius: 7px;
		color: var(--muted);
		font-size: 0.8rem;
	}
	.filters button span {
		margin-left: 0.24rem;
		font-size: 0.72rem;
		font-variant-numeric: tabular-nums;
	}
	.filters button[aria-pressed='true'] {
		background: var(--paper);
		border-color: var(--line-strong);
		color: var(--ink);
		box-shadow: var(--shadow-sm);
	}
	.filters button:hover,
	.more:hover {
		background: var(--paper-soft);
		color: var(--accent-dark);
	}
	.tools {
		gap: 0.75rem;
		margin-bottom: 1rem;
		flex-wrap: wrap;
	}
	.search,
	select {
		background: var(--paper);
		border: 1px solid var(--line-strong);
		border-radius: 8px;
		color: var(--ink);
		height: 40px;
		padding: 0 0.75rem;
	}
	.search {
		flex: 1;
		min-width: 12rem;
		max-width: 24rem;
		color: var(--muted);
	}
	.search:focus-within {
		outline: 3px solid var(--focus-ring);
	}
	.search input {
		outline: none;
		border: none;
		background: transparent;
		min-width: 0;
		flex: 1;
		height: 100%;
		color: var(--ink);
	}
	input::placeholder {
		color: var(--faint);
	}
	.free {
		font-weight: 600;
		color: var(--muted);
		cursor: pointer;
		gap: 0.4rem;
	}
	.free input {
		width: 16px;
		height: 16px;
		accent-color: var(--accent);
	}
	.ranked {
		color: var(--positive);
	}
	.basis {
		color: var(--muted);
		margin: -0.3rem 0 0.8rem;
		font-size: 0.76rem;
	}
	.result-count {
		color: var(--muted);
		font-size: 0.74rem;
		margin-left: auto;
	}
	.offer-list,
	.empty {
		background: var(--paper);
		border: 1px solid var(--line);
		border-radius: 14px;
		box-shadow: var(--shadow-sm);
		overflow: hidden;
	}
	.columns {
		display: grid;
		grid-template-columns:
			minmax(0, 1.85fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.15fr) minmax(4rem, 0.68fr)
			9.1rem;
		gap: 1rem;
		align-items: center;
		padding: 0.95rem 1.15rem;
	}
	.head,
	.mobile-label {
		font-size: 0.65rem;
		font-weight: 730;
		letter-spacing: 0.065em;
		text-transform: uppercase;
		color: var(--muted);
	}
	.head {
		background: var(--paper-soft);
		padding-block: 0.75rem;
	}
	article {
		border-top: 1px solid var(--line);
	}
	.starred {
		background: color-mix(in srgb, var(--accent-soft) 40%, var(--paper));
		box-shadow: inset 3px 0 var(--accent);
	}
	.product {
		gap: 0.85rem;
		min-width: 0;
	}
	.product img,
	.initials {
		width: 36px;
		height: 36px;
		flex: none;
		object-fit: contain;
		border-radius: 9px;
	}
	.initials {
		display: grid;
		place-items: center;
		font-weight: 790;
		font-size: 0.82rem;
		color: var(--accent-dark);
		background: var(--accent-soft);
	}
	h3 {
		font-size: 0.94rem;
		letter-spacing: -0.018em;
		line-height: 1.23;
		margin: 0.12rem 0;
		overflow-wrap: anywhere;
	}
	small {
		display: block;
		color: var(--muted);
		font-size: 0.72rem;
		line-height: 1.4;
	}
	.product small:first-child {
		font-size: 0.71rem;
		font-weight: 640;
		color: var(--muted);
	}
	.product .matched {
		color: var(--amber);
		font-weight: 700;
	}
	.metric,
	.spend {
		display: grid;
		gap: 0.3rem;
		justify-items: start;
		font-variant-numeric: tabular-nums;
	}
	.metric strong {
		font-size: 1rem;
		letter-spacing: -0.02em;
	}
	.spend strong {
		font-size: 0.82rem;
		font-weight: 640;
	}
	.mobile-label {
		display: none;
	}
	.at-high {
		color: var(--positive);
		background: var(--positive-soft);
		border-radius: 5px;
		font-size: 0.66rem;
		padding: 0.17rem 0.44rem;
		font-weight: 740;
	}
	.meter {
		width: min(100%, 6rem);
		height: 5px;
		background: var(--line);
		border-radius: 8px;
		overflow: hidden;
		margin: 0.42rem 0;
	}
	.meter span {
		display: block;
		background: var(--accent);
		height: 100%;
		border-radius: 8px;
	}
	.meter.full span {
		background: var(--positive);
	}
	.expiry {
		color: var(--amber);
		font-weight: 670;
	}
	.actions {
		gap: 0.38rem;
		justify-content: end;
	}
	.pill,
	.more {
		border-radius: 7px;
		justify-content: center;
		min-height: 36px;
	}
	.watch .pill {
		gap: 0.4rem;
		border: 1px solid var(--line-strong);
		color: var(--ink-soft);
		font-size: 0.75rem;
		padding: 0.48rem 0.65rem;
	}
	.pill:hover,
	.pill[aria-pressed='true'] {
		color: var(--accent-dark);
		background: var(--accent-soft);
		border-color: var(--accent);
	}
	.pill[aria-pressed='true'] svg {
		fill: currentColor;
	}
	.watch .more {
		width: 32px;
		color: var(--muted);
	}
	.more[aria-expanded='true'] svg {
		transform: rotate(180deg);
	}
	.detail {
		border-top: 1px dashed var(--line);
		padding: 1rem 1.2rem;
		background: var(--paper-soft);
		font-size: 0.78rem;
		color: var(--muted);
		gap: 1rem;
	}
	.detail > div:first-child {
		flex: 1 1 22rem;
	}
	p {
		margin: 0;
		line-height: 1.5;
	}
	p + p {
		margin-top: 0.28rem;
	}
	.options {
		gap: 1rem;
		flex-wrap: wrap;
	}
	a,
	.options button:hover,
	.empty button:hover,
	.warning button:hover {
		text-underline-offset: 0.2em;
		text-decoration: underline;
	}
	.options a,
	.detail p a {
		color: var(--accent-dark);
		font-weight: 670;
	}
	.empty,
	.warning,
	.notice {
		padding: 1rem;
		color: var(--muted);
	}
	.warning,
	.notice {
		border-radius: 8px;
		margin: 0 0 0.7rem;
		padding: 0.6rem 0.8rem;
		color: var(--amber);
		background: var(--amber-soft);
	}
	.notice {
		color: var(--positive);
		background: var(--positive-soft);
	}
	.method {
		color: var(--muted);
		margin: 1.1rem 0;
		font-size: 0.78rem;
		max-width: 48rem;
	}
	.method summary {
		cursor: pointer;
		font-weight: 680;
		margin-bottom: 0.6rem;
	}
	.watch .load-more {
		display: block;
		width: 100%;
		padding: 1rem;
		border-top: 1px solid var(--line);
	}
	.load-more:hover {
		background: var(--accent-soft);
	}
	@media (max-width: 940px) {
		.columns {
			gap: 0.65rem;
			grid-template-columns: minmax(0, 1.4fr) repeat(3, minmax(0, 1fr)) 4rem 8.6rem;
			padding-inline: 0.9rem;
		}
		.product {
			gap: 0.6rem;
		}
		.product img,
		.initials {
			width: 28px;
			height: 28px;
		}
		.metric strong {
			font-size: 0.91rem;
		}
	}
	@media (max-width: 785px) {
		.columns {
			grid-template-columns: 1fr 1fr;
			gap: 1rem;
		}
		.head {
			display: none;
		}
		.mobile-label {
			display: block;
		}
		article:first-of-type {
			border-top: none;
		}
		.actions {
			grid-column: 2;
			grid-row: 1;
			align-self: start;
		}
		.spend,
		.rate {
			align-self: start;
		}
		.product {
			align-items: start;
		}
		.filters button {
			font-size: 0.76rem;
			padding-inline: 0.55rem;
		}
		.tools {
			gap: 0.55rem;
		}
		.free {
			font-size: 0.75rem;
		}
	}
	@media (max-width: 530px) {
		.columns {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			gap: 0.85rem;
		}
		.product {
			grid-column: 1/-1;
			grid-row: 1;
			padding-right: 8.4rem;
		}
		.actions {
			grid-column: 1/-1;
			justify-self: end;
		}
		.info {
			position: relative;
		}
		.product img,
		.initials {
			display: none;
		}
		select {
			min-width: 0;
			padding-inline: 0.45rem;
		}
		.tools {
			display: grid;
			grid-template-columns: minmax(0, 1fr) minmax(9.3rem, 1.35fr);
		}
		.search {
			grid-column: 1/-1;
			min-width: 100%;
			max-width: none;
		}
		.filters {
			display: grid;
			width: 100%;
			grid-template-columns: 1fr 1.05fr;
		}
		.filters button {
			text-align: left;
		}
		.result-count {
			font-size: 0.69rem;
		}
		.detail {
			padding: 0.9rem;
		}
		.options {
			gap: 0.85rem;
		}
	}
	@media (max-width: 380px) {
		.columns {
			padding-inline: 0.7rem;
		}
		.product {
			padding-right: 7.7rem;
		}
		.filters button {
			padding: 0.55rem 0.25rem;
			font-size: 0.7rem;
		}
		.watch .pill {
			padding-inline: 0.45rem;
		}
		.result-count {
			display: none;
		}
	}
</style>
