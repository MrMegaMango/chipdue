<script lang="ts">
	import { checkLabels, type EvidenceCheck } from '#lib/bonus-churn-checks.ts';
	let { checks, detailed = false }: { checks: EvidenceCheck[]; detailed?: boolean } = $props();
</script>

<ul class="condition-list" aria-label="Eligibility checks">
	{#each checks as check, i (i)}
		<li>
			<span class="condition-status" data-state={check.state}>
				<svg viewBox="0 0 16 16" aria-hidden="true">
					{#if check.state === 'met'}
						<circle cx="8" cy="8" r="7" fill="currentColor" stroke="none" />
						<path d="m4.8 8 2.2 2.2 4.4-4.5" stroke="var(--paper)" />
					{:else if check.state === 'likely'}
						<circle cx="8" cy="8" r="6.5" stroke-dasharray="2 2.6" />
						<path d="m5.3 8 1.8 1.8 3.5-3.6" />
					{:else if check.state === 'unknown'}
						<circle cx="8" cy="8" r="6.4" /><path d="M8 5v3.5M8 11v.1" />
					{:else}
						<circle cx="8" cy="8" r="6.4" /><path d="M5 8h6" />
					{/if}
				</svg>
				{checkLabels[check.state]}
			</span>
			<span class="condition-label">{check.label}</span>
			<span class="condition-evidence">{check.evidence}</span>
			{#if detailed && check.action}
				<span class="condition-action">{check.action}</span>
			{/if}
		</li>
	{/each}
</ul>

<style>
	.condition-list {
		box-sizing: border-box;
		margin: 0.4rem 0 0;
		padding: 0;
		list-style: none;
		font-size: 0.77rem;
		line-height: 1.45;
		container-type: inline-size;
	}

	.condition-list li {
		display: grid;
		grid-template-columns: 6.2rem minmax(0, 0.95fr) minmax(0, 1.2fr);
		align-items: baseline;
		gap: 0.18rem 0.65rem;
		padding: 0.48rem 0;
	}
	.condition-list li + li {
		border-top: 1px solid color-mix(in srgb, var(--line) 65%, transparent);
	}
	.condition-status {
		display: inline-flex;
		align-items: center;
		gap: 0.37rem;
		font-size: 0.73rem;
		font-weight: 700;
	}
	.condition-status svg {
		width: 15px;
		height: 15px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.5;
		stroke-linecap: round;
		stroke-linejoin: round;
		align-self: center;
	}
	.condition-status[data-state='met'] {
		color: var(--positive);
	}
	.condition-status[data-state='likely'] {
		color: var(--blue);
	}
	.condition-status[data-state='unknown'] {
		color: var(--amber);
	}
	.condition-status[data-state='blocked'] {
		color: var(--red);
	}
	.condition-label {
		font-weight: 620;
		color: var(--ink-soft);
	}
	.condition-evidence {
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
	.condition-action {
		grid-column: 2/-1;
		color: var(--muted);
		font-size: 0.74rem;
	}
	@container (max-width: 500px) {
		.condition-list li {
			grid-template-columns: 5.75rem minmax(0, 1fr);
			gap: 0.12rem 0.35rem;
		}
		.condition-evidence {
			grid-column: 2/-1;
			font-size: 0.73rem;
		}
	}
</style>
