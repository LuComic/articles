<script lang="ts">
	import Pagination from '$lib/components/Pagination.svelte';
	import SearchForm from '$lib/components/SearchForm.svelte';
	import StoryCard from '$lib/components/StoryCard.svelte';
	import TopicList from '$lib/components/TopicList.svelte';
	import type { PageProps } from './$types.js';
	let { data }: PageProps = $props();
</script>

<svelte:head><title>Uudiste otsing — Ülevaade</title></svelte:head>

<section class="page">
	<h1 class="page-title mb-7">Uudiste otsing</h1>
	<SearchForm query={data.query} />
	{#if !data.query}
		<p class="mt-4 text-(--muted)">
			Otsi {data.totalArticles} artikli seast märksõna, teema või allika järgi.
		</p>
		<h2 class="section-title mt-14 mb-5">Sirvi teemasid</h2>
		<TopicList compact />
	{:else}
		<p class="mt-5 mb-8 wrap-anywhere text-(--muted)">
			„{data.query}“ · {#if data.hasNext || data.page > 1}{data.page}. lehekülg{:else}{data.results
					.length}
				{data.results.length === 1 ? 'tulemus' : 'tulemust'}{/if}
		</p>
		<div class="story-grid">
			{#each data.results as item (item.id)}
				<StoryCard {item} details />
			{:else}
				<p class="col-span-full text-(--muted)">
					Proovi lühemat märksõna või otsi allika nime järgi.
				</p>
			{/each}
		</div>
		<Pagination page={data.page} hasNext={data.hasNext} path="/search" query={data.query} />
	{/if}
</section>
