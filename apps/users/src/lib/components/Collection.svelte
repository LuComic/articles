<script lang="ts">
	import { resolve } from '$app/paths';
	import Pagination from './Pagination.svelte';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import { TOPIC_DEFINITIONS, type TopicDefinition } from '$lib/topics.js';
	import type { NewsCard } from '$lib/newsDashboard.js';
	import BriefCard from './BriefCard.svelte';
	import StoryCard from './StoryCard.svelte';

	let {
		data,
		ai = false
	}: {
		data: { page: number; topic: TopicDefinition | null; hasNext: boolean; items: NewsCard[] };
		ai?: boolean;
	} = $props();
	const title = $derived(ai ? 'AI ülevaade' : 'Värsked uudised');
	const path = $derived(ai ? '/ai' : '/latest');
</script>

<svelte:head><title>{title} — Ülevaade</title></svelte:head>

<div class="page">
	<h1 class="page-title flex items-center gap-3">
		{#if ai}<Sparkles class="size-[.85em] text-(--ai)" />{/if}{title}
	</h1>
	{#if ai}
		<p class="mt-4 max-w-[65ch] leading-relaxed text-(--muted)">
			Tehisaru koostatud lühikokkuvõtted. Ava pealkirjast täispikk artikkel või vali seotud uudiste
			leidmiseks märksõna. Kontrolli olulisi üksikasju algallikast.
		</p>
	{/if}
	<nav class="my-8 flex flex-wrap gap-2" aria-label="Filtreeri teema järgi">
		<a class="chip" href={resolve(path)} aria-current={!data.topic ? 'page' : undefined}>Kõik</a>
		{#each TOPIC_DEFINITIONS as topic (topic.slug)}
			<a
				class="chip"
				href={resolve(`${path}?topic=${topic.slug}`)}
				aria-current={data.topic?.slug === topic.slug ? 'page' : undefined}
			>
				{topic.label}
			</a>
		{/each}
	</nav>
	{#if data.items.length}
		<div class={ai ? 'grid gap-(--gap) md:grid-cols-2 xl:grid-cols-3' : 'story-grid'}>
			{#each data.items as item (item.id)}
				{#if ai}<BriefCard {item} />{:else}<StoryCard {item} />{/if}
			{/each}
		</div>
	{:else}
		<p class="text-(--muted)">
			{ai ? 'Selle valiku kohta pole veel AI kokkuvõtteid.' : 'Siin pole praegu uudiseid.'}
		</p>
	{/if}
	<Pagination {path} page={data.page} hasNext={data.hasNext} topic={data.topic?.slug} />
</div>
