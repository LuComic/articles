<script lang="ts">
	import { resolve } from '$app/paths';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import type { TopicSlug } from '$lib/topics.js';

	let {
		page,
		hasNext,
		path,
		topic,
		query
	}: {
		page: number;
		hasNext: boolean;
		path: '/topics' | '/latest' | '/ai' | '/search';
		topic?: TopicSlug;
		query?: string;
	} = $props();
	function link(number: number) {
		const filter = topic ? '&topic=' + topic : query ? '&q=' + encodeURIComponent(query) : '';
		return resolve(`${path}?page=${number}${filter}`);
	}
</script>

{#if page > 1 || hasNext}
	<nav aria-label="Leheküljed" class="mt-12 flex flex-wrap items-center justify-center gap-3">
		{#if page > 1}<a href={link(page - 1)} class="btn px-4"><ArrowLeft size={17} />Eelmine</a>{/if}
		<span class="text-sm text-(--muted)" aria-current="page">{page}</span>
		{#if hasNext}<a href={link(page + 1)} class="btn px-4">Järgmine<ArrowRight size={17} /></a>{/if}
	</nav>
{/if}
