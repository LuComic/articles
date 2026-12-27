<script lang="ts">
	import Pagination from '$lib/components/Pagination.svelte';
	import { resolve } from '$app/paths';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import TopicList from '$lib/components/TopicList.svelte';
	import StoryCard from '$lib/components/StoryCard.svelte';
	import type { PageProps } from './$types.js';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>{data.topic?.label ?? 'Teemad'} — Ülevaade</title></svelte:head>

<div class="page">
	{#if data.topic === null}
		<h1 class="page-title mb-8">Teemad</h1>
		<TopicList topicCounts={data.topicCounts} />
	{:else}
		<a
			href={resolve('/topics')}
			class="mb-5 inline-flex items-center gap-2 text-sm text-(--muted) hover:text-white"
		>
			<ArrowLeft size={17} />Kõik teemad
		</a>
		<h1 class="page-title">{data.topic.label}</h1>
		<p class="mt-3 mb-8 text-(--muted)">
			{data.topic.description} · {data.topicCounts[data.topic.slug] ?? 0} artiklit
		</p>
		<div class="story-grid">
			{#each data.articles as item (item.id)}
				<StoryCard {item} details />
			{:else}
				<p class="text-(--muted)">Selle teema kohta pole veel uudiseid.</p>
			{/each}
		</div>
		<Pagination page={data.page} hasNext={data.hasNext} path="/topics" topic={data.topic.slug} />
	{/if}
</div>
