<script lang="ts">
	import { resolve } from '$app/paths';
	import Bookmark from '@lucide/svelte/icons/bookmark';
	import StoryCard from '$lib/components/StoryCard.svelte';
	import type { PageProps } from './$types.js';
	let { data }: PageProps = $props();
</script>

<svelte:head><title>Salvestatud — Ülevaade</title></svelte:head>

<section class="page">
	<h1 class="page-title">Salvestatud</h1>
	{#if data.items.length}
		<p class="mt-3 mb-8 text-(--muted)">
			Selles brauseris salvestatud uudised, viimati lisatud eespool.
		</p>
		<div class="story-grid">
			{#each data.items as item (item.id)}<StoryCard {item} details />{/each}
		</div>
	{:else}
		<div class="mx-auto mt-20 flex max-w-sm flex-col items-center gap-5 text-center">
			<Bookmark size={46} class="text-(--accent)" />
			<h2 class="section-title">Salvesta uudiseid hilisemaks</h2>
			<p class="leading-relaxed text-(--muted)">
				Vajuta uudise juures järjehoidja ikooni. Salvestatud lood leiad siit samas brauseris.
			</p>
			<a href={resolve('/latest')} class="btn primary">Sirvi uudiseid</a>
		</div>
	{/if}
</section>
