<script lang="ts">
	import Landmark from '@lucide/svelte/icons/landmark';
	import Wallet from '@lucide/svelte/icons/wallet';
	import ChartNoAxesCombined from '@lucide/svelte/icons/chart-no-axes-combined';
	import Leaf from '@lucide/svelte/icons/leaf';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import Database from '@lucide/svelte/icons/database';
	import type { TopicSlug } from '$lib/topics.js';

	let {
		url,
		topic,
		class: className = '',
		eager = false
	}: {
		url: string | null;
		topic: TopicSlug;
		class?: string;
		eager?: boolean;
	} = $props();

	const covers = {
		valitsus: [Landmark, '#4979ba'],
		rahandus: [Wallet, '#18858c'],
		majandus: [ChartNoAxesCombined, '#ad684b'],
		kliima: [Leaf, '#20956f'],
		turvalisus: [ShieldCheck, '#596bc7'],
		andmed: [Database, '#875cb8']
	} as const;
	const Icon = $derived(covers[topic][0]);
	let failedUrl = $state<string | null>(null);
</script>

<div aria-hidden="true" class="overflow-hidden bg-(--hover-gray) {className}">
	{#if url && failedUrl !== url}
		{#key url}
			<img
				class="size-full object-cover"
				src={url}
				alt=""
				loading={eager ? 'eager' : 'lazy'}
				fetchpriority={eager ? 'high' : 'auto'}
				onerror={(event) => (failedUrl = event.currentTarget.getAttribute('src'))}
			/>
		{/key}
	{:else}
		<div class="cover grid size-full place-items-center" style:--tint={covers[topic][1]}>
			<Icon class="size-[44%] text-white/75" strokeWidth={1.2} />
		</div>
	{/if}
</div>

<style>
	.cover {
		background:
			linear-gradient(130deg, #0b1429, transparent 70%),
			repeating-radial-gradient(ellipse at 115% 150%, transparent 0 11%, #ffffff12 11.1% 11.3%),
			var(--tint);
	}
</style>
