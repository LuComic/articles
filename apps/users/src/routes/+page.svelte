<script lang="ts">
	import { resolve } from '$app/paths';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import Spotlight from '$lib/components/Spotlight.svelte';
	import Shelf from '$lib/components/Shelf.svelte';
	import TopicList from '$lib/components/TopicList.svelte';
	import type { PageProps } from './$types.js';
	let { data }: PageProps = $props();
</script>

<svelte:head><title>Ülevaade – Eesti avaliku sektori uudised</title></svelte:head>

{#if data.featured.length}
	<Spotlight items={data.featured} />
	<div class="shell relative space-y-12 lg:space-y-14">
		<Shelf title="Värsked uudised" items={data.latest} path="/latest" />
		<Shelf title="AI ülevaade" items={data.briefing} path="/ai" ai />
		<section>
			<div class="mb-5 flex items-center justify-between gap-3">
				<h2 class="section-title">Sirvi teemade kaupa</h2>
				<a
					href={resolve('/for-you')}
					class="inline-flex shrink-0 items-center gap-2 py-2 text-sm text-(--muted) hover:text-white"
				>
					<SlidersHorizontal size={16} />Vali huvid
				</a>
			</div>
			<TopicList topicCounts={data.topicCounts} compact />
		</section>
		{#each data.sections as { topic, items } (topic.slug)}
			<Shelf title={topic.label} {items} path={`/topics?topic=${topic.slug}`} />
		{/each}
	</div>
{:else}
	<div class="page mt-28">
		<h1 class="page-title">Uudiste ülevaade</h1>
		<p class="mt-4 text-(--muted)">Uudiseid pole veel saadaval.</p>
	</div>
{/if}
