<script lang="ts">
	import { resolve } from '$app/paths';
	import './layout.css';
	import Header from '$lib/components/Header.svelte';
	import SummaryDialog from '$lib/components/SummaryDialog.svelte';
	import { setContext } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import type { NewsCard } from '$lib/newsDashboard.js';
	const { children } = $props();
	let summary = $state<NewsCard | null>(null);
	setContext('summary', (item: NewsCard) => (summary = item));
	setContext('pendingBookmarks', new SvelteSet<number>());
</script>

<div class="flex min-h-dvh flex-col">
	<a href="#content" class="sr-only z-50 bg-(--paper) focus:not-sr-only">Liigu sisu juurde</a>
	<Header />
	<main class="flex-1" id="content">
		{@render children()}
	</main>
	<footer
		class="shell mt-16 flex flex-wrap items-center justify-between gap-4 border-t border-(--line) py-8 text-sm text-(--muted)"
	>
		<a href={resolve('/')} class="font-semibold text-white">Uudiste ülevaade</a>
		<nav aria-label="Jalus" class="flex flex-wrap gap-5">
			<a href={resolve('/topics')} class="hover:text-white">Teemad</a>
			<a href={resolve('/for-you')} class="hover:text-white">Sulle</a>
			<a href={resolve('/ai')} class="hover:text-white">AI ülevaade</a>
			<a href={resolve('/saved')} class="hover:text-white">Salvestatud</a>
		</nav>
	</footer>
</div>
{#if summary}
	<SummaryDialog item={summary} close={() => (summary = null)} />
{/if}
